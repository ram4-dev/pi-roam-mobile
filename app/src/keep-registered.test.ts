import assert from "node:assert/strict";
import { it } from "node:test";
import { keepRegistered } from "./keep-registered.ts";

const turn = () => new Promise((done) => setImmediate(done));

it("tries each time the app comes to the front, until it worked", async () => {
  const answers: (string | Error | undefined)[] = ["bloqueadas", new Error("sin red"), undefined];
  let asked = 0;
  const registering = keepRegistered(async () => {
    const answer = answers[asked++];
    if (answer instanceof Error) throw answer;
    return answer;
  });
  assert.equal(asked, 0);
  registering.front();
  registering.front();
  assert.equal(asked, 1, "one at a time");
  for (let i = 0; i < 4; i++) {
    await turn();
    registering.front();
  }
  assert.equal(asked, 3);
});

it("stops with its account", async () => {
  let asked = 0;
  const registering = keepRegistered(async () => {
    asked++;
    return "no";
  });
  registering.front();
  registering.stop();
  await turn();
  registering.front();
  assert.equal(asked, 1);
});
