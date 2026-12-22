import assert from "node:assert/strict";
import { it } from "node:test";
import { saysOf, titleOf } from "../message.ts";

it("names a session by what holds it", () => {
	const captain = { kind: "captain", name: "Principal" } as const;
	assert.equal(titleOf("Principal", { ...captain, own: true }), "Captain Principal");
	assert.equal(titleOf("Panel de PRs", { ...captain, own: false }), "Principal › Panel de PRs");
	assert.equal(titleOf("Arreglar el login", { kind: "project", name: "Tienda" }), "Tienda › Arreglar el login");
	const long = "Hace un cliente nativo de ios / Android con notificaciones push para pi roam";
	assert.equal(titleOf(long, { kind: "none" }), "Hace un cliente nativo de ios / Android con notificaciones…");
});

it("says why a run failed", () => {
	assert.deepEqual(saysOf({ kind: "failure", reason: "model_error" }), {
		state: "Falló",
		text: "⚠️ El modelo devolvió un error.",
	});
	assert.equal(saysOf({ kind: "failure", reason: undefined }).text, "⚠️ Se detuvo por un error.");
});
