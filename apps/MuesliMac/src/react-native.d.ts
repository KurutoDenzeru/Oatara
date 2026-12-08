import "react-native"
import type { ColorValue } from "react-native"

// react-native-macos exports this helper; the shared React Native types omit it.
declare module "react-native" {
  export function DynamicColorMacOS(tuple: {
    light: ColorValue
    dark: ColorValue
    highContrastLight?: ColorValue
    highContrastDark?: ColorValue
  }): ColorValue
}
