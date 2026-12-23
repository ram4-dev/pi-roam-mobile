// Notifications that would be lost: Expo fails, or the Pi or the plugin stops as an agent answers.
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type SessionId,
	sessionOf,
	until,
	uuidv7,
	Workspace,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import {
	ids,
	owner as machineOwner,
	type PagePerson,
	person,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const TOKEN = "ExponentPushToken[phone-1]";
const ANN = "ExponentPushToken[ann]";
const DEVICE = {
	token: TOKEN,
	platform: "android",
	answers: true,
	failures: true,
	preview: false,
	quietWhileActive: true,
};

type Push = { to: string; title: string; body: string; ttl: number; data: Record<string, string> };
type Answer = (sent: Push[], response: ServerResponse) => void;

let t: TestServer;
let roots: string[];
let installed: string;
let expo: Server;
/** Every request Expo got, and the pushes it took. */
let requests: Push[][];
let taken: Push[];
let answer: Answer;
let owner: PagePerson;
let session: SessionId;

const ok: Answer = (sent, response) => {
	taken.push(...sent);
	response.end(JSON.stringify({ data: sent.map(() => ({ status: "ok", id: uuidv7() })) }));
};
const down: Answer = (_sent, response) => {
	response.writeHead(503).end("down");
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function eventually<T>(what: string, probe: () => T | undefined | Promise<T | undefined>): Promise<T> {
	for (let i = 0; i < 300; i++) {
		const found = await probe();
		if (found !== undefined) return found;
		await pause(50);
	}
	throw new Error(`never: ${what}`);
}
const requested = (count: number) =>
	eventually(`${count} requests`, () => (requests.length >= count ? true : undefined));

/** A Pi on the last one's data, with the plugin or without it. */
async function start(how: "with" | "without"): Promise<void> {
	const dataDir = t?.dataDir;
	await t?.stop(context);
	const plugins = how === "with" ? [installed, TEST_MODEL_PROVIDER] : [TEST_MODEL_PROVIDER];
	t = await testServer({ plugins, ...(dataDir === undefined ? {} : { dataDir }) }, context);
	roots.push(dirname(t.home));
}

/** Sessions under Pi with an agent that answers; `model` "none": one whose runs fail. */
const make = (count: number, model: "scripted" | "none" = "scripted") =>
	t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const by = { kind: "person", person: owner.person } as const;
		const made: SessionId[] = [];
		const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Hola."] }, context);
		const input = {
			model: model === "none" ? null : { provider, model: ids.model("faux-1"), thinking: "off" as const },
		};
		for (let i = 0; i < count; i++) {
			const { workspace } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: pi, name: `Prueba ${i}`, input, by },
				ctx,
			);
			made.push(sessionOf(workspace));
		}
		return made;
	}, context);

beforeEach(async () => {
	requests = [];
	taken = [];
	roots = [];
	answer = ok;
	expo = createServer(async (request, response) => {
		let body = "";
		for await (const chunk of request) body += chunk;
		const sent = JSON.parse(body) as Push[];
		requests.push(sent);
		answer(sent, response);
	});
	await new Promise<void>((done) => expo.listen(0, "127.0.0.1", done));
	process.env.PI_MOBILE_EXPO_ORIGIN = `http://127.0.0.1:${(expo.address() as AddressInfo).port}`;
	process.env.PI_MOBILE_PUSH_DELAY_MS = "50";
	process.env.PI_MOBILE_PUSH_RETRY_MS = "300";
	installed = await mkdtemp(join(tmpdir(), "pi-roam-mobile-"));
	for (const part of ["package.json", "plugin"])
		await cp(join(REPOSITORY, part), join(installed, part), { recursive: true });
});

/** The Pi of most cases: the plugin on, one session. */
async function pi(): Promise<void> {
	await start("with");
	owner = await machineOwner(t, context);
	[session] = (await make(1)) as [SessionId];
}

afterEach(async () => {
	await t?.close(context);
	t = undefined as unknown as TestServer;
	for (const root of [...roots, installed]) await rm(root, { recursive: true, force: true });
	expo.closeAllConnections();
	await new Promise((done) => expo.close(done));
});

