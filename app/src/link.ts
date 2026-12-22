// The one-time link of Pi's "Sign in another device": where it points and the secret in its fragment.

export type DeviceLink = { readonly origin: string; readonly path: string; readonly secret: string };

const PATH = "/_pi-roam/sign-in/link/";

export class LinkError extends Error {}

/** Reads a scanned or pasted link; throws a `LinkError` in the reader's words. */
export function parseLink(text: string): DeviceLink {
  const match = /^(https?):\/\/([^/?#\s@]+)(\/[^?#\s]*)#(\S+)$/i.exec(text.trim());
  if (match === null) throw new LinkError("Ese no es un enlace de Pi. Usá el de «Iniciar sesión en otro dispositivo».");
  const [, scheme = "", host = "", path = "", secret = ""] = match;
  if (path !== PATH)
    throw new LinkError("Ese enlace no es de «Iniciar sesión en otro dispositivo». Los de invitación se abren en el navegador.");
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  // The sign-in would cross the network in the clear.
  if (scheme.toLowerCase() === "http" && !local) throw new LinkError("El enlace tiene que ser https.");
  return { origin: `${scheme.toLowerCase()}://${host.toLowerCase()}`, path, secret };
}
