import assert from "node:assert/strict";
import { it } from "node:test";
import { isDark, openScript, readMessage, shownAt, startScript, staysIn } from "./page.ts";

it("reads the page's messages and nothing else", () => {
  assert.deepEqual(readMessage('{"type":"path","path":"/w/a/b"}'), { type: "path", path: "/w/a/b", start: false });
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
    new Function(startScript("https://pi.example", undefined));
    new Function(openScript(value));
  }
  assert.equal(isDark("rgb(27, 27, 27)"), true);
  assert.equal(isDark("rgb(250, 250, 248)"), false);
});

it("signs in through Radius once and goes where it was going", () => {
  const visit = (path: string, search: string, local: Map<string, string>, session: Map<string, string>) => {
    let to: string | undefined;
    const storage = (map: Map<string, string>) => ({
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    });
    const location = { origin: "https://pi.example", pathname: path, search, replace: (url: string) => void (to = url) };
    try {
      new Function("location", "localStorage", "sessionStorage", "window", startScript("https://pi.example", undefined))(
        location, storage(local), storage(session), { ReactNativeWebView: { postMessage: () => {} } },
      );
    } catch {
      // Past the sign-in the script needs a browser.
      return to ?? "stays";
    }
    return to ?? "stays";
  };
  const local = new Map<string, string>();
  const session = new Map<string, string>();
  assert.equal(visit("/", "?app=pi.coding.app", local, session), "/_pi-roam/sign-in/radius/");
  assert.equal(visit("/_pi-roam/sign-in/radius/", "", local, session), "stays");
  local.set("pi.sign-in", "t");
  assert.equal(visit("/", "", local, session), "/?app=pi.coding.app");
  assert.equal(visit("/", "?app=pi.coding.app", local, session), "stays");
});

it("loads a page again, once, that was under way before it was signed in", () => {
  const visit = (head: object | null, local: Map<string, string>) => {
    let reloads = 0;
    try {
      new Function("location", "localStorage", "document", "window", startScript("https://pi.example", "t"))(
        { origin: "https://pi.example", pathname: "/", reload: () => void reloads++ },
        { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value) },
        { head },
        { ReactNativeWebView: { postMessage: () => {} } },
      );
    } catch {
      // Past the sign-in the script needs a browser.
    }
    return reloads;
  };
  assert.equal(visit(null, new Map()), 0);
  const late = new Map<string, string>();
  assert.equal(visit({}, late), 1);
  assert.equal(visit({}, late), 0);
});
