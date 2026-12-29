/**
 * Outpost's desktop design tokens, translated for the phone. Surfaces are the
 * desktop's true-gray paper overlays (#f0f0f0 over #0c0c0c at 9/16/22/26/30%),
 * the accent is the same neon green, and type is Manrope with JetBrains Mono.
 * Sizes step up from the desktop ladder for touch reading distance.
 */
export const colors = {
  surface0: "#0c0c0c",
  /** The desktop's --shell-frame: what the sidebar rests on, so a running row's surface1 fill shows. */
  shellFrame: "#151515",
  surface1: "#212121",
  surface2: "#303030",
  surface3: "#3e3e3e",
  surface4: "#474747",
  surface5: "#505050",
  popup: "#272727",
  modal: "#1a1a1a",
  ink: "#f0f0f0",
  inkSoft: "#cecece",
  muted: "#adadad",
  quiet: "#888888",
  line: "rgba(240, 240, 240, 0.14)",
  lineFaint: "rgba(240, 240, 240, 0.07)",
  fillQuiet: "rgba(240, 240, 240, 0.04)",
  fill: "rgba(240, 240, 240, 0.08)",
  fillStrong: "rgba(240, 240, 240, 0.12)",
  inverse: "#e6e6e6",
  onInverse: "#181818",
  onInverseMuted: "#595959",
  ring: "rgba(240, 240, 240, 0.32)",
  // The accent marks unread threads and little else, as on the desktop.
  accent: "#8cf55c",
  accentInk: "#0d1a07",
  success: "#86b98f",
  warning: "#f2b544",
  danger: "#ef725f",
  dangerSurface: "#55261f",
  dangerInk: "#ffc8bf",
  focus: "#86aef6",
  matrixBase: "#3a3a3e",
  matrixActive: "#b8b8c2",
  paper: "#ffffff",
} as const;

export const fonts = {
  regular: "Manrope_400Regular",
  medium: "Manrope_500Medium",
  semibold: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  mono: "JetBrainsMono_400Regular",
  monoMedium: "JetBrainsMono_500Medium",
} as const;

export const type = {
  caption: 12,
  body: 15,
  prose: 16,
  /** Thread text: replies, your messages, and the agent's work. iOS body size, larger than the desktop's 15px for reading at arm's length. */
  reading: 17,
  title: 17,
  heading: 20,
  display: 26,
  page: 32,
} as const;

export const radius = {
  base: 8,
  sm: 11,
  md: 17,
  lg: 24,
  pill: 999,
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
} as const;

export const motion = {
  fast: 250,
  medium: 350,
  matrixCycle: 1200,
} as const;
