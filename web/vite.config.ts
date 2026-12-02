import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";

const apiTarget = process.env.HOURGLASS_API ?? "http://127.0.0.1:4500";

export default defineConfig({
  plugins: [solid()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": apiTarget,
      "/mcp": apiTarget,
    },
  },
  build: {
    outDir: "dist",
    target: "es2023",
  },
});
