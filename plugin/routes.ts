// The app's HTTP API under /x/ram4.mobile/v1/. Each request carries the sign-in's bearer token, and every object is
// held as that person, so Pi's own rules decide what they see and do: nothing here checks a role.
import { createHash } from "node:crypto";
import {
	type Ctx,
	contribute,
	type FacetHost,
	isChordError,
	MyMarks,
	obj,
	oneOf,
	opt,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	RolePlaces,
	type Schema,
	SelectionList,
	type SelectionRow,
	SessionId,
	type Static,
	str,
	until,
	Workspace,
	WorkspaceId,
	withAbortSignal,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { checkValue, Http, HttpFailure, type HttpRequest, type HttpResponse } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, ReadAt, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { DEVICE_SETTINGS, Devices } from "./devices.ts";
import { isExpoToken } from "./expo.ts";
import { Notifier } from "./notifier.ts";
import { mobilePlugin } from "./plugin.ts";
import { isPublicKey } from "./seal.ts";
import { RecentSessions } from "./selection.ts";
import { liveOf, rowsOf } from "./transcript.ts";

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;
type PersonCtx = Ctx<PiRoamPrincipal>;
type Handler = (request: HttpRequest, ctx: PersonCtx, person: Person) => Promise<unknown>;

/** The most sessions the list shows. */
const SESSIONS_MAX = 100;
/** How long a request waits for something new before it answers with what there is. */
const WAIT_MS = 25_000;
/** How many earlier entries a page holds. */
const ENTRIES = 50;

const refuse = (status: number, message: string) => new HttpFailure(status, `mobile: ${message}`);

async function bodyOf<T>(request: HttpRequest, schema: Schema<T>): Promise<T> {
	const value: unknown = await request.json();
	const wrong = checkValue(schema, value);
	if (wrong !== undefined) throw refuse(400, wrong);
	return value as T;
}

function statusOf(row: SelectionRow): "failed" | "working" | "unread" | "idle" {
	if (row.attention === "failed" || row.attention === "working") return row.attention;
	const read = row.marks[ReadAt.name];
	const answered = row.summary?.answeredAt;
	return typeof read === "number" && typeof answered === "number" && read < answered ? "unread" : "idle";
}

const revOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url").slice(0, 16);

/** `ctx` cut after `WAIT_MS`: what a long poll waits in. */
const waiting = (ctx: PersonCtx) => withAbortSignal(AbortSignal.timeout(WAIT_MS), ctx);

/** The last value of `source`, or the first whose `shown` differs from what the client has (`rev`), within the wait. */
async function changed<T, S>(
	source: Parameters<typeof until<T>>[0],
	shown: (value: T) => S | undefined,
	rev: string | null,
	ctx: PersonCtx,
): Promise<{ readonly rev: string; readonly value: S } | undefined> {
	let last: { readonly rev: string; readonly value: S } | undefined;
	try {
		await until(
			source,
			(value) => {
				const next = shown(value);
				if (next === undefined) return false;
				last = { rev: revOf(next), value: next };
				return last.rev !== rev;
			},
			waiting(ctx),
		);
	} catch (error) {
		// The wait ran out: the answer is what there is. A request its client dropped, or lost access, ends as it is.
		if (ctx.abortSignal?.aborted === true || isChordError(error)) throw error;
	}
	return last;
}

const me: Handler = async (_request, _ctx, person) => ({ person: person.person, name: person.name });

/** The places where the person has a role; `makes` narrows them to those where they may make that kind. */
async function rolePlaces(ctx: PersonCtx, makes: string) {
	const held = await ctx.get(RolePlaces, { under: PI_WORKSPACE, kind: "", containers: false, makes, activity: false });
	try {
		const { rows } = await until(held.list, () => true, waiting(ctx));
		// Pi itself is the first step of every path; people know it as Global.
		const pi = rows[0]?.path[0]?.workspace;
		return rows.map(({ workspace, name, path }) => ({
			workspace,
			global: workspace === pi,
			name: workspace === pi ? "Global" : name,
			path: path.slice(1, -1).map((step) => step.name),
		}));
	} finally {
		held.release();
	}
}

const sessions: Handler = async (request, ctx, person) => {
	const hold = () =>
		ctx.get(SelectionList, {
			screen: mobilePlugin.id("app"),
			selection: RecentSessions.name,
			workspace: PI_WORKSPACE,
		});
	// Someone with no role anywhere is let in on nothing: an empty list, not an error.
	const list = await hold().catch((error: unknown) => {
		if (isChordError(error, "forbidden")) return undefined;
		throw error;
	});
	if (list === undefined) return { rev: "", sessions: [], person: person.name };
	try {
		const names = new Map(
			(await rolePlaces(ctx, "")).filter(({ global }) => !global).map(({ workspace, name }) => [workspace, name]),
		);
		const answer = await changed(
			list.list,
			({ rows }) =>
				rows.slice(0, SESSIONS_MAX).map((row) => ({
					session: row.row,
					name: row.name,
					place: names.get(row.parent) ?? null,
					status: statusOf(row),
					touchedAt: row.touchedAt,
					answeredAt: Number(row.summary?.answeredAt ?? 0),
					conversation: String(row.summary?.main ?? "1"),
				})),
			request.query.get("rev"),
			ctx,
		);
		return { rev: answer?.rev ?? "", sessions: answer?.value ?? [], person: person.name };
	} finally {
		list.release();
	}
};

function target(request: HttpRequest) {
	const session = request.params.session;
	const conversation = request.query.get("conversation") ?? "1";
	if (checkValue(SessionId, session) !== undefined || checkValue(ConversationKey, conversation) !== undefined)
		throw refuse(400, "no such conversation");
	return { session: session as SessionId, conversation: conversation as ConversationKey };
}

/** Runs `use` on the asked conversation, held as the person for as long as it runs. */
async function conversing<T>(
	request: HttpRequest,
	ctx: PersonCtx,
	use: (held: Awaited<ReturnType<typeof hold>>) => Promise<T>,
): Promise<T> {
	const held = await hold(request, ctx);
	try {
		return await use(held);
	} finally {
		held.release();
	}
}

const hold = (request: HttpRequest, ctx: PersonCtx) => ctx.get(AgentConversation, target(request));

const transcript: Handler = (request, ctx) =>
	conversing(request, ctx, async (held) => {
		const read = withTicks(held, "read");
		if (read === undefined) throw refuse(403, "you may not read this session");
		// What the client has already: entries never change, so only newer ones travel.
		const after = Number(request.query.get("after") ?? 0);
		const answer = await changed(
			read.view,
			(value) => {
				const view = value as ConversationView | null;
				if (view === null) return undefined;
				const entries = view.entries.filter((entry) => Number(entry.id) > after);
				return {
					last: Number(view.entries.at(-1)?.id ?? 0),
					// The window moved past what the client has: it starts over from this one.
					reset: after === 0 || (view.before !== undefined && Number(view.before) > after),
					before: view.before === undefined ? null : Number(view.entries[0]?.id ?? 0),
					rows: rowsOf(entries),
					live: liveOf(view),
				};
			},
			request.query.get("rev"),
			ctx,
		);
		if (answer === undefined) throw refuse(503, "the session did not answer in time");
		return { rev: answer.rev, ...answer.value };
	});

const earlier: Handler = (request, ctx) =>
	conversing(request, ctx, async (held) => {
		const read = withTicks(held, "read");
		if (read === undefined) throw refuse(403, "you may not read this session");
		const before = Number(request.query.get("before"));
		if (!Number.isSafeInteger(before) || before < 1) throw refuse(400, "before is an entry's id");
		if (before === 1) return { rows: [], before: null };
		const { items, more } = await read.entries(
			{ maxEntry: (before - 1) as Parameters<typeof read.entries>[0]["maxEntry"] & number, limit: ENTRIES },
			ctx,
		);
		const entries = items as EntryRecord[];
		return { rows: rowsOf(entries), before: more ? Number(entries[0]?.id) : null };
	});

const Message = obj({ text: str({ min: 1, max: 100_000 }), requestId: str({ min: 1, max: 200 }) });

const send: Handler = (request, ctx) =>
	conversing(request, ctx, async (held) => {
		const may = withTicks(held, "send");
		if (may === undefined) throw refuse(403, "you may not write to this session");
		const { text, requestId } = await bodyOf(request, Message);
		await may.submit({ parts: [text], whenBusy: "steer", requestId }, ctx);
		return {};
	});

const stop: Handler = (request, ctx) =>
	conversing(request, ctx, async (held) => {
		const may = withTicks(held, "stop");
		if (may === undefined) throw refuse(403, "you may not stop this session");
		await may.abort(ctx);
		return {};
	});

const Read = obj({ at: ReadAt.schema });

const read: Handler = async (request, ctx) => {
	const { session } = target(request);
	const { at } = await bodyOf(request, Read);
	const marks = await ctx.get(MyMarks, {});
	try {
		await marks.set({ workspace: session, row: session, mark: ReadAt.name, value: at }, ctx);
	} catch (error) {
		// Another device saw further.
		if (!(isChordError(error, "invalid") && JSON.stringify(error).includes("markBelow"))) throw error;
	} finally {
		marks.release();
	}
	return {};
};

/** Where the person may make a session. */
const places: Handler = async (_request, ctx) => ({
	places: (await rolePlaces(ctx, SessionWorkspace.name)).map(({ global: _global, ...place }) => place),
});

const NewSession = obj({ workspace: WorkspaceId, name: str({ min: 1, max: 200 }) });

const make: Handler = async (request, ctx) => {
	const { workspace, name } = await bodyOf(request, NewSession);
	const place = await ctx.get(Workspace, { workspace });
	try {
		const may = withTicks(place, "make");
		if (may === undefined) throw refuse(403, "you may not make a session there");
		// The first message names it, as in Pi's own start screen.
		const input = { nameFromFirstMessage: true };
		const made = await may.makeWorkspace({ kind: SessionWorkspace.name, name, input }, ctx);
		return { session: made.workspace };
	} finally {
		place.release();
	}
};

const Registration = obj({
	token: str({ min: 1, max: 250 }),
	platform: oneOf("ios", "android"),
	/** The phone's public key; an app from before it, or one that can't open sealed notifications, sends none. */
	key: opt(str({ max: 200 })),
	...DEVICE_SETTINGS,
});

const register: Handler = async (request, ctx, { person, signIn }) => {
	const { key, ...device }: Static<typeof Registration> = await bodyOf(request, Registration);
	if (!isExpoToken(device.token)) throw refuse(400, "not an Expo push token");
	if (key !== undefined && !isPublicKey(key)) throw refuse(400, "not a phone's public key");
	if (signIn === undefined) throw refuse(403, "a phone registers with a sign-in of its own");
	const devices = await ctx.get(Devices, {});
	await devices.put({ ...device, key: key ?? null, person, signIn }, ctx);
	return {};
};

/** The caller's own phone, by the sign-in it registered with. */
async function mine(ctx: PersonCtx, signIn: Person["signIn"]) {
	const devices = await ctx.get(Devices, {});
	const own = signIn === undefined ? [] : (await devices.all({}, ctx)).filter((device) => device.signIn === signIn);
	return { devices, own };
}

const unregister: Handler = async (_request, ctx, { signIn }) => {
	const { devices, own } = await mine(ctx, signIn);
	await devices.forget({ tokens: own.map(({ token }) => token) }, ctx);
	return {};
};

const test: Handler = async (_request, ctx, { signIn }) => {
	const { own } = await mine(ctx, signIn);
	if (own.length === 0) throw refuse(409, "this phone is not registered");
	await (await ctx.get(Notifier, {})).test({ tokens: own.map(({ token }) => token) }, ctx);
	return {};
};

const ROUTES: Readonly<Record<string, Handler>> = {
	"GET me": me,
	"GET sessions": sessions,
	"POST sessions": make,
	"GET places": places,
	"GET sessions/:session": transcript,
	"GET sessions/:session/entries": earlier,
	"POST sessions/:session/send": send,
	"POST sessions/:session/stop": stop,
	"POST sessions/:session/read": read,
	"PUT device": register,
	"DELETE device": unregister,
	"POST device/test": test,
};

const STATUS: Readonly<Record<string, number>> = { forbidden: 403, invalid: 400, unavailable: 503, not_served: 503 };

/** Answers `handler`'s value as JSON, a refusal as `{ error }` with its status. */
async function answer(handler: Handler, request: HttpRequest, ctx: Ctx): Promise<HttpResponse> {
	// Pi's server signs requests in as its own principals only.
	const principal = ctx.principal as PiRoamPrincipal | undefined;
	if (principal?.kind !== "person") return { kind: "json", status: 403, value: { error: "people only" } };
	const headers = { "Cache-Control": "no-store" };
	try {
		const value = await handler(request, ctx as PersonCtx, principal);
		return { kind: "json", value: value as Extract<HttpResponse, { kind: "json" }>["value"], headers };
	} catch (error) {
		if (error instanceof HttpFailure)
			return { kind: "json", status: error.status, value: { error: error.message }, headers };
		const status = isChordError(error) ? STATUS[error.code] : undefined;
		if (status === undefined) throw error;
		return { kind: "json", status, value: { error: (error as Error).message }, headers };
	}
}

export function serveRoutes(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, mobilePlugin.id("routes"), (self) => {
		self.contribute(Http, {
			routes: Object.fromEntries(
				Object.entries(ROUTES).map(([key, handler]) => {
					const [method, path] = key.split(" ") as [string, string];
					return [
						`${method} ${mobilePlugin.route(`v1/${path}`)}`,
						(request: HttpRequest, ctx: Ctx) => answer(handler, request, ctx),
					];
				}),
			),
		});
	});
}
