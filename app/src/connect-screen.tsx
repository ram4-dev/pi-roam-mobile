// Signing in: through Radius, from any network; or with the QR (or the link) of Pi's "Sign in another device", at the
// Pi's own address.
import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef, useState } from "react";
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAccount } from "./account";
import { signIn } from "./api";
import { RadiusSignIn } from "./radius-sign-in";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

export function ConnectScreen() {
  const theme = useTheme();
  const { keep } = useAccount();
  const [permission, askPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The camera reports a code many times a second, and a link works once.
  const taken = useRef(false);

  const enter = async (text: string) => {
    if (taken.current) return;
    taken.current = true;
    setScanning(false);
    setBusy(true);
    setError(undefined);
    try {
      await keep(await signIn(text));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      taken.current = false;
      setBusy(false);
    }
  };

  const scan = async () => {
    setError(undefined);
    const { granted } = permission?.granted ? permission : await askPermission();
    if (granted) setScanning(true);
    else setError("Sin permiso para la cámara, pegá el enlace acá abajo.");
  };

  if (scanning)
    return (
      <View style={{ flex: 1, backgroundColor: "black" }}>
        <CameraView
          style={{ flex: 1 }}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => void enter(data)}
        />
        <SafeAreaView edges={["bottom"]} style={{ backgroundColor: theme.back, padding: 12 }}>
          <Button plain label="Cancelar" onPress={() => setScanning(false)} />
        </SafeAreaView>
      </View>
    );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.back }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, gap: 20 }}
        >
          <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 32, fontWeight: "700" }}>
            Conectá tu Pi
          </Text>
          <Text style={{ color: theme.dim, fontSize: 17, lineHeight: 25 }}>
            Con Radius entrás desde cualquier red, con la misma cuenta que usa tu Pi.
          </Text>
          <RadiusSignIn disabled={busy} />
          <View style={{ height: 1, backgroundColor: theme.line }} />
          <Text style={{ color: theme.dim, fontSize: 16, lineHeight: 23 }}>
            Con Tailscale nadie en el medio puede ver lo que pasa. En tu Pi abrí Tu configuración → Inicios de sesión y
            seguridad → Iniciar sesión en otro dispositivo.
          </Text>
          <Button plain label="Escanear código" onPress={() => void scan()} busy={busy} />
          <TextInput
            accessibilityLabel="Enlace de inicio de sesión"
            placeholder="O pegá el enlace"
            placeholderTextColor={theme.dim}
            value={link}
            onChangeText={setLink}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={{
              color: theme.text,
              backgroundColor: theme.card,
              borderColor: theme.line,
              borderWidth: 1,
              borderRadius: 12,
              minHeight: 48,
              paddingHorizontal: 14,
              fontSize: 16,
            }}
          />
          {link.trim() !== "" && <Button plain label="Conectar" onPress={() => void enter(link)} disabled={busy} />}
          <Notice text={error} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
