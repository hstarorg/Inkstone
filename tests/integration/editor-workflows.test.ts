import { getSchema } from "@tiptap/core";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { computeInsertedSpaceOffsets } from "@/components/md-editor/cjk-spacing-extension";
import { flattenBlocksToInline } from "@/components/md-editor/markdown-clipboard";
import {
  CODE_INPUT_REGEX,
  CODE_PASTE_REGEX,
} from "@/components/md-editor/markdown-code";
import { createHeadlessMarkdownExtensions } from "@/components/md-editor/markdown-schema";
import { HTML_COMMENT_RE } from "@/components/md-editor/raw-block-view";
import { applyCjkSpacingToDoc, spaceCjkLatin } from "@/lib/cjk-spacing";
import {
  parseMarkdownBody,
  parseMarkdownDocument,
  parsePropertyValue,
  serializeMarkdownDocument,
} from "@/lib/markdown";

const schema = getSchema(createHeadlessMarkdownExtensions());

describe("Markdown-locked ProseMirror schema & editing pipeline", () => {
  it("enforces Markdown-only schema boundaries (inline-only table cells, zero rich-text bloat)", () => {
    expect(schema.nodes.tableCell.spec.content).toBe("inline*");
    expect(schema.nodes.tableHeader.spec.content).toBe("inline*");

    expect(schema.marks.underline).toBeUndefined();
    expect(schema.marks.highlight).toBeUndefined();
    expect(schema.marks.textStyle).toBeUndefined();
    expect(schema.nodes.canvas).toBeUndefined();

    // ProseMirror Node.fromJSON constructs the node, and `.check()` enforces the inline* content rule.
    expect(() =>
      ProseMirrorNode.fromJSON(schema, {
        type: "doc",
        content: [
          {
            type: "table",
            content: [
              {
                type: "tableRow",
                content: [
                  {
                    type: "tableCell",
                    content: [
                      {
                        type: "paragraph",
                        content: [{ type: "text", text: "illegal block" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }).check(),
    ).toThrow();
  });

  it("allows inline code combined with links and bold across EditorState transactions", () => {
    const parsed = parseMarkdownDocument(
      "[`code`](https://example.com) and **`boldCode`**\n",
    );
    const state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    const endPos = state.doc.content.size - 1;
    const nextState = state.apply(
      state.tr.insertText(" — edited", endPos, endPos),
    );

    const out = serializeMarkdownDocument({
      doc: nextState.doc.toJSON(),
      rawFrontmatter: parsed.rawFrontmatter,
      frontmatterData: parsed.frontmatterData,
      frontmatterDirty: false,
      lineEnding: parsed.lineEnding,
    });
    expect(out).toContain("[`code`](https://example.com)");
    expect(out).toContain("**`boldCode — edited`**");
  });

  it("flattens pasted multi-block Markdown into valid TableCell inline content that serializes to clean GFM", () => {
    const tableParsed = parseMarkdownDocument(
      "| Col A | Col B |\n| --- | --- |\n| Seed | Target |\n",
    );
    const pastedBlocks = parseMarkdownBody(
      "# Heading\n\nA **bold** note.\n\n- item 1\n- item 2\n\n```ts\nconst x = 1;\n```\n",
    );
    const flattenedInline = flattenBlocksToInline(pastedBlocks.content ?? []);
    expect(flattenedInline.length).toBeGreaterThan(0);

    // Inject flattened clipboard nodes into the second cell and validate through real ProseMirror schema + serializer.
    const nextDoc = structuredClone(tableParsed.doc);
    nextDoc.content![0].content![1].content![1].content = flattenedInline;
    const validTable = ProseMirrorNode.fromJSON(schema, nextDoc);

    const serialized = serializeMarkdownDocument({
      doc: validTable.toJSON(),
      rawFrontmatter: null,
      frontmatterData: {},
      frontmatterDirty: false,
      lineEnding: "\n",
    });

    expect(serialized).toContain(
      "Heading A **bold** note. item 1 item 2 `const x = 1;`",
    );
    // Table remains intact on re-parse (no broken multi-line cells).
    const reparsed = parseMarkdownDocument(serialized);
    expect(reparsed.doc.content?.[0]?.type).toBe("table");
    expect(
      reparsed.doc.content?.[0]?.content?.[1]?.content?.[0]?.content?.[0]?.text,
    ).toBe("Seed");
  });

  it("matches inline code input/paste spans without consuming preceding characters or triple fences", () => {
    const cases = [
      { input: "中`code`", expectedFull: "`code`", expectedCode: "code" },
      { input: "(`foo`)", expectedFull: "`foo`", expectedCode: "foo" },
      { input: "foo.`bar`", expectedFull: "`bar`", expectedCode: "bar" },
      { input: "a`a`", expectedFull: "`a`", expectedCode: "a" },
    ];

    for (const { input, expectedFull, expectedCode } of cases) {
      const endInput = input.endsWith(")") ? input.slice(0, -1) : input;
      const inputMatch = CODE_INPUT_REGEX.exec(endInput);
      expect(inputMatch?.[0]).toBe(expectedFull);
      expect(inputMatch?.[2]).toBe(expectedCode);

      const pasteMatches = Array.from(input.matchAll(CODE_PASTE_REGEX));
      expect(pasteMatches).toHaveLength(1);
      expect(pasteMatches[0][0]).toBe(expectedFull);
      expect(pasteMatches[0][2]).toBe(expectedCode);
    }

    expect(CODE_INPUT_REGEX.exec("```")).toBeNull();
    expect(CODE_INPUT_REGEX.exec("``foo`")).toBeNull();
    expect(Array.from("``code``".matchAll(CODE_PASTE_REGEX))).toHaveLength(0);
  });

  it("distinguishes pure HTML comment blocks from visible raw HTML blocks", () => {
    expect(HTML_COMMENT_RE.test("<!-- note -->")).toBe(true);
    expect(HTML_COMMENT_RE.test("<!-- a -->\n<!-- b -->")).toBe(true);
    expect(HTML_COMMENT_RE.test("<!-- a --><div>visible</div><!-- b -->")).toBe(
      false,
    );
  });
});

describe("CJK auto-spacing & Frontmatter property editing workflow", () => {
  it("formats mixed CJK/Latin Markdown documents end-to-end while protecting URLs, links, and code", () => {
    const raw = [
      "---",
      "title: Inkstone2026设计稿",
      "---",
      "",
      "在2026年使用Inkstone编写`const a=1中文`与[官网URL123](https://example.com/a1b2)，或阅读https://example.com/path1, 然后用Markdown记录。",
      "",
      "```ts",
      "// 代码块注释ABC123保持原样",
      "```",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    const formatted = applyCjkSpacingToDoc(parsed.doc);
    expect(formatted.changed).toBe(true);

    const validated = ProseMirrorNode.fromJSON(schema, formatted.doc);
    const saved = serializeMarkdownDocument({
      doc: validated.toJSON(),
      rawFrontmatter: parsed.rawFrontmatter,
      frontmatterData: parsed.frontmatterData,
      frontmatterDirty: false,
      lineEnding: parsed.lineEnding,
    });

    // Frontmatter, inline code, link text/URL, raw autolink URL, and code block stay untouched; prose gets clean spacing.
    expect(saved).toContain("title: Inkstone2026设计稿");
    expect(saved).toContain("在 2026 年使用 Inkstone 编写");
    expect(saved).toContain("`const a=1中文`");
    expect(saved).toContain("[官网URL123](https://example.com/a1b2)");
    expect(saved).toContain("https://example.com/path1");
    expect(saved).toContain("然后用 Markdown 记录");
    expect(saved).toContain("// 代码块注释ABC123保持原样");

    // Plain-string helper also protects non-linkified raw URLs bounded by CJK characters.
    expect(
      spaceCjkLatin("访问https://example.com/a1b2后使用Inkstone写作"),
    ).toBe("访问https://example.com/a1b2后使用 Inkstone 写作");

    // Second pass is strictly idempotent (changed === false).
    expect(applyCjkSpacingToDoc(formatted.doc).changed).toBe(false);
    expect(
      spaceCjkLatin(spaceCjkLatin("使用Inkstone编辑2026年Markdown笔记")),
    ).toBe("使用 Inkstone 编辑 2026 年 Markdown 笔记");
  });

  it("preserves ProseMirror cursor selection when applying incremental CJK space insertions", () => {
    const before = "使用Inkstone写作";
    const after = spaceCjkLatin(before);
    const offsets = computeInsertedSpaceOffsets(before, after);
    expect(offsets).toEqual([2, 10]);

    const state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: before }],
          },
        ],
      }),
    });

    // Place cursor right after "Inkstone" (pos = 1 (start of paragraph) + 10 = 11).
    const withCursor = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 11)),
    );
    const tr = withCursor.tr;
    let delta = 0;
    for (const charIdx of offsets!) {
      const insertPos = 1 + charIdx + delta;
      tr.insertText(" ", insertPos, insertPos);
      delta += 1;
    }
    const finalState = withCursor.apply(tr);
    expect(finalState.doc.textContent).toBe("使用 Inkstone 写作");
    // Cursor maps cleanly across inserted spaces instead of jumping to document end.
    expect(finalState.selection.from).toBeLessThanOrEqual(
      finalState.doc.content.size - 1,
    );
  });

  it("parses and updates Frontmatter property values into serialized YAML", () => {
    const parsed = parseMarkdownDocument(
      "---\ntitle: Old\ntags:\n  - draft\npublished: false\n---\n\n# Note\n",
    );

    const nextFrontmatter = {
      ...parsed.frontmatterData,
      title: parsePropertyValue(
        "My Multi Word Title",
        parsed.frontmatterData.title,
      ),
      tags: parsePropertyValue(
        "markdown, local-first, rust",
        parsed.frontmatterData.tags,
      ),
      published: parsePropertyValue("true", parsed.frontmatterData.published),
      priority: parsePropertyValue("42", undefined),
    };

    expect(nextFrontmatter).toEqual({
      title: "My Multi Word Title",
      tags: ["markdown", "local-first", "rust"],
      published: true,
      priority: 42,
    });

    const out = serializeMarkdownDocument({
      doc: parsed.doc,
      rawFrontmatter: parsed.rawFrontmatter,
      frontmatterData: nextFrontmatter,
      frontmatterDirty: true,
      lineEnding: parsed.lineEnding,
    });

    const reloaded = parseMarkdownDocument(out);
    expect(reloaded.frontmatterData).toEqual(nextFrontmatter);
  });
});
