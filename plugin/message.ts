// A notification for one phone: what happened, where, and what it says or asks, sealed so only that phone reads it. A
// phone without a key, or that asks for no details, hears only that something happened.
import { createHash } from "node:crypto";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import type { KnownDevice } from "./devices.ts";
import { clip, type Digest } from "./digest.ts";
import type { PushMessage } from "./expo.ts";
import { seal } from "./seal.ts";

/** Where a session is, as its person sees it. */
export type Place =
	| { readonly kind: "none" }
	| { readonly kind: "project"; readonly name: string }
	/** `own`: the captain's own session, not one of its crew's. */
	| { readonly kind: "captain"; readonly name: string; readonly own: boolean };

export type Happened =
	| { readonly kind: "answer"; readonly digest: Digest }
	| { readonly kind: "failure"; readonly reason: string | undefined };

/** The Android channel the app makes. */
export const CHANNEL = "sessions";
/** How long a notification waits for a phone that is off: half a day, then it is dropped wherever it waits. */
export const TTL_S = 12 * 60 * 60;

/** Why a run ended without an answer, by Pi's code for it. */
const REASONS: Readonly<Record<string, string>> = {
	model_error: "El modelo devolvió un error.",
	no_model: "No tiene un modelo disponible.",
	faulted: "Tuvo un error interno.",
	orphaned: "Se cortó y no pudo seguir.",
	interrupted: "Se interrumpió varias veces.",
	restart_limit: "Se interrumpió varias veces.",
	turn_limit: "Llegó al límite de pasos.",
};

/** What a push of now carries whatever it says. */
const pushTo = (device: Pick<KnownDevice, "token">, at: number) =>
	({
		to: device.token,
		priority: "high",
		// What is left of its half day: some of it may have gone before this send.
		ttl: Math.max(0, Math.min(TTL_S, Math.floor(TTL_S - (Date.now() - at) / 1000))),
	}) as const;

/** Groups notifications on `device`, and tells no one else what they share. */
const groupOf = (device: Pick<KnownDevice, "token">, shared: string) =>
	createHash("sha256").update(`${device.token} ${shared}`).digest("base64url").slice(0, 22);

/** A notification anyone on its way may read. */
const open = (body: string, group: string) =>
	({ title: "Pi", body, sound: "default", channelId: CHANNEL, tag: group, threadId: group }) as const;

/** The session as a title: the captain alone for its own; what holds it, then its name, for another. */
export function titleOf(session: string, place: Place): string {
	switch (place.kind) {
		case "none":
			return clip(session, 60);
		case "captain":
			if (place.own) return clip(`Captain ${place.name}`, 60);
			return `${clip(place.name, 24)} › ${clip(session, 40)}`;
		case "project":
			return `${clip(place.name, 24)} › ${clip(session, 40)}`;
	}
}

/** What happened, in the line above the title, and what it says. */
export function saysOf(happened: Happened): { readonly state: string; readonly text: string } {
	if (happened.kind === "failure")
		return { state: "Falló", text: `⚠️ ${REASONS[happened.reason ?? ""] ?? "Se detuvo por un error."}` };
	const { needs, text } = happened.digest;
	if (needs) return { state: "Necesita tu respuesta", text: `💬 ${text}` };
	return { state: "Terminó", text: text === "" ? "Terminó sin decir nada más." : text };
}

export function messageOf(
	news: {
		readonly session: SessionId;
		readonly name: string;
		readonly place: Place;
		readonly happened: Happened;
		readonly at: number;
	},
	device: KnownDevice,
): PushMessage {
	const group = groupOf(device, news.session);
	if (!device.preview || device.key === null) {
		const body = news.happened.kind === "answer" ? "Un agente respondió" : "Un agente se detuvo por un error";
		return { ...pushTo(device, news.at), ...open(body, group), data: { session: news.session } };
	}
	const { state, text } = saysOf(news.happened);
	const shown = { title: titleOf(news.name, news.place), state, text, session: news.session, group };
	// No words of its own: the app shows what it opens, and Android nothing before.
	return { ...pushTo(device, news.at), data: { sealed: seal(JSON.stringify(shown), device.key) } };
}

/** One notification in place of many that waited: it names no session and no number, so it needs no seal. */
export const severalOf = (device: Pick<KnownDevice, "token">, at: number): PushMessage => ({
	...pushTo(device, at),
	...open("Hubo novedades en varias sesiones", groupOf(device, "")),
	data: {},
});
