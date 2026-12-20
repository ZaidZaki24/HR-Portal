import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // API_PROXY_TARGET: set by the root compose.yaml, where the API is another container.
      "/api": process.env.API_PROXY_TARGET || "http://localhost:4000"
    }
  }
});
