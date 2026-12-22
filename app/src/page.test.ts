import assert from "node:assert/strict";
import { it } from "node:test";
import { isDark, openScript, readMessage, shownAt, startScript, staysIn } from "./page.ts";

it("reads the page's messages and nothing else", () => {
  assert.deepEqual(readMessage('{"type":"path","path":"/w/a/b"}'), { type: "path", path: "/w/a/b" });
  assert.deepEqual(readMessage('{"type":"canvas","color":"rgb(27, 27, 27)"}'), { type: "canvas", color: "rgb(27, 27, 27)" });
  for (const data of ["", "null", "{}", '{"type":"canvas","color":"url(x)"}', '{"type":"path"}'])
    assert.equal(readMessage(data), undefined, data);
});

it("names the session shown", () => {
  assert.equal(shownAt("/w/root/project/session"), "session");
  assert.equal(shownAt("/"), undefined);
});

it("keeps the page at the Pi", () => {
  const origin = "https://pi.example";
  assert.equal(staysIn(origin, "https://pi.example/w/a"), true);
  assert.equal(staysIn(origin, "https://pi.example.evil.com/"), false);
  assert.equal(staysIn(origin, "https://github.com/"), false);
});

it("writes scripts that parse, whatever the values hold", () => {
  for (const value of ["a", '"); alert(1); ("', "</script>"]) {
    new Function(startScript("https://pi.example", value));
    new Function(openScript(value));
  }
  assert.equal(isDark("rgb(27, 27, 27)"), true);
  assert.equal(isDark("rgb(250, 250, 248)"), false);
});
