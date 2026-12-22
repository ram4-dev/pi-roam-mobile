// A conversation as the app draws it: small, typed rows made from Durable's entries, without tool outputs or images'
// bytes (the app opens Pi's page for those).
import { type InputAuthor, inputAuthor, saidParts } from "@earendil-works/pi-roam/v1/harness";
import type { ConversationView, EntryRecord, LiveState } from "@earendil-works/pi-roam/v1/web";

export type Row = {
	readonly id: number;
	readonly kind: "person" | "agent" | "other" | "assistant" | "notice";
	readonly text: string;
	/** Who sent an input; absent for the agent's own rows. */
	readonly author?: string;
	readonly at?: number;
	/** The tools an assistant's step called, by name. */
	readonly tools?: string[];
	readonly images?: number;
	readonly error?: string;
};

export type Live = {
	readonly busy: boolean;
	/** The answer so far. */
	readonly text: string;
	/** The tools running now, by name. */
	readonly tools: string[];
	/** Why the newest run ended without an answer. */
	readonly failure?: { readonly reason: string; readonly detail?: string };
	readonly queued: { readonly id: number; readonly text: string }[];
};

type Part = {
	readonly type: string;
	readonly text?: string;
	readonly name?: string;
	readonly arguments?: Record<string, unknown>;
};

const partsOf = (content: unknown): readonly Part[] =>
	typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? (content as Part[]) : [];

const words = (parts: readonly Part[]): string =>
	parts
		.flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
		.join("\n\n")
		.trim();

const calls = (parts: readonly Part[]): string[] =>
	parts.flatMap((part) => (part.type === "toolCall" && part.name ? [part.name] : []));

/** What an input said, without the sender block the model reads before it. */
function said(entry: { readonly kind: string; readonly data?: unknown }, content: unknown): string {
	if (inputAuthor(entry) === undefined || !Array.isArray(content)) return words(partsOf(content));
	return words(partsOf(saidParts(content as Parameters<typeof saidParts>[0], entry)));
}

function authored(author: InputAuthor | undefined): Pick<Row, "kind" | "author"> {
	if (author === undefined) return { kind: "person" };
	const name = "name" in author && typeof author.name === "string" ? { author: author.name } : {};
	return { kind: author.kind === "person" ? "person" : author.kind === "agent" ? "agent" : "other", ...name };
}

/** The row of `entry`, or `undefined` for one the app leaves out (tool results, bookkeeping). */
export function rowOf(entry: EntryRecord): Row | undefined {
	const id = Number(entry.id);
	if (entry.kind === "pi.sessions.chat") {
		const chat = entry.data as unknown as { author: { name: string }; said: string; sentAt: number };
		return { id, kind: "person", author: chat.author.name, text: chat.said, at: chat.sentAt };
	}
	const message = entry.model?.[0];
	if (message === undefined) return undefined;
	if (entry.kind === "pi.compaction" || entry.kind === "pi.reset")
		return { id, kind: "notice", text: "Contexto resumido" };
	const at = typeof message.timestamp === "number" ? { at: message.timestamp } : {};
	const parts = partsOf(message.content);
	if (message.role === "assistant") {
		const tools = calls(parts);
		const text = words(parts);
		const error = message.stopReason === "error" ? (message.errorMessage ?? "Error del modelo") : undefined;
		if (text === "" && tools.length === 0 && error === undefined) return undefined;
		return {
			id,
			kind: "assistant",
			text,
			...at,
			...(tools.length === 0 ? {} : { tools }),
			...(error === undefined ? {} : { error }),
		};
	}
	if (message.role !== "user") return undefined;
	const images = parts.filter((part) => part.type === "image").length;
	const text = said(entry, message.content);
	if (text === "" && images === 0) return undefined;
	return { id, ...authored(inputAuthor(entry)), text, ...at, ...(images === 0 ? {} : { images }) };
}

export const rowsOf = (entries: readonly EntryRecord[]): Row[] =>
	entries.flatMap((entry) => {
		const row = rowOf(entry);
		return row === undefined ? [] : [row];
	});

type Queued = {
	readonly id: number;
	readonly mode: string;
	readonly content?: unknown;
	readonly entry?: { readonly kind: string; readonly data?: unknown };
};

export function liveOf(view: ConversationView): Live {
	const live = view.docs["pi.live"] as unknown as LiveState | undefined;
	const inbox = view.docs["pi.inbox"] as unknown as { readonly items?: readonly Queued[] } | undefined;
	const parts = partsOf(live?.generation?.message?.content);
	const running = (live?.tools ?? []) as readonly {
		readonly name?: string;
		readonly call?: { readonly name?: string };
	}[];
	const failure = live?.runFailure;
	return {
		busy: live?.run !== undefined,
		text: words(parts),
		tools: running.flatMap((slot) => slot.name ?? slot.call?.name ?? []),
		...(failure === undefined || failure.reason === "aborted"
			? {}
			: {
					failure: { reason: failure.reason, ...(failure.detail === undefined ? {} : { detail: failure.detail }) },
				}),
		queued: (inbox?.items ?? [])
			.filter((item) => item.mode !== "write")
			.map((item) => ({ id: Number(item.id), text: said(item.entry ?? { kind: "" }, item.content) })),
	};
}
