import assert from "node:assert/strict";
import { it } from "node:test";
import { LinkError, parseLink } from "./link.ts";

it("reads a device link", () => {
  assert.deepEqual(parseLink(" https://Mac.tail1.ts.net/_pi-roam/sign-in/link/#p-1.s3cret\n"), {
    origin: "https://mac.tail1.ts.net",
    path: "/_pi-roam/sign-in/link/",
    secret: "p-1.s3cret",
  });
  assert.equal(parseLink("http://localhost:4000/_pi-roam/sign-in/link/#a.b").origin, "http://localhost:4000");
});

it("refuses other links, plain http and a host behind credentials", () => {
  for (const link of [
    "hola",
    "https://pi.example/_pi-roam/invite/#a.b",
    "http://pi.example/_pi-roam/sign-in/link/#a.b",
    "http://localhost@evil.example/_pi-roam/sign-in/link/#a.b",
    "https://pi.example/_pi-roam/sign-in/link/",
  ])
    assert.throws(() => parseLink(link), LinkError, link);
});
