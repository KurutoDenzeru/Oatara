import { DynamicColorMacOS, PlatformColor } from "react-native"

/**
 * The palette. Every color is a macOS semantic or dynamic color, so the screens
 * follow the system appearance and the system accent, exactly like the native
 * chrome around them.
 */
const dynamic = (light: string, dark: string) =>
  DynamicColorMacOS({
    light,
    dark,
    highContrastLight: light,
    highContrastDark: dark,
  })

export const theme = {
  background: dynamic("#f7f6f3", "#1c1c1e"),
  surface: dynamic("#ffffff", "#2a2a2d"),
  surfaceHover: dynamic("#eae8e3", "#323236"),
  foreground: dynamic("#1c1b19", "#f5f5f7"),
  muted: dynamic("#6f6b64", "#9a9aa0"),
  border: dynamic("#dcd9d2", "#3a3a3f"),
  accent: PlatformColor("controlAccentColor"),
  onAccent: PlatformColor("alternateSelectedControlTextColor"),
  danger: dynamic("#b3261e", "#ff6961"),
  success: dynamic("#2f7d32", "#7ad17f"),
  radius: 10,
} as const
