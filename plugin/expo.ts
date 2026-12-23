// Expo's push service, which reaches Apple's and Google's: messages out, dead tokens back.

export type PushMessage = {
	readonly to: string;
	/** Left out, with the body, where the app shows what `data` seals. */
	readonly title?: string;
	readonly body?: string;
	readonly data: Readonly<Record<string, string>>;
	readonly sound?: "default";
	readonly channelId?: string;
	readonly priority: "high";
	/** How long Google and Apple keep it for a phone that is off, in seconds; they would for weeks. */
	readonly ttl: number;
	/** Android replaces a session's older notification by this tag; iOS groups by `threadId`. */
	readonly tag?: string;
	readonly threadId?: string;
};

/** What a send came to. */
export type Sent = {
	/** The tokens to forget. */
	readonly gone: readonly string[];
	/** The receipts to read later: receipt id to token. */
	readonly receipts: ReadonlyMap<string, string>;
	/** Refusals that sending again would not change. */
	readonly errors: readonly string[];
	/** The messages worth sending again. `unsure`: Expo may have taken it all the same. */
	readonly failed: ReadonlyMap<PushMessage, { readonly unsure: boolean; readonly error: string }>;
	/** How many Expo took. */
	readonly taken: number;
	/** Whether Expo itself failed, not one phone's message; and how long it asked to wait, 0 when it did not say. */
	readonly down: { readonly waitMs: number } | undefined;
};

type Ticket = {
	readonly status: "ok" | "error";
	readonly id?: string;
	readonly message?: string;
	readonly details?: { readonly error?: string };
};

/** Expo takes 100 messages a request. */
const BATCH = 100;

/** Another origin is a test's stand-in for Expo. */
const origin = () => process.env.PI_MOBILE_EXPO_ORIGIN ?? "https://exp.host";

export const isExpoToken = (token: string): boolean => /^Expo(nent)?PushToken\[[^\]\s]{1,200}\]$/.test(token);

