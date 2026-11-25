import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// ArcGIS Maps SDK assets (web workers, WASM projection engine, fonts, CSS images)
// are copied to /public/assets by scripts/copy-arcgis-assets.mjs, so the app
// does not depend on the js.arcgis.com CDN (CRA hosts everything in Qatar).
//
// With VITE_AUTH_MODE=api, /api calls are proxied to the ASP.NET Core API in
// development, so the refresh-token cookie is first-party (same origin).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiTarget = env.VITE_API_PROXY_TARGET || "https://localhost:7180";
  return {
    plugins: [react()],
    server: {
      port: 5173,
      open: true,
      proxy: { "/api": { target: apiTarget, changeOrigin: true, secure: false } },
    },
    build: {
      outDir: "dist",
      chunkSizeWarningLimit: 4000,
      sourcemap: false,
    },
  };
});
