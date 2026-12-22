// The phone app's side of the page. The app shows Pi's own page and says so in the browser's name; there the page opens
// the session of a tapped notification without loading again, and offers the way to the phone's own settings.
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { useLinks, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { messages } from "./messages.ts";

/** Whether the page is shown by the phone app. */
export const inApp = navigator.userAgent.includes("PiRoamApp/");

/** What the app asks the page (an event of the window, its detail a session's id). The app hears the page by messages. */
const OPEN = "piroam-open";

type AppWindow = Window & {
	/** Set while the page answers `piroam-open`; without it the app loads the session's address instead. */
	piRoamOpens?: true;
	ReactNativeWebView?: { postMessage(message: string): void };
};
const app = window as AppWindow;

/** Opens the session a tapped notification names. Draws nothing. */
export function PhoneHold() {
	const links = useLinks();
	useEffect(() => {
		const open = (event: Event) => {
			const session: unknown = (event as CustomEvent).detail;
			if (typeof session === "string") links.open({ kind: "workspace", workspace: session as WorkspaceId });
		};
		window.addEventListener(OPEN, open);
		app.piRoamOpens = true;
		return () => {
			delete app.piRoamOpens;
			window.removeEventListener(OPEN, open);
		};
	}, [links]);
	return null;
}

/** The section of the person's settings, shown in the app alone. */
export function PhoneSection() {
	const { t } = useMessages(messages);
	return (
		<Stack gap="medium">
			<Text>{t("sectionText")}</Text>
			<Button onClick={() => app.ReactNativeWebView?.postMessage(JSON.stringify({ type: "settings" }))}>
				{t("open")}
			</Button>
		</Stack>
	);
}
