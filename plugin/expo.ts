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

/** What a send came to: the tokens to forget, the receipts to read later (receipt id to token), other errors. */
export type Sent = {
	readonly gone: readonly string[];
	readonly receipts: ReadonlyMap<string, string>;
	readonly errors: readonly string[];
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

async function post(path: string, body: unknown): Promise<{ readonly data?: unknown }> {
	const access = process.env.EXPO_ACCESS_TOKEN;
	const response = await fetch(`${origin()}/--/api/v2/push/${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json",
			...(access === undefined ? {} : { authorization: `Bearer ${access}` }),
		},
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(15_000),
	});
	if (!response.ok) throw new Error(`Expo answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
	return (await response.json()) as { readonly data?: unknown };
}

export async function sendPushes(messages: readonly PushMessage[]): Promise<Sent> {
	const gone: string[] = [];
	const errors: string[] = [];
	const receipts = new Map<string, string>();
	for (let at = 0; at < messages.length; at += BATCH) {
		const batch = messages.slice(at, at + BATCH);
		const tickets = ((await post("send", batch)).data ?? []) as readonly Ticket[];
		for (const [i, { to }] of batch.entries()) {
			const ticket = tickets[i];
			if (ticket?.status === "ok") {
				if (ticket.id !== undefined) receipts.set(ticket.id, to);
			} else if (ticket?.details?.error === "DeviceNotRegistered") gone.push(to);
			else errors.push(ticket?.message ?? "Expo answered no ticket");
		}
	}
	return { gone, receipts, errors };
}

/** Reads what Apple and Google said about `receipts`; Expo has them some minutes after the send. */
export async function readReceipts(receipts: ReadonlyMap<string, string>): Promise<Omit<Sent, "receipts">> {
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
