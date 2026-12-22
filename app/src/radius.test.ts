import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { ApiError } from "./errors.ts";
import { type DeviceCode, originOf, RadiusSession, startSignIn, waitForApproval } from "./radius.ts";

type Answer = { status?: number; body: unknown };
let asked: { url: string; body: string; authorization: string | null }[] = [];
const real = globalThis.fetch;
function answers(...list: Answer[]) {
  asked = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    asked.push({ url, body: String(init.body ?? ""), authorization: new Headers(init.headers).get("authorization") });
    const { status = 200, body } = list.length > 1 ? list.shift()! : list[0]!;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = real;
});

const CODE: DeviceCode = { device: "d", code: "AB", uri: "https://radius.earendil.com/pair", intervalMs: 1, expiresAt: Date.now() + 60_000 };
const now = async () => {};
const TOKENS = { access_token: "a2", refresh_token: "r2", expires_in: 3600 };

it("sends the person to Radius alone", async () => {
  answers({ body: { device_code: "d", user_code: "AB", verification_uri: "https://radius.earendil.com/pair", expires_in: 600, interval: 5 } });
  assert.equal((await startSignIn()).uri, "https://radius.earendil.com/pair");
  for (const uri of ["https://radius.earendil.com.evil.com/", "http://radius.earendil.com/", "javascript:1"]) {
    answers({ body: { device_code: "d", user_code: "AB", verification_uri: uri } });
    await assert.rejects(startSignIn(), ApiError, uri);
  }
});

it("waits for the approval, and says when it was refused", async () => {
  answers({ status: 400, body: { error: "authorization_pending" } }, { status: 502, body: {} }, { body: TOKENS });
  const { access, refresh } = await waitForApproval(CODE, new AbortController().signal, now);
  assert.deepEqual([access, refresh, asked.length], ["a2", "r2", 3]);
  answers({ status: 400, body: { error: "access_denied" } });
  await assert.rejects(waitForApproval(CODE, new AbortController().signal, now), { status: 403 });
});

it("renews an ended credential once for calls at the same time, and keeps it", async () => {
  answers({ body: TOKENS }, { body: { servers: [] } });
  const kept: string[] = [];
  const session = new RadiusSession({ access: "a1", refresh: "r1", expires: 0 }, async ({ refresh }) => void kept.push(refresh));
  await Promise.all([session.pis(), session.pis()]);
  assert.deepEqual(kept, ["r2"]);
  assert.equal(asked.filter(({ url }) => url.endsWith("/token")).length, 1);
  assert.deepEqual(asked.slice(1).map(({ authorization }) => authorization), ["Bearer a2", "Bearer a2"]);
});

it("ends with a refused renewal, not with a lost connection", async () => {
  const session = () => new RadiusSession({ access: "a", refresh: "r", expires: 0 }, async () => {});
  answers({ status: 400, body: { error: "invalid_grant" } });
  await assert.rejects(session().pis(), { status: 401 });
  answers({ status: 503, body: {} });
  await assert.rejects(session().pis(), { status: 0 });
});

it("lists the Pis online first and opens only https", async () => {
  const session = new RadiusSession({ access: "a", refresh: "r", expires: Date.now() + 1e6 }, async () => {});
  const organization = { id: "org" };
  answers({ body: { servers: [{ serverId: "1", organization, name: "vieja", status: "offline" }, { serverId: "2", organization, status: "online" }, {}] } });
  assert.deepEqual((await session.pis()).map(({ server }) => server), ["2", "1"]);
  answers({ body: { url: "javascript:alert(1)" } });
  await assert.rejects(session.open({ server: "2", organization: "org" }, "/"), ApiError);
  assert.equal(originOf("https://a.rdtun.com/__grant?x=1"), "https://a.rdtun.com");
  assert.equal(originOf("https://a.com@evil.com/"), undefined);
});
