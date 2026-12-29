import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// https://vite.dev/config/
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  // Wails owns the terminal output and needs a fixed port.
  clearScreen: false,
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/third_party/**", "**/bin/**"],
    },
  },
  // The Go embed reads frontend/dist (see main.go). Vite writes there
  // directly in this layout instead of copying after the build.
  build: {
    // The macOS webview is Safari 13+; keep the bundle compatible.
    outDir: "dist",
    target: "safari13",
    sourcemap: false,
    // The local desktop bundle intentionally includes the full editor,
    // charts, and Mermaid runtime. Warn only on growth beyond that core.
    chunkSizeWarningLimit: 2250,
  },
})
