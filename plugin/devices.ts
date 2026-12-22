// The phones that get notifications: one row per Expo push token, tied to the sign-in the app registered with, so
// ending that sign-in (a lost phone) also ends its notifications.
import {
	arr,
	bool,
	type FacetHost,
	inArray,
	method,
	nul,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	query,
	SignInId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { mobilePlugin } from "./plugin.ts";

/** What a phone wants to hear about. `preview`: which session it is and what it says or asks, sealed for the phone. */
export const DEVICE_SETTINGS = { answers: bool(), failures: bool(), preview: bool(), quietWhileActive: bool() };

const DEVICE = {
	token: str(),
	person: PersonId,
	signIn: SignInId,
	platform: oneOf("ios", "android"),
	...DEVICE_SETTINGS,
};

const DevicesTable = mobilePlugin.table("devices", {
	version: 1,
	columns: { ...DEVICE, platform: str<"ios" | "android">() },
	key: ["token"],
});

/** Each phone's public key, which its notifications are sealed with (`seal.ts`); an app without one has no row. */
const KeysTable = mobilePlugin.table("device-keys", {
	version: 1,
	columns: { token: str(), key: str() },
	key: ["token"],
});

/** A phone as the notifier reads it. */
export const KnownDevice = obj({ ...DEVICE, key: union([str(), nul()]) });
export type KnownDevice = Static<typeof KnownDevice>;

/** The registered phones (server only; it checks no caller). */
export const Devices = mobilePlugin.local("devices", {
	version: 1,
	params: {},
	members: {
		put: method(KnownDevice),
		all: method(obj({}), arr(KnownDevice)),
		forget: method(obj({ tokens: arr(str()) })),
	},
});

/** The most phones one Pi notifies. */
const DEVICES_MAX = 1000;

export function serveDevices(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Devices, (_params, self) => {
		const devices = self.table(DevicesTable);
		const keys = self.table(KeysTable);
		return {
			put: ({ key, ...device }, ctx) =>
				self.tx(async (tx) => {
					tx.put(devices, device);
					// Another installation of the app has another key, or none.
					if (key === null) tx.delete(keys, { token: device.token });
					else tx.put(keys, { token: device.token, key });
					return null;
				}, ctx),
			all: (_args, ctx) =>
				self.tx(async (tx) => {
					const { items } = await tx.page(
						devices,
						query(DevicesTable).orderBy((row) => row.token, "asc"),
						DEVICES_MAX,
					);
					const known: KnownDevice[] = [];
					for (const device of items)
						known.push({ ...device, key: (await tx.get(keys, { token: device.token }))?.key ?? null });
					return known;
				}, ctx),
			forget: ({ tokens }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(devices, (row) => inArray(row.token, tokens));
					tx.deleteWhere(keys, (row) => inArray(row.token, tokens));
					return null;
				}, ctx),
		};
	});
}
