import legacy from "@vitejs/plugin-legacy";
import { defineConfig } from "vite";
export default defineConfig({
  resolve: {
    dedupe: ["preact"],
    alias: {
      "react-dom/client": "preact/compat/client",
      "react-dom": "preact/compat",
      "react/jsx-runtime": "preact/jsx-runtime",
      react: "preact/compat",
    },
  },
  plugins: [legacy({ targets: ["Chrome >= 53"] })],
});
