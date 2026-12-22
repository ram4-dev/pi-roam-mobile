import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { clip, digestOf } from "../digest.ts";

describe("an answer in a notification", () => {
	it("says its conclusion when it asks nothing", () => {
		assert.deepEqual(
			digestOf("**La copia quedó lista** en `~/backup`. Tardó 3.5 minutos.\n\n## Detalle\n\n- uno\n- dos"),
			{ needs: false, text: "La copia quedó lista en ~/backup." },
		);
	});
	it("goes past a bare opener", () => {
		assert.equal(digestOf("¡Listo! Los tests pasan.").text, "¡Listo! Los tests pasan.");
		assert.equal(
			digestOf("Listo.\n\nCambié el timeout a 30 segundos y agregué un test.").text,
			"Listo. Cambié el timeout a 30 segundos y agregué un test.",
		);
	});
	it("puts first what it asks at its end", () => {
		assert.deepEqual(digestOf("Encontré el problema en `connect`.\n\n¿Querés que abra el [PR](https://x.y)?"), {
			needs: true,
			text: "¿Querés que abra el PR?\nEncontré el problema en connect.",
		});
		assert.deepEqual(digestOf("The build is ready.\n\nLet me know which one to publish."), {
			needs: true,
			text: "Let me know which one to publish.\nThe build is ready.",
		});
	});
	it("takes no heading or question answered on the way for one", () => {
		const text =
			"Es seguro usarlo así.\n\n## ¿Es seguro?\n\n¿Por qué? Porque nadie más tiene la clave.\n\nUno.\n\nDos.\n\nTres.\n\nQuedó publicado.";
		assert.equal(digestOf(text).needs, false);
		assert.equal(digestOf("Todo pasa.\n\n## ¿Qué sigue?\n\nNada más por ahora.").needs, false);
	});
	it("tells what the work waits for from what to do if it fails", () => {
		assert.equal(digestOf("Para seguir necesito que apruebes el permiso de Admin.").needs, true);
		assert.equal(
			digestOf("La app quedó instalada en tu teléfono.\n\nSi algo falla, mandame una captura.").needs,
			false,
		);
		assert.equal(
			digestOf("Ya está publicada, con estas instrucciones:\n\n- una").text,
			"Ya está publicada, con estas instrucciones.",
		);
	});
	it("shows no code, table or address of a link", () => {
		const { text } = digestOf(
			"```ts\nconst a = 1; // ¿esto?\n```\n\n| a | b |\n| - | - |\n| ¿1? | 2 |\n\nEl reporte está en [este documento](https://ejemplo.com/a?b=c).",
		);
		assert.equal(text, "El reporte está en este documento.");
	});
	it("stays short, whatever the answer", () => {
		for (const answer of ["palabra ".repeat(500), "a".repeat(5000), "", "```\nsin cerrar", `${"¿".repeat(900)}?`])
			assert.ok(digestOf(answer).text.length <= 280, answer.slice(0, 20));
		assert.equal(clip("uno dos tres cuatro", 14), "uno dos tres…");
	});
});
