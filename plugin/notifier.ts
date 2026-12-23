// When to notify: follows every session's row facts and, as one gets a new answer or fails, tells the phones of the
// people who may read it. It waits a moment first and stays quiet for a person using Pi on a computer just then. What
// it has to tell is kept (`news.ts`) until Expo took it, so a failed send is tried again, after a restart too; every
// try starts over from the phones, permissions and settings of that moment.
import {
	arr,
	BACKGROUND_CONTEXT,
	type Ctx,
	callerKeyOf,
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
	type SessionId,
	str,
	type ThingId,
	until,
	withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { ServerRuntime, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Devices, type KnownDevice } from "./devices.ts";
import { digestOf } from "./digest.ts";
import { type PushMessage, readReceipts, type Sent, sendPushes } from "./expo.ts";
import { CHANNEL, type Happened, messageOf, type Place, severalOf, TTL_S } from "./message.ts";
import { keepNews, newsOf, type Seen, seenOf, TTL_MS, type Waiting } from "./news.ts";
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

/** How many of those waits pass after a start before anything is sent: more than `ACTIVE_EVERY_MS` in all. */
const START_DELAYS = 5;
/** How long the first try after a failed one waits; each next one, twice as long. */
const retryMs = () => Number(process.env.PI_MOBILE_PUSH_RETRY_MS ?? 30_000);
const RETRY_MAX_MS = 30 * 60_000;
const backoff = (failures: number) => Math.min(retryMs() * 2 ** failures, RETRY_MAX_MS);
/** How many sends Expo may have taken, without saying so, before no other is made: each may have arrived. */
const UNSURE_MAX = 3;
/** The most overdue notifications a phone gets one by one; more come as one. */
const LATE_MAX = 3;
/** What reading one session for its notification may take: one that doesn't answer keeps the others waiting. */
const READ_MS = 20_000;
/** How many sessions are read at once: each may start its worker. */
const READ_AT_ONCE = 4;
/** The longest a timer waits. */
const TIMER_MAX_MS = 2 ** 31 - 1;

/** A session's name, and where it is as `person` sees it: under a captain, in a project, or neither. */
async function placeOf(
	host: Host<PiRoamPrincipal>,
	person: PersonId,
	session: SessionId,
	thing: ThingId,
): Promise<{ readonly name: string; readonly place: Place }> {
	const none = { name: "Una sesión", place: { kind: "none" } } as const;
	try {
		return await host.root(
			async (ctx) => {
				const locate = await ctx.get(Locate, { ...NOT_ASKED, workspace: session, thing });
				try {
					const located = await until(locate.located, () => true, ctx);
					if (located.kind !== "ready") return none;
					const own = located.path.at(-1);
					const parent = located.path.at(-2);
					if (own === undefined) return none;
					const { name } = own;
					if (parent?.kind === CAPTAIN)
						return { name, place: { kind: "captain", name: parent.name, own: name === parent.name } };
					if (parent?.kind === Project.name) return { name, place: { kind: "project", name: parent.name } };
					return { name, place: none.place };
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
		const kept = keepNews(self);
		const startedAt = Date.now();
		/** What was seen of each session, read from the store once. */
		let known: Awaited<ReturnType<typeof kept.load>> | undefined;
		/** The sessions this run read: what changes in them happens now. */
		const met = new Set<SessionId>();
		/** How many rows of the list more were asked after. */
		let asked = 0;
		const activeAt = new Map<PersonId, number>();
		/**
		 * Nothing is sent before `until`: while Expo fails, and as the plugin starts, when the pages of the people at a
		 * computer need a moment to say so.
		 */
		let outage = { failures: 0, until: startedAt + START_DELAYS * delay() };
		/** Counts the writes of news to send; `wake` ends the wait for the next one due. */
		let written = 0;
		let wake = () => {};
		const receiptTimers = new Set<NodeJS.Timeout>();
		self.open(
			async () => receiptTimers,
			(open) => {
				for (const timer of open) clearTimeout(timer);
			},
		);

		const root = <T>(run: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>, context = BACKGROUND_CONTEXT) =>
			runtime.value.host.root(run, context);

		const forget = async (tokens: readonly string[]) => {
			if (tokens.length === 0) return;
			// Expo says it again at the next send.
			await devices
				.forget({ tokens: [...tokens] }, BACKGROUND_CONTEXT)
				.catch((error: unknown) => reportError("mobile: a phone was not forgotten", error));
		};

		/** Sends `messages` once, forgets dead phones, and reads the receipts later. */
		const push = async (messages: readonly PushMessage[], stopping?: AbortSignal): Promise<Sent> => {
			const sent = await sendPushes(messages, stopping);
			if (sent.receipts.size > 0) {
				const timer = setTimeout(() => {
					receiptTimers.delete(timer);
					readReceipts(sent.receipts)
						.then(async ({ gone, errors }) => {
							await forget(gone);
							for (const error of errors) reportError("mobile: a notification was not delivered", error);
						})
						.catch((error: unknown) => reportError("mobile: the receipts were not read", error));
				}, RECEIPT_MS);
				timer.unref();
				receiptTimers.add(timer);
			}
			await forget(sent.gone);
			return sent;
		};

		/** The registered phones; one whose sign-in ended is forgotten. */
		const phones = () =>
			root(async (ctx) => {
				const signedIn: KnownDevice[] = [];
				const over: string[] = [];
				for (const device of await devices.all({}, ctx)) {
					const { items } = await signIns.rows.ofPersonByLastUse.page({ person: device.person }, 200, ctx);
					if (items.some(({ signIn }) => signIn === device.signIn)) signedIn.push(device);
					else over.push(device.token);
				}
				if (over.length > 0) await devices.forget({ tokens: over }, ctx);
				return signedIn;
			});

		/** `news` for each of `all` that wants it now and whose person may read it. */
		const messagesOf = (news: Waiting, all: readonly KnownDevice[]) =>
			root(
				async (ctx) => {
					const told: { readonly device: KnownDevice; readonly thing: ThingId }[] = [];
					for (const device of all) {
						if (news.phones !== null && !news.phones.includes(device.token)) continue;
						if (!(news.kind === "answer" ? device.answers : device.failures)) continue;
						if (device.quietWhileActive && Date.now() - (activeAt.get(device.person) ?? 0) < ACTIVE_MS) continue;
						const callerKey = callerKeyOf({ kind: "person", person: device.person });
						const access = await ctx.get(SessionAccess, { session: news.session, callerKey });
						const given = access.answer.value;
						if (given?.ticks.includes("read") === true) told.push({ device, thing: given.agentThing });
						access.release();
					}
					if (told.length === 0) return [];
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
					const places = new Map<PersonId, Awaited<ReturnType<typeof placeOf>>>();
					const messages: { readonly device: KnownDevice; readonly message: PushMessage }[] = [];
					for (const { device, thing } of told) {
						const seenAt =
							places.get(device.person) ??
							(await placeOf(runtime.value.host, device.person, news.session, thing));
						places.set(device.person, seenAt);
						const { name, place } = seenAt;
						// A captain's crew answers the captain, which tells its person what matters.
						if (place.kind === "captain" && !place.own && askedBy !== undefined && askedBy !== "person") continue;
						const { session, at } = news;
						messages.push({ device, message: messageOf({ session, name, place, happened, at }, device) });
					}
					return messages;
				},
				withAbortSignal(AbortSignal.timeout(READ_MS), BACKGROUND_CONTEXT),
			);

		/**
		 * Sends what is due, and notes what is done and what to try again. Once `stopping` nothing can be noted, so a send
		 * under way is cut and left for the next start: it may come twice, never not at all.
		 */
		const deliver = async (stopping: AbortSignal) => {
			const now = Date.now();
			const done: Waiting[] = [];
			const due: Waiting[] = [];
			for (const news of await kept.waiting()) {
				if (news.at + TTL_MS <= now) {
					done.push(news);
					if (news.attempts > 0) reportError("mobile: a notification was given up after 12 hours", news.kind);
				} else if (news.due > now) continue;
				// Its session went on since: late, it would show over what came after.
				else if (news.attempts > 0 && news.kind === "failure" && known?.seen.get(news.session)?.failedAt === 0)
					done.push(news);
				else due.push(news);
			}
			const all = due.length === 0 ? [] : await phones();
			/** Each message's news, and each phone's messages that waited. */
			const sending = new Map<PushMessage, Waiting[]>();
			const late = new Map<KnownDevice, { readonly message: PushMessage; readonly news: Waiting }[]>();
			const unread = new Set<Waiting>();
			for (let at = 0; at < due.length; at += READ_AT_ONCE)
				await Promise.all(
					due.slice(at, at + READ_AT_ONCE).map(async (news) => {
						try {
							for (const { device, message } of await messagesOf(news, all)) {
								sending.set(message, [news]);
								if (news.attempts > 0 || news.at < startedAt)
									late.set(device, [...(late.get(device) ?? []), { message, news }]);
							}
						} catch (error) {
							unread.add(news);
							if (news.attempts === 0 && !stopping.aborted)
								reportError("mobile: a session was not read; trying again later", error);
						}
					}),
				);
			if (stopping.aborted) return;
			for (const [device, waited] of late) {
				if (waited.length <= LATE_MAX) continue;
				for (const { message } of waited) sending.delete(message);
				const news = waited.map((each) => each.news);
				sending.set(severalOf(device, Math.max(...news.map(({ at }) => at))), news);
			}

			const messages = [...sending.keys()];
			const { errors, failed, down } = await push(messages, stopping);
			if (stopping.aborted) return;
			for (const error of errors) reportError("mobile: a notification was refused", error);
			if (down !== undefined) {
				const until = Date.now() + Math.max(backoff(outage.failures), down.waitMs);
				if (outage.failures === 0)
					reportError("mobile: Expo failed; trying again later", [...failed.values()][0]?.error);
				outage = { failures: outage.failures + 1, until };
			} else if (messages.length > 0) outage = { failures: 0, until: 0 };

			const again: Waiting[] = [];
			for (const news of due) {
				const attempts = news.attempts + 1;
				const putOff = { ...news, attempts, due: Math.max(outage.until, Date.now() + backoff(news.attempts)) };
				if (unread.has(news)) {
					again.push(putOff);
					continue;
				}
				const left = [...failed].filter(([message]) => sending.get(message)?.includes(news));
				const unsure = news.unsure + (left.some(([, failure]) => failure.unsure) ? 1 : 0);
				const tokens = left.flatMap(([{ to }, failure]) => (failure.unsure && unsure >= UNSURE_MAX ? [] : [to]));
				if (tokens.length === 0) done.push(news);
				else again.push({ ...putOff, due: down === undefined ? putOff.due : outage.until, unsure, phones: tokens });
			}
			if (done.length + again.length > 0) await kept.settle(done, again);
		};

		self.onLive(async (ctx) => {
			const stopping = ctx.abortSignal ?? new AbortController().signal;
			while (!stopping.aborted) {
				const before = written;
				const waiting = await kept.waiting();
				if (written !== before) continue;
				const at = Math.max(outage.until, Math.min(...waiting.map(({ due }) => due)));
				if (at > Date.now()) {
					await new Promise<void>((done) => {
						const timer = setTimeout(done, Math.min(at - Date.now(), TIMER_MAX_MS));
						timer.unref();
						wake = () => {
							clearTimeout(timer);
							stopping.removeEventListener("abort", wake);
							done();
						};
						stopping.addEventListener("abort", wake);
						if (stopping.aborted || written !== before) wake();
					});
					wake();
				} else await deliver(stopping);
			}
		});

		self.on(list.list, async ({ value }, ctx) => {
			known ??= await kept.load(startedAt);
			const { since, seen } = known;
			const now = Date.now();
			const changed: Seen[] = [];
			const waiting: Waiting[] = [];
			const rows = value.rows.map((row) => ({ row, is: seenOf(row) }));
			for (const { row, is } of rows) {
				const before = seen.get(is.session);
				const news = newsOf(row, before, { since, now, live: met.has(is.session) });
				const after = { ...is, answeredAt: Math.max(before?.answeredAt ?? 0, is.answeredAt) };
				if (news !== undefined) waiting.push({ ...news, phones: null, due: now + delay(), attempts: 0, unsure: 0 });
				// A session with no news, never seen, tells the next start nothing it would not judge the same.
				const moved =
					before !== undefined && (before.answeredAt !== after.answeredAt || before.failedAt !== after.failedAt);
				if (news !== undefined || moved) changed.push(after);
			}
			// Kept before it counts as seen: a write that fails is made again, by the routine's next call.
			if (changed.length > 0) await kept.record(changed, waiting);
			if (waiting.length > 0) {
				written++;
				wake();
			}
			for (const { is } of rows) {
				const before = seen.get(is.session);
				seen.set(is.session, { ...is, answeredAt: Math.max(before?.answeredAt ?? 0, is.answeredAt) });
				met.add(is.session);
			}
			// The list comes a page at a time: on to where nothing can be news.
			const last = value.rows.at(-1);
			if (value.moreAfter && value.rows.length > asked && last !== undefined) {
				if (last.touchedAt <= Math.max(since, now - TTL_MS)) return;
				asked = value.rows.length;
				await list.more(ctx);
			}
		});

		return {
			active: async ({ person }) => {
				activeAt.set(person, Date.now());
				return null;
			},
			test: async ({ tokens }) => {
				const { errors, failed } = await push(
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
				// The person is waiting for the answer: it is told now, not tried again.
				const wrong = [...errors, ...[...failed.values()].map(({ error }) => error)];
				if (wrong.length > 0) throw new Error(`mobile: ${wrong.join("; ")}`);
				return null;
			},
		};
	});
}
