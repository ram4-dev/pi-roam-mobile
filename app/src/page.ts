// What passes between the app and Pi's page: the script the page starts with, its messages, and a session's address.

/** The page's own key for its sign-in (`pi.sign-in`). */
const SIGN_IN = "pi.sign-in";

/** What the page tells the app: where it is, the colour behind it, or that the person asks for the phone's settings. */
export type PageMessage =
  | { readonly type: "path"; readonly path: string }
  | { readonly type: "canvas"; readonly color: string }
  | { readonly type: "settings" };

const quoted = (value: string) => JSON.stringify(value).replace(/</g, "\\u003c");

/** Runs before each of the page's documents, and does nothing on any origin but the Pi's. */
export const startScript = (origin: string, token: string): string => `(() => {
  if (location.origin !== ${quoted(origin)}) return;
  localStorage.setItem(${quoted(SIGN_IN)}, ${quoted(token)});
  const tell = (message) => window.ReactNativeWebView.postMessage(JSON.stringify(message));
  let path;
  const moved = () => { if (location.pathname !== path) { path = location.pathname; tell({ type: "path", path }); } };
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
  new MutationObserver(() => requestAnimationFrame(painted)).observe(document.documentElement, { attributes: true });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => requestAnimationFrame(painted));
})(); true;`;

/** Reads a message of the page; `undefined` for anything else: what a page posts is outside input. */
export function readMessage(data: string): PageMessage | undefined {
  let message: { type?: unknown; path?: unknown; color?: unknown } | null;
  try {
    message = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (message?.type === "settings") return { type: "settings" };
  if (message?.type === "path" && typeof message.path === "string") return { type: "path", path: message.path };
  if (message?.type === "canvas" && typeof message.color === "string" && /^rgba?\([\d., ]+\)$/.test(message.color))
    return { type: "canvas", color: message.color };
  return undefined;
}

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