/** Signs a phone in as `who`, as the app does. */
async function phone(who: PagePerson) {
	const origin = `http://127.0.0.1:${t.port}`;
	const link = await (await t.client(who, context)).root(async (ctx) => {
		const mine = await ctx.get(MySignIns, {});
		return new URL((await mine.linkDevice({ origin }, ctx)).url);
	}, context);
	const redeemed = await fetch(link.origin + link.pathname, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token: link.hash.slice(1) }),
	});
	const { token } = (await redeemed.json()) as { token: string };
	return async (method: string, path: string, body?: unknown): Promise<number> => {
		const response = await fetch(`http://127.0.0.1:${t.port}/x/ram4.mobile/v1/${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		await response.text();
		return response.status;
	};
}

/** Writes to `to` as the owner, with the plugin or without it, until its row tells what came of it. */
async function ask(to: SessionId = session, came: "answer" | "failure" = "answer"): Promise<void> {
	const asked = Date.now();
	await t.host.root(async (ctx) => {
		const control = await ctx.get(SessionControl, { session: to });
		const author = { kind: "person", person: owner.person, name: owner.name } as const;
		await control.send({ text: "Hola", author, requestId: uuidv7() }, ctx);
		control.release();
		const things = await ctx.get(Things, {});
		await eventually(`the ${came} of ${to}`, async () => {
			const [facts] = await things.factsOf({ rows: [to] }, ctx);
			if (came === "failure") return facts?.attention === "failed" ? true : undefined;
			return Number((facts?.summary as { answeredAt?: number } | null)?.answeredAt ?? 0) >= asked ? true : undefined;
		});
	}, context);
}

describe("a notification Expo did not take", () => {
	it("is sent again until it does, with what is left of its 12 hours", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		answer = (sent, response) => (requests.length < 3 ? down : ok)(sent, response);
		await ask();
		await requested(3);
		await pause(1_500);
		assert.equal(requests.length, 3, "nothing after the one Expo took");
		assert.equal(taken.length, 1);
		const [first, , last] = requests.map(([push]) => push!.ttl) as [number, number, number];
		assert.ok(first <= 43_200 && first > 43_190, String(first));
		// 300 ms, then 600: a second at most, by the clock's edges.
		assert.ok(last <= first && last >= first - 5, `${first} ${last}`);
	});

	it("waits as long as Expo asks", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		const at: number[] = [];
		answer = (sent, response) => {
			at.push(Date.now());
			if (at.length === 1) response.writeHead(429, { "retry-after": "2" }).end("slow down");
			else ok(sent, response);
		};
		await ask();
		await requested(2);
		assert.ok(at[1]! - at[0]! >= 2_000, `${at[1]! - at[0]!}`);
	});

	it("is not sent again when refused for good", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		answer = (_sent, response) => {
			response.writeHead(400).end("bad");
		};
		await ask();
		await requested(1);
		await pause(1_200);
		assert.equal(requests.length, 1);
	});

	it("is sent again to the phone it failed for alone", async () => {
		await pi();
		const ann = await person(t, { name: "Ann", in: [session as never], role: "viewer" }, context);
		await (await phone(owner))("PUT", "device", DEVICE);
		await (await phone(ann))("PUT", "device", { ...DEVICE, token: ANN });
		answer = (sent, response) => {
			if (requests.length > 1) return ok(sent, response);
			const slow = { status: "error", message: "slow down", details: { error: "MessageRateExceeded" } };
			const data = sent.map(({ to }) => (to === ANN ? slow : { status: "ok", id: "r" }));
			response.end(JSON.stringify({ data }));
		};
		await ask();
		await requested(2);
		await pause(1_000);
		assert.deepEqual(
			requests.map((sent) => sent.map(({ to }) => to).sort()),
			[[ANN, TOKEN].sort(), [ANN]],
		);
	});

	it("stops after three sends Expo may have taken", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		answer = (_sent, response) => response.destroy();
		await ask();
		await requested(3);
		await pause(3_000);
		assert.equal(requests.length, 3);
	});

	const lost: Record<string, (api: Awaited<ReturnType<typeof phone>>, ann: PagePerson) => Promise<unknown>> = {
		"signed out": (api) => api("DELETE", "device"),
		"asked for no answers": (api) => api("PUT", "device", { ...DEVICE, token: ANN, answers: false }),
		"had its sign-in ended": async (_api, ann) =>
			(await t.client(ann, context)).root(async (ctx) => {
				const mine = await ctx.get(MySignIns, {});
				const { rows } = await until(mine.list, (list) => list.rows.length > 0, ctx);
				for (const { signIn } of rows) await mine.revoke({ signIn }, ctx);
			}, context),
		"may no longer read the session": async (_api, ann) =>
			(await t.client(owner, context)).root(async (ctx) => {
				const share = withTicks(await ctx.get(Workspace, { workspace: session as never }), "share");
				assert.ok(share);
				await share.unsetRole({ party: { kind: "person", person: ann.person } }, ctx);
			}, context),
	};
	for (const [how, lose] of Object.entries(lost))
		it(`is not sent again to a phone that ${how} meanwhile`, async () => {
			await pi();
			process.env.PI_MOBILE_PUSH_RETRY_MS = "2000";
			const ann = await person(t, { name: "Ann", in: [session as never], role: "viewer" }, context);
			await (await phone(owner))("PUT", "device", DEVICE);
			const api = await phone(ann);
			assert.equal(await api("PUT", "device", { ...DEVICE, token: ANN }), 200);
			answer = down;
			await ask();
			await requested(1);
			assert.equal(requests[0]?.length, 2);
			await lose(api, ann);
			answer = ok;
			await requested(2);
			assert.deepEqual(
				taken.map(({ to }) => to),
				[TOKEN],
			);
		});
});

it("a trial notification says at once that it failed, and is not sent again", async () => {
	await pi();
	const api = await phone(owner);
	await api("PUT", "device", DEVICE);
	answer = down;
	const asked = Date.now();
	assert.equal(await api("POST", "device/test"), 500);
	assert.ok(Date.now() - asked < 2_000);
	await pause(1_000);
	assert.equal(requests.length, 1);
});

describe("after a restart", () => {
	it("what happened while the plugin was off is told once", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		const [failing] = (await make(1, "none")) as [SessionId];
		await start("without");
		await ask();
		await ask(failing, "failure");
		await start("with");
		await eventually("both", () => (taken.length >= 2 ? true : undefined));
		assert.deepEqual(
			taken.map(({ body, data }) => [data.session, body]).sort(),
			[
				[session, "Un agente respondió"],
				[failing, "Un agente se detuvo por un error"],
			].sort(),
		);
		await start("with");
		await pause(1_500);
		assert.equal(taken.length, 2, "nothing new: nothing told");
	});

	it("what Expo had not taken is sent", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		answer = down;
		await ask();
		await requested(1);
		await start("with");
		answer = ok;
		await eventually("a notification", () => taken[0]);
		await pause(1_000);
		assert.equal(taken.length, 1);
	});

	it("what was about to be sent is sent", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		process.env.PI_MOBILE_PUSH_DELAY_MS = "4000";
		await start("with");
		await ask();
		// The answer's news is kept before its wait: the list reaches the plugin a moment after the row.
		await pause(500);
		process.env.PI_MOBILE_PUSH_DELAY_MS = "50";
		assert.equal(requests.length, 0);
		await start("with");
		await eventually("a notification", () => taken[0]);
	});

	it("what Expo had not answered as the Pi stopped is sent, and the stop does not wait for it", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		answer = () => {};
		await ask();
		await requested(1);
		const stopping = Date.now();
		await t.stop(context);
		assert.ok(Date.now() - stopping < 5_000);
		answer = ok;
		await start("with");
		await eventually("a notification", () => taken[0]);
		await pause(1_000);
		assert.equal(requests.length, 2);
	});

	it("much news comes as one notification that names nothing", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		const many = await make(5);
		await start("without");
		for (const each of many) await ask(each);
		await start("with");
		await eventually("a notification", () => taken[0]);
		await pause(1_000);
		assert.equal(taken.length, 1);
		assert.deepEqual([taken[0]?.body, taken[0]?.data], ["Hubo novedades en varias sesiones", {}]);
	});

	it("more sessions than the list's first page are read", async () => {
		await pi();
		await (await phone(owner))("PUT", "device", DEVICE);
		await start("without");
		await ask();
		// Newer than the answer: they fill the first page.
		await make(55);
		await start("with");
		assert.equal((await eventually("a notification", () => taken[0])).data.session, session);
	});
});

it("the first start of the plugin tells nothing from before it", async () => {
	await start("without");
	owner = await machineOwner(t, context);
	const [first, failing] = [...(await make(1)), ...(await make(1, "none"))] as [SessionId, SessionId];
	session = first;
	await ask();
	await ask(failing, "failure");
	await start("with");
	await (await phone(owner))("PUT", "device", DEVICE);
	await pause(1_500);
	assert.equal(requests.length, 0);
	await ask();
	assert.equal((await eventually("a notification", () => taken[0])).data.session, session);
});
