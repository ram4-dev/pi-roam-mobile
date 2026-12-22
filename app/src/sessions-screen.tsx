// Every session the person may see, the last active first, live while it is on screen.
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "./account";
import type { Session, Status } from "./api";
import type { ScreenProps } from "./app";
import { usePoll } from "./poll";
import { type Theme, useTheme } from "./theme";
import { ago } from "./time";
import { Button, Notice } from "./ui";

export function SessionsScreen({ navigation }: ScreenProps<"Sessions">) {
  const { api, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [sessions, setSessions] = useState<Session[]>();
  const [error, setError] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [round, setRound] = useState(0);
  const rev = useRef("");

  usePoll(
    String(round),
    async (signal) => {
      const answer = await api.sessions(rev.current, signal);
      if (signal.aborted) return;
      rev.current = answer.rev;
      setSessions(answer.sessions);
      setRefreshing(false);
    },
    (failure) => {
      setError(failure === undefined ? undefined : failed(failure));
      if (failure !== undefined) setRefreshing(false);
    },
  );
  const refresh = () => {
    rev.current = "";
    setRound((before) => before + 1);
  };

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={{ flexDirection: "row" }}>
          <HeaderButton label="Ajustes" text="⚙︎" onPress={() => navigation.navigate("Settings")} />
          <HeaderButton label="Nueva sesión" text="＋" onPress={() => navigation.navigate("NewSession")} />
        </View>
      ),
    });
  }, [navigation]);

  const open = useCallback(
    ({ session, conversation, name }: Session) => navigation.navigate("Session", { session, conversation, name }),
    [navigation],
  );

  return (
    <FlatList
      data={sessions ?? []}
      keyExtractor={({ session }) => session}
      renderItem={({ item }) => <SessionRow session={item} theme={theme} onPress={open} />}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 16 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={theme.dim}
          onRefresh={() => {
            setRefreshing(true);
            refresh();
          }}
        />
      }
      ListHeaderComponent={
        <Notice text={error}>
          <Button plain label="Reintentar" onPress={refresh} />
        </Notice>
      }
      ListEmptyComponent={
        error !== undefined ? undefined : (
          <View style={{ flex: 1, justifyContent: "center", padding: 32, gap: 16 }}>
            {sessions === undefined ? (
              <ActivityIndicator color={theme.dim} />
            ) : (
              <>
                <Text style={{ color: theme.dim, fontSize: 17, textAlign: "center" }}>Todavía no hay sesiones.</Text>
                <Button label="Nueva sesión" onPress={() => navigation.navigate("NewSession")} />
              </>
            )}
          </View>
        )
      }
    />
  );
}

export function HeaderButton({
  label,
  text,
  onPress,
}: {
  readonly label: string;
  readonly text: string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ color: theme.accent, fontSize: text.length > 2 ? 17 : 24 }}>{text}</Text>
    </Pressable>
  );
}

const STATUS: Record<Status, { readonly words: string; readonly color: (theme: Theme) => string }> = {
  failed: { words: "Falló", color: (theme) => theme.danger },
  working: { words: "Trabajando", color: (theme) => theme.busy },
  unread: { words: "Respuesta nueva", color: (theme) => theme.accent },
  idle: { words: "", color: () => "transparent" },
};

function SessionRow({
  session,
  theme,
  onPress,
}: {
  readonly session: Session;
  readonly theme: Theme;
  readonly onPress: (session: Session) => void;
}) {
  const { words, color } = STATUS[session.status];
  const detail = [words, session.place, ago(session.touchedAt)].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${session.name}. ${detail}`}
      onPress={() => onPress(session)}
      android_ripple={{ color: theme.line }}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 64, paddingHorizontal: 16, paddingVertical: 10 }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{ color: theme.text, fontSize: 17, fontWeight: session.status === "unread" ? "700" : "500" }}
        >
          {session.name}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 14 }}>
          {detail}
        </Text>
      </View>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: color(theme) }} />
    </Pressable>
  );
}
