// Signing in through Radius: a code approved in the phone's own browser, then which Pi, where the account has several.
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useAccount } from "./account";
import { type Credential, type DeviceCode, type RadiusPi, RadiusSession, startSignIn, waitForApproval } from "./radius";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

type Step =
  | { readonly kind: "start" }
  | { readonly kind: "asking" }
  | { readonly kind: "code"; readonly code: DeviceCode }
  | { readonly kind: "pis"; readonly credential: Credential; readonly pis: readonly RadiusPi[] };

const START: Step = { kind: "start" };

export function RadiusSignIn({ disabled }: { readonly disabled: boolean }) {
  const theme = useTheme();
  const { keep } = useAccount();
  const [step, setStep] = useState<Step>(START);
  const [error, setError] = useState<string>();
  const running = useRef<AbortController>(undefined);
  useEffect(() => () => running.current?.abort(), []);

  const choose = ({ server, organization, name }: RadiusPi, credential: Credential) =>
    keep({ kind: "radius", server, organization, name }, credential);

  const start = async () => {
    running.current?.abort();
    const run = new AbortController();
    running.current = run;
    setError(undefined);
    setStep({ kind: "asking" });
    try {
      const code = await startSignIn();
      if (run.signal.aborted) return;
      setStep({ kind: "code", code });
      void WebBrowser.openBrowserAsync(code.uri).catch(() => {});
      const credential = await waitForApproval(code, run.signal);
      if (run.signal.aborted) return;
      // iOS closes it; on Android the person comes back with the browser's own ✕.
      await WebBrowser.dismissBrowser()?.catch(() => {});
      // One of its own: the credential may be renewed here, and only the account's is kept.
      let latest = credential;
      const pis = await new RadiusSession(credential, async (next) => void (latest = next)).pis();
      if (run.signal.aborted) return;
      const online = pis.filter((pi) => pi.online);
      if (pis.length === 0) throw new Error("Esa cuenta de Radius no tiene ningún Pi con acceso remoto.");
      if (online.length === 1) await choose(online[0]!, latest);
      else setStep({ kind: "pis", credential: latest, pis });
    } catch (failure) {
      if (run.signal.aborted) return;
      setStep(START);
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  const cancel = () => {
    running.current?.abort();
    setStep(START);
  };

  if (step.kind === "code")
    return (
      <View style={{ gap: 12 }}>
        <Text style={{ color: theme.text, fontSize: 17, lineHeight: 25 }}>
          Entrá a Radius en el navegador y aprobá este código. Comprobá que sea el mismo:
        </Text>
        <Text
          selectable
          accessibilityLabel={`Código ${step.code.code.split("").join(" ")}`}
          style={{ color: theme.text, fontSize: 30, fontWeight: "700", letterSpacing: 3, textAlign: "center" }}
        >
          {step.code.code}
        </Text>
        <Button label="Abrir el navegador" onPress={() => void WebBrowser.openBrowserAsync(step.code.uri)} />
        <Button plain label="Cancelar" onPress={cancel} />
      </View>
    );
  if (step.kind === "pis")
    return (
      <View style={{ gap: 4 }}>
        <Text style={{ color: theme.text, fontSize: 17 }}>¿Qué Pi querés abrir?</Text>
        {step.pis.map((pi) => (
          <Pressable
            key={`${pi.organization}/${pi.server}`}
            accessibilityRole="button"
            onPress={() => void choose(pi, step.credential)}
            style={{ minHeight: 48, justifyContent: "center" }}
          >
            <Text style={{ color: theme.accent, fontSize: 17 }}>{pi.name}</Text>
            <Text style={{ color: theme.dim, fontSize: 14 }}>{pi.online ? "En línea" : "Sin conexión"}</Text>
          </Pressable>
        ))}
        <Button plain label="Cancelar" onPress={cancel} />
      </View>
    );
  return (
    <View style={{ gap: 8 }}>
      <Button
        label="Entrar con Radius"
        onPress={() => void start()}
        busy={step.kind === "asking"}
        disabled={disabled}
      />
      <Notice text={error} />
    </View>
  );
}
