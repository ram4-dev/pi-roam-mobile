// The app's own Seal.kt, compiled for the JVM with stand-ins for the two Android classes it uses, against the plugin's
// own seal.ts. Needs `kotlinc` and `java` in the PATH.
import assert from "node:assert/strict";
import { type ChildProcessWithoutNullStreams, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isPublicKey, seal } from "../../../../plugin/seal.ts";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const TEXT = JSON.stringify({ title: "Pi · sesión", text: "¿Seguimos? 👋\n日本語", state: "Terminó" });

let built: string;
let phone: ChildProcessWithoutNullStreams;
let answers: AsyncIterator<string>;

before(() => {
	built = mkdtempSync(join(tmpdir(), "pi-roam-seal-"));
	const jar = join(built, "seal.jar");
	const sources = ["../android/src/main/java/dev/ram4/piroam/sealed/Seal.kt", "stubs", "Main.kt"].map(here);
	execFileSync("kotlinc", [...sources, "-include-runtime", "-d", jar], { stdio: "inherit" });
	phone = spawn("java", ["-cp", jar, "dev.ram4.piroam.sealed.MainKt"]);
	phone.stderr.pipe(process.stderr);
	answers = createInterface(phone.stdout)[Symbol.asyncIterator]();
});

after(() => {
	phone?.kill();
	rmSync(built, { recursive: true, force: true });
});

async function ask(line: string): Promise<string> {
	phone.stdin.write(`${line}\n`);
	const answer = await answers.next();
	assert.ok(!answer.done, "the phone's process ended");
	return answer.value;
}

async function newPhone(): Promise<string> {
	const key = await ask("new");
	assert.ok(isPublicKey(key), `not a public key: ${key}`);
	return key;
}

async function assertOpens(sealed: string, text: string) {
	const answer = await ask(`open ${sealed}`);
	assert.match(answer, /^ok /);
	assert.equal(Buffer.from(answer.slice(3), "base64").toString("utf8"), text);
}

async function assertRejects(sealed: Buffer, what: string) {
	assert.match(await ask(`open ${sealed.toString("base64")}`), /^error /, what);
}

test("Seal.kt opens what seal.ts sealed", async () => {
	const key = await newPhone();
	for (const text of [TEXT, "a", "ñ".repeat(2000)]) await assertOpens(seal(text, key), text);
});

test("also with keys whose coordinates start with zero, which BigInteger shortens", async () => {
	let x = false;
	let y = false;
	// One key in 256 for each coordinate: that 10000 have none is all but impossible.
	for (let tried = 0; !(x && y); tried++) {
		assert.ok(tried < 10_000, "no such key came up");
		const key = await newPhone();
		const point = Buffer.from(key, "base64");
		if (point[1] !== 0 && point[33] !== 0) continue;
		x ||= point[1] === 0;
		y ||= point[33] === 0;
		await assertOpens(seal(TEXT, key), TEXT);
	}
});

test("Seal.kt rejects a message with any byte altered", async () => {
	const sealed = Buffer.from(seal(TEXT, await newPhone()), "base64");
	for (let at = 0; at < sealed.length; at++) {
		const altered = Buffer.from(sealed);
		altered.writeUInt8(altered.readUInt8(at) ^ 1, at);
		await assertRejects(altered, `byte ${at} altered`);
	}
	await assertOpens(sealed.toString("base64"), TEXT);
});

test("Seal.kt rejects a message cut short, made longer or sealed for another phone", async () => {
	const other = await newPhone();
	const key = await newPhone();
	const sealed = Buffer.from(seal(TEXT, key), "base64");
	for (const length of [0, 1, 65, 77, 93, sealed.length - 1]) {
		await assertRejects(sealed.subarray(0, length), `cut to ${length} bytes`);
	}
	await assertRejects(Buffer.concat([sealed, Buffer.from([0])]), "a byte more");
	await assertRejects(Buffer.from(seal(TEXT, other), "base64"), "sealed for another phone");
	await assertOpens(sealed.toString("base64"), TEXT);
});
