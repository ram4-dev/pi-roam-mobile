// Radius as the way to a Pi without Tailscale. The person signs in to Radius in the phone's own browser, with a code
// (so Google and GitHub work as they do there); the app keeps the credential and asks Radius, each time it opens the
// Pi, for a grant: an address good for a minute that lets this app's web view in for half a day. Behind it the Pi
// still asks for a sign-in of its own, which its page makes for the person Radius names.
import { ApiError } from "./errors.ts";

const GATEWAY = "https://radius.pi.dev";
/** The public client of Pi's own apps: Radius opens a Pi for no other. */
const CLIENT = "pi-gateway";
const SCOPE = "gateway offline_access";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
/** A little before it ends, so none ends on its way. */
const SKEW_MS = 60_000;
const TIMEOUT_MS = 20_000;

export type Credential = { readonly access: string; readonly refresh: string; readonly expires: number };
export type DeviceCode = {
  readonly device: string;
  readonly code: string;
  readonly uri: string;
  readonly intervalMs: number;
  readonly expiresAt: number;
};
export type RadiusPi = {
  readonly server: string;
  readonly organization: string;
  readonly name: string;
  readonly online: boolean;
};

const AWAY = "No se pudo conectar con Radius. Revisá la conexión.";
const ENDED = "La sesión de Radius terminó. Volvé a entrar.";

async function ask(path: string, init: RequestInit): Promise<{ readonly status: number; readonly value: Json }> {
  const cut = new AbortController();
  const timer = setTimeout(() => cut.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(GATEWAY + path, { ...init, credentials: "omit", signal: cut.signal });
    return { status: response.status, value: ((await response.json().catch(() => null)) ?? {}) as Json };
  } catch {
    throw new ApiError(0, AWAY);
  } finally {
    clearTimeout(timer);
  }
}
type Json = { readonly [key: string]: unknown };

const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
  body: Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&"),
});

