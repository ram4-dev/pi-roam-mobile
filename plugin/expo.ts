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

/** A request that got no answer to use. `again`: whether to send it again, `unsure` when Expo may have taken it. */
class ExpoFailure extends Error {
	readonly again: "no" | "yes" | "unsure";
	readonly waitMs: number;
	constructor(message: string, again: ExpoFailure["again"], waitMs = 0) {
		super(message);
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

/** How long a `Retry-After` header asks to wait: seconds, or a date. */
export function retryAfterMs(header: string | null, now: number): number {
	if (header === null) return 0;
	const ms = /^\s*\d+\s*$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
	return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

const isTransient = (status: number) => status === 408 || status === 425 || status === 429 || status >= 500;

async function post(path: string, body: unknown, stopping?: AbortSignal): Promise<{ readonly data?: unknown }> {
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
			const said = (await response.text().catch(() => "")).slice(0, 300);
			throw new ExpoFailure(
				`Expo answered ${response.status}: ${said}`,
				isTransient(response.status) ? "yes" : "no",
				retryAfterMs(response.headers.get("retry-after"), Date.now()),
			);
		}
		return (await response.json()) as { readonly data?: unknown };
	} catch (error) {
		if (error instanceof ExpoFailure) throw error;
		const { message, cause } = error as Error & { readonly cause?: { readonly code?: string } };
		const code = cause?.code;
		throw new ExpoFailure(
			`Expo was not reached: ${code ?? message}`,
			code !== undefined && NOT_SENT.has(code) ? "yes" : "unsure",
		);
	}
}

/** Sends `messages`, each batch on its own: one that fails neither stops the others nor sends them again. Once `stopping`, sends no more. */
export async function sendPushes(messages: readonly PushMessage[], stopping?: AbortSignal): Promise<Sent> {
	const gone: string[] = [];
	const errors: string[] = [];
	const receipts = new Map<string, string>();
	const failed = new Map<PushMessage, { unsure: boolean; error: string }>();
	let down: { waitMs: number } | undefined;
	for (let at = 0; at < messages.length && stopping?.aborted !== true; at += BATCH) {
		const batch = messages.slice(at, at + BATCH);
		let tickets: readonly Ticket[];
		try {
			tickets = ((await post("send", batch, stopping)).data ?? []) as readonly Ticket[];
		} catch (error) {
			const { message, again, waitMs } = error as ExpoFailure;
			if (again === "no") errors.push(message);
			else {
				down = { waitMs: Math.max(down?.waitMs ?? 0, waitMs) };
				for (const each of batch) failed.set(each, { unsure: again === "unsure", error: message });
			}
			continue;
		}
		for (const [i, message] of batch.entries()) {
			const ticket = tickets[i];
			const error = ticket?.details?.error;
			if (ticket?.status === "ok") {
				if (ticket.id !== undefined) receipts.set(ticket.id, message.to);
			} else if (error === "DeviceNotRegistered") gone.push(message.to);
			else if (error === "MessageRateExceeded")
				failed.set(message, { unsure: false, error: ticket?.message ?? error });
			else errors.push(ticket?.message ?? "Expo answered no ticket");
		}
	}
	return { gone, receipts, errors, failed, down };
}

/** Reads what Apple and Google said about `receipts`; Expo has them some minutes after the send. */
export async function readReceipts(receipts: ReadonlyMap<string, string>): Promise<Pick<Sent, "gone" | "errors">> {
	const gone: string[] = [];
	const errors: string[] = [];
	const found = ((await post("getReceipts", { ids: [...receipts.keys()] })).data ?? {}) as Record<string, Ticket>;
	for (const [id, { status, message, details }] of Object.entries(found)) {
		if (status === "ok") continue;
		const token = receipts.get(id);
		if (details?.error === "DeviceNotRegistered" && token !== undefined) gone.push(token);
		else errors.push(message ?? details?.error ?? "unknown error");
	}
	return { gone, errors };
}
