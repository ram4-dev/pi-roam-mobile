import assert from "node:assert/strict";
import { it } from "node:test";
import { PageLine } from "./page-line.ts";

it("asks once the page is there, and again of the next page", async () => {
  const line = new PageLine();
  const first: string[] = [];
  const second: string[] = [];
  const asked = line.ask("PUT", "/x", { a: "</script>" });
  line.ready((script) => first.push(script));
  line.gone();
  line.ready((script) => second.push(script));
  assert.equal(first.length, 1);
  assert.deepEqual(second, first);
  new Function(first[0]!);
  const id = /id: "([^"]+)"/.exec(first[0]!)![1]!;
  line.answered({ id: "other", status: 500, text: "" });
  line.answered({ id, status: 200, text: '{"ok":1}' });
  line.answered({ id, status: 500, text: "" });
  assert.deepEqual(await asked, { status: 200, value: { ok: 1 } });
});

it("takes the page loading again as a sign-out's answer", async () => {
  const { startScript } = await import("./page.ts");
  const line = new PageLine();
  let script = "";
  line.ready((text) => (script = text));
  const left = line.ask("POST", "/_pi-roam/sign-out", undefined, true);
  new Function(script);
  const id = /id: "([^"]+)"/.exec(script)![1]!;
  const session = new Map([["piroam-left", id]]);
  const local = new Map([["pi.sign-in", "t"]]);
  const storage = (map: Map<string, string>) => ({
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string) => void map.delete(key),
  });
  new Function("location", "localStorage", "sessionStorage", "window", startScript("https://pi.example", undefined))(
    { origin: "https://pi.example", pathname: "/", search: "" },
    storage(local),
    storage(session),
    { ReactNativeWebView: { postMessage: (text: string) => line.answered(JSON.parse(text)) } },
  );
  assert.equal((await left).status, 200);
  assert.deepEqual([local.size, session.size], [0, 0]);
});
