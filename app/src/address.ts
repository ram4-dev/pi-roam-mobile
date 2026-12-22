// The address the web view opens: the Pi's own, or one Radius grants for a while.
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "./account";
import { ApiError } from "./errors";
import { originOf } from "./radius";

/** `n` tells two openings of one address apart: each loads the page anew. */
export type Address = { readonly uri: string; readonly origin: string; readonly n: number };

/** Radius lets the web view in for 12 hours; past this, coming back to the app opens the Pi again. */
const GRANT_MS = 11 * 60 * 60_000;
/** Two refusals closer than this are no ended grant: asking again would go on forever. */
const AGAIN_MS = 30_000;

export function useAddress(start: string): {
  readonly address: Address | undefined;
  readonly error: string | undefined;
  /** Opens the Pi (again) at `path`; answers `false` where that was just tried. */
  readonly open: (path: string, asked?: boolean) => boolean;
  /** Whether the grant ends soon. */
  readonly stale: () => boolean;
} {
  const { account, radius, failed } = useAccount();
  const [address, setAddress] = useState<Address>();
  const [error, setError] = useState<string>();
  const at = useRef(0);
  const turn = useRef(0);
  const open = useCallback(
    (path: string, asked = true) => {
      if (!account) return false;
      if (!asked && Date.now() - at.current < AGAIN_MS) return false;
      at.current = Date.now();
      const n = ++turn.current;
      setError(undefined);
      if (account.kind !== "radius") {
        setAddress({ uri: account.origin + path, origin: account.origin, n });
        return true;
      }
      radius?.open(account, path).then(
        (uri) => {
          // `open` answers no address without an https origin.
          if (turn.current === n) setAddress({ uri, origin: originOf(uri) ?? "", n });
        },
        (failure: unknown) => {
          if (turn.current !== n) return;
          // Nothing opened, so the next try is no repeat.
          at.current = 0;
          setError(failure instanceof ApiError ? failed(failure) : "No se pudo abrir tu Pi por Radius.");
        },
      );
      return true;
    },
    [account, radius, failed],
  );
  const first = useRef(start);
  useEffect(() => {
    open(first.current);
  }, [open]);
  const stale = useCallback(() => account?.kind === "radius" && Date.now() - at.current > GRANT_MS, [account]);
  return { address, error, open, stale };
}
