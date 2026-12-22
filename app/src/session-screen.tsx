// One session: its conversation, live as the agent writes, and the composer.
import { useHeaderHeight } from "@react-navigation/elements";
import { useFocusEffect } from "@react-navigation/native";
import Markdown, { type RenderRules } from "@ronradtke/react-native-markdown-display";
import { randomUUID } from "expo-crypto";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAccount } from "./account";
import type { Live, Row } from "./api";
import type { ScreenProps } from "./app";
import { usePoll } from "./poll";
import { setShown } from "./push";
import { HeaderButton } from "./sessions-screen";
import { type Theme, useTheme } from "./theme";
import { Button, Notice } from "./ui";

type Shown = { readonly rows: readonly Row[]; readonly before: number | null; readonly live: Live };

export function SessionScreen({ route, navigation }: ScreenProps<"Session">) {
  const { session, conversation, name } = route.params;
  const { account, api, failed } = useAccount();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const [shown, setShownRows] = useState<Shown>();
  const [error, setError] = useState<string>();
  const [round, setRound] = useState(0);
  const at = useRef({ rev: "", last: 0 });
  const readAt = useRef(0);
  const paging = useRef(false);

  useFocusEffect(
    useCallback(() => {
      setShown(session);
      return () => setShown(undefined);
    }, [session]),
  );

  usePoll(
    `${session}/${conversation}/${round}`,
    async (signal) => {
      const answer = await api.transcript(session, conversation, at.current.rev, at.current.last, signal);
      if (signal.aborted) return;
      at.current = { rev: answer.rev, last: answer.last };
      setShownRows((before) =>
        before === undefined || answer.reset
          ? { rows: answer.rows, before: answer.before, live: answer.live }
          : { ...before, rows: answer.rows.length === 0 ? before.rows : [...before.rows, ...answer.rows], live: answer.live },
      );
      // Seen: the newest final answer (a step that calls tools is none).
      const answered = answer.rows.findLast((row) => row.kind === "assistant" && row.tools === undefined)?.at ?? 0;
      if (answered > readAt.current) {
        readAt.current = answered;
        api.read(session, answered).catch(() => {});
      }
    },
    (failure) => setError(failure === undefined ? undefined : failed(failure)),
  );

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <HeaderButton
          label="Abrir en Pi completo"
          text="Web"
          onPress={() => navigation.navigate("Web", { path: `/w/${session}`, title: name })}
        />
      ),
    });
  }, [navigation, session, name]);

  const earlier = async () => {
    if (paging.current || shown?.before == null) return;
    paging.current = true;
    try {
      const page = await api.earlier(session, conversation, shown.before);
      setShownRows((now) => now && { ...now, rows: [...page.rows, ...now.rows], before: page.before });
    } catch (failure) {
      setError(failed(failure));
    } finally {
      paging.current = false;
    }
  };

  // Drawn from the bottom up: the newest first.
  const rows = useMemo(() => [...(shown?.rows ?? [])].reverse(), [shown?.rows]);
  const live = shown?.live;

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1 }}>
      {shown === undefined ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          {error === undefined && <ActivityIndicator color={theme.dim} />}
        </View>
      ) : (
        <FlatList
          inverted
          data={rows}
          keyExtractor={({ id }) => String(id)}
          renderItem={({ item }) => <RowView row={item} theme={theme} mine={item.author === account?.name} />}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 12, gap: 14 }}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 80 }}
          onEndReached={() => void earlier()}
          onEndReachedThreshold={0.5}
          ListHeaderComponent={live && <LiveView live={live} theme={theme} />}
          ListFooterComponent={shown.before === null ? undefined : <ActivityIndicator color={theme.dim} />}
        />
      )}
      <Notice text={error}>
        {shown === undefined && <Button plain label="Reintentar" onPress={() => setRound((before) => before + 1)} />}
      </Notice>
      <Composer
        busy={live?.busy ?? false}
        bottom={insets.bottom}
        theme={theme}
        onSend={(text, id) => api.send(session, conversation, text, id)}
        onStop={() => api.stop(session, conversation).catch((failure: unknown) => setError(failed(failure)))}
      />
    </KeyboardAvoidingView>
  );
}

