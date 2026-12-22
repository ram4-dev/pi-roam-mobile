// Sealing a notification for one phone, so that who carries it (Expo, Google, whoever publishes the app) reads nothing.
// The phone makes a P-256 key pair and registers its public half; each notification is sealed with a key of its own:
// ECDH with a fresh pair, HKDF-SHA256, AES-256-GCM. The app opens it before Android shows it (`app/modules/sealed`).
import { createCipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

/** What both sides mix in, so a key made for this is good for nothing else. */
const INFO = "pi-roam-mobile notification 1";
const CURVE = "prime256v1";
/** An uncompressed point: 0x04, x, y. */
export const PUBLIC_KEY_BYTES = 65;

/** Whether `key` (base64) is a public key a phone may register: a point of the curve. */
export function isPublicKey(key: string): boolean {
	const bytes = Buffer.from(key, "base64");
	if (bytes.length !== PUBLIC_KEY_BYTES || bytes[0] !== 4 || bytes.toString("base64") !== key) return false;
	try {
		const own = createECDH(CURVE);
		own.generateKeys();
		own.computeSecret(bytes);
		return true;
	} catch {
		return false;
	}
}

/** `text` sealed for the holder of `key`: the fresh public key, the nonce, the ciphertext and its tag, in base64. */
export function seal(text: string, key: string): string {
	const phone = Buffer.from(key, "base64");
	const pair = createECDH(CURVE);
	const fresh = pair.generateKeys();
	const secret = Buffer.from(hkdfSync("sha256", pair.computeSecret(phone), Buffer.concat([fresh, phone]), INFO, 32));
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", secret, nonce);
	return Buffer.concat([fresh, nonce, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString(
		"base64",
	);
}
