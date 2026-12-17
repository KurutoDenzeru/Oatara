import { mergeConfig, defineConfig } from "vitest/config"
import base from "./vitest.config"

export default mergeConfig(
  base,
  defineConfig({
    test: {
      runner: "@circleci/vitest-circleci-coverage/runner",
      reporters: ["@circleci/vitest-circleci-coverage/reporter"],
    },
  })
)
