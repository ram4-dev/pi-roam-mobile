// The mobile plugin on the server: the app's HTTP API, the registered phones and the notifier.
import { allow, constant, contribute, defineFacet, deny } from "@earendil-works/pi-roam/v1";
import { serveSelections } from "@earendil-works/pi-roam/v1/server";
import { serveDevices } from "./devices.ts";
import { Notifier, serveNotifier } from "./notifier.ts";
import { Activity } from "./own.ts";
import { mobilePlugin } from "./plugin.ts";
import { serveRoutes } from "./routes.ts";
import { RecentSessions } from "./selection.ts";

export default defineFacet((host) => {
	serveSelections(host, [RecentSessions]);
	serveDevices(host);
	serveNotifier(host);
	serveRoutes(host);
	host.serve(
		Activity,
		(_params, principal, _admitted, self) => {
			const notifier = self.get(Notifier, {});
			return {
				active: async (ctx) => {
					if (principal.kind === "person") await notifier.active({ person: principal.person }, ctx);
					return null;
				},
			};
		},
		{
			admit: (_params, principal) =>
				constant(principal.kind === "person" ? allow({}) : deny("mobile: people's pages only")),
		},
	);
	// Holds the notifier for as long as the server runs: nothing else keeps it following the sessions.
	contribute(host, mobilePlugin.id("notifying"), (self) => {
		self.get(Notifier, {});
	});
});
