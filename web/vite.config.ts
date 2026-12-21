import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [react(), cloudflare()],
  // Shown at the bottom of Account, so a phone test can confirm which build is running.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC") },
  // Sign in with ChatGPT redirects to an HTTP loopback on 127.0.0.1; 1455 is the port Perfy uses.
  server: { host: "127.0.0.1", port: 1455, strictPort: true },
});
