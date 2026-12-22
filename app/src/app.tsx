// The app: signed out it is the connect screen; signed in, a native stack over the sessions.
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AccountProvider, useAccount } from "./account";
import { ConnectScreen } from "./connect-screen";
import { NewSessionScreen } from "./new-session-screen";
import { applySettings, openedBy, readSettings } from "./push";
import { SessionScreen } from "./session-screen";
import { SessionsScreen } from "./sessions-screen";
import { SettingsScreen } from "./settings-screen";
import { useTheme } from "./theme";
import { WebScreen } from "./web-screen";

export type Routes = {
  Connect: undefined;
  Sessions: undefined;
  Session: { session: string; conversation: string; name: string };
  NewSession: undefined;
  Settings: undefined;
  Web: { path: string; title: string };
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
    if (account) readSettings().then((settings) => applySettings(api, settings, true)).catch(() => {});
  }, [account, api]);

  // A tap opens its session, also one that started the app: once signed in and drawn.
  useEffect(() => {
    const opened = openedBy(tapped);
    const id = tapped?.notification.request.identifier;
    if (!ready || !account || opened === undefined || handled.current === id) return;
    handled.current = id;
    Notifications.clearLastNotificationResponse();
    navigation.navigate("Session", opened);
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
            <Stack.Screen name="Sessions" component={SessionsScreen} options={{ title: "Sesiones" }} />
            <Stack.Screen
              name="Session"
              component={SessionScreen}
              getId={({ params }) => params.session}
              options={({ route }) => ({ title: route.params.name })}
            />
            <Stack.Screen
              name="NewSession"
              component={NewSessionScreen}
              options={{ title: "Nueva sesión", presentation: "modal" }}
            />
            <Stack.Screen name="Settings" component={SettingsScreen} options={{ title: "Ajustes" }} />
            <Stack.Screen name="Web" component={WebScreen} options={({ route }) => ({ title: route.params.title })} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
