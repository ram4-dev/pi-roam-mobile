// Requests to the Pi made by its own page. Through Radius a request needs what only the web view holds (Radius's
// cookie, the page's sign-in), so the app asks the page to make it and waits for its answer.
import { ApiError } from "./errors.ts";

export type PageAnswer = { readonly id: string; readonly status: number; readonly text: string };

/** Where a page that signs out keeps the request's id for the page that loads after it (`page.ts`). */
export const LEFT = "piroam-left";

type Waiting = { readonly script: string; readonly done: (answer: PageAnswer) => void };

/** Longer than a first open: Radius, then Pi's page, then its sign-in. */
const WAIT_MS = 45_000;

const quoted = (value: unknown) => (JSON.stringify(value) ?? "undefined").replace(/</g, "\\u003c");

export class PageLine {
  #inject: ((script: string) => void) | undefined;
  #last = 0;
  readonly #waiting = new Map<string, Waiting>();
  readonly #prefix = Math.random().toString(36).slice(2);

  /** A page just loaded, signed in: what waits goes to it, also what the one before took and never answered. */
  ready(inject: (script: string) => void): void {
    this.#inject = inject;
    for (const { script } of this.#waiting.values()) inject(script);
  }

  /** The page is gone or loads again: requests wait for the next one. */
  gone(): void {
    this.#inject = undefined;
  }

  answered(answer: PageAnswer): void {
    this.#waiting.get(answer.id)?.done(answer);
  }

  /** `leaves`: the request ends the page's sign-in, so a page loading again after it is its answer. */
  ask(
    method: string,
    path: string,
    body?: unknown,
    leaves = false,
  ): Promise<{ readonly status: number; readonly value: unknown }> {
    const id = `${this.#prefix}-${++this.#last}`;
    const script = askScript(id, method, path, body, leaves);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(new ApiError(0, "Tu Pi no respondió a tiempo."));
      }, WAIT_MS);
      this.#waiting.set(id, {
        script,
        done: ({ status, text }) => {
          clearTimeout(timer);
          this.#waiting.delete(id);
          let value: unknown;
          try {
            value = JSON.parse(text);
          } catch {
            value = undefined;
          }
          resolve({ status, value });
        },
      });
      this.#inject?.(script);
    });
  }
}

/** Makes the request in the page and posts its answer; made twice (a page that loaded again), the first one counts. */
const askScript = (id: string, method: string, path: string, body: unknown, leaves: boolean): string => `(async () => {
  const tell = (status, text) =>
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: "answer", id: ${quoted(id)}, status, text }));
  const left = (value) => ${leaves} && (value ? sessionStorage.setItem("${LEFT}", value) : sessionStorage.removeItem("${LEFT}"));
  try {
    left(${quoted(id)});
    const body = ${quoted(body === undefined ? undefined : JSON.stringify(body))};
    const response = await fetch(${quoted(path)}, {
      method: ${quoted(method)},
      headers: { authorization: "Bearer " + localStorage.getItem("pi.sign-in"), "content-type": "application/json" },
      ...(body === undefined ? {} : { body }),
    });
    if (!response.ok) left();
    tell(response.status, (await response.text()).slice(0, 20000));
  } catch {
    left();
    tell(0, "");
  }
})(); true;`;
