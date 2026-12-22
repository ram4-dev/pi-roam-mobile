// The Pi this phone is signed in to, and how it is reached, kept in the Keychain or Keystore.
import * as SecureStore from "expo-secure-store";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type Account, type Api, DirectApi, PageApi } from "./api";
import { ApiError } from "./errors";
import { PageLine } from "./page-line";
import { forgetPushes } from "./push";
import { type Credential, RadiusSession } from "./radius";

const KEY = "account";
/** Apart from the account: it changes at each renewal, while the app shows the same Pi. */
const RADIUS_KEY = "radius";

// Readable after the first unlock, so a notification's tap finds it; never leaves this device.
const KEPT = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** A session whose renewals are kept as this phone's. */
const keptSession = (credential: Credential) =>
  new RadiusSession(credential, (next) => SecureStore.setItemAsync(RADIUS_KEY, JSON.stringify(next), KEPT));

type Accounts = {
  /** `undefined` while it is read. */
  readonly account: Account | null | undefined;
  readonly api: Api;
  /** The person's Radius, where the Pi is reached through it. */
  readonly radius: RadiusSession | undefined;
  /** Requests through the page, where the Pi is reached through Radius. */
  readonly line: PageLine;
  keep(account: Account, credential?: Credential): Promise<void>;
  /** Ends this phone's sign-in at the Pi, then forgets it here; fails with nothing forgotten when the Pi is away. */
  leave(): Promise<void>;
  /** Forgets the sign-in here alone: the Pi still lists it. */
  forget(): Promise<void>;
  /** Shows the first screen again when `error` says the sign-in ended. */
  failed(error: unknown): string;
};

const Context = createContext<Accounts | undefined>(undefined);

type Kept = { readonly account: Account | null; readonly radius?: RadiusSession };

export function AccountProvider({ children }: { readonly children: ReactNode }) {
  const [kept, setKept] = useState<Kept>();
  useEffect(() => {
    void (async () => {
      const [account, credential] = await Promise.all([
        SecureStore.getItemAsync(KEY),
        SecureStore.getItemAsync(RADIUS_KEY),
      ]);
      const read = account === null ? null : (JSON.parse(account) as Account);
      if (read?.kind !== "radius") setKept({ account: read });
      else if (credential === null) setKept({ account: null });
      else setKept({ account: read, radius: keptSession(JSON.parse(credential) as Credential) });
    })().catch(() => setKept({ account: null }));
  }, []);
  const account = kept === undefined ? undefined : kept.account;
  const radius = kept?.radius;
  // Another account, another page.
  const line = useMemo(() => new PageLine(), [account]);
  const api = useMemo<Api>(
    () => (account?.kind === "radius" ? new PageApi(line) : new DirectApi(account ?? { origin: "", token: "" })),
    [account, line],
  );
  const forget = useCallback(async () => {
    await Promise.all([SecureStore.deleteItemAsync(KEY), SecureStore.deleteItemAsync(RADIUS_KEY)]);
    await forgetPushes();
    setKept({ account: null });
  }, []);
  const value = useMemo<Accounts>(
    () => ({
      account,
      api,
      radius,
      line,
      keep: async (next, credential) => {
        if (credential !== undefined) await SecureStore.setItemAsync(RADIUS_KEY, JSON.stringify(credential), KEPT);
        await SecureStore.setItemAsync(KEY, JSON.stringify(next), KEPT);
        setKept({ account: next, ...(credential === undefined ? {} : { radius: keptSession(credential) }) });
      },
      leave: async () => {
        // The Pi notifies no phone whose sign-in ended.
        await api.signOut().catch((error: unknown) => {
          if (!(error instanceof ApiError && error.status === 401)) throw error;
        });
        await radius?.end().catch(() => {});
        await forget();
      },
      forget: async () => {
        await radius?.end().catch(() => {});
        await forget();
      },
      failed: (error) => {
        if (error instanceof ApiError && error.status === 401) void forget();
        return error instanceof Error ? error.message : String(error);
      },
    }),
    [account, api, radius, line, forget],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAccount(): Accounts {
  const value = useContext(Context);
  if (value === undefined) throw new Error("useAccount outside AccountProvider");
  return value;
}
