// The Pi's API for this app (the ram4.mobile plugin) and the sign-in it takes.
import { parseLink } from "./link";

export type Account = { readonly origin: string; readonly token: string; readonly name: string };
export type Status = "failed" | "working" | "unread" | "idle";
export type Session = {
  readonly session: string;
  readonly name: string;
  readonly place: string | null;
  readonly status: Status;
  readonly touchedAt: number;
  readonly answeredAt: number;
  readonly conversation: string;
};
export type Row = {
  readonly id: number;
  readonly kind: "person" | "agent" | "other" | "assistant" | "notice";
  readonly text: string;
  readonly author?: string;
  readonly at?: number;
  readonly tools?: string[];
  readonly images?: number;
  readonly error?: string;
};
export type Live = {
  readonly busy: boolean;
  readonly text: string;
  readonly tools: string[];
  readonly failure?: { readonly reason: string; readonly detail?: string };
  readonly queued: { readonly id: number; readonly text: string }[];
};
export type Transcript = {
  readonly rev: string;
  readonly last: number;
  readonly reset: boolean;
  readonly before: number | null;
  readonly rows: Row[];
  readonly live: Live;
};
export type Place = { readonly workspace: string; readonly name: string; readonly path: string[] };
export type DeviceSettings = {
  readonly answers: boolean;
  readonly failures: boolean;
  readonly preview: boolean;
  readonly quietWhileActive: boolean;
};

/** A request the Pi refused, or that got no answer (`status` 0), in the reader's words. */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Longer than the server's own wait (25 s) for something new. */
const TIMEOUT_MS = 35_000;

async function request(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  const cut = new AbortController();
  const abort = () => cut.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  signal?.addEventListener("abort", abort);
  try {
    if (signal?.aborted) cut.abort();
    // No cookies: the bearer token is the whole sign-in.
    const response = await fetch(url, { ...init, credentials: "omit", signal: cut.signal });
    const value: unknown = await response.json().catch(() => undefined);
    if (response.ok && value !== undefined) return value;
    throw new ApiError(response.status, words(response.status, value));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, "No se pudo conectar con tu Pi. Revisá la conexión y que la compu esté encendida.");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function words(status: number, value: unknown): string {
  if (status === 401) return "La sesión de este teléfono terminó.";
  if (status === 403) return "No tenés permiso para hacer esto.";
  if (status === 404) return "A este Pi le falta el plugin Mobile, o está apagado.";
  const error = (value as { error?: unknown } | undefined)?.error;
  return typeof error === "string" ? error : `Tu Pi respondió con un error (${status}).`;
}

/** Trades a one-time link for this phone's own sign-in. */
export async function signIn(text: string): Promise<Account> {
  const { origin, path, secret } = parseLink(text);
  const answer = (await request(origin + path, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "Pi Roam app" },
    body: JSON.stringify({ token: secret }),
  }).catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 403)
      throw new ApiError(403, "Ese enlace ya se usó o venció. Generá otro en tu Pi.");
    throw error;
  })) as { token?: string };
  if (answer.token === undefined) throw new ApiError(403, "Tu Pi no inició la sesión. Generá otro enlace.");
  const { name } = await new Api({ origin, token: answer.token }).me();
  return { origin, token: answer.token, name };
}

export class Api {
  readonly #base: string;
  readonly #origin: string;
  readonly #headers: Record<string, string>;
  constructor({ origin, token }: Pick<Account, "origin" | "token">) {
    this.#origin = origin;
    this.#base = `${origin}/x/ram4.mobile/v1/`;
    this.#headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  }
  #call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const init = { method, headers: this.#headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
    return request(this.#base + path, init, signal) as Promise<T>;
  }
  me = () => this.#call<{ name: string }>("GET", "me");
  sessions = (rev: string, signal?: AbortSignal) =>
    this.#call<{ rev: string; sessions: Session[] }>("GET", `sessions?rev=${rev}`, undefined, signal);
  places = () => this.#call<{ places: Place[] }>("GET", "places");
  make = (workspace: string, name: string) =>
    this.#call<{ session: string }>("POST", "sessions", { workspace, name });
  transcript = (session: string, conversation: string, rev: string, after: number, signal: AbortSignal) =>
    this.#call<Transcript>(
      "GET",
      `sessions/${session}?conversation=${conversation}&rev=${rev}&after=${after}`,
      undefined,
      signal,
    );
  earlier = (session: string, conversation: string, before: number) =>
    this.#call<{ rows: Row[]; before: number | null }>(
      "GET",
      `sessions/${session}/entries?conversation=${conversation}&before=${before}`,
    );
  send = (session: string, conversation: string, text: string, requestId: string) =>
    this.#call("POST", `sessions/${session}/send?conversation=${conversation}`, { text, requestId });
  stop = (session: string, conversation: string) =>
    this.#call("POST", `sessions/${session}/stop?conversation=${conversation}`);
  read = (session: string, at: number) => this.#call("POST", `sessions/${session}/read`, { at });
  register = (device: DeviceSettings & { token: string; platform: string }) => this.#call("PUT", "device", device);
  unregister = () => this.#call("DELETE", "device");
  test = () => this.#call("POST", "device/test");
  signOut = () =>
    request(`${this.#origin}/_pi-roam/sign-out`, { method: "POST", headers: this.#headers }).catch((error: unknown) => {
      // An answer without a body is a sign-out done.
      if (!(error instanceof ApiError && error.status >= 200 && error.status < 300)) throw error;
    });
}
