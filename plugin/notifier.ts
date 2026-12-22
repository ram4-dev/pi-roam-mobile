// When to notify: follows every session's row facts and, as one gets a new answer or fails, tells the phones of the
// people who may read it. It waits a moment first and stays quiet for a person using Pi on a computer just then.
import {
	arr,
	BACKGROUND_CONTEXT,
	callerKeyOf,
	type EpochMs,
	epochNow,
	type FacetHost,
	type Host,
	Locate,
	method,
	NOT_ASKED,
	obj,
	PersonId,
	PI_WORKSPACE,
	type PiRoamPrincipal,
	reportError,
	SelectionList,
	type SelectionRow,
	type SessionId,
	sessionOf,
	str,
	type ThingId,
	until,
	type WorkspaceId,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Devices, type KnownDevice } from "./devices.ts";
import { digestOf } from "./digest.ts";
import { type PushMessage, readReceipts, sendPushes } from "./expo.ts";
import { CHANNEL, type Happened, messageOf, type Place, TTL_S } from "./message.ts";
import { ACTIVE_EVERY_MS } from "./own.ts";
import { mobilePlugin } from "./plugin.ts";
import { RecentSessions } from "./selection.ts";

/** What sends notifications (server only; it checks no caller). */
export const Notifier = mobilePlugin.local("notifier", {
	version: 1,
	params: {},
	members: {
		/** Person `person` uses Pi on a computer now. */
		active: method(obj({ person: PersonId })),
		/** Sends a trial notification to `tokens`; refused with Expo's words when it could not. */
		test: method(obj({ tokens: arr(str()) })),
	},
});

/** How long Expo takes to have a receipt. */
const RECEIPT_MS = 15 * 60_000;
/** How long after their last touch a person counts as at their computer: a few of the page's reports. */
const ACTIVE_MS = 3 * ACTIVE_EVERY_MS;
/** How long an answer waits before it notifies, so a person at the computer is known to be. */
const delay = () => Number(process.env.PI_MOBILE_PUSH_DELAY_MS ?? 5_000);

export type News = {
	readonly session: SessionId;
	readonly conversation: ConversationKey;
	/** The session's name: it leaves the Pi only for a phone that asks for it. */
	readonly name: string;
	readonly kind: "answer" | "failure";
	/** Pi's code for a failure. */
	readonly reason: string | undefined;
	readonly at: EpochMs;
};

type Seen = { readonly answeredAt: number; readonly failed: boolean };

/** What `row` tells that `seen` did not know; a session first seen tells only what happened after `since`. */
export function newsOf(row: SelectionRow, seen: Seen | undefined, since: number): News | undefined {
	const answeredAt = Number(row.summary?.answeredAt ?? 0);
	const failed = row.attention === "failed";
	const base = {
		session: sessionOf(row.row as WorkspaceId),
		conversation: String(row.summary?.main ?? "1") as ConversationKey,
		name: row.name,
		at: epochNow(),
		reason: typeof row.summary?.reason === "string" ? row.summary.reason : undefined,
	};
	if (failed && !(seen?.failed ?? row.touchedAt <= since)) return { ...base, kind: "failure" };
	if (answeredAt > (seen?.answeredAt ?? since)) return { ...base, kind: "answer" };
	return undefined;
}

/** Where a session is as `person` sees it: under a captain, in a project, or neither. */
async function placeOf(host: Host<PiRoamPrincipal>, person: PersonId, session: SessionId, thing: ThingId) {
	const none: Place = { kind: "none" };
	try {
		return await host.root(
			async (ctx) => {
				const locate = await ctx.get(Locate, { ...NOT_ASKED, workspace: session, thing });
				try {
					const located = await until(locate.located, () => true, ctx);
					if (located.kind !== "ready") return none;
					const [parent, own] = located.path.slice(-2);
					if (parent === undefined || own === undefined) return none;
					if (parent.kind === CAPTAIN)
						return { kind: "captain", name: parent.name, own: own.name === parent.name } satisfies Place;
					return parent.kind === Project.name ? ({ kind: "project", name: parent.name } satisfies Place) : none;
				} finally {
					locate.release();
				}
			},
			withAbortSignal(AbortSignal.timeout(5_000), BACKGROUND_CONTEXT),
			{ principal: { kind: "person", person, name: "" } },
		);
	} catch (error) {
		// It says less, and is still said.
		reportError("mobile: a session's place was not read", error);
		return none;
	}
}

/** The Captains plugin's place, by name: it may not be installed. */
const CAPTAIN = "ram4.captains.captain";

