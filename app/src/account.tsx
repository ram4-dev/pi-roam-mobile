// The Pi this phone is signed in to, kept in the Keychain or Keystore.
import * as SecureStore from "expo-secure-store";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type Account, Api, ApiError } from "./api";
import { forgetPushes } from "./push";

const KEY = "account";

type Accounts = {
  /** `undefined` while it is read. */
  readonly account: Account | null | undefined;
  readonly api: Api;
  keep(account: Account): Promise<void>;
  /** Ends this phone's sign-in at the Pi, then forgets it here; fails with nothing forgotten when the Pi is away. */
  leave(): Promise<void>;
  /** Forgets the sign-in here alone: the Pi still lists it. */
  forget(): Promise<void>;
  /** Shows the first screen again when `error` says the Pi ended the sign-in. */
  failed(error: unknown): string;
};

const Context = createContext<Accounts | undefined>(undefined);

export function AccountProvider({ children }: { readonly children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>();
  useEffect(() => {
    SecureStore.getItemAsync(KEY).then(
      (kept) => setAccount(kept === null ? null : (JSON.parse(kept) as Account)),
      () => setAccount(null),
    );
  }, []);
  const api = useMemo(() => new Api(account ?? { origin: "", token: "" }), [account]);
  const forget = useCallback(async () => {
    await SecureStore.deleteItemAsync(KEY);
    await forgetPushes();
    setAccount(null);
  }, []);
  const value = useMemo<Accounts>(
    () => ({
      account,
      api,
      keep: async (next) => {
        // Readable after the first unlock, so a notification's tap finds it; never leaves this device.
        await SecureStore.setItemAsync(KEY, JSON.stringify(next), {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
        });
        setAccount(next);
      },
      leave: async () => {
        // The Pi notifies no phone whose sign-in ended.
        await api.signOut().catch((error: unknown) => {
          if (!(error instanceof ApiError && error.status === 401)) throw error;
        });
        await forget();
      },
      forget,
      failed: (error) => {
        if (error instanceof ApiError && error.status === 401) void forget();
        return error instanceof Error ? error.message : String(error);
      },
    }),
    [account, api, forget],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAccount(): Accounts {
  const value = useContext(Context);
  if (value === undefined) throw new Error("useAccount outside AccountProvider");
  return value;
}
