// The few parts the screens share.
import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useTheme } from "./theme";

export function Button({
  label,
  onPress,
  busy = false,
  disabled = false,
  plain = false,
  danger = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly plain?: boolean;
  readonly danger?: boolean;
}) {
  const theme = useTheme();
  const color = danger ? theme.danger : plain ? theme.accent : theme.onAccent;
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        borderRadius: 12,
        paddingHorizontal: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: plain || danger ? "transparent" : theme.accent,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : <Text style={{ color, fontSize: 17, fontWeight: "600" }}>{label}</Text>}
    </Pressable>
  );
}

export function Notice({ text, children }: { readonly text: string | undefined; readonly children?: ReactNode }) {
  const theme = useTheme();
  if (text === undefined) return null;
  return (
    <View accessibilityRole="alert" style={{ padding: 12, gap: 8 }}>
      <Text style={{ color: theme.danger, fontSize: 15, textAlign: "center" }}>{text}</Text>
      {children}
    </View>
  );
}
