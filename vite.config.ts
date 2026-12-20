import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;
const collabStub = path.resolve(__dirname, "./src/lib/tiptap-collab-stub.ts");
const ENTRY_CHUNK_BUDGET_BYTES = 450_000;
const MAX_CHUNK_BUDGET_BYTES = 500_000;

function bundleBudgetGuard(): Plugin {
  return {
    name: "inkstone-bundle-budget-guard",
    apply: "build",
    generateBundle(_options, bundle) {
      const violations: string[] = [];
      for (const item of Object.values(bundle)) {
        if (item.type !== "chunk" || !item.fileName.endsWith(".js")) {
          continue;
        }
        const bytes = Buffer.byteLength(item.code, "utf8");
        const limit = item.isEntry
          ? ENTRY_CHUNK_BUDGET_BYTES
          : MAX_CHUNK_BUDGET_BYTES;
        if (bytes > limit) {
          const actualKb = (bytes / 1000).toFixed(2);
          const limitKb = (limit / 1000).toFixed(2);
          const kind = item.isEntry ? "entry chunk" : "chunk";
          violations.push(
            `${item.fileName} (${kind}: ${actualKb} kB > ${limitKb} kB budget)`,
          );
        }
      }
      if (violations.length > 0) {
        this.error(
          `Bundle size budget exceeded:\n  - ${violations.join("\n  - ")}`,
        );
      }
    },
  };
}

export default defineConfig(async () => ({
  plugins: [react(), tailwindcss(), bundleBudgetGuard()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@tiptap/y-tiptap": collabStub,
      "@tiptap/extension-collaboration": collabStub,
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules")) {
            if (
              id.includes("@mermaid-js") ||
              id.includes("/mermaid/") ||
              id.includes("/katex/")
            ) {
              return undefined;
            }
            if (
              (id.includes("highlight.js") && id.includes("/languages/")) ||
              id.includes("lowlight/lib/common") ||
              id.includes("lowlight/lib/all")
            ) {
              return "vendor-highlight-langs";
            }
            if (
              id.includes("remark") ||
              id.includes("mdast") ||
              id.includes("micromark") ||
              id.includes("unified") ||
              id.includes("/yaml/")
            ) {
              return "vendor-markdown";
            }
            if (
              id.includes("/node_modules/@codemirror/") ||
              id.includes("/node_modules/style-mod/")
            ) {
              return "vendor-codemirror";
            }
            if (id.includes("/node_modules/@lezer/")) {
              return "vendor-lezer";
            }
            if (
              id.includes("/node_modules/react/") ||
              id.includes("/node_modules/react-dom/") ||
              id.includes("/node_modules/scheduler/")
            ) {
              return "vendor-react";
            }
            if (
              id.includes("/node_modules/@base-ui/") ||
              id.includes("/node_modules/@floating-ui/") ||
              id.includes("/node_modules/@radix-ui/") ||
              id.includes("/node_modules/cmdk/") ||
              id.includes("/node_modules/react-remove-scroll")
            ) {
              return "vendor-ui";
            }
            if (
              id.includes("/node_modules/@tauri-apps/") ||
              id.includes("/node_modules/i18next/") ||
              id.includes("/node_modules/react-i18next/")
            ) {
              return "vendor-platform";
            }
            if (
              id.includes("/node_modules/prosemirror-") ||
              id.includes("/node_modules/orderedmap/") ||
              id.includes("/node_modules/rope-sequence/") ||
              id.includes("/node_modules/w3c-keyname/") ||
              id.includes("/node_modules/crelt/")
            ) {
              return "vendor-prosemirror";
            }
            if (id.includes("/node_modules/@tiptap/")) {
              return "vendor-tiptap";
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
