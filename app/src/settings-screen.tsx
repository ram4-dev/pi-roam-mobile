// Notifications, the full Pi, and signing out.
import { useEffect, useRef, useState } from "react";
import { Alert, Linking, ScrollView, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "./account";
import type { ScreenProps } from "./app";
import { applySettings, type PushSettings, readSettings } from "./push";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

const SWITCHES: readonly { readonly key: keyof PushSettings; readonly label: string; readonly hint?: string }[] = [
  { key: "answers", label: "Cuando un agente responde" },
  { key: "failures", label: "Cuando un agente falla" },
  {
    key: "quietWhileActive",
    label: "En silencio si estoy usando Pi en la compu",
  },
  {
    key: "preview",
    label: "Mostrar el comienzo de la respuesta",
    hint: "El texto pasa por los servidores de Expo y de Apple o Google.",
  },
];

export function SettingsScreen({ navigation }: ScreenProps<"Settings">) {
  const { account, api, leave, forget, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState<PushSettings>();
  const [problem, setProblem] = useState<string>();
  const [tested, setTested] = useState(false);
  const [busy, setBusy] = useState<"test" | "leave">();
  // One change at a time, in order: the last one wins at the Pi too.
  const turn = useRef<Promise<unknown>>(Promise.resolve());

  const apply = (next: PushSettings, ask: boolean) => {
    turn.current = turn.current.then(() =>
      applySettings(api, next, ask).then(setProblem, (error: unknown) => setProblem(failed(error))),
    );
  };
  // Once, as the screen opens.
  useEffect(() => {
    void readSettings().then((kept) => {
      setSettings(kept);
      apply(kept, false);
    });
  }, []);
  const change = (key: keyof PushSettings, value: boolean) => {
    if (settings === undefined) return;
    const next = { ...settings, [key]: value };
    setSettings(next);
    setTested(false);
    apply(next, true);
  };

  const test = async () => {
    setBusy("test");
    setTested(false);
    try {
      await turn.current;
      await api.test();
      setTested(true);
    } catch (error) {
      setProblem(failed(error));
    } finally {
      setBusy(undefined);
    }
  };

  const signOut = () =>
    Alert.alert("¿Cerrar sesión en este teléfono?", "Para volver a entrar vas a necesitar otro código de tu Pi.", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Cerrar sesión",
        style: "destructive",
        onPress: () => {
          setBusy("leave");
          leave().catch(() => {
            setBusy(undefined);
            Alert.alert(
              "No se pudo avisar a tu Pi",
              "Si la olvidás solo acá, cerrala también en tu Pi, en Inicios de sesión y seguridad.",
              [
                { text: "Cancelar", style: "cancel" },
                { text: "Olvidar igual", style: "destructive", onPress: () => void forget() },
              ],
            );
          });
        },
      },
    ]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 12 }}>
      <Row label="Notificaciones" value={settings?.on ?? false} onChange={(value) => change("on", value)} />
      {settings?.on &&
        SWITCHES.map(({ key, label, hint }) => (
          <Row
            key={key}
            label={label}
            {...(hint === undefined ? {} : { hint })}
            value={settings[key]}
            onChange={(value) => change(key, value)}
          />
        ))}
      <Notice text={problem}>
        {problem?.includes("ajustes del teléfono") && (
          <Button plain label="Abrir ajustes" onPress={() => void Linking.openSettings()} />
        )}
      </Notice>
      {settings?.on && problem === undefined && (
        <Button plain label="Probar notificación" busy={busy === "test"} onPress={() => void test()} />
      )}
      {tested && (
        <Text accessibilityLiveRegion="polite" style={{ color: theme.dim, textAlign: "center" }}>
          Enviada. Tendría que llegar en unos segundos.
        </Text>
      )}
      <View style={{ height: 1, backgroundColor: theme.line, marginVertical: 8 }} />
      <Text style={{ color: theme.dim, fontSize: 15 }}>
        {account?.name} en {account?.origin.replace(/^https?:\/\//, "")}
      </Text>
      <Button plain label="Abrir Pi completo" onPress={() => navigation.navigate("Web", { path: "/", title: "Pi" })} />
      <Button danger label="Cerrar sesión" busy={busy === "leave"} onPress={signOut} />
    </ScrollView>
  );
}

function Row({
  label,
  hint,
  value,
  onChange,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly value: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: theme.text, fontSize: 17 }}>{label}</Text>
        {hint !== undefined && <Text style={{ color: theme.dim, fontSize: 14 }}>{hint}</Text>}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        trackColor={{ true: theme.accent, false: theme.line }}
        thumbColor="#ffffff"
      />
    </View>
  );
}
