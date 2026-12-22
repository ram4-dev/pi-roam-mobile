// When to notify: follows every session's row facts and, as one gets a new answer or fails, tells the phones of the
// people who may read it. It waits a moment first and stays quiet for a person using Pi on a computer just then.
import { createHash } from "node:crypto";
import {
	arr,
	BACKGROUND_CONTEXT,
	callerKeyOf,
	type EpochMs,
	epochNow,
	type FacetHost,
	method,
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
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { type Device, Devices } from "./devices.ts";
import { type PushMessage, readReceipts, sendPushes } from "./expo.ts";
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

/** The Android channel the app makes. */
const CHANNEL = "sessions";
/** How long a notification waits for a phone that is off: half a day, then it is dropped wherever it waits. */
const TTL_S = 12 * 60 * 60;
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
	};
	if (failed && !(seen?.failed ?? row.touchedAt <= since)) return { ...base, kind: "failure" };
	if (answeredAt > (seen?.answeredAt ?? since)) return { ...base, kind: "answer" };
	return undefined;
}

/**
 * The notification of `news` for `device`. It goes through Expo's servers and Google's or Apple's, in the app maker's
 * accounts, so by default it says only that something happened: no name, no words. The session's id goes along for the
 * tap to open it: it opens nothing for who may not read the session.
 */
export function messageOf(news: News, device: Device, preview: string): PushMessage {
	const plain = news.kind === "answer" ? "Un agente respondió" : "Un agente se detuvo por un error";
	// Groups a session's notifications on the phone, and tells no one else which they are.
	const group = createHash("sha256").update(`${device.token} ${news.session}`).digest("base64url").slice(0, 22);
	return {
		to: device.token,
		title: device.preview ? news.name : "Pi",
		body: device.preview && preview !== "" ? preview : plain,
		data: { session: news.session },
		sound: "default",
		channelId: CHANNEL,
		priority: "high",
		ttl: TTL_S,
		tag: group,
		threadId: group,
	};
}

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
				const told: Device[] = [];
				const over: string[] = [];
				for (const device of wanted) {
					const { items } = await signIns.rows.ofPersonByLastUse.page({ person: device.person }, 200, ctx);
					if (!items.some(({ signIn }) => signIn === device.signIn)) {
						over.push(device.token);
						continue;
					}
					const callerKey = callerKeyOf({ kind: "person", person: device.person });
					const access = await ctx.get(SessionAccess, { session: news.session, callerKey });
					if (access.answer.value?.ticks.includes("read") === true) told.push(device);
					access.release();
				}
				if (over.length > 0) await devices.forget({ tokens: over }, ctx);
				if (told.length === 0) return;
				let preview = "";
				if (news.kind === "answer" && told.some((device) => device.preview)) {
					const control = await ctx.get(SessionControl, { session: news.session });
					const { answers } = await control.answer({ conversation: news.conversation }, ctx);
					control.release();
					preview = (answers.at(-1)?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
				}
				const errors = await push(told.map((device) => messageOf(news, device, preview)));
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
