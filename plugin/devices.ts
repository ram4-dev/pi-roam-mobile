// The phones that get notifications: one row per Expo push token, tied to the sign-in the app registered with, so
// ending that sign-in (a lost phone) also ends its notifications.
import {
	arr,
	bool,
	type FacetHost,
	inArray,
	method,
	obj,
	oneOf,
	PersonId,
	type PiRoamPrincipal,
	query,
	SignInId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { mobilePlugin } from "./plugin.ts";

/** What a phone wants to hear about. `preview` puts the session's name and the answer's first words in
 * the notification; without it neither leaves the Pi. */
export const DEVICE_SETTINGS = { answers: bool(), failures: bool(), preview: bool(), quietWhileActive: bool() };

const DEVICE = {
	token: str(),
	person: PersonId,
	signIn: SignInId,
	platform: oneOf("ios", "android"),
	...DEVICE_SETTINGS,
};

export const Device = obj(DEVICE);
export type Device = Static<typeof Device>;

const DevicesTable = mobilePlugin.table("devices", {
	version: 1,
	columns: { ...DEVICE, platform: str<"ios" | "android">() },
	key: ["token"],
});

/** The registered phones (server only; it checks no caller). */
export const Devices = mobilePlugin.local("devices", {
	version: 1,
	params: {},
	members: {
		put: method(Device),
		all: method(obj({}), arr(Device)),
		forget: method(obj({ tokens: arr(str()) })),
	},
});

/** The most phones one Pi notifies. */
const DEVICES_MAX = 1000;

export function serveDevices(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Devices, (_params, self) => {
		const devices = self.table(DevicesTable);
		return {
			put: (device, ctx) =>
				self.tx(async (tx) => {
					tx.put(devices, device);
					return null;
				}, ctx),
			all: (_args, ctx) =>
				self.tx(
					async (tx) => [
						...(
							await tx.page(
								devices,
								query(DevicesTable).orderBy((row) => row.token, "asc"),
								DEVICES_MAX,
							)
						).items,
					],
					ctx,
				),
			forget: ({ tokens }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(devices, (row) => inArray(row.token, tokens));
					return null;
				}, ctx),
		};
	});
}
