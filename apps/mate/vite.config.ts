import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  // Tauri's devUrl is http://127.0.0.1:1421.
  server: { host: "127.0.0.1", port: 1421, strictPort: true },
  clearScreen: false,
  build: {
    target: "chrome120",
    sourcemap: false,
    rollupOptions: { input: { index: resolve(__dirname, "index.html") } },
  },
});
