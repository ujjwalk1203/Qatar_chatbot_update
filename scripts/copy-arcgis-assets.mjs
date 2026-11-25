// Copies the ArcGIS Maps SDK assets into public/assets so the SDK can load
// workers, the projection engine (WASM) and styles from our own server
// instead of the public CDN. Runs automatically after `npm install`.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@arcgis", "core", "assets");
const dest = join(root, "public", "assets");

if (!existsSync(src)) {
  console.warn("[copy-arcgis-assets] @arcgis/core not installed yet - skipping.");
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log("[copy-arcgis-assets] Copied ArcGIS assets to public/assets");
