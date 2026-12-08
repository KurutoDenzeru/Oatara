// The Jest preset loads the core React Native build, which lacks the macOS-only
// color helper the theme uses. The runner has no appearance, so light resolves.
const reactNative = require("react-native")

reactNative.DynamicColorMacOS = (tuple) => tuple.light
