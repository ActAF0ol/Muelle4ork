// Bundles src/chatter.ts with the esbuild that ships with vite, then imports
// it: no build step and no network (as load.mjs does for the test world).

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");

const result = await build({
  entryPoints: [fileURLToPath(new URL("../../src/chatter.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "es2022",
  write: false,
  sourcemap: "inline",
  logLevel: "silent",
});

const code = result.outputFiles[0].text;
/** @type {typeof import("../../src/chatter.ts")} */
export const chatter = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
