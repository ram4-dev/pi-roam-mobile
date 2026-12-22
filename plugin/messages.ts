// The texts people read on Pi's page.
import { mobilePlugin } from "./plugin.ts";

export const messages = mobilePlugin.messages({
	en: {
		section: "This phone",
		sectionText: "Choose what notifies you on this phone, try a notification or sign the app out.",
		open: "Phone settings",
	},
	es: {
		section: "Este teléfono",
		sectionText: "Elegí qué te avisa en este teléfono, probá una notificación o cerrá la sesión de la app.",
		open: "Ajustes del teléfono",
	},
});
