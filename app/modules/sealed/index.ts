// Sealed notifications (Android): the phone's key pair, and the service that opens a notification before Android shows
// it. There is none on iOS yet: `null` there, and the Pi then sends a notification that says nothing.
import { requireOptionalNativeModule } from "expo-modules-core";

type Sealed = {
  /** This installation's public key, in base64; made at the first call. */
  publicKey(): string;
  /** Opens what the Pi sealed; throws for anything else. */
  open(sealed: string): string;
};

export const Sealed = requireOptionalNativeModule<Sealed>("PiRoamSealed");
