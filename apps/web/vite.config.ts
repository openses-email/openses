import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

export default defineConfig({
  // One .env at the repository root serves the API and the dashboard; only VITE_ values and GTAG_ID reach the browser.
  envDir: path.resolve(__dirname, "../.."),
  envPrefix: ["VITE_", "GTAG_"],
  plugins: [tanstackRouter({ target: "react", autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      // The mascot's validator generates code at runtime, which the CSP forbids: see src/lib/ajv-stub.ts.
      "ajv/dist/2020.js": path.resolve(__dirname, "src/lib/ajv-stub.ts"),
    },
  },
  // API_PROXY lets a second checkout run its own API on another port.
  server: { proxy: { "^/api/": process.env.API_PROXY ?? "http://localhost:6805" } },
});