const RowView = memo(function RowView({
  row,
  theme,
  mine,
}: {
  readonly row: Row;
  readonly theme: Theme;
  readonly mine: boolean;
}) {
  if (row.kind === "notice")
    return <Text style={{ color: theme.dim, fontSize: 14, textAlign: "center" }}>{row.text}</Text>;
  if (row.kind === "assistant")
    return (
      <View style={{ gap: 6 }}>
        {row.text !== "" && <Words text={row.text} theme={theme} />}
        {row.tools !== undefined && <Tools names={row.tools} theme={theme} />}
        {row.error !== undefined && <Text style={{ color: theme.danger, fontSize: 15 }}>{row.error}</Text>}
      </View>
    );
  const images = row.images === undefined ? "" : row.images === 1 ? "🖼 1 imagen" : `🖼 ${row.images} imágenes`;
  return (
    <View style={{ alignSelf: "flex-end", maxWidth: "88%", gap: 4 }}>
      {row.author !== undefined && !mine && (
        <Text style={{ color: theme.dim, fontSize: 13, textAlign: "right" }}>{row.author}</Text>
      )}
      <View
        style={{
          backgroundColor: row.kind === "person" ? theme.mine : theme.card,
          borderRadius: 16,
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}
      >
        <Text selectable style={{ color: theme.text, fontSize: 16, lineHeight: 23 }}>
          {[row.text, images].filter(Boolean).join("\n")}
        </Text>
      </View>
    </View>
  );
});

function LiveView({ live, theme }: { readonly live: Live; readonly theme: Theme }) {
  if (!live.busy && live.failure === undefined && live.queued.length === 0) return null;
  return (
    <View style={{ gap: 10, paddingTop: 14 }}>
      {live.text !== "" && <Words text={live.text} theme={theme} />}
      {live.busy && (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <ActivityIndicator size="small" color={theme.busy} />
          <Text numberOfLines={1} style={{ color: theme.dim, fontSize: 14, flex: 1 }}>
            {live.tools.length > 0 ? `Usando ${live.tools.join(", ")}` : live.text === "" ? "Pensando…" : "Escribiendo…"}
          </Text>
        </View>
      )}
      {live.failure !== undefined && (
        <Text style={{ color: theme.danger, fontSize: 15 }}>
          El agente se detuvo: {live.failure.detail ?? live.failure.reason}
        </Text>
      )}
      {live.queued.map(({ id, text }) => (
        <Text key={id} numberOfLines={2} style={{ color: theme.dim, fontSize: 14, textAlign: "right" }}>
          En cola: {text}
        </Text>
      ))}
    </View>
  );
}

function Tools({ names, theme }: { readonly names: readonly string[]; readonly theme: Theme }) {
  const counts = new Map<string, number>();
  for (const tool of names) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  const words = [...counts].map(([tool, count]) => (count === 1 ? tool : `${tool} ×${count}`)).join(", ");
  return (
    <Text numberOfLines={2} style={{ color: theme.dim, fontSize: 14 }}>
      Usó {words}
    </Text>
  );
}

function openLink(url: string): void {
  // The agent wrote it: only the web, never another app's scheme.
  if (/^https?:\/\//i.test(url)) Linking.openURL(url).catch(() => {});
}

const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

const rulesFor = (theme: Theme): RenderRules => ({
  // A remote picture would tell its server that the message was read: its words instead.
  image: (node) => <Text key={node.key}>{String(node.attributes.alt ?? "")}</Text>,
  // The library's own link sits above the line, and its code blocks are light in the dark.
  link: (node, children, _parent, styles) => (
    <Text key={node.key} style={styles.link} accessibilityRole="link" onPress={() => openLink(String(node.attributes.href))}>
      {children}
    </Text>
  ),
  fence: (node, _children, _parent, styles) => (
    <ScrollView key={node.key} horizontal style={styles.fence} contentContainerStyle={{ padding: 12 }}>
      <Text selectable style={{ fontFamily: MONO, fontSize: 14, lineHeight: 20, color: theme.text }}>
        {node.content.replace(/\n$/, "")}
      </Text>
    </ScrollView>
  ),
});

function Words({ text, theme }: { readonly text: string; readonly theme: Theme }) {
  const style = useMemo(() => {
    const code = {
      fontFamily: MONO,
      fontSize: 14,
      color: theme.text,
      backgroundColor: theme.card,
      borderColor: theme.line,
    } as const;
    return {
      body: { color: theme.text, fontSize: 16, lineHeight: 24 },
      link: { color: theme.accent },
      code_inline: code,
      code_block: code,
      fence: { ...code, borderWidth: 1, borderRadius: 10, padding: 0, marginVertical: 6 },
      heading1: { fontSize: 22, lineHeight: 30, fontWeight: "700" },
      heading2: { fontSize: 19, lineHeight: 27, fontWeight: "700" },
      heading3: { fontSize: 17, lineHeight: 25, fontWeight: "700" },
      blockquote: { backgroundColor: theme.card, borderColor: theme.line },
      hr: { backgroundColor: theme.line },
      table: { borderColor: theme.line },
      tr: { borderColor: theme.line },
    } as const;
  }, [theme]);
  const rules = useMemo(() => rulesFor(theme), [theme]);
  return (
    <Markdown style={style} rules={rules}>
      {text}
    </Markdown>
  );
}

function Composer({
  busy,
  bottom,
  theme,
  onSend,
  onStop,
}: {
  readonly busy: boolean;
  readonly bottom: number;
  readonly theme: Theme;
  readonly onSend: (text: string, id: string) => Promise<unknown>;
  readonly onStop: () => void;
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // One id per text: a retry after a lost answer is taken once.
  const attempt = useRef<{ readonly text: string; readonly id: string }>(undefined);
  const blank = text.trim() === "";
  const send = async () => {
    if (blank || sending) return;
    if (attempt.current?.text !== text) attempt.current = { text, id: randomUUID() };
    setSending(true);
    try {
      await onSend(text, attempt.current.id);
      attempt.current = undefined;
      setText("");
    } catch (error) {
      Alert.alert("No se envió", error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };
  const stops = busy && blank;
  const off = !stops && (blank || sending);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 8,
        paddingHorizontal: 12,
        paddingTop: 8,
        paddingBottom: Math.max(bottom, 10),
        borderTopWidth: 1,
        borderTopColor: theme.line,
        backgroundColor: theme.back,
      }}
    >
      <TextInput
        accessibilityLabel="Mensaje"
        placeholder={busy ? "Guiá al agente…" : "Escribile al agente…"}
        placeholderTextColor={theme.dim}
        value={text}
        onChangeText={setText}
        editable={!sending}
        multiline
        style={{
          flex: 1,
          color: theme.text,
          backgroundColor: theme.card,
          borderRadius: 20,
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: 12,
          minHeight: 46,
          maxHeight: 150,
          fontSize: 16,
        }}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={stops ? "Detener" : "Enviar"}
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={stops ? onStop : () => void send()}
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: stops ? theme.danger : theme.accent,
          opacity: off ? 0.4 : 1,
        }}
      >
        {sending ? (
          <ActivityIndicator color={theme.onAccent} />
        ) : (
          <Text style={{ color: theme.onAccent, fontSize: 20, fontWeight: "700" }}>{stops ? "■" : "↑"}</Text>
        )}
      </Pressable>
    </View>
  );
}
