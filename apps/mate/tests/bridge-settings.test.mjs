// Settings from the companion process reach the brain whole (0.1.63): the
// personalities chosen in Settings used to be dropped by `settingsFrom`, so
// every woman kept her built-in personality in the real app.

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.resolve("vite"));
const { build } = require("esbuild");
const bundled = await build({
  stdin: {
    contents: 'export { settingsFrom } from "./bridge.ts"; export { personalityOf } from "./personality.ts";',
    resolveDir: fileURLToPath(new URL("../src/", import.meta.url)),
    sourcefile: "bridge-entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  target: "es2022",
  write: false,
  logLevel: "silent",
});
const { settingsFrom, personalityOf } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`
);

test("the personalities sent by the companion process reach her settings", () => {
  const s = settingsFrom({ size: 0.3, personalities: { cutegirl: "tsundere", chloe: "shy", plu: "yandere" } });
  assert.deepEqual(s.personalities, { cutegirl: "tsundere", chloe: "shy", plu: "yandere" });
  assert.equal(personalityOf(s.personalities, "cutegirl"), "tsundere");
  assert.equal(personalityOf(s.personalities, "plu"), "yandere");
});

test("a broken personalities value is none, and odd entries are left out", () => {
  assert.equal(settingsFrom({}).personalities, undefined);
  assert.equal(settingsFrom({ personalities: "spunky" }).personalities, undefined);
  assert.equal(settingsFrom({ personalities: ["spunky"] }).personalities, undefined);
  assert.deepEqual(settingsFrom({ personalities: { chloe: "tough", plu: 3, "": "shy" } }).personalities, { chloe: "tough" });
  // An unknown name falls back to her own built-in personality.
  assert.equal(personalityOf(settingsFrom({ personalities: { chloe: "grumpy" } }).personalities, "chloe"), "tsundere");
});
