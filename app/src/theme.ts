import { useColorScheme } from "react-native";

const light = {
  dark: false,
  back: "#f7f6f3",
  card: "#ffffff",
  text: "#1c1b1f",
  dim: "#6b6875",
  line: "#e3e0da",
  accent: "#5b48c2",
  onAccent: "#ffffff",
  mine: "#e8e4fb",
  danger: "#b3261e",
  busy: "#a86400",
};
const dark: Theme = {
  dark: true,
  back: "#17171a",
  card: "#222226",
  text: "#efedf2",
  dim: "#a3a0ad",
  line: "#34343a",
  accent: "#a99bff",
  onAccent: "#17171a",
  mine: "#35304f",
  danger: "#ff9d94",
  busy: "#f0b75e",
};

export type Theme = typeof light;
export const useTheme = (): Theme => (useColorScheme() === "dark" ? dark : light);
