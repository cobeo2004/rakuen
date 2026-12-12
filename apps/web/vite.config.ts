import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    // Writes src/routeTree.gen.ts from src/routes (committed; see ADR 0009).
    // Must come before the React plugin.
    tanstackRouter({
      target: "react",
      routesDirectory: "./src/routes",
      generatedRouteTree: "./src/routeTree.gen.ts",
      quoteStyle: "double",
      semicolons: true,
    }),
    react(),
    tailwindcss(),
  ],
  server: {
    port: 5173,
    host: "0.0.0.0",
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
      "/pty": { target: "http://127.0.0.1:8787", ws: true },
    },
  },
  preview: {
    port: 4173,
    host: "0.0.0.0",
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
      "/pty": { target: "http://127.0.0.1:8787", ws: true },
    },
  },
});
