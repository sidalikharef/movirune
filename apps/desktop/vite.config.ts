import { defineConfig } from "vite";
import { resolve } from "node:path";
export default defineConfig(({ mode }) => ({
  publicDir: mode === "fixture" ? "public" : false,
  resolve: {
    dedupe: ["preact"],
    alias: {
      "react-dom/client": "preact/compat/client",
      "react-dom": "preact/compat",
      "react/jsx-runtime": "preact/jsx-runtime",
      react: "preact/compat",
    },
  },
  build: {
    outDir: mode === "fixture" ? "dist-fixture" : "dist",
    emptyOutDir: true,
    rollupOptions: mode === "fixture" ? { input: resolve(__dirname, "fixture.html") } : {},
  },
}));
