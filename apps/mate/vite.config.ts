import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  clearScreen: false,
  server: { port: 1421, strictPort: true },
  build: {
    target: "chrome120",
    sourcemap: false,
    rollupOptions: { input: { index: resolve(__dirname, "index.html") } },
  },
});
