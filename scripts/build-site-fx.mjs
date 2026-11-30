#!/usr/bin/env node
/**
 * Builds the site effects bundle (src/site-fx → public/site-fx/fx.<hash>.js) and writes the file
 * name to src/lib/site-fx-asset.ts, so pages always point at the build they were made with and
 * the file can be cached forever. Older builds are removed. Run after changing src/site-fx:
 *   npm run build:site-fx
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "vite";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({ configFile: path.join(root, "vite.site-fx.config.ts"), logLevel: "warn" });
const code = readFileSync(path.join(root, ".tmp/site-fx/fx.js"));
const hash = createHash("sha256").update(code).digest("hex").slice(0, 12);
const name = `fx.${hash}.js`;
const outDir = path.join(root, "public/site-fx");
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (/^fx\.[0-9a-f]+\.js$/.test(f) && f !== name) rmSync(path.join(outDir, f));
writeFileSync(path.join(outDir, name), code);
writeFileSync(
  path.join(root, "src/lib/site-fx-asset.ts"),
  `/** The current site effects bundle in public/site-fx/ (written by scripts/build-site-fx.mjs — don't edit). */\nexport const SITE_FX_FILE = "${name}";\n`,
);
console.log(`public/site-fx/${name} (${(code.length / 1024).toFixed(1)} KB)`);
