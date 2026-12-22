// `npm run demo`: a throwaway Pi with this plugin and a scripted model, for trying the app without touching your own.
// Prints a one-time link for the app at each Enter; Ctrl+C ends it and removes its data.
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { MySignIns } from "@earendil-works/pi-roam/v1/sign-in";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";

const ANSWER = [
	"Listo, encontré el problema. El **timeout** estaba en segundos y la librería lo espera en milisegundos:",
	"```ts\nconst client = connect({ timeout: 30_000 });\n```",
	"Cambié eso y agregué un test:",
	"- `connect` respeta el timeout\n- reintenta *una* vez si se corta",
	"¿Querés que abra el [PR](https://github.com)?",
].join("\n\n");

const repository = fileURLToPath(new URL("../../", import.meta.url));
const installed = await mkdtemp(join(tmpdir(), "pi-roam-mobile-demo-"));
for (const part of ["package.json", "plugin"])
	await cp(join(repository, part), join(installed, part), { recursive: true });
const t = await testServer({ plugins: [installed, TEST_MODEL_PROVIDER] }, context);
const owner = await machineOwner(t, context);
const by = { kind: "person", person: owner.person } as const;

await t.host.root(async (ctx) => {
	const things = await ctx.get(Things, {});
	const pi = await things.pi({}, ctx);
	const script = [callAnswer("codemode", { code: "return 1" }), ANSWER];
	const provider = await testModelProvider(t, { workspace: pi, by: owner, script }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	for (const name of ["Revisar el PR de pagos", "Actualizar dependencias", "Arreglar el timeout del cliente"])
		await makeWorkspace(things, SessionWorkspace, { workspace: pi, name, input: { model }, by }, ctx);
}, context);

async function link(): Promise<string> {
	return (await t.client(owner, context)).root(async (ctx) => {
		const mine = await ctx.get(MySignIns, {});
		return (await mine.linkDevice({ origin: `http://127.0.0.1:${t.port}` }, ctx)).url;
	}, context);
}

console.log(`adb reverse tcp:${t.port} tcp:${t.port}\n${await link()}`);
createInterface({ input: process.stdin }).on("line", async () => console.log(await link()));
process.once("SIGINT", async () => {
	await t.close(context);
	await rm(installed, { recursive: true, force: true });
	process.exit(0);
});
