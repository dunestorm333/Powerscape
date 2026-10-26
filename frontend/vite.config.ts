import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defaultClientConditions, defaultServerConditions, defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    // Use @powerscape/shared's TypeScript source directly, so no shared build is needed in dev.
    conditions: ["source", ...defaultClientConditions],
  },
  // Vitest resolves modules server-side, so it needs the same condition.
  ssr: { resolve: { conditions: ["source", ...defaultServerConditions] } },
  server: {
    port: 5173,
    proxy: { "/api": `http://localhost:${process.env.API_PORT ?? 8080}` },
  },
});
