import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type PushMessage, retryAfterMs, sendPushes } from "../expo.ts";

let expo: Server;
let batches: PushMessage[][];
let answer: (batch: PushMessage[], response: ServerResponse) => void;

const ok = (batch: PushMessage[], response: ServerResponse) => {
	response.end(JSON.stringify({ data: batch.map(({ to }) => ({ status: "ok", id: `r-${to}` })) }));
};
const status = (code: number, headers: Record<string, string> = {}) => {
	return (_batch: PushMessage[], response: ServerResponse) => {
		response.writeHead(code, headers).end("no");
	};
};
const messages = (count: number): PushMessage[] =>
	Array.from({ length: count }, (_, i) => ({ to: `phone-${i}`, data: {}, priority: "high", ttl: 60 }));

beforeEach(async () => {
	batches = [];
	answer = ok;
	expo = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		const batch = JSON.parse(body) as PushMessage[];
		batches.push(batch);
		answer(batch, response);
	});
	await new Promise<void>((done) => expo.listen(0, "127.0.0.1", done));
	process.env.PI_MOBILE_EXPO_ORIGIN = `http://127.0.0.1:${(expo.address() as AddressInfo).port}`;
});

afterEach(async () => {
	expo.closeAllConnections();
	if (expo.listening) await new Promise((done) => expo.close(done));
});

describe("a send to Expo", () => {
	it("goes on past a batch that failed, and says which messages to send again", async () => {
		const all = messages(250);
		answer = (batch, response) => (batches.length === 2 ? status(503) : ok)(batch, response);
		const sent = await sendPushes(all);
		assert.deepEqual(
			batches.map((batch) => batch.length),
			[100, 100, 50],
		);
		assert.deepEqual([...sent.failed.keys()], all.slice(100, 200));
		assert.equal(sent.receipts.size, 150);
		assert.deepEqual(sent.errors, []);
		assert.deepEqual(sent.down, { waitMs: 0 });
	});

	it("waits what Expo asks", async () => {
		answer = status(429, { "retry-after": "120" });
		const sent = await sendPushes(messages(1));
		assert.deepEqual(sent.down, { waitMs: 120_000 });
		assert.equal([...sent.failed.values()][0]?.unsure, false);
	});

	it("does not send again what Expo refuses for good", async () => {
		for (const code of [400, 401, 403]) {
			answer = status(code);
			const sent = await sendPushes(messages(2));
			assert.equal(sent.failed.size, 0);
			assert.equal(sent.down, undefined);
			assert.equal(sent.errors.length, 1);
		}
	});

	it("tells one phone's refusal from Expo's failure", async () => {
		answer = (_batch, response) => {
			const error = (name: string) => ({ status: "error", message: name, details: { error: name } });
			const data = [
				{ status: "ok", id: "r" },
				error("MessageRateExceeded"),
				error("MessageTooBig"),
				error("DeviceNotRegistered"),
			];
			response.end(JSON.stringify({ data }));
		};
		const all = messages(4);
		const sent = await sendPushes(all);
		assert.deepEqual([...sent.failed.keys()], [all[1]]);
		assert.deepEqual(sent.errors, ["MessageTooBig"]);
		assert.deepEqual(sent.gone, ["phone-3"]);
		assert.equal(sent.down, undefined);
	});

	it("knows when Expo may have taken it", async () => {
		answer = (_batch, response) => response.destroy();
		assert.equal([...(await sendPushes(messages(1))).failed.values()][0]?.unsure, true);
		answer = (_batch, response) => response.end("<html>");
		assert.equal([...(await sendPushes(messages(1))).failed.values()][0]?.unsure, true);
		await new Promise((done) => expo.close(done));
		assert.equal([...(await sendPushes(messages(1))).failed.values()][0]?.unsure, false);
	});
});

it("reads a Retry-After in seconds or as a date", () => {
	const now = Date.parse("Wed, 21 Oct 2026 07:28:00 GMT");
	assert.equal(retryAfterMs("30", now), 30_000);
	assert.equal(retryAfterMs("Wed, 21 Oct 2026 07:29:00 GMT", now), 60_000);
	for (const none of [null, "", "soon", "-5", "Wed, 21 Oct 2026 07:00:00 GMT"])
		assert.equal(retryAfterMs(none, now), 0);
});