/** What Expo says, without the phones' tokens it may quote: these words end up in logs. */
export const redact = (said: string): string =>
	said.replace(/Expo(?:nent)?PushToken(?:\[[^\]]*\]?|[^\s"',;]*)/gi, "[a phone's token]");

/** What Expo says of one message or receipt, whatever it is made of. */
const saidIn = (ticket: Partial<Ticket>): string =>
	redact(String(ticket.message ?? ticket.details?.error ?? "unknown error")).slice(0, 300);

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

/** A request that got no answer to use. `again`: whether to send it again, `unsure` when Expo may have taken it. */
class ExpoFailure extends Error {
	readonly again: "no" | "yes" | "unsure";
	readonly waitMs: number;
	constructor(message: string, again: ExpoFailure["again"], waitMs = 0) {
		super(redact(message));
		this.again = again;
		this.waitMs = waitMs;
	}
}

/** The ways a connection fails before anything is sent. */
const NOT_SENT = new Set([
	"EAI_AGAIN",
	"ECONNREFUSED",
	"EHOSTUNREACH",
	"ENETDOWN",
	"ENETUNREACH",
	"ENOTFOUND",
	"ETIMEDOUT",
	"UND_ERR_CONNECT_TIMEOUT",
]);

/** The most a `Retry-After` is heeded: it holds every notification, new ones too, and those live 12 hours. */
export const RETRY_AFTER_MAX_MS = 60 * 60_000;

/** How long a `Retry-After` header asks to wait: seconds, or a date; an hour at most. */
export function retryAfterMs(header: string | null, now: number): number {
	if (header === null) return 0;
	const ms = /^\s*\d+\s*$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
	return Number.isNaN(ms) ? 0 : Math.min(Math.max(0, ms), RETRY_AFTER_MAX_MS);
}

const isTransient = (status: number) => status === 408 || status === 425 || status === 429 || status >= 500;

/** What Expo answers to `body` as its `data`; any other outcome is an `ExpoFailure`. */
async function post(path: string, body: unknown, stopping?: AbortSignal): Promise<object> {
	const access = process.env.EXPO_ACCESS_TOKEN;
	try {
		const response = await fetch(`${origin()}/--/api/v2/push/${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json",
				...(access === undefined ? {} : { authorization: `Bearer ${access}` }),
			},
			body: JSON.stringify(body),
			signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(stopping === undefined ? [] : [stopping])]),
		});
		if (!response.ok) {
			// Without its tokens before it is cut: half a token would not look like one.
			const said = redact(await response.text().catch(() => "")).slice(0, 300);
			throw new ExpoFailure(
				`Expo answered ${response.status}: ${said}`,
				isTransient(response.status) ? "yes" : "no",
				retryAfterMs(response.headers.get("retry-after"), Date.now()),
			);
		}
		const answer: unknown = await response.json();
		if (!isObject(answer) || !("data" in answer) || !isObject(answer.data))
			throw new ExpoFailure("Expo answered without data", "unsure");
		return answer.data;
	} catch (error) {
		if (error instanceof ExpoFailure) throw error;
		const { message, cause } = error as Error & { readonly cause?: { readonly code?: unknown } };
		const code = typeof cause?.code === "string" ? cause.code : undefined;
		throw new ExpoFailure(
			`Expo was not reached: ${code ?? message}`,
			code !== undefined && NOT_SENT.has(code) ? "yes" : "unsure",
		);
	}
}

/**
 * Sends `messages`, each batch on its own: one that fails neither stops the others nor sends them again. Once
 * `stopping`, sends no more.
 */
export async function sendPushes(messages: readonly PushMessage[], stopping?: AbortSignal): Promise<Sent> {
	const gone: string[] = [];
	const errors: string[] = [];
	const receipts = new Map<string, string>();
	const failed = new Map<PushMessage, { unsure: boolean; error: string }>();
	let taken = 0;
	let down: { waitMs: number } | undefined;
	for (let at = 0; at < messages.length && stopping?.aborted !== true; at += BATCH) {
		const batch = messages.slice(at, at + BATCH);
		let tickets: readonly unknown[];
		try {
			const data = await post("send", batch, stopping);
			if (!Array.isArray(data)) throw new ExpoFailure("Expo answered no tickets", "unsure");
			tickets = data;
		} catch (error) {
			const { message, again, waitMs } =
				error instanceof ExpoFailure ? error : new ExpoFailure(String(error), "unsure");
			if (again === "no") errors.push(message);
			else {
				down = { waitMs: Math.max(down?.waitMs ?? 0, waitMs) };
				for (const each of batch) failed.set(each, { unsure: again === "unsure", error: message });
			}
			continue;
		}
		let answered = 0;
		for (const [i, message] of batch.entries()) {
			const ticket = isObject(tickets[i]) ? (tickets[i] as Partial<Ticket>) : {};
			const error = ticket.details?.error;
			if (ticket.status === "ok") {
				taken++;
				if (typeof ticket.id === "string") receipts.set(ticket.id, message.to);
			} else if (ticket.status !== "error") {
				failed.set(message, { unsure: true, error: "Expo answered no ticket" });
				continue;
			} else if (error === "DeviceNotRegistered") gone.push(message.to);
			else if (error === "MessageRateExceeded") failed.set(message, { unsure: false, error: saidIn(ticket) });
			else errors.push(saidIn(ticket));
			answered++;
		}
		if (answered === 0) down ??= { waitMs: 0 };
	}
	return { gone, receipts, errors, failed, taken, down };
}

/** Reads what Apple and Google said about `receipts`; Expo has them some minutes after the send. */
export async function readReceipts(receipts: ReadonlyMap<string, string>): Promise<Pick<Sent, "gone" | "errors">> {
	const gone: string[] = [];
	const errors: string[] = [];
	for (const [id, found] of Object.entries(await post("getReceipts", { ids: [...receipts.keys()] }))) {
		const receipt = isObject(found) ? (found as Partial<Ticket>) : {};
		if (receipt.status === "ok") continue;
		const token = receipts.get(id);
		if (receipt.details?.error === "DeviceNotRegistered" && token !== undefined) gone.push(token);
		else errors.push(saidIn(receipt));
	}
	return { gone, errors };
}
