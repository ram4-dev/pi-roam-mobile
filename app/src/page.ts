import { LEFT, type PageAnswer } from "./page-line.ts";

// What passes between the app and Pi's page: the script the page starts with, its messages, and a session's address.

/** The page's own key for its sign-in (`pi.sign-in`). */
const SIGN_IN = "pi.sign-in";

/** What the page tells the app: where it is, the colour behind it, or that the person asks for the phone's settings. */
export type PageMessage =
  | {
      readonly type: "path";
      readonly path: string;
      /** The first of a document that just loaded. */ readonly start: boolean;
    }
  | { readonly type: "canvas"; readonly color: string }
  | { readonly type: "settings" }
  | ({ readonly type: "answer" } & PageAnswer);

const quoted = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");

/** Where a page that came through Radius signs in as whom Radius names; it opens `/` then. */
const RADIUS_SIGN_IN = "/_pi-roam/sign-in/radius/";

/**
 * The page signs in as this phone, with the token the app keeps. A fresh install's first page may be under way before
 * Android runs this, and has looked for its sign-in already: it loads again, once, as the token is there then.
 */
const withToken = (token: string) => `if (localStorage.getItem(${quoted(SIGN_IN)}) !== ${quoted(token)}) {
    localStorage.setItem(${quoted(SIGN_IN)}, ${quoted(token)});
    if (document.head) {
      location.reload();
      return;
    }
  }`;

/** The page signs itself in at its first load through Radius, then goes back to where it was going. */
const throughRadius = `const left = sessionStorage.getItem("${LEFT}");
  if (left) {
    // Signed out by the app: said, and not signed in again.
    sessionStorage.removeItem("${LEFT}");
    localStorage.removeItem(${quoted(SIGN_IN)});
    tell({ type: "answer", id: left, status: 200, text: "" });
    return;
  }
  if (location.pathname.startsWith("/_pi-roam/")) return;
  if (!localStorage.getItem(${quoted(SIGN_IN)})) {
    sessionStorage.setItem("piroam-to", location.pathname + location.search);
    location.replace(${quoted(RADIUS_SIGN_IN)});
    return;
  }
  const to = sessionStorage.getItem("piroam-to");
  sessionStorage.removeItem("piroam-to");
  if (to && location.pathname === "/" && to !== location.pathname + location.search) {
    location.replace(to);
    return;
  }`;

/**
 * Runs before each of the page's documents, and does nothing on any origin but the Pi's. `token` is this phone's
 * sign-in; without one the page came through Radius.
 */
export const startScript = (origin: string, token: string | undefined): string => `(() => {
  if (location.origin !== ${quoted(origin)}) return;
  const tell = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
  ${token === undefined ? throughRadius : withToken(token)}
  let path;
  const moved = () => {
    if (location.pathname === path) return;
    const start = path === undefined;
    path = location.pathname;
    tell({ type: "path", path, start });
  };
  for (const name of ["pushState", "replaceState"]) {
    const own = history[name];
    history[name] = function (...args) { own.apply(this, args); moved(); };
  }
  addEventListener("popstate", moved);
  moved();
  let color;
  let probe;
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // The bars of the system take the colour of Pi's own bar: its canvas token, as the browser resolves it.
  const painted = () => {
    if (!document.body) return;
    if (!probe?.isConnected) {
      probe = document.body.appendChild(document.createElement("i"));
      probe.hidden = true;
      probe.style.backgroundColor = "var(--semantic-color-background-canvas)";
    }
    // Painted and read back: the token may be in a colour space the app doesn't know (oklch).
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = getComputedStyle(probe).backgroundColor;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    const now = "rgb(" + r + ", " + g + ", " + b + ")";
    if (a === 255 && now !== color) { color = now; tell({ type: "canvas", color }); }
  };
  addEventListener("DOMContentLoaded", painted);
  addEventListener("load", painted);
  addEventListener("DOMContentLoaded", () =>
    new MutationObserver(() => requestAnimationFrame(painted)).observe(document.documentElement, { attributes: true }));
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => requestAnimationFrame(painted));
})(); true;`;

/** Reads a message of the page; `undefined` for anything else: what a page posts is outside input. */
export function readMessage(data: string): PageMessage | undefined {
  let message: { type?: unknown; path?: unknown; start?: unknown; color?: unknown } | null;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (message?.type === "settings") return { type: "settings" };
  if (message?.type === "path" && typeof message.path === "string")
    return { type: "path", path: message.path, start: message.start === true };
  if (message?.type === "canvas" && typeof message.color === "string" && /^rgba?\([\d., ]+\)$/.test(message.color))
    return { type: "canvas", color: message.color };
  const answer = message as Partial<PageAnswer> | null;
  if (message?.type === "answer" && typeof answer?.id === "string" && typeof answer.status === "number")
    return { type: "answer", id: answer.id, status: answer.status, text: String(answer.text ?? "") };
  return undefined;
}

/** The page's sign-in ended at the Pi: forgotten, so loading again makes another. */
export const SIGN_IN_AGAIN_SCRIPT = `localStorage.removeItem(${quoted(SIGN_IN)}); location.reload(); true;`;

/** Where a page signed out through Radius goes. */
export const leaves = (origin: string, url: string): boolean => url.startsWith(`${origin}/__leave`);

/** Opens `session` in the page: in place when Pi's plugin answers, else by loading its address. */
export const openScript = (session: string): string => `(() => {
  const session = ${quoted(session)};
  if (window.piRoamOpens) window.dispatchEvent(new CustomEvent("piroam-open", { detail: session }));
  else location.assign("/at/w/" + session);
})(); true;`;

/** The workspace or session shown at `path` (`/w/<place>/…/<session>`), if it shows one. */
export function shownAt(path: string): string | undefined {
  const parts = path.split("/").filter(Boolean);
  if (parts[0] !== "w") return undefined;
  return parts.at(-1);
}

/** Whether text on `color` (an `rgb()` text) should be light. */
export function isDark(color: string): boolean {
  const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b < 128;
}

/** Whether the page may go to `url` itself; anything else opens in the phone's browser. */
export const staysIn = (origin: string, url: string): boolean =>
  url === origin || url.startsWith(`${origin}/`) || url === "about:blank";
