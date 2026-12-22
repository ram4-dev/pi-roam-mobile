// A long poll that runs while the screen is focused and the app is open: the Pi answers as soon as something changes.
import { useIsFocused } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError } from "./api";

export function useForeground(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const listening = AppState.addEventListener("change", (state) => setActive(state !== "background"));
    return () => listening.remove();
  }, []);
  return active;
}

/**
 * Runs `once` again and again, waiting longer after each failure; `failed` hears each error, `undefined` once one
 * worked. A change of `key` starts anew.
 */
export function usePoll(
  key: string,
  once: (signal: AbortSignal) => Promise<void>,
  failed: (error: unknown) => void,
): void {
  const focused = useIsFocused();
  const foreground = useForeground();
  const on = focused && foreground;
  const latest = useRef({ once, failed });
  latest.current = { once, failed };
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    void (async () => {
      let failures = 0;
      while (!stop.signal.aborted) {
        const started = Date.now();
        try {
          await latest.current.once(stop.signal);
          if (stop.signal.aborted) return;
          failures = 0;
          latest.current.failed(undefined);
        } catch (error) {
          if (stop.signal.aborted) return;
          failures++;
          latest.current.failed(error);
          // Asking again won't change a refusal.
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return;
        }
        // At most a few requests a second while an answer streams in.
        const pause = failures === 0 ? 250 - (Date.now() - started) : Math.min(1_000 * 2 ** failures, 30_000);
        if (pause > 0) await new Promise((done) => setTimeout(done, pause));
      }
    })();
    return () => stop.abort();
  }, [on, key]);
}
