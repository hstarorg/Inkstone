import { describe, expect, it } from "vitest";
import { parsePropertyValue } from "@/components/frontmatter-bar";
import { spaceCjkLatin } from "@/lib/cjk-spacing";
import { parseMarkdownBody } from "@/lib/markdown";
import { computeInsertedSpaceOffsets } from "./cjk-spacing-extension";
import { flattenBlocksToInline } from "./markdown-clipboard";
import { CODE_INPUT_REGEX, CODE_PASTE_REGEX } from "./markdown-code";
import { HTML_COMMENT_RE } from "./raw-block-view";

describe("MarkdownCode input/paste regexes", () => {
  it("does not consume the character preceding an inline code span", () => {
    const cases = [
      { input: "中`code`", expectedFull: "`code`", expectedCode: "code" },
      { input: "(`foo`)", expectedFull: "`foo`", expectedCode: "foo" },
      { input: "foo.`bar`", expectedFull: "`bar`", expectedCode: "bar" },
      { input: "a`a`", expectedFull: "`a`", expectedCode: "a" },
    ];

    for (const { input, expectedFull, expectedCode } of cases) {
      // InputRule matches at end of typed text, so test without trailing chars.
      const endInput = input.endsWith(")") ? input.slice(0, -1) : input;
      const inputMatch = CODE_INPUT_REGEX.exec(endInput);
      expect(inputMatch?.[0]).toBe(expectedFull);
      expect(inputMatch?.[2]).toBe(expectedCode);

      const pasteMatches = Array.from(input.matchAll(CODE_PASTE_REGEX));
      expect(pasteMatches).toHaveLength(1);
      expect(pasteMatches[0][0]).toBe(expectedFull);
      expect(pasteMatches[0][2]).toBe(expectedCode);
    }
  });

  it("ignores double and triple backtick sequences", () => {
    expect(CODE_INPUT_REGEX.exec("```")).toBeNull();
    expect(CODE_INPUT_REGEX.exec("``foo`")).toBeNull();
    expect(Array.from("``code``".matchAll(CODE_PASTE_REGEX))).toHaveLength(0);
  });
});

describe("flattenBlocksToInline for TableCell paste safety", () => {
  it("flattens multi-block Markdown into inline-only ProseMirror nodes", () => {
    const doc = parseMarkdownBody(
      "# Heading\n\nA **bold** note.\n\n- item 1\n- item 2\n\n```ts\nconst x = 1;\n```\n",
    );
    const inline = flattenBlocksToInline(doc.content ?? []);
    expect(inline.length).toBeGreaterThan(0);

    const allowedTypes = new Set(["text", "image", "rawInline"]);
    for (const node of inline) {
      expect(allowedTypes.has(node.type ?? "")).toBe(true);
    }

    const combinedText = inline
      .map((n) => (n.type === "text" ? (n.text ?? "") : ""))
      .join("");
    expect(combinedText).toContain("Heading");
    expect(combinedText).toContain("bold");
    expect(combinedText).toContain("item 1");
    expect(combinedText).toContain("const x = 1;");
  });
});

describe("P1 CjkAutoSpacing & Frontmatter helpers", () => {
  it("computes exact single-space insertion offsets to preserve cursor position", () => {
    expect(
      computeInsertedSpaceOffsets("使用Inkstone写作", "使用 Inkstone 写作"),
    ).toEqual([2, 10]);
    expect(computeInsertedSpaceOffsets("已空格 ok", "已空格 ok")).toEqual([]);
  });

  it("parses frontmatter property values while preserving spaces and primitive types", () => {
    expect(parsePropertyValue("My Multi Word Title", "Old")).toBe(
      "My Multi Word Title",
    );
    expect(parsePropertyValue("a, b, c", ["a"])).toEqual(["a", "b", "c"]);
    expect(parsePropertyValue("42", undefined)).toBe(42);
    expect(parsePropertyValue("true", undefined)).toBe(true);
    expect(parsePropertyValue("false", true)).toBe(false);
  });

  it("matches only pure HTML comment blocks and keeps URL-adjacent CJK spacing accurate", () => {
    expect(HTML_COMMENT_RE.test("<!-- note -->")).toBe(true);
    expect(HTML_COMMENT_RE.test("<!-- a -->\n<!-- b -->")).toBe(true);
    expect(HTML_COMMENT_RE.test("<!-- a --><div>visible</div><!-- b -->")).toBe(
      false,
    );

    expect(spaceCjkLatin("访问https://example.com后使用Inkstone写作")).toBe(
      "访问https://example.com后使用 Inkstone 写作",
    );
  });
});
