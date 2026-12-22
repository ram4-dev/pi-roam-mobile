// The app: signed out it is the connect screen; signed in, Pi's page with the phone's settings over it.
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AccountProvider, useAccount } from "./account";
import { ConnectScreen } from "./connect-screen";
import { keepRegistered } from "./keep-registered";
import { PiScreen } from "./pi-screen";
import { applySettings, openedBy, readSettings } from "./push";
import { SettingsScreen } from "./settings-screen";
import { useTheme } from "./theme";

export type Routes = {
  Connect: undefined;
  /** Pi's page; `session` is the one a tapped notification names, `at` the tap. */
  Pi: { session: string; at: string } | undefined;
  Settings: undefined;
};
export type ScreenProps<R extends keyof Routes> = NativeStackScreenProps<Routes, R>;

const Stack = createNativeStackNavigator<Routes>();

void SplashScreen.preventAutoHideAsync();

export function App() {
  return (
    <SafeAreaProvider>
      <AccountProvider>
        <Navigation />
      </AccountProvider>
    </SafeAreaProvider>
  );
}

function Navigation() {
  const { account, api } = useAccount();
  const theme = useTheme();
  const navigation = useNavigationContainerRef<Routes>();
  const [ready, setReady] = useState(false);
  const tapped = Notifications.useLastNotificationResponse();
  const handled = useRef<string>(undefined);

  useEffect(() => {
    if (account !== undefined) void SplashScreen.hideAsync();
  }, [account]);

  // The Expo token may have changed since the last start, so it is registered again at each.
  useEffect(() => {
    if (!account) return;
    // The system's question comes once; a "no" is asked again only from the settings.
    let ask = true;
    const registering = keepRegistered(async () => {
      const first = ask;
      ask = false;
      return applySettings(api, await readSettings(), first);
    });
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") registering.front();
    });
    if (AppState.currentState === "active") registering.front();
    return () => {
      listening.remove();
      registering.stop();
    };
  }, [account, api]);

  // A tap opens its session, also one that started the app: once signed in and drawn.
  useEffect(() => {
    const opened = openedBy(tapped);
    const id = tapped?.notification.request.identifier;
    if (!ready || !account || opened === undefined || handled.current === id) return;
    handled.current = id;
    Notifications.clearLastNotificationResponse();
    navigation.navigate("Pi", { session: opened, at: id ?? "" }, { pop: true });
  }, [tapped, ready, account, navigation]);

  if (account === undefined) return null;
  const base = theme.dark ? DarkTheme : DefaultTheme;
  const colors = {
    ...base.colors,
    primary: theme.accent,
    background: theme.back,
    card: theme.back,
    text: theme.text,
    border: theme.line,
  };
  return (
    <NavigationContainer ref={navigation} onReady={() => setReady(true)} theme={{ ...base, colors }}>
      <StatusBar style="auto" />
      <Stack.Navigator screenOptions={{ headerShadowVisible: false, headerBackButtonDisplayMode: "minimal" }}>
        {account === null ? (
          <Stack.Screen name="Connect" component={ConnectScreen} options={{ headerShown: false }} />
        ) : (
          <>
            <Stack.Screen name="Pi" component={PiScreen} options={{ headerShown: false }} />
            {/* Over Pi's page, which stays in the window: Android hears no page out of it, and through Radius these
                settings ask the Pi by its page. */}
            <Stack.Screen
              name="Settings"
              component={SettingsScreen}
              options={{
                title: "Ajustes",
                presentation: "transparentModal",
                animation: "slide_from_right",
                contentStyle: { backgroundColor: theme.back },
              }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
