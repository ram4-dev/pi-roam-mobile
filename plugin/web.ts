// The page's side: while its person uses Pi here, the server is told, so their phone stays quiet.
import { BACKGROUND_CONTEXT, contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { ACTIVE_EVERY_MS, Activity } from "./own.ts";
import { mobilePlugin } from "./plugin.ts";

const INPUTS = ["pointerdown", "keydown", "wheel", "focus"] as const;

export default defineFacet((host) => {
	contribute(host, mobilePlugin.id("activity-page"), (self) => {
		const activity = self.get(Activity, {});
		self.open(
			async () => {
				let last = 0;
				const used = () => {
					if (document.visibilityState !== "visible" || Date.now() - last < ACTIVE_EVERY_MS) return;
					last = Date.now();
					// Best effort: offline, the phone simply gets its notification.
					activity.active(BACKGROUND_CONTEXT).catch(() => {});
				};
				for (const input of INPUTS) window.addEventListener(input, used, { capture: true, passive: true });
				used();
				return () => {
					for (const input of INPUTS) window.removeEventListener(input, used, { capture: true });
				};
			},
			(stop) => stop(),
		);
	});
});
