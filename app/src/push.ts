// Notifications on this phone: permission, the Expo token registered with the Pi, and what a tap opens.
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { Api, DeviceSettings } from "./api";

const KEY = "push-settings";

export type PushSettings = DeviceSettings & { readonly on: boolean };

const DEFAULTS: PushSettings = { on: true, answers: true, failures: true, preview: false, quietWhileActive: true };

/** The session on screen: its own answers show there, not as notifications. */
let shown: string | undefined;
export const setShown = (session: string | undefined) => {
  shown = session;
  if (session !== undefined) void dismiss(session);
};

Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const show = request.content.data?.session !== shown || shown === undefined;
    return { shouldShowBanner: show, shouldShowList: show, shouldPlaySound: show, shouldSetBadge: false };
  },
});

async function dismiss(session: string) {
  for (const { request } of await Notifications.getPresentedNotificationsAsync())
    if (request.content.data?.session === session) await Notifications.dismissNotificationAsync(request.identifier);
}

export async function readSettings(): Promise<PushSettings> {
  const kept = await SecureStore.getItemAsync(KEY);
  return kept === null ? DEFAULTS : { ...DEFAULTS, ...(JSON.parse(kept) as Partial<PushSettings>) };
}

/**
 * Makes the Pi notify this phone as `settings` say. Answers why it can't, in the reader's words, or `undefined` once
 * it does; `ask` shows the system's permission question when it was never answered.
 */
export async function applySettings(api: Api, settings: PushSettings, ask: boolean): Promise<string | undefined> {
  await SecureStore.setItemAsync(KEY, JSON.stringify(settings));
  const { on, ...wanted } = settings;
  if (!on) {
    await api.unregister();
    return undefined;
  }
  if (!Device.isDevice) return "Las notificaciones necesitan un teléfono real.";
  const projectId: unknown = Constants.expoConfig?.extra?.eas?.projectId;
  if (typeof projectId !== "string") return "Esta compilación no tiene proyecto de Expo (EAS_PROJECT_ID).";
  if (Platform.OS === "android")
    await Notifications.setNotificationChannelAsync("sessions", {
      name: "Sesiones",
      importance: Notifications.AndroidImportance.HIGH,
      // On the lock screen: that there is an answer, not what it says.
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
    });
  let { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted && canAskAgain && ask) ({ granted, canAskAgain } = await Notifications.requestPermissionsAsync());
  if (!granted) return "Las notificaciones están bloqueadas en los ajustes del teléfono.";
  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (error) {
    return `El teléfono no obtuvo su token de notificaciones: ${error instanceof Error ? error.message : String(error)}`;
  }
  await api.register({ ...wanted, token, platform: Platform.OS });
  return undefined;
}

export async function forgetPushes(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
  await Notifications.dismissAllNotificationsAsync();
}

export type Opened = { readonly session: string; readonly conversation: string; readonly name: string };

/** The session a tapped notification names; its data is outside input. */
export function openedBy(response: Notifications.NotificationResponse | null | undefined): Opened | undefined {
  const { session, conversation, name } = response?.notification.request.content.data ?? {};
  if (typeof session !== "string" || !/^[\w-]+$/.test(session)) return undefined;
  return {
    session,
    conversation: typeof conversation === "string" && /^\d+$/.test(conversation) ? conversation : "1",
    name: typeof name === "string" ? name : "Sesión",
  };
}
