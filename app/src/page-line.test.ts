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
