import path from "node:path";
import { defineConfig } from "vitest/config";

const collabStub = path.resolve(__dirname, "./src/lib/tiptap-collab-stub.ts");

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@tiptap/y-tiptap": collabStub,
      "@tiptap/extension-collaboration": collabStub,
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.{ts,tsx}"],
  },
});
