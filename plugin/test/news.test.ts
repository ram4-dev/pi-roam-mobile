import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SelectionRow } from "@earendil-works/pi-roam/v1";
import { newsOf, type Seen, TTL_MS } from "../news.ts";
import { restMs } from "../notifier.ts";

const NOW = 1_900_000_000_000;
const HOUR = 3_600_000;
const row = (facts: { answeredAt?: number; touchedAt?: number; failed?: boolean }) =>
	({
		row: "session",
		attention: facts.failed === true ? "failed" : "none",
		touchedAt: facts.touchedAt ?? facts.answeredAt ?? 0,
		summary: {
			answeredAt: facts.answeredAt ?? 0,
			main: "1",
			...(facts.failed === true ? { reason: "faulted" } : {}),
		},
	}) as unknown as SelectionRow;
const seen = (facts: Partial<Seen>) => ({ session: "session", answeredAt: 0, failedAt: 0, ...facts }) as Seen;
const start = { since: NOW - 100 * HOUR, now: NOW, live: false };

describe("the news of a session read after a start", () => {
	it("is an answer newer than the last seen, dated when it was given", () => {
		const news = newsOf(row({ answeredAt: NOW - HOUR }), seen({ answeredAt: NOW - 2 * HOUR }), start);
		assert.deepEqual([news?.kind, news?.at], ["answer", NOW - HOUR]);
		assert.equal(newsOf(row({ answeredAt: NOW - HOUR }), seen({ answeredAt: NOW - HOUR }), start), undefined);
	});

	it("goes 12 hours back and no more, whether the session was seen or not", () => {
		const old = row({ answeredAt: NOW - TTL_MS - 1 });
		assert.equal(newsOf(old, undefined, start), undefined);
		assert.equal(newsOf(old, seen({ answeredAt: 1 }), start), undefined);
		assert.equal(newsOf(row({ answeredAt: NOW - TTL_MS + 1 }), undefined, start)?.kind, "answer");
		assert.equal(newsOf(row({ failed: true, touchedAt: NOW - TTL_MS - 1 }), seen({}), start), undefined);
	});

	it("is nothing from before the plugin's first start", () => {
		const first = { ...start, since: NOW };
		assert.equal(newsOf(row({ answeredAt: NOW - 1 }), undefined, first), undefined);
		assert.equal(newsOf(row({ failed: true, touchedAt: NOW - 1 }), undefined, first), undefined);
	});

	it("is a failure not seen, or one after work that followed the one seen", () => {
		const failed = row({ failed: true, touchedAt: NOW - HOUR });
		const news = newsOf(failed, seen({}), start);
		assert.deepEqual([news?.kind, news?.at, news?.reason], ["failure", NOW - HOUR, "faulted"]);
		assert.equal(newsOf(failed, seen({ failedAt: NOW - HOUR }), start), undefined);
		assert.equal(newsOf(failed, seen({ failedAt: NOW - 2 * HOUR }), start)?.kind, "failure");
	});
});

it("tells a failure once while it lasts, dated now however long the session worked", () => {
	const live = { ...start, live: true };
	const failed = row({ failed: true, touchedAt: NOW - 20 * HOUR });
	assert.equal(newsOf(failed, seen({}), live)?.at, NOW);
	assert.equal(newsOf(failed, seen({ failedAt: NOW - 20 * HOUR }), live), undefined);
});

it("always rests between two looks at what is due", () => {
	for (const at of [Number.NaN, Number.NEGATIVE_INFINITY, 0, NOW, NOW + 1, Number.POSITIVE_INFINITY]) {
		const ms = restMs(at, NOW);
		assert.ok(ms >= 100 && ms < 2 ** 31, `${at}: ${ms}`);
	}
	assert.equal(restMs(NOW + 5_000, NOW), 5_000);
});
