// The sessions the app lists and the notifier follows: every one the viewer may see, the last active first.

import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { mobilePlugin } from "./plugin.ts";

export const RecentSessions = mobilePlugin.selection("recent-sessions", {
	kinds: [SessionWorkspace],
	depth: "everything",
	sort: [{ by: "touchedAt", dir: "desc" }],
});
