// A new session: where, and its first message. It starts with that place's session defaults (model, folder).
import { useHeaderHeight } from "@react-navigation/elements";
import { randomUUID } from "expo-crypto";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "./account";
import type { Place } from "./api";
import type { ScreenProps } from "./app";
import { useTheme } from "./theme";
import { Button, Notice } from "./ui";

export function NewSessionScreen({ navigation }: ScreenProps<"NewSession">) {
  const { api, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const [places, setPlaces] = useState<Place[]>();
  const [place, setPlace] = useState<string>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // Kept over a failed send, so trying again makes no second session.
  const made = useRef<{ readonly place: string; readonly session: string }>(undefined);
  const requestId = useRef(randomUUID());

  useEffect(() => {
    api.places().then(
      (answer) => {
        setPlaces(answer.places);
        setPlace(answer.places[0]?.workspace);
      },
      (failure: unknown) => setError(failed(failure)),
    );
  }, [api, failed]);

  const start = async () => {
    if (place === undefined) return;
    setBusy(true);
    setError(undefined);
    try {
      const name = text.trim().split("\n")[0]!.slice(0, 80);
      if (made.current?.place !== place) made.current = { place, session: (await api.make(place, name)).session };
      const { session } = made.current;
      await api.send(session, "1", text, requestId.current);
      navigation.replace("Session", { session, conversation: "1", name });
    } catch (failure) {
      setError(failed(failure));
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16, gap: 16 }}
      >
        <TextInput
          accessibilityLabel="Primer mensaje"
          autoFocus
          multiline
          placeholder="¿Qué querés que haga el agente?"
          placeholderTextColor={theme.dim}
          value={text}
          onChangeText={setText}
          style={{
            color: theme.text,
            backgroundColor: theme.card,
            borderRadius: 14,
            padding: 14,
            minHeight: 120,
            maxHeight: 240,
            fontSize: 17,
            textAlignVertical: "top",
          }}
        />
        <Notice text={error} />
        <Button
          label="Empezar"
          onPress={() => void start()}
          busy={busy}
          disabled={text.trim() === "" || place === undefined}
        />
        <Text accessibilityRole="header" style={{ color: theme.dim, fontSize: 15 }}>
          Dónde
        </Text>
        {places === undefined && error === undefined && <ActivityIndicator color={theme.dim} />}
        {places?.length === 0 && (
          <Text style={{ color: theme.text, fontSize: 16 }}>No tenés permiso para crear sesiones en ningún lugar.</Text>
        )}
        {places?.map(({ workspace, name, path }) => (
          <Pressable
            key={workspace}
            accessibilityRole="radio"
            accessibilityState={{ checked: workspace === place }}
            disabled={busy}
            onPress={() => setPlace(workspace)}
            style={{ minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 }}
          >
            <Text style={{ color: theme.accent, fontSize: 18, width: 20 }}>{workspace === place ? "●" : "○"}</Text>
            <Text numberOfLines={1} style={{ color: theme.text, fontSize: 17, flex: 1 }}>
              {[...path, name].join(" / ")}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
