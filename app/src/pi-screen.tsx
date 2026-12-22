// Pi itself: its own page, the whole screen, signed in as this phone. The app adds what a page can't do here: the
// notifications' way in, Android's Back, and room for the system's bars and the keyboard.
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, BackHandler, Keyboard, Linking, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { useAccount } from "./account";
import type { ScreenProps } from "./app";
import { isDark, openScript, readMessage, shownAt, startScript, staysIn } from "./page";
import { setShown } from "./push";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

/** Coding: the app of Pi with the captains, the projects and the sessions. */
const START = "/?app=pi.coding.app";

export function PiScreen({ route, navigation }: ScreenProps<"Pi">) {
  const { account, api, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const view = useRef<WebView<object>>(null);
  const [back, setBack] = useState(false);
  const [canvas, setCanvas] = useState<string>();
  const path = useRef("/");
  const loaded = useRef(false);
  const { session: asked, at } = route.params ?? {};
  const [start] = useState(() => (asked === undefined ? START : `/at/w/${asked}`));

  // Each tap on a notification is a new `at`, also for the session it named before. One that comes while the page
  // loads (it started the app) waits for it.
  const opened = useRef(at);
  const openAsked = useCallback(() => {
    if (!loaded.current || asked === undefined || opened.current === at) return;
    opened.current = at;
    view.current?.injectJavaScript(openScript(asked));
  }, [asked, at]);
  useEffect(openAsked, [openAsked]);

  useEffect(() => {
    if (!back) return;
    const listening = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!navigation.isFocused()) return false;
      view.current?.goBack();
      return true;
    });
    return () => listening.remove();
  }, [back, navigation]);

  // The sign-in may have ended at the Pi, or on its page: the first screen is back then.
  const check = useCallback(() => void api.me().catch(failed), [api, failed]);
  useEffect(() => {
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setShown(shownAt(path.current));
        check();
      } else setShown(undefined);
    });
    return () => {
      listening.remove();
      setShown(undefined);
    };
  }, [check]);

  if (!account) return null;
  const { origin, token } = account;
  const behind = canvas ?? theme.back;
  const cover = { position: "absolute", inset: 0, justifyContent: "center", backgroundColor: theme.back } as const;
  return (
    <View
      style={{
        flex: 1,
        paddingTop: insets.top,
        paddingBottom: keyboard > 0 ? keyboard : insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
        backgroundColor: behind,
      }}
    >
      <StatusBar style={isDark(behind) || (canvas === undefined && theme.dark) ? "light" : "dark"} />
      <WebView<object>
        ref={view}
        source={{ uri: origin + start }}
        originWhitelist={["*"]}
        applicationNameForUserAgent="PiRoamApp/0.2"
        injectedJavaScriptBeforeContentLoaded={startScript(origin, token)}
        style={{ backgroundColor: behind }}
        allowsBackForwardNavigationGestures
        setSupportMultipleWindows={false}
        hideKeyboardAccessoryView
        keyboardDisplayRequiresUserAction={false}
        webviewDebuggingEnabled={__DEV__}
        startInLoadingState
        renderLoading={() => (
          <View style={cover}>
            <ActivityIndicator color={theme.dim} />
          </View>
        )}
        renderError={() => (
          <View style={cover}>
            <Notice text="No se pudo abrir tu Pi. Revisá que Tailscale esté conectado y que el servidor esté encendido.">
              <Button plain label="Reintentar" onPress={() => view.current?.reload()} />
              <Button plain label="Ajustes" onPress={() => navigation.navigate("Settings")} />
            </Notice>
          </View>
        )}
        onLoadEnd={() => {
          loaded.current = true;
          openAsked();
          check();
        }}
        onNavigationStateChange={({ canGoBack }) => setBack(canGoBack)}
        onMessage={({ nativeEvent }) => {
          // Only the Pi's own page is heard.
          if (!staysIn(origin, nativeEvent.url)) return;
          const message = readMessage(nativeEvent.data);
          if (message?.type === "settings") navigation.navigate("Settings");
          else if (message?.type === "canvas") setCanvas(message.color);
          else if (message?.type === "path") {
            path.current = message.path;
            setShown(shownAt(message.path));
          }
        }}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          // Frames (widgets) load where they are; the page itself never leaves the Pi.
          if (isTopFrame === false || staysIn(origin, url)) return true;
          if (/^(https?|mailto):/i.test(url)) Linking.openURL(url).catch(() => {});
          return false;
        }}
        // The system took the page's memory while the app was away.
        onRenderProcessGone={() => view.current?.reload()}
        onContentProcessDidTerminate={() => view.current?.reload()}
      />
    </View>
  );
}

/** How much of the window the keyboard covers now, in points. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    // iOS says it before the keyboard moves, Android only once it moved.
    const ios = Platform.OS === "ios";
    const shows = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", ({ endCoordinates }) =>
      setHeight(endCoordinates.height),
    );
    const hides = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setHeight(0));
    return () => {
      shows.remove();
      hides.remove();
    };
  }, []);
  return height;
}
