import { existsSync } from "node:fs";
import type { ExpoConfig } from "expo/config";

// Your own identifiers and Expo project: see ../README.md, "Compilar la app".
const id = process.env.PI_APP_ID ?? "dev.ram4.piroam";
const project = process.env.EAS_PROJECT_ID;
// On EAS the file comes as a secret file variable; locally it sits beside this one.
const googleServices = process.env.GOOGLE_SERVICES_JSON ?? "./google-services.json";

const config: ExpoConfig = {
  name: "Pi Roam",
  slug: "pi-roam-mobile",
  scheme: "piroam",
  version: "0.4.0",
  orientation: "default",
  platforms: ["ios", "android"],
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  ios: {
    bundleIdentifier: id,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: id,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive.png",
      monochromeImage: "./assets/adaptive.png",
      backgroundColor: "#17171a",
    },
    // The sign-in must not travel in a device backup.
    allowBackup: false,
    blockedPermissions: [
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
    ],
    ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
  },
  plugins: [
    "expo-system-ui",
    ["expo-splash-screen", { image: "./assets/adaptive.png", imageWidth: 180, backgroundColor: "#17171a" }],
    ["expo-notifications", { icon: "./assets/notification.png", color: "#6d5bd0", defaultChannel: "sessions" }],
    [
      "expo-camera",
      {
        cameraPermission: "Para escanear el código QR con el que Pi inicia sesión en este teléfono.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    ["expo-secure-store", { faceIDPermission: false }],
    // Plain http only for a build that talks to a Pi on localhost (`adb reverse`).
    ["expo-build-properties", { android: { usesCleartextTraffic: process.env.PI_LOCALHOST === "1" } }],
  ],
  extra: { eas: { projectId: project } },
};

export default config;
