// Pi's own page, for what this app doesn't draw (boards, files, terminals, settings), signed in as this phone.
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";
import { useAccount } from "./account";
import type { ScreenProps } from "./app";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

export function WebScreen({ route }: ScreenProps<"Web">) {
  const { account } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const view = useRef<WebView<object>>(null);
  const [back, setBack] = useState(false);

  // Android's Back moves through the page's history first.
  useEffect(() => {
    if (!back) return;
    const listening = BackHandler.addEventListener("hardwareBackPress", () => {
      view.current?.goBack();
      return true;
    });
    return () => listening.remove();
  }, [back]);

  if (!account) return null;
  const { origin, token } = account;
  // Where Pi's page keeps its sign-in; given to the Pi's own origin alone.
  const keep = `if (location.origin === ${JSON.stringify(origin)}) localStorage.setItem("pi.sign-in", ${JSON.stringify(token)}); true;`;
  return (
    <View style={{ flex: 1, paddingBottom: insets.bottom, backgroundColor: theme.back }}>
      <WebView<object>
        ref={view}
        source={{ uri: origin + route.params.path }}
        originWhitelist={["*"]}
        injectedJavaScriptBeforeContentLoaded={keep}
        // Nothing of the page outlives the screen: the sign-in stays in the Keychain or Keystore alone.
        incognito
        allowsBackForwardNavigationGestures
        setSupportMultipleWindows={false}
        startInLoadingState
        renderLoading={() => (
          <View style={{ position: "absolute", inset: 0, justifyContent: "center", backgroundColor: theme.back }}>
            <ActivityIndicator color={theme.dim} />
          </View>
        )}
        renderError={() => (
          <View style={{ position: "absolute", inset: 0, justifyContent: "center", backgroundColor: theme.back }}>
            <Notice text="No se pudo abrir tu Pi.">
              <Button plain label="Reintentar" onPress={() => view.current?.reload()} />
            </Notice>
          </View>
        )}
        onNavigationStateChange={({ canGoBack }) => setBack(canGoBack)}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          // Frames (widgets) load where they are; the page itself never leaves the Pi.
          if (isTopFrame === false || url === origin || url.startsWith(`${origin}/`) || url === "about:blank") return true;
          if (/^https?:\/\//i.test(url)) Linking.openURL(url).catch(() => {});
          return false;
        }}
      />
    </View>
  );
}
