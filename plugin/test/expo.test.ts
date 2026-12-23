import assert from "node:assert/strict";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, it } from "node:test";
import { type PushMessage, readReceipts, redact, retryAfterMs, sendPushes } from "../expo.ts";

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

	it("takes any answer it can't read for one in doubt", async () => {
		const bodies = [
			"null",
			"[]",
			"1",
			'"ok"',
			"{}",
			'{"data":null}',
			'{"data":{}}',
			'{"data":[]}',
			'{"data":[null]}',
		];
		for (const body of [...bodies, '{"data":[{}]}', "<html>", ""]) {
			answer = (_batch, response) => response.end(body);
			const all = messages(1);
			const sent = await sendPushes(all);
			assert.equal(sent.failed.get(all[0]!)?.unsure, true, body);
			assert.deepEqual(sent.down, { waitMs: 0 }, body);
			assert.deepEqual(sent.errors, [], body);
		}
	});

	it("keeps in doubt only the messages without a ticket", async () => {
		answer = (_batch, response) => response.end(JSON.stringify({ data: [{ status: "ok", id: "r" }] }));
		const all = messages(3);
		const sent = await sendPushes(all);
		assert.deepEqual([...sent.failed.keys()], all.slice(1));
		assert.ok([...sent.failed.values()].every(({ unsure }) => unsure));
		assert.equal(sent.taken, 1);
		assert.equal(sent.down, undefined, "Expo itself works");
	});

	it("repeats no phone's token in its errors", async () => {
		const token = "ExponentPushToken[secret-secret]";
		const message = { ...messages(1)[0]!, to: token };
		const ofAll = (sent: Awaited<ReturnType<typeof sendPushes>>) =>
			[...sent.errors, ...[...sent.failed.values()].map(({ error }) => error)].join();
		const answers: ReadonlyArray<readonly [number, string]> = [
			[400, `bad ${token}`],
			// The cut at 300 characters falls inside the token.
			[503, `${"x".repeat(275)}${token}`],
			[200, JSON.stringify({ data: [{ status: "error", message: `"${token}" is wrong` }] })],
			[
				200,
				JSON.stringify({
					data: [{ status: "error", message: token, details: { error: "MessageRateExceeded" } }],
				}),
			],
		];
		for (const [code, body] of answers) {
			answer = (_batch, response) => response.writeHead(code).end(body);
			const said = ofAll(await sendPushes([message]));
			assert.notEqual(said, "");
			assert.doesNotMatch(said, /secret|PushToken/, body);
		}
		answer = (_batch, response) =>
			response.end(JSON.stringify({ data: { r: { status: "error", message: `${token} failed` }, s: null } }));
		const { errors } = await readReceipts(new Map([["r", token]]));
		assert.deepEqual(errors, ["[a phone's token] failed", "unknown error"]);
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

it("heeds a Retry-After for an hour at most", () => {
	const now = Date.now();
	for (const long of ["3601", "864000", "9".repeat(400), new Date(now + 5 * 86_400_000).toUTCString()])
		assert.equal(retryAfterMs(long, now), 3_600_000, long);
});

it("knows a token however it is written", () => {
	assert.equal(redact("to ExpoPushToken[abc-1], sorry"), "to [a phone's token], sorry");
	assert.equal(redact("?to=ExponentPushToken%5Babc%5D end"), "?to=[a phone's token] end");
	assert.equal(redact("ExponentPushToken[abc"), "[a phone's token]");
});
