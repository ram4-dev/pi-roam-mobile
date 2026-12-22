// The Pi's API for this app (the ram4.mobile plugin) and the sign-in it takes.
import { ApiError } from "./errors";
import { parseLink } from "./link";
import type { PageLine } from "./page-line";

/** A Pi reached at its own address, with the sign-in a device link gave this phone. */
export type DirectAccount = {
  readonly kind?: "direct";
  readonly origin: string;
  readonly token: string;
  readonly name: string;
};
/** A Pi reached through Radius: which one; the credential is kept apart, as it changes. */
export type RadiusAccount = {
  readonly kind: "radius";
  readonly server: string;
  readonly organization: string;
  readonly name: string;
};
export type Account = DirectAccount | RadiusAccount;
export type DeviceSettings = {
  readonly answers: boolean;
  readonly failures: boolean;
  readonly preview: boolean;
  readonly quietWhileActive: boolean;
};

const TIMEOUT_MS = 20_000;

async function request(url: string, init: RequestInit): Promise<unknown> {
  const cut = new AbortController();
  const timer = setTimeout(() => cut.abort(), TIMEOUT_MS);
  try {
    // No cookies: the bearer token is the whole sign-in.
    const response = await fetch(url, { ...init, credentials: "omit", signal: cut.signal });
    const value: unknown = await response.json().catch(() => undefined);
    if (response.ok) return value;
    throw new ApiError(response.status, words(response.status, value));
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, "No se pudo conectar con tu Pi. Revisá la conexión y que la compu esté encendida.");
  } finally {
    clearTimeout(timer);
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
export async function signIn(text: string): Promise<DirectAccount> {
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
  const { name } = await new DirectApi({ origin, token: answer.token }).me();
  return { origin, token: answer.token, name };
}

const SIGN_OUT = "/_pi-roam/sign-out";

/** What the app asks the Pi, however it is reached. */
export abstract class Api {
  protected abstract ask(method: string, path: string, body?: unknown): Promise<unknown>;
  readonly #own = (method: string, path: string, body?: unknown) => this.ask(method, `/x/ram4.mobile/v1/${path}`, body);
  me = () => this.#own("GET", "me") as Promise<{ readonly name: string }>;
  register = (device: DeviceSettings & { token: string; platform: string; key?: string }) => this.#own("PUT", "device", device);
  unregister = () => this.#own("DELETE", "device");
  test = () => this.#own("POST", "device/test");
  signOut = () => this.ask("POST", SIGN_OUT);
}

export class DirectApi extends Api {
  readonly #origin: string;
  readonly #headers: Record<string, string>;
  constructor({ origin, token }: Pick<DirectAccount, "origin" | "token">) {
    super();
    this.#origin = origin;
    this.#headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  }
  protected ask(method: string, path: string, body?: unknown): Promise<unknown> {
    const init = { method, headers: this.#headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) };
    return request(this.#origin + path, init);
  }
}

/** The API through the Pi's own page (`PageLine`). An ended sign-in is the page's to make again, never this phone's end. */
export class PageApi extends Api {
  readonly #line: PageLine;
  constructor(line: PageLine) {
    super();
    this.#line = line;
  }
  protected async ask(method: string, path: string, body?: unknown): Promise<unknown> {
    const { status, value } = await this.#line.ask(method, path, body, path === SIGN_OUT);
    if (status >= 200 && status < 300) return value;
    if (status === 401) throw new ApiError(0, "Tu Pi pidió entrar de nuevo. Probá otra vez.");
    throw new ApiError(status, status === 0 ? "No se pudo conectar con tu Pi." : words(status, value));
  }
}
