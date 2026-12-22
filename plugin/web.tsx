// The page's side: while its person uses Pi on a computer the server is told, so their phone stays quiet; in the phone
// app, what the app needs of the page (`phone.tsx`).
import { BACKGROUND_CONTEXT, contribute, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { pageHold, SettingsIcon } from "@earendil-works/pi-roam/v1/web";
import { preferenceSection } from "@earendil-works/pi-roam/v1/web/preferences";
import { messages } from "./messages.ts";
import { ACTIVE_EVERY_MS, Activity } from "./own.ts";
import { inApp, PhoneHold, PhoneSection } from "./phone.tsx";
import { mobilePlugin } from "./plugin.ts";

const INPUTS = ["pointerdown", "keydown", "wheel", "focus"] as const;

export default defineFacet((host, self) => {
	self.contribute(Translations, messages.translations);
	if (inApp) {
		pageHold(self, PhoneHold);
		preferenceSection(self, {
			name: "phone",
			title: messages.message("section"),
			icon: SettingsIcon,
			component: PhoneSection,
		});
	}
	// A phone or tablet is no computer: someone who writes there and puts it away wants the answer's notification.
	if (inApp || !window.matchMedia("(any-hover: hover)").matches) return;
	contribute(host, mobilePlugin.id("activity-page"), (object) => {
		const activity = object.get(Activity, {});
		object.open(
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
