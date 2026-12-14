import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig(async () => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (
              (id.includes("highlight.js") && id.includes("/languages/")) ||
              id.includes("lowlight/lib/common") ||
              id.includes("lowlight/lib/all")
            ) {
              return "vendor-highlight-langs";
            }
            if (id.includes("highlight.js") || id.includes("lowlight")) {
              return "vendor-highlight-core";
            }
            if (id.includes("@tiptap") || id.includes("prosemirror")) {
              return "vendor-editor";
            }
            if (
              id.includes("remark") ||
              id.includes("mdast") ||
              id.includes("micromark") ||
              id.includes("unified") ||
              id.includes("yaml")
            ) {
              return "vendor-markdown";
            }
            if (id.includes("@codemirror") || id.includes("@lezer")) {
              return "vendor-codemirror";
            }
            if (id.includes("lucide-react")) {
              return "vendor-icons";
            }
          }
          return undefined;
        },
      },
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
}));
