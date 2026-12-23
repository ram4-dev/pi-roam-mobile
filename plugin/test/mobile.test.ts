// The whole way on a real Pi: a phone signs in with a device link, lists and reads sessions, writes to an agent on a
// scripted model, and is notified through a stand-in for Expo.
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, type ECDH, hkdfSync } from "node:crypto";
import { cp, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type SessionId, sessionOf, until, uuidv7 } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
import { Activity } from "../own.ts";

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const TOKEN = "ExponentPushToken[phone-1]";
const DEVICE = {
	token: TOKEN,
	platform: "android",
	answers: true,
	failures: true,
	preview: false,
	quietWhileActive: true,
};

type Push = { to: string; title: string; body: string; data: Record<string, string> };
type Row = { id: number; kind: string; text: string; author?: string };
type Transcript = { rev: string; last: number; rows: Row[]; live: { busy: boolean } };

let t: TestServer;
/** The plugin copied out of its repository: Pi Roam's build refuses a plugin whose own node_modules holds the Pi. */
let installed: string;
let expo: Server;
let pushes: Push[];
let ticket: unknown;
let owner: PagePerson;
let session: SessionId;

beforeEach(async () => {
	pushes = [];
	ticket = { status: "ok", id: "r1" };
	expo = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			const sent = JSON.parse(body) as Push[];
			pushes.push(...sent);
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify({ data: sent.map(() => ticket) }));
		});
	});
	await new Promise<void>((done) => expo.listen(0, "127.0.0.1", done));
	process.env.PI_MOBILE_EXPO_ORIGIN = `http://127.0.0.1:${(expo.address() as AddressInfo).port}`;
	process.env.PI_MOBILE_PUSH_DELAY_MS = "50";
	installed = await mkdtemp(join(tmpdir(), "pi-roam-mobile-"));
	for (const part of ["package.json", "plugin"])
		await cp(join(REPOSITORY, part), join(installed, part), { recursive: true });
	t = await testServer({ plugins: [installed, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
	session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(t, { workspace: pi, by: owner, script: ["Hola, **Rama**."] }, context);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const by = { kind: "person", person: owner.person } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name: "Prueba", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
});

afterEach(async () => {
	await t?.close(context);
	await rm(installed, { recursive: true, force: true });
	await new Promise((done) => expo.close(done));
});

/** Signs a phone in as `who` the way the app does: the QR's link, its token posted back. */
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
	return async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; value: T }> => {
		const response = await fetch(`${origin}/x/ram4.mobile/v1/${path}`, {
			method,
			headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		const text = await response.text();
		return { status: response.status, value: (text.startsWith("{") ? JSON.parse(text) : { error: text }) as T };
	};
}

async function eventually<T>(what: string, probe: () => T | undefined | Promise<T | undefined>): Promise<T> {
	for (let i = 0; i < 200; i++) {
		const found = await probe();
		if (found !== undefined) return found;
		await new Promise((done) => setTimeout(done, 50));
	}
	throw new Error(`never: ${what}`);
}

/** Opens a sealed notification as the app does (`app/modules/sealed`). */
function open(sealed: string, pair: ECDH): string {
	const bytes = Buffer.from(sealed, "base64");
	const fresh = bytes.subarray(0, 65);
	const salt = Buffer.concat([fresh, pair.getPublicKey()]);
	const secret = hkdfSync("sha256", pair.computeSecret(fresh), salt, "pi-roam-mobile notification 1", 32);
	const decipher = createDecipheriv("aes-256-gcm", Buffer.from(secret), bytes.subarray(65, 77));
	decipher.setAuthTag(bytes.subarray(-16));
	return Buffer.concat([decipher.update(bytes.subarray(77, -16)), decipher.final()]).toString("utf8");
}

/** Sends `text` and long-polls the transcript as the app does, until the agent answered. */
async function ask(api: Awaited<ReturnType<typeof phone>>, text: string): Promise<Row[]> {
	const sent = await api("POST", `sessions/${session}/send`, { text, requestId: uuidv7() });
	assert.equal(sent.status, 200, JSON.stringify(sent.value));
	const rows: Row[] = [];
	let rev = "";
	let last = 0;
	return eventually("the answer", async () => {
		const { status, value } = await api<Transcript>("GET", `sessions/${session}?rev=${rev}&after=${last}`);
		assert.equal(status, 200, JSON.stringify(value));
		({ rev, last } = value);
		rows.push(...value.rows);
		return !value.live.busy && rows.some((row) => row.kind === "assistant") ? rows : undefined;
	});
}

describe("the app's API", () => {
	it("refuses a request without a sign-in", async () => {
		const response = await fetch(`http://127.0.0.1:${t.port}/x/ram4.mobile/v1/sessions`);
		assert.equal(response.status, 401);
	});

	it("lists, writes, reads each entry once, and marks read", async () => {
		const api = await phone(owner);
		type List = { sessions: { session: string; name: string; status: string; answeredAt: number }[] };
		assert.deepEqual(
			(await api<List>("GET", "sessions")).value.sessions.map(({ session, name }) => ({ session, name })),
			[{ session, name: "Prueba" }],
		);
		const rows = await ask(api, "Hola");
		assert.deepEqual(
			rows.map(({ kind, text }) => ({ kind, text })),
			[
				{ kind: "person", text: "Hola" },
				{ kind: "assistant", text: "Hola, **Rama**." },
			],
		);
		const listed = await eventually("the answer in the list", async () =>
			(await api<List>("GET", "sessions")).value.sessions.find(({ answeredAt }) => answeredAt > 0),
		);
		for (let twice = 0; twice < 2; twice++)
			assert.equal((await api("POST", `sessions/${session}/read`, { at: listed.answeredAt })).status, 200);
		assert.equal((await api("POST", `sessions/${session}/read`, { at: 1 })).status, 200, "an older mark is done");
	});

	it("makes a session where the person may", async () => {
		const api = await phone(owner);
		const { value } = await api<{ places: { workspace: string; name: string }[] }>("GET", "places");
		const place = value.places.find(({ name }) => name === "Global");
		assert.ok(place, JSON.stringify(value));
		const made = await api<{ session: string }>("POST", "sessions", { workspace: place.workspace, name: "Nueva" });
		assert.equal(made.status, 200, JSON.stringify(made.value));
		assert.equal((await api("GET", `sessions/${made.value.session}`)).status, 200);
	});

	it("shows a person without a role nothing", async () => {
		const ann = await person(t, { name: "Ann" }, context);
		const api = await phone(ann);
		assert.deepEqual((await api<{ sessions: unknown[] }>("GET", "sessions")).value.sessions, []);
		assert.equal((await api("GET", `sessions/${session}`)).status, 403);
		assert.equal((await api("POST", `sessions/${session}/send`, { text: "x", requestId: "1" })).status, 403);
	});
});

describe("notifications", () => {
	it("tell the phones of those who may read the session, without its name or its text", async () => {
		const api = await phone(owner);
		assert.equal((await api("PUT", "device", DEVICE)).status, 200);
		const ann = await phone(await person(t, { name: "Ann" }, context));
		assert.equal((await ann("PUT", "device", { ...DEVICE, token: "ExponentPushToken[ann]" })).status, 200);
		await ask(api, "Hola");
		const push = await eventually("a notification", () => pushes[0]);
		assert.equal(push.to, TOKEN);
		assert.deepEqual([push.title, push.body], ["Pi", "Un agente respondió"]);
		// All that leaves the Pi: nothing of the session but its id.
		assert.deepEqual(push.data, { session });
		assert.doesNotMatch(JSON.stringify(push), /Prueba|Hola|Rama/);
		// Twelve hours, less what went by since the answer.
		const { ttl } = push as unknown as { ttl: number };
		assert.ok(ttl <= 43_200 && ttl > 43_190, String(ttl));
		assert.equal(push.data.session, session);
		await new Promise((done) => setTimeout(done, 500));
		assert.equal(pushes.length, 1);
	});

	it("say which session and what it asks, for that phone alone", async () => {
		const api = await phone(owner);
		const pair = createECDH("prime256v1");
		const key = pair.generateKeys("base64");
		assert.equal((await api("PUT", "device", { ...DEVICE, preview: true, key: "AAAA" })).status, 400);
		assert.equal((await api("PUT", "device", { ...DEVICE, preview: true, key })).status, 200);
		await ask(api, "Hola");
		const push = await eventually("a notification", () => pushes[0]);
		// What Expo and Google get: whom it is for, and nothing they can read.
		assert.deepEqual(Object.keys(push).sort(), ["data", "priority", "to", "ttl"]);
		assert.deepEqual(Object.keys(push.data), ["sealed"]);
		assert.doesNotMatch(JSON.stringify(push), /Prueba|Hola|Rama/);
		assert.ok(!JSON.stringify(push).includes(session));
		const { group, ...shown } = JSON.parse(open(push.data.sealed!, pair)) as Record<string, string>;
		assert.equal(group?.length, 22);
		assert.deepEqual(shown, { title: "Prueba", state: "Terminó", text: "Hola, Rama.", session });
		const other = createECDH("prime256v1");
		other.generateKeys();
		assert.throws(() => open(push.data.sealed!, other));
	});

	it("say nothing of it to a phone that can't open it", async () => {
		const api = await phone(owner);
		await api("PUT", "device", { ...DEVICE, preview: true });
		await ask(api, "Hola");
		assert.equal((await eventually("a notification", () => pushes[0])).title, "Pi");
	});

	it("name the project the session is in", async () => {
		const folder = ids.folder(await realpath(await mkdtemp(join(tmpdir(), "pi-roam-mobile-project-"))));
		session = await t.host.root(async (ctx) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const by = { kind: "person", person: owner.person } as const;
			const { workspace } = await makeWorkspace(
				things,
				Project,
				{ workspace: pi, name: "Tienda", input: { folder }, by },
				ctx,
			);
			const provider = await testModelProvider(
				t,
				{ workspace, by: owner, script: ["Encontré el error.\n\n¿Lo publico?"] },
				context,
			);
			const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } as const };
			const made = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace, name: "Arreglar el login", input, by },
				ctx,
			);
			return sessionOf(made.workspace);
		}, context);
		const api = await phone(owner);
		const pair = createECDH("prime256v1");
		await api("PUT", "device", { ...DEVICE, preview: true, key: pair.generateKeys("base64") });
		await ask(api, "Hola");
		const push = await eventually("a notification", () => pushes[0]);
		const shown = JSON.parse(open(push.data.sealed!, pair)) as Record<string, string>;
		assert.equal(shown.title, "Tienda › Arreglar el login");
		assert.equal(shown.state, "Necesita tu respuesta");
		assert.equal(shown.text, "💬 ¿Lo publico?\nEncontré el error.");
		await rm(folder, { recursive: true, force: true });
	});

	it("stay quiet while the person uses Pi on a computer", async () => {
		const api = await phone(owner);
		await api("PUT", "device", DEVICE);
		await (await t.client(owner, context)).root(async (ctx) => {
			await (await ctx.get(Activity, {})).active(ctx);
		}, context);
		await ask(api, "Hola");
		await new Promise((done) => setTimeout(done, 700));
		assert.deepEqual(pushes, []);
	});

	it("end with the phone's sign-in", async () => {
		const lost = await phone(owner);
		await lost("PUT", "device", DEVICE);
		await (await t.client(owner, context)).root(async (ctx) => {
			const mine = await ctx.get(MySignIns, {});
			const { rows } = await until(mine.list, (list) => list.rows.length > 0, ctx);
			for (const { signIn } of rows) await mine.revoke({ signIn }, ctx);
		}, context);
		assert.equal((await lost("GET", "sessions")).status, 401);
		await ask(await phone(owner), "Hola");
		await new Promise((done) => setTimeout(done, 700));
		assert.deepEqual(pushes, []);
	});

	it("forget a phone Expo says is gone", async () => {
		const api = await phone(owner);
		await api("PUT", "device", DEVICE);
		assert.equal((await api("POST", "device/test")).status, 200);
		assert.equal(pushes.length, 1);
		ticket = { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } };
		await api("POST", "device/test");
		assert.equal((await api("POST", "device/test")).status, 409);
	});
});