/** `value` as an address of Radius itself; anything else is refused: the person types a code there. */
function ofRadius(value: unknown): string {
  if (typeof value === "string" && /^https:\/\/radius\.(earendil\.com|pi\.dev)\//.test(value)) return value;
  throw new ApiError(0, "Radius respondió algo inesperado.");
}

export async function startSignIn(now = Date.now()): Promise<DeviceCode> {
  const { status, value } = await ask("/v1/oauth/device", form({ client_id: CLIENT, scope: SCOPE, product: "pi-roam" }));
  if (status !== 200 || typeof value.device_code !== "string" || typeof value.user_code !== "string")
    throw new ApiError(status, "Radius no inició la sesión. Probá de nuevo.");
  return {
    device: value.device_code,
    code: value.user_code,
    uri: ofRadius(value.verification_uri_complete ?? value.verification_uri),
    intervalMs: Math.max(Number(value.interval) || 5, 1) * 1000,
    expiresAt: now + (Number(value.expires_in) || 600) * 1000,
  };
}

function credentialOf(value: Json, now: number): Credential {
  const { access_token: access, refresh_token: refresh, expires_in: seconds } = value;
  if (typeof access !== "string" || typeof refresh !== "string")
    throw new ApiError(0, "Radius respondió algo inesperado.");
  return { access, refresh, expires: now + (Number(seconds) || 0) * 1000 - SKEW_MS };
}

/** Waits until the person approved `code`; throws in their words when they refused or it expired. */
export async function waitForApproval(
  code: DeviceCode,
  signal: AbortSignal,
  sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
): Promise<Credential> {
  let interval = code.intervalMs;
  while (Date.now() < code.expiresAt) {
    await sleep(interval);
    if (signal.aborted) throw new ApiError(0, "Cancelado.");
    const answer = await ask(
      "/v1/oauth/token",
      form({ grant_type: DEVICE_GRANT, client_id: CLIENT, device_code: code.device }),
    ).catch((error: unknown) => {
      // The phone changes networks while the browser is in front: asked again at the next turn.
      if (error instanceof ApiError && error.status === 0) return undefined;
      throw error;
    });
    if (answer === undefined) continue;
    if (answer.status === 200) return credentialOf(answer.value, Date.now());
    if (answer.value.error === "slow_down") interval += 5000;
    else if (answer.value.error === "access_denied") throw new ApiError(403, "Rechazaste el inicio de sesión en Radius.");
    else if (answer.value.error === "expired_token") break;
    else if (answer.value.error !== "authorization_pending" && answer.status < 500)
      throw new ApiError(answer.status, "Radius no completó el inicio de sesión.");
  }
  throw new ApiError(410, "El código venció. Pedí otro.");
}

/** The person's credential at Radius, renewed as it ends: one renewal at a time, each kept before it is used. */
export class RadiusSession {
  #credential: Credential;
  #renewing: Promise<string> | undefined;
  readonly #keep: (credential: Credential) => Promise<void>;
  constructor(credential: Credential, keep: (credential: Credential) => Promise<void>) {
    this.#credential = credential;
    this.#keep = keep;
  }

  #access(): Promise<string> {
    if (Date.now() < this.#credential.expires) return Promise.resolve(this.#credential.access);
    this.#renewing ??= this.#renew().finally(() => {
      this.#renewing = undefined;
    });
    return this.#renewing;
  }

  async #renew(): Promise<string> {
    const { refresh } = this.#credential;
    const { status, value } = await ask(
      "/v1/oauth/token",
      form({ grant_type: "refresh_token", client_id: CLIENT, refresh_token: refresh }),
    );
    if (status === 400 || status === 401) throw new ApiError(401, ENDED);
    if (status !== 200) throw new ApiError(0, AWAY);
    this.#credential = credentialOf(value, Date.now());
    // Radius takes the old refresh token no more: lost here, the person would sign in again.
    await this.#keep(this.#credential);
    return this.#credential.access;
  }

  async #call(method: string, path: string): Promise<Json> {
    const access = await this.#access();
    const { status, value } = await ask(path, {
      method,
      headers: { accept: "application/json", authorization: `Bearer ${access}` },
    });
    if (status === 401) throw new ApiError(401, ENDED);
    if (status === 403 || status === 404) throw new ApiError(status, "Tu cuenta de Radius no puede abrir ese Pi.");
    if (status !== 200) throw new ApiError(0, `Radius respondió con un error (${status}).`);
    return value;
  }

  /** The Pis this account opens, those online first. */
  async pis(): Promise<RadiusPi[]> {
    const { servers } = await this.#call("GET", "/v1/pi/servers");
    if (!Array.isArray(servers)) return [];
    return (servers as Json[])
      .flatMap((server): RadiusPi[] => {
        const organization = (server.organization as Json | undefined)?.id;
        if (typeof server.serverId !== "string" || typeof organization !== "string") return [];
        const name = typeof server.name === "string" ? server.name : "Pi";
        return [{ server: server.serverId, organization, name, online: server.status === "online" }];
      })
      .sort((a, b) => Number(b.online) - Number(a.online));
  }

  /** An address that opens `pi` at `path` once, within a minute. */
  async open(pi: Pick<RadiusPi, "server" | "organization">, path: string): Promise<string> {
    const at = `/v1/pi/servers/${encodeURIComponent(pi.organization)}/${encodeURIComponent(pi.server)}/open`;
    const { url } = await this.#call("POST", `${at}?path=${encodeURIComponent(path)}`);
    if (typeof url !== "string" || originOf(url) === undefined)
      throw new ApiError(0, "Radius respondió algo inesperado.");
    return url;
  }

  /** Ends the credential at Radius. */
  async end(): Promise<void> {
    await ask("/v1/oauth/revoke", form({ client_id: CLIENT, token: this.#credential.refresh }));
  }
}

/** The https origin of `url`. */
export const originOf = (url: string): string | undefined => /^https:\/\/[a-z0-9.-]+(:\d+)?(?=[/?#]|$)/i.exec(url)?.[0];
