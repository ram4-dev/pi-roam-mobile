// Pi itself: its own page, the whole screen, signed in as this phone. The app adds what a page can't do here: the
// notifications' way in, Android's Back, and room for the system's bars and the keyboard.
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, BackHandler, Keyboard, Linking, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { useAccount } from "./account";
import { useAddress } from "./address";
import type { ScreenProps } from "./app";
import { isDark, leaves, openScript, readMessage, SIGN_IN_AGAIN_SCRIPT, shownAt, startScript, staysIn } from "./page";
import { setShown } from "./push";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

/** Coding: the app of Pi with the captains, the projects and the sessions. */
const START = "/?app=pi.coding.app";

export function PiScreen({ route, navigation }: ScreenProps<"Pi">) {
  const { account, api, line, forget, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const view = useRef<WebView<object>>(null);
  const [back, setBack] = useState(false);
  const [canvas, setCanvas] = useState<string>();
  const path = useRef("/");
  const loaded = useRef(false);
  const { session: asked, at } = route.params ?? {};
  const { address, error, open, stale } = useAddress(asked === undefined ? START : `/at/w/${asked}`);
  const radius = account?.kind === "radius";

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

  // The sign-in may have ended at the Pi, or on its page: the first screen is back then. Through Radius the page makes
  // another itself (`signInAgain`, by the answer's 401).
  const check = useCallback(() => {
    api.me().catch((error: unknown) => {
      if (!radius) failed(error);
    });
  }, [api, radius, failed]);
  const signedInAgain = useRef(0);
  const signInAgain = () => {
    // A sign-in refused right after it was made is no ended one.
    if (Date.now() - signedInAgain.current < 30_000) return;
    signedInAgain.current = Date.now();
    line.gone();
    view.current?.injectJavaScript(SIGN_IN_AGAIN_SCRIPT);
  };
  /** Opens the page where it is, with a fresh grant. */
  const reopen = useCallback(() => {
    if (!open(path.current === "/" ? START : path.current, false)) return;
    loaded.current = false;
    line.gone();
  }, [open, line]);
  useEffect(() => {
    const listening = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setShown(shownAt(path.current));
        if (stale()) reopen();
        else check();
      } else setShown(undefined);
    });
    return () => {
      listening.remove();
      setShown(undefined);
    };
  }, [check, stale, reopen]);

  if (!account) return null;
  const token = account.kind === "radius" ? undefined : account.token;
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
      <StatusBar style={(canvas === undefined ? theme.dark : isDark(canvas)) ? "light" : "dark"} />
      {address === undefined ? (
        <View style={cover}>
          {error === undefined ? (
            <ActivityIndicator color={theme.dim} />
          ) : (
            <Notice text={error}>
              <Button plain label="Reintentar" onPress={() => open(START)} />
              <Button plain label="Ajustes" onPress={() => navigation.navigate("Settings")} />
            </Notice>
          )}
        </View>
      ) : (
        <WebView<object>
          key={address.n}
          ref={view}
          source={{ uri: address.uri }}
          originWhitelist={["*"]}
          applicationNameForUserAgent="PiRoamApp/0.3"
          injectedJavaScriptBeforeContentLoaded={startScript(address.origin, token)}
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
              <Notice
                text={
                  radius
                    ? "No se pudo abrir tu Pi. Revisá la conexión y que el servidor esté encendido."
                    : "No se pudo abrir tu Pi. Revisá que Tailscale esté conectado y que el servidor esté encendido."
                }
              >
                <Button plain label="Reintentar" onPress={() => open(START)} />
                <Button plain label="Ajustes" onPress={() => navigation.navigate("Settings")} />
              </Notice>
            </View>
          )}
          onLoadEnd={() => {
            loaded.current = true;
            openAsked();
            check();
          }}
          // Radius's grant ended before its time.
          onHttpError={({ nativeEvent }) => {
            if (radius && nativeEvent.statusCode === 401 && staysIn(address.origin, nativeEvent.url)) reopen();
          }}
          onNavigationStateChange={({ canGoBack }) => setBack(canGoBack)}
          onMessage={({ nativeEvent }) => {
            // Only the Pi's own page is heard.
            if (!staysIn(address.origin, nativeEvent.url)) return;
            const message = readMessage(nativeEvent.data);
            if (message?.type === "answer") {
              line.answered(message);
              if (message.status === 401) signInAgain();
            } else if (message?.type === "settings") navigation.navigate("Settings");
            else if (message?.type === "canvas") setCanvas(message.color);
            else if (message?.type === "path") {
              path.current = message.path;
              // The page says where it is once it is signed in.
              if (radius && message.start) line.ready((script) => view.current?.injectJavaScript(script));
              setShown(shownAt(message.path));
            }
          }}
          onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
            // Frames (widgets) load where they are; the page itself never leaves the Pi.
            if (isTopFrame === false) return true;
            // Signed out on the page: Radius would show its own page there.
            if (radius && leaves(address.origin, url)) {
              void forget();
              return false;
            }
            if (staysIn(address.origin, url)) return true;
            if (/^(https?|mailto):/i.test(url)) Linking.openURL(url).catch(() => {});
            return false;
          }}
          // The system took the page's memory while the app was away.
          onRenderProcessGone={() => open(path.current === "/" ? START : path.current)}
          onContentProcessDidTerminate={() => view.current?.reload()}
        />
      )}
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
