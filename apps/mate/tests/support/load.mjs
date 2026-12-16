// Bundles the TypeScript test world (and the brain it drives) with the esbuild
// that ships with vite, then imports it: no build step and no network.

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");

const result = await build({
  entryPoints: [fileURLToPath(new URL("./world.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  sourcemap: "inline",
  logLevel: "silent",
});

const code = result.outputFiles[0].text;
/** @type {typeof import("./world.ts")} */
export const world = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
