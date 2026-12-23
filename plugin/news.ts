// What happened in the sessions that a phone may want to hear, and the little of it the Pi keeps so a restart or a
// failed send loses none: what was last seen of each session, and the notifications still to send. Ids, times and
// codes only, never a name or a text: a notification's words are read again from the session when it is sent.
import {
	and,
	arr,
	BACKGROUND_CONTEXT,
	int,
	json,
	lt,
	nul,
	obj,
	opt,
	query,
	type SelectionRow,
	SessionId,
	type StoreSelf,
	sessionOf,
	str,
	union,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { TTL_S } from "./message.ts";
import { mobilePlugin } from "./plugin.ts";

/** News older than this is told to no one. */
export const TTL_MS = TTL_S * 1000;

/** What was last seen of a session: its newest answer, and its last activity when it failed (0: it had not). */
export type Seen = { readonly session: SessionId; readonly answeredAt: number; readonly failedAt: number };

export type News = {
	readonly session: SessionId;
	readonly kind: "answer" | "failure";
	readonly conversation: ConversationKey;
	/** Pi's code for a failure. */
	readonly reason?: string;
	readonly at: number;
};

/** A phone a send failed for. */
export type Left = {
	readonly token: string;
	readonly due: number;
	/** The sends that Expo may have taken. */
	readonly unsure: number;
};

/** News still to send. */
export type Waiting = News & {
	/** The phones a send failed for; `null` before the first send: whichever want it then. */
	readonly phones: Left[] | null;
	/** When the first of them is due. */
	readonly due: number;
	/** The sends that failed. */
	readonly attempts: number;
};

const SeenTable = mobilePlugin.table("news-seen", {
	version: 1,
	columns: { session: SessionId, answeredAt: int(), failedAt: int() },
	key: ["session"],
});

const WaitingTable = mobilePlugin.table("news-waiting", {
	version: 1,
	columns: {
		session: SessionId,
		kind: str<"answer" | "failure">(),
		conversation: str<ConversationKey>(),
		reason: opt(str()),
		at: int(),
		phones: json(union([arr(obj({ token: str(), due: int(), unsure: int() })), nul()]), { version: 1 }),
		due: int(),
		attempts: int(),
	},
	key: ["session", "kind"],
});

/** One row: when this Pi first followed its sessions. What happened before is never news. */
const SinceTable = mobilePlugin.table("news-since", {
	version: 1,
	columns: { id: str(), at: int() },
	key: ["id"],
});

/** The most sessions and news read at once: far more than half a day has. */
const ROWS_MAX = 10_000;

/** The kept news, in tables of the object `self`. */
export function keepNews(self: StoreSelf) {
	const seenRows = self.table(SeenTable);
	const waitingRows = self.table(WaitingTable);
	const sinceRows = self.table(SinceTable);
	return {
		/** What was seen before `now`; the first time ever, `now` is kept as where news starts. */
		load: (now: number) =>
			self.tx(async (tx) => {
				const since = (await tx.get(sinceRows, { id: "since" }))?.at ?? now;
				tx.put(sinceRows, { id: "since", at: since });
				const { items } = await tx.page(
					seenRows,
					query(SeenTable).orderBy((row) => row.session, "asc"),
					ROWS_MAX,
				);
				// `newsOf` finds nothing in a session this old, seen or not.
				const old = now - TTL_MS;
				tx.deleteWhere(seenRows, (row) => and(lt(row.answeredAt, old), lt(row.failedAt, old)));
				return { since, seen: new Map(items.map((row) => [row.session, row])) };
			}, BACKGROUND_CONTEXT),
		waiting: () =>
			self.tx(async (tx) => {
				const all = query(WaitingTable)
					.orderBy((row) => row.session, "asc")
					.orderBy((row) => row.kind, "asc");
				return (await tx.page(waitingRows, all, ROWS_MAX)).items;
			}, BACKGROUND_CONTEXT),
		/** Keeps what was seen and the news in it, together: seen and not told is never left behind. */
		record: (seen: readonly Seen[], waiting: readonly Waiting[]) =>
			self.tx(async (tx) => {
				for (const row of seen) tx.put(seenRows, row);
				for (const news of waiting) {
					const before = await tx.get(waitingRows, { session: news.session, kind: news.kind });
					// The newer takes the older's turn: a session that answers all the time still notifies.
					tx.put(waitingRows, { ...news, due: Math.min(news.due, before?.due ?? news.due) });
				}
			}, BACKGROUND_CONTEXT),
		/** Ends `done` and puts `again` off, but for those that newer news of the session replaced meanwhile. */
		settle: (done: readonly Waiting[], again: readonly Waiting[]) =>
			self.tx(async (tx) => {
				// By key: a store refuses to read a table after a `deleteWhere` in the same transaction.
				for (const { session, kind, at } of done)
					if ((await tx.get(waitingRows, { session, kind }))?.at === at) tx.delete(waitingRows, { session, kind });
				for (const news of again)
					if ((await tx.get(waitingRows, { session: news.session, kind: news.kind }))?.at === news.at)
						tx.put(waitingRows, news);
			}, BACKGROUND_CONTEXT),
	};
}

export const seenOf = (row: SelectionRow): Seen => ({
	session: sessionOf(row.row as WorkspaceId),
	answeredAt: Number(row.summary?.answeredAt ?? 0),
	failedAt: row.attention === "failed" ? row.touchedAt : 0,
});

/**
 * What `row` tells that `seen` did not know, of the last 12 hours and after `since`. `live`: this run of the plugin
 * read the session before, so a failure is of now; else it is as old as the session's last activity, the one time
 * there is for it.
 */
export function newsOf(
	row: SelectionRow,
	seen: Seen | undefined,
	{ since, now, live }: { readonly since: number; readonly now: number; readonly live: boolean },
): News | undefined {
	const { session, answeredAt } = seenOf(row);
	const conversation = String(row.summary?.main ?? "1") as ConversationKey;
	const old = now - TTL_MS;
	if (row.attention === "failed") {
		const isNew =
			live && seen !== undefined
				? seen.failedAt === 0
				: row.touchedAt > Math.max(old, seen === undefined ? since : seen.failedAt);
		const reason = typeof row.summary?.reason === "string" ? { reason: row.summary.reason } : {};
		const at = live ? now : Math.min(row.touchedAt, now);
		if (isNew) return { session, conversation, kind: "failure", at, ...reason };
	}
	if (answeredAt > Math.max(old, seen?.answeredAt ?? since))
		return { session, conversation, kind: "answer", at: Math.min(answeredAt, now) };
	return undefined;
}
