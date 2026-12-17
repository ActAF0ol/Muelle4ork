// Bundles src/life.ts (and the pair games from types.ts, to check against)
// with the esbuild that ships with vite, then imports it: no build step and
// no network (as chatter-load.mjs does for the chatter).

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");

const result = await build({
  stdin: {
    contents: 'export * from "./life.ts"; export { GAMES, PAIR_GAMES } from "./types.ts";',
    resolveDir: fileURLToPath(new URL("../../src/", import.meta.url)),
    sourcefile: "life-entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  sourcemap: "inline",
  logLevel: "silent",
});

const code = result.outputFiles[0].text;
/** @type {typeof import("../../src/life.ts") & Pick<typeof import("../../src/types.ts"), "GAMES" | "PAIR_GAMES">} */
export const life = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