export function serveNotifier(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Notifier, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		const devices = self.get(Devices, {});
		const signIns = self.get(SignIns, {});
		const list = self.get(SelectionList, {
			screen: mobilePlugin.id("notifier"),
			selection: RecentSessions.name,
			workspace: PI_WORKSPACE,
		});
		const since = Date.now();
		let first = true;
		const seen = new Map<string, Seen>();
		const activeAt = new Map<PersonId, number>();
		const timers = new Set<NodeJS.Timeout>();
		self.open(
			async () => timers,
			(open) => {
				for (const timer of open) clearTimeout(timer);
			},
		);
		const later = (ms: number, run: () => Promise<void>) => {
			const timer = setTimeout(() => {
				timers.delete(timer);
				run().catch((error: unknown) => reportError("mobile: a notification failed", error));
			}, ms);
			timer.unref();
			timers.add(timer);
		};

		/** Sends `messages`, forgets dead phones, and reads the receipts later. Answers Expo's errors. */
		const push = async (messages: readonly PushMessage[]): Promise<readonly string[]> => {
			if (messages.length === 0) return [];
			const { gone, receipts, errors } = await sendPushes(messages);
			const forget = (tokens: readonly string[]) =>
				tokens.length === 0
					? Promise.resolve(null)
					: runtime.value.host.root((ctx) => devices.forget({ tokens: [...tokens] }, ctx), BACKGROUND_CONTEXT);
			await forget(gone);
			if (receipts.size > 0)
				later(RECEIPT_MS, async () => {
					const read = await readReceipts(receipts);
					await forget(read.gone);
					for (const error of read.errors) reportError("mobile: a notification was not delivered", error);
				});
			return errors;
		};

		const tell = (news: News) =>
			runtime.value.host.root(async (ctx) => {
				const wanted = (await devices.all({}, ctx)).filter(
					(device) =>
						(news.kind === "answer" ? device.answers : device.failures) &&
						!(device.quietWhileActive && Date.now() - (activeAt.get(device.person) ?? 0) < ACTIVE_MS),
				);
				const told: { readonly device: KnownDevice; readonly thing: ThingId }[] = [];
				const over: string[] = [];
				for (const device of wanted) {
					const { items } = await signIns.rows.ofPersonByLastUse.page({ person: device.person }, 200, ctx);
					if (!items.some(({ signIn }) => signIn === device.signIn)) {
						over.push(device.token);
						continue;
					}
					const callerKey = callerKeyOf({ kind: "person", person: device.person });
					const access = await ctx.get(SessionAccess, { session: news.session, callerKey });
					const given = access.answer.value;
					if (given?.ticks.includes("read") === true) told.push({ device, thing: given.agentThing });
					access.release();
				}
				if (over.length > 0) await devices.forget({ tokens: over }, ctx);
				if (told.length === 0) return;
				let happened: Happened = { kind: "failure", reason: news.reason };
				let askedBy: string | undefined;
				if (news.kind === "answer") {
					const control = await ctx.get(SessionControl, { session: news.session });
					const { answers } = await control.answer({ conversation: news.conversation }, ctx);
					control.release();
					const last = answers.at(-1);
					happened = { kind: "answer", digest: digestOf(last?.text ?? "") };
					askedBy = last?.author?.kind;
				}
				const places = new Map<PersonId, Place>();
				const messages: PushMessage[] = [];
				for (const { device, thing } of told) {
					const place =
						places.get(device.person) ?? (await placeOf(runtime.value.host, device.person, news.session, thing));
					places.set(device.person, place);
					// A captain's crew answers the captain, which tells its person what matters.
					if (place.kind === "captain" && !place.own && askedBy !== undefined && askedBy !== "person") continue;
					messages.push(messageOf({ session: news.session, name: news.name, place, happened }, device));
				}
				const errors = await push(messages);
				for (const error of errors) reportError("mobile: a notification was refused", error, ctx);
			}, BACKGROUND_CONTEXT);

		self.on(list.list, ({ value }) => {
			for (const row of value.rows) {
				const before = seen.get(row.row);
				const news = first ? undefined : newsOf(row, before, since);
				seen.set(row.row, {
					answeredAt: Math.max(before?.answeredAt ?? 0, Number(row.summary?.answeredAt ?? 0)),
					failed: row.attention === "failed",
				});
				if (news !== undefined) later(delay(), () => tell(news));
			}
			first = false;
		});

		return {
			active: async ({ person }) => {
				activeAt.set(person, Date.now());
				return null;
			},
			test: async ({ tokens }) => {
				const errors = await push(
					tokens.map((to) => ({
						to,
						title: "Pi Roam",
						body: "Las notificaciones funcionan",
						data: {},
						sound: "default",
						channelId: CHANNEL,
						priority: "high",
						ttl: TTL_S,
					})),
				);
				if (errors.length > 0) throw new Error(`mobile: ${errors.join("; ")}`);
				return null;
			},
		};
	});
}
