import { describe, expect, it } from "vitest";
import { applyCjkSpacingToDoc, spaceCjkLatin } from "./cjk-spacing";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
} from "./preferences";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("Editor preferences store", () => {
  it("loads defaults when storage is empty and clamps invalid values", () => {
    const storage = createMemoryStorage();
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);

    storage.setItem(
      "inkstone:preferences-v1",
      JSON.stringify({
        fontSize: 99,
        lineHeight: "invalid",
        autoCjkSpacing: true,
        showCodeLineNumbers: false,
      }),
    );

    const loaded = loadPreferences(storage);
    expect(loaded.fontSize).toBe(22);
    expect(loaded.lineHeight).toBe("comfortable");
    expect(loaded.autoCjkSpacing).toBe(true);
    expect(loaded.showCodeLineNumbers).toBe(false);
  });

  it("round-trips saved preferences cleanly", () => {
    const storage = createMemoryStorage();
    const custom = {
      ...DEFAULT_PREFERENCES,
      fontSize: 18,
      lineHeight: "relaxed" as const,
      pageWidth: "wide" as const,
      smartTypography: false,
      autoCjkSpacing: true,
    };
    savePreferences(custom, storage);
    expect(loadPreferences(storage)).toEqual(custom);
  });
});

describe("CJK and Latin auto-spacing", () => {
  it("inserts spaces between CJK and Latin/digits idempotently", () => {
    expect(spaceCjkLatin("使用Inkstone编辑2026年Markdown笔记")).toBe(
      "使用 Inkstone 编辑 2026 年 Markdown 笔记",
    );
    expect(
      spaceCjkLatin(spaceCjkLatin("使用Inkstone编辑2026年Markdown笔记")),
    ).toBe("使用 Inkstone 编辑 2026 年 Markdown 笔记");
  });

  it("does not corrupt raw URLs", () => {
    expect(spaceCjkLatin("访问https://example.com/a1b2查看文档")).toBe(
      "访问https://example.com/a1b2查看文档",
    );
  });

  it("formats prose while skipping code blocks, inline code, and links", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "使用Inkstone写" },
            {
              type: "text",
              text: "const x=1中文",
              marks: [{ type: "code" }],
            },
            { type: "text", text: "和" },
            {
              type: "text",
              text: "官网URL123",
              marks: [{ type: "link", attrs: { href: "https://example.com" } }],
            },
          ],
        },
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [{ type: "text", text: "// 注释ABC123" }],
        },
      ],
    };

    const result = applyCjkSpacingToDoc(doc);
    expect(result.changed).toBe(true);
    expect(result.doc.content?.[0].content?.[0].text).toBe("使用 Inkstone 写");
    expect(result.doc.content?.[0].content?.[1].text).toBe("const x=1中文");
    expect(result.doc.content?.[0].content?.[3].text).toBe("官网URL123");
    expect(result.doc.content?.[1].content?.[0].text).toBe("// 注释ABC123");
  });
});
