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
    host: true, // listen on all interfaces so other devices on the network can connect
    port: 5173,
    // changeOrigin: false keeps the browser's Host header, which the API's Origin check compares to
    // the request's Origin, so signing in works when the app is opened by LAN address.
    proxy: { "/api": { target: `http://localhost:${process.env.API_PORT ?? 8080}`, changeOrigin: false } },
  },
});
