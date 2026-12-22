// What the plugin's page and server share: a page tells the server its person is using Pi right now.
import { method, obj, Server } from "@earendil-works/pi-roam/v1";
import { mobilePlugin } from "./plugin.ts";

/** Held by each page of a person: `active` says they touched Pi on a computer just now. */
export const Activity = mobilePlugin.remote("activity", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { active: method() },
});

/** How often an active page says so. */
export const ACTIVE_EVERY_MS = 20_000;
