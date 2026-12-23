import { getSchema } from "@tiptap/core";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { createHeadlessMarkdownExtensions } from "@/components/md-editor/markdown-schema";
import {
  computeReadingStats,
  extractMarkdownOutline,
  extractOutline,
  findOutlineHeadingByAnchor,
  parseMarkdownDocument,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
  serializeMarkdownDocument,
  splitFrontmatter,
} from "@/lib/markdown";

const schema = getSchema(createHeadlessMarkdownExtensions());

function roundTrip(raw: string): string {
  const parsed = parseMarkdownDocument(raw);
  // Validate every golden document through the real ProseMirror/Tiptap schema.
  const pmNode = ProseMirrorNode.fromJSON(schema, parsed.doc);
  return serializeMarkdownDocument({
    doc: pmNode.toJSON(),
    rawFrontmatter: parsed.rawFrontmatter,
    lineEnding: parsed.lineEnding,
  });
}

const GOLDEN_SAMPLES: { name: string; markdown: string }[] = [
  {
    name: "01. Headings H1-H6 and paragraphs",
    markdown: [
      "# Heading 1",
      "",
      "Intro paragraph with plain text.",
      "",
      "## Heading 2",
      "",
      "### Heading 3",
      "",
      "#### Heading 4",
      "",
      "##### Heading 5",
      "",
      "###### Heading 6",
      "",
      "Closing paragraph.",
      "",
    ].join("\n"),
  },
  {
    name: "02. Deeply nested bullet lists",
    markdown: [
      "- Top item one",
      "  - Nested level 2",
      "    - Nested level 3",
      "  - Another level 2",
      "- Top item two",
      "",
    ].join("\n"),
  },
  {
    name: "03. Ordered lists with custom start and nested bullets",
    markdown: [
      "3. Third item",
      "4. Fourth item",
      "   - Sub bullet A",
      "   - Sub bullet B",
      "5. Fifth item",
      "",
    ].join("\n"),
  },
  {
    name: "04. Multi-paragraph loose list",
    markdown: [
      "- First item paragraph one.",
      "",
      "  First item paragraph two.",
      "",
      "- Second item.",
      "",
    ].join("\n"),
  },
  {
    name: "05. GFM task lists including nested tasks",
    markdown: [
      "- [x] Ship Markdown storage",
      "- [ ] Write golden round-trip tests",
      "  - [x] Tables with pipes",
      "  - [ ] External watcher tests",
      "- [ ] Polish reading mode",
      "",
    ].join("\n"),
  },
  {
    name: "06. Fenced code blocks with languages",
    markdown: [
      "```typescript",
      "export function greet(name: string): string {",
      "  return `Hello, ${name}!`;",
      "}",
      "```",
      "",
      "```rust",
      "fn main() {",
      '    println!("Inkstone");',
      "}",
      "```",
      "",
    ].join("\n"),
  },
  {
    name: "07. Code block containing triple backticks",
    markdown: [
      "````markdown",
      "```bash",
      "echo 'nested fence'",
      "```",
      "````",
      "",
    ].join("\n"),
  },
  {
    name: "08. Plain and nested blockquotes",
    markdown: ["> First level quote.", ">", "> > Nested quote line.", ""].join(
      "\n",
    ),
  },
  {
    name: "09. All five GitHub Alerts (Callouts)",
    markdown: [
      "> [!NOTE]",
      "> Helpful information for readers.",
      "",
      "> [!TIP]",
      "> Use Cmd+K to jump between files.",
      "",
      "> [!IMPORTANT]",
      "> Never write to disk when the document is clean.",
      "",
      "> [!WARNING]",
      "> External edits may occur while editing.",
      "",
      "> [!CAUTION]",
      "> Deleting moves files to the OS Trash.",
      "",
    ].join("\n"),
  },
  {
    name: "10. Multi-paragraph GitHub Alert with list",
    markdown: [
      "> [!NOTE]",
      "> First paragraph inside alert.",
      ">",
      "> - Bullet inside alert",
      "> - Second bullet",
      "",
    ].join("\n"),
  },
  {
    name: "11. GFM table with alignment, inline marks, and escaped pipes",
    markdown: [
      "| Feature | Status | Notes |",
      "| :--- | :---: | ---: |",
      "| **Remark** | Done | Uses `mdast` & `a \\| b` |",
      "| *Table* | Done | Empty next cell |",
      "| Empty | | [Link](https://example.com) |",
      "",
    ].join("\n"),
  },
  {
    name: "12. Combined inline marks (bold, italic, strike, code, links)",
    markdown: [
      "Mix **bold**, *italic*, ***bold italic***, ~~strike~~, `inline code`, [**bold link**](https://example.com), and [`code link`](https://example.com/docs).",
      "",
    ].join("\n"),
  },
  {
    name: "13. Standalone and inline images with relative paths",
    markdown: [
      "![Architecture diagram](assets/9f86d081884c7d65.png)",
      "",
      'Inline icon ![badge](../assets/badge.svg "Status badge") inside text.',
      "",
    ].join("\n"),
  },
  {
    name: "14. YAML Frontmatter with comments, arrays, and nested mappings",
    markdown: [
      "---",
      "# Custom YAML comment that must survive untouched",
      "title: Inkstone Architecture",
      "date: 2026-12-11",
      "tags:",
      "  - markdown",
      "  - local-first",
      "meta:",
      "  draft: false",
      "---",
      "",
      "# Inkstone Architecture",
      "",
      "Body content below frontmatter.",
      "",
    ].join("\n"),
  },
  {
    name: "15. Malformed YAML Frontmatter preserved safely",
    markdown: [
      "---",
      "title: [unclosed bracket",
      "  bad: : yaml",
      "---",
      "",
      "Document still loads safely.",
      "",
    ].join("\n"),
  },
  {
    name: "16. HTML comments preserved verbatim",
    markdown: [
      "<!-- TODO: expand this section before release -->",
      "",
      "Visible paragraph.",
      "",
      "<!-- another comment",
      "     spanning two lines -->",
      "",
    ].join("\n"),
  },
  {
    name: "17. Raw HTML details/summary block preserved verbatim",
    markdown: [
      "<details>",
      "<summary>Click to expand</summary>",
      "",
      "Hidden details text.",
      "</details>",
      "",
    ].join("\n"),
  },
  {
    name: "18. Inline raw HTML tokens preserved verbatim",
    markdown: [
      "Press <kbd>Cmd</kbd>+<kbd>K</kbd> for search and H<sub>2</sub>O for water.",
      "",
    ].join("\n"),
  },
  {
    name: "19. Mixed CJK and English typography",
    markdown: [
      "# 砚台 Inkstone：AI 时代的知识库",
      "",
      "在 **本地目录** 中直接存放纯 `.md` 文件，兼顾 *阅读体验* 与 `Git` 版本控制。「引号」、（括号）与数字 2026 混排不丢失。",
      "",
    ].join("\n"),
  },
  {
    name: "20. Escaped special characters without double-escaping",
    markdown: [
      "Literal \\*asterisks\\*, literal \\[brackets\\], identifiers like foo\\_bar\\_baz, C++, and $100 USD.",
      "",
    ].join("\n"),
  },
  {
    name: "21. Horizontal rule and hard line breaks",
    markdown: [
      "Line one\\",
      "Line two after hard break.",
      "",
      "---",
      "",
      "Section after divider.",
      "",
    ].join("\n"),
  },
  {
    name: "22. Empty document",
    markdown: "",
  },
  {
    name: "23. Reference-style links and definitions preserved",
    markdown: [
      "Read the [format specification][fmt] for details.",
      "",
      "[fmt]: https://example.com/format.md",
      "",
    ].join("\n"),
  },
  {
    name: "24. URLs with query strings and fragments",
    markdown: [
      "See [Search docs](https://example.com/search?q=markdown&lang=zh#results) and https://example.org/plain.",
      "",
    ].join("\n"),
  },
  {
    name: "25. CRLF line endings preserved",
    markdown:
      "# CRLF Note\r\n\r\nParagraph one.\r\n\r\n- Item A\r\n- Item B\r\n",
  },
  {
    name: "26. Comprehensive real-world technical note",
    markdown: [
      "---",
      "title: Zero-Intrusion Vault Spec",
      "tags: [spec, storage, git]",
      "---",
      "",
      "# Zero-Intrusion Vault Spec",
      "",
      "<!-- Generated with human + AI collaboration -->",
      "",
      "> [!IMPORTANT]",
      "> Any folder on disk is a valid vault. Never write hidden metadata files inside it.",
      "",
      "## Design Checklist",
      "",
      "- [x] Atomic writes via temporary file + rename",
      "- [x] OS Trash deletion",
      "- [ ] Git history panel",
      "",
      "## Comparison",
      "",
      "| Aspect | JSON Vault | Pure Markdown |",
      "| :--- | :--- | :--- |",
      "| AI readable | No | **Yes** |",
      "| Git diff | Noisy | Clean `line-by-line` |",
      "",
      "```ts",
      "const idempotent = md1 === md2;",
      "```",
      "",
      "![Flow](assets/flow.png)",
      "",
    ].join("\n"),
  },
  {
    name: "27. KaTeX inline ($...$) and block ($$...$$) mathematics with GFM table",
    markdown: [
      "# Mathematical Foundations",
      "",
      "Inline energy $E = mc^2$, subscripts $x_1 + x_2 = y_i$, and bold **$\\alpha + \\beta$**.",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      "| Distribution | Density |",
      "| :--- | :--- |",
      "| Normal | $\\mathcal{N}(\\mu, \\sigma^2)$ |",
      "| Conditional | $P(A \\| B)$ |",
      "",
    ].join("\n"),
  },
  {
    name: "28. Currency amounts ($10 and $20) mixed with real inline math ($x$)",
    markdown: [
      "Subscription costs $10 and $20 per seat (range $5-$10), whereas variable $x$ satisfies $f(x) = x^2$.",
      "",
      "Single-line display block:",
      "",
      "$$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$$",
      "",
    ].join("\n"),
  },
  {
    name: '29. Fenced code blocks with title="..." and extra info-string meta',
    markdown: [
      '```ts title="src/app.ts" {2,4-6} showLineNumbers',
      "export const answer = 42;",
      "```",
      "",
      '```text title="首次部署备注"',
      "pnpm build",
      "```",
      "",
    ].join("\n"),
  },
];

describe("Markdown golden corpus round-trip idempotency", () => {
  for (const sample of GOLDEN_SAMPLES) {
    it(`is strictly idempotent (md1 === md2) for: ${sample.name}`, () => {
      const md1 = roundTrip(sample.markdown);
      const md2 = roundTrip(md1);
      expect(md2).toBe(md1);
    });
  }

  it("preserves untouched YAML frontmatter byte-for-byte including comments", () => {
    const sample = GOLDEN_SAMPLES.find((s) => s.name.startsWith("14."))!;
    const out = roundTrip(sample.markdown);
    expect(out).toContain("# Custom YAML comment that must survive untouched");
    expect(out.startsWith("---\n# Custom YAML comment")).toBe(true);
  });

  it("preserves HTML comments and details blocks without dropping content", () => {
    const commentSample = GOLDEN_SAMPLES.find((s) => s.name.startsWith("16."))!;
    const outComment = roundTrip(commentSample.markdown);
    expect(outComment).toContain(
      "<!-- TODO: expand this section before release -->",
    );

    const detailsSample = GOLDEN_SAMPLES.find((s) => s.name.startsWith("17."))!;
    const outDetails = roundTrip(detailsSample.markdown);
    expect(outDetails).toContain("<details>");
    expect(outDetails).toContain("<summary>Click to expand</summary>");
  });

  it("preserves CRLF line endings when original file uses CRLF", () => {
    const crlfSample = GOLDEN_SAMPLES.find((s) => s.name.startsWith("25."))!;
    const out = roundTrip(crlfSample.markdown);
    expect(out).toContain("\r\n");
    expect(out.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("does not double-escape special characters across repeated saves", () => {
    const sample = GOLDEN_SAMPLES.find((s) => s.name.startsWith("20."))!;
    const md1 = roundTrip(sample.markdown);
    const md2 = roundTrip(md1);
    const md3 = roundTrip(md2);
    expect(md2).toBe(md1);
    expect(md3).toBe(md1);
    expect(md3).not.toContain("\\\\*");
  });

  it("promotes untyped code blocks with non-empty meta to `text` fence lang for CommonMark round-trip idempotency", () => {
    const pmNode = ProseMirrorNode.fromJSON(schema, {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: {
            language: null,
            meta: 'title="无语言备注"',
          },
          content: [{ type: "text", text: "plain body" }],
        },
      ],
    });
    const md1 = serializeMarkdownDocument({
      doc: pmNode.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md1).toBe('```text title="无语言备注"\nplain body\n```\n');
    const md2 = roundTrip(md1);
    expect(md2).toBe(md1);
  });
});

describe("Block-level minimal-diff verbatim preservation", () => {
  it("keeps untouched blocks byte-for-byte identical when editing a single paragraph", () => {
    const raw = [
      "# Non-canonical Markdown",
      "",
      "* Asterisk bullet one",
      "* Asterisk bullet two",
      "",
      "Keep __double underscores__ and _single underscores_ untouched.",
      "",
      "|A|B|",
      "|---|---|",
      "|1|2|",
      "",
      "Original final paragraph.",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    const pmJson = ProseMirrorNode.fromJSON(schema, parsed.doc).toJSON();

    pmJson.content![pmJson.content!.length - 1] = {
      type: "paragraph",
      content: [{ type: "text", text: "Edited final paragraph." }],
    };

    const out = serializeMarkdownDocument({
      doc: pmJson,
      rawFrontmatter: parsed.rawFrontmatter,
      lineEnding: parsed.lineEnding,
      blockMap: parsed.blockMap,
    });

    const expected = raw.replace(
      "Original final paragraph.",
      "Edited final paragraph.",
    );
    expect(out).toBe(expected);
  });

  it("preserves untouched blocks across insertions, deletions, and reordering", () => {
    const raw = [
      "* First list with asterisk",
      "",
      "Second paragraph with __underscores__.",
      "",
      "Third paragraph to delete.",
      "",
      "Fourth block with + plus bullet:",
      "",
      "+ Plus item",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    const blocks = [...(parsed.doc.content ?? [])];

    const nextContent = [
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "Inserted Heading" }],
      },
      blocks[1],
      blocks[0],
      blocks[3],
      blocks[4],
    ];

    const out = serializeMarkdownDocument({
      doc: { type: "doc", content: nextContent },
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsed.blockMap,
    });

    expect(out).toContain("## Inserted Heading");
    expect(out).toContain("Second paragraph with __underscores__.");
    expect(out).toContain("* First list with asterisk");
    expect(out).toContain("+ Plus item");
    expect(out).not.toContain("Third paragraph to delete.");
  });

  it("stays strictly idempotent (md1 === md2) when preserving blocks across repeated saves", () => {
    const raw = "* item\n\n__bold__ text\n\nchange me\n";
    const parsed1 = parseMarkdownDocument(raw);
    const edited = structuredClone(parsed1.doc);
    edited.content![2] = {
      type: "paragraph",
      content: [{ type: "text", text: "changed!" }],
    };

    const md1 = serializeMarkdownDocument({
      doc: edited,
      rawFrontmatter: parsed1.rawFrontmatter,
      lineEnding: parsed1.lineEnding,
      blockMap: parsed1.blockMap,
    });
    const parsed2 = parseMarkdownDocument(md1);
    const md2 = serializeMarkdownDocument({
      doc: parsed2.doc,
      rawFrontmatter: parsed2.rawFrontmatter,
      lineEnding: parsed2.lineEnding,
      blockMap: parsed2.blockMap,
    });

    expect(md1).toBe("* item\n\n__bold__ text\n\nchanged!\n");
    expect(md2).toBe(md1);
  });

  it("ignores Tiptap runtime link attributes when fingerprinting untouched blocks", () => {
    const raw =
      "* Check [Inkstone](https://example.com) for __details__\n\nEdit me.\n";
    const parsed = parseMarkdownDocument(raw);
    const simulatedTiptapDoc = structuredClone(parsed.doc);
    const textNode =
      simulatedTiptapDoc.content?.[0].content?.[0].content?.[0].content?.[1];
    if (textNode?.marks?.[0]) {
      textNode.marks[0].attrs = {
        ...textNode.marks[0].attrs,
        target: "_blank",
        rel: "noopener noreferrer nofollow",
        class: null,
      };
    }
    simulatedTiptapDoc.content![1] = {
      type: "paragraph",
      content: [{ type: "text", text: "Edited." }],
    };

    const out = serializeMarkdownDocument({
      doc: simulatedTiptapDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsed.blockMap,
    });

    expect(out).toBe(
      "* Check [Inkstone](https://example.com) for __details__\n\nEdited.\n",
    );
  });
});

describe("Document metadata, outline, and vault-relative resource links", () => {
  it("resolves relative vault image paths safely and blocks traversal", () => {
    expect(
      resolveVaultImagePath("/vault", "projects/note.md", "../assets/pic.png"),
    ).toBe("/vault/assets/pic.png");
    expect(
      resolveVaultImagePath("/vault", "README.md", "./img/a%20b.png"),
    ).toBe("/vault/img/a b.png");
    expect(
      resolveVaultImagePath(
        "/vault",
        "docs/spec.md",
        "../assets/diagram.png#gh-dark-mode-only",
      ),
    ).toBe("/vault/assets/diagram.png");
    expect(
      resolveVaultImagePath("/vault", "README.md", "./assets/logo.png?v=2"),
    ).toBe("/vault/assets/logo.png");
    expect(
      resolveVaultImagePath("/vault", "README.md", "../../etc/passwd"),
    ).toBeNull();
    expect(
      resolveVaultImagePath("/vault", "README.md", "https://example.com/a.png"),
    ).toBeNull();
  });

  it("extracts headings for outline and computes CJK+English reading stats", () => {
    const parsed = parseMarkdownDocument(
      "# 标题一\n\nHello world 你好世界\n\n## Section 2\n",
    );
    const outline = extractOutline(parsed.doc);
    expect(outline).toHaveLength(2);
    expect(outline[0]).toMatchObject({ level: 1, text: "标题一" });
    expect(outline[1]).toMatchObject({ level: 2, text: "Section 2" });

    const stats = computeReadingStats("Hello world 你好世界");
    expect(stats.words).toBe(6);
    expect(stats.readingMinutes).toBe(1);

    expect(
      computeReadingStats("---\ntitle: Draft\ntags: [a, b]\n---\n"),
    ).toEqual({
      words: 0,
      characters: 0,
      readingMinutes: 0,
    });
    expect(
      computeReadingStats("---\ntitle: Draft\n---\n\nHello world\n").words,
    ).toBe(2);
  });

  it("resolves local relative Markdown links and rejects traversal or external URLs", () => {
    expect(resolveVaultMarkdownLink("README.md", "./docs/FORMAT.md")).toEqual({
      path: "docs/FORMAT.md",
      anchor: null,
    });
    expect(
      resolveVaultMarkdownLink("docs/spec.md", "../My%20Note.md#overview"),
    ).toEqual({
      path: "My Note.md",
      anchor: "overview",
    });
    expect(resolveVaultMarkdownLink("docs/spec.md", "/README.md")).toEqual({
      path: "README.md",
      anchor: null,
    });
    expect(
      resolveVaultMarkdownLink("docs/spec.md", "../../escape.md"),
    ).toBeNull();
    expect(
      resolveVaultMarkdownLink("README.md", "https://example.com/a.md"),
    ).toBeNull();
    expect(resolveVaultMarkdownLink("README.md", "./image.png")).toBeNull();
  });

  it("generates GitHub-compatible GFM heading slugs (punctuation stripping, CJK, and duplicate -1/-2 suffixes) and matches #anchor links", () => {
    const parsed = parseMarkdownDocument(
      [
        "# Hello, World! (v0.1.0)",
        "",
        "## Step 1: Build & Test?",
        "",
        "## API / C++ — 架构设计",
        "",
        "### Overview",
        "",
        "### Overview",
        "",
        "### Overview",
        "",
      ].join("\n"),
    );

    const outline = extractOutline(parsed.doc);
    expect(outline.map((h) => h.slug)).toEqual([
      "hello-world-v010",
      "step-1-build--test",
      "api--c--架构设计",
      "overview",
      "overview-1",
      "overview-2",
    ]);

    expect(findOutlineHeadingByAnchor(outline, "hello-world-v010")?.index).toBe(
      0,
    );
    expect(
      findOutlineHeadingByAnchor(outline, "#step-1-build--test")?.index,
    ).toBe(1);
    expect(
      findOutlineHeadingByAnchor(
        outline,
        `api--c--${encodeURIComponent("架构设计")}`,
      )?.index,
    ).toBe(2);
    expect(findOutlineHeadingByAnchor(outline, "overview")?.index).toBe(3);
    expect(findOutlineHeadingByAnchor(outline, "overview-1")?.index).toBe(4);
    expect(findOutlineHeadingByAnchor(outline, "overview-2")?.index).toBe(5);
    expect(findOutlineHeadingByAnchor(outline, "non-existent")).toBeNull();
  });
});

describe("Markdown converter & frontmatter edge-case workflows", () => {
  it("preserves checkboxes in mixed task/bullet lists and ordered task lists idempotently", () => {
    const mixed = "- [x] Done\n- Plain note\n- [ ] Todo\n";
    const parsedMixed = parseMarkdownDocument(mixed);
    expect(parsedMixed.doc.content?.map((n) => n.type)).toEqual([
      "taskList",
      "bulletList",
      "taskList",
    ]);

    const md1 = roundTrip(mixed);
    const md2 = roundTrip(md1);
    expect(md1).toContain("[x] Done");
    expect(md1).toContain("Plain note");
    expect(md1).toContain("[ ] Todo");
    expect(md2).toBe(md1);

    const preserved1 = serializeMarkdownDocument({
      doc: parsedMixed.doc,
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsedMixed.blockMap,
    });
    const reparsedPreserved = parseMarkdownDocument(preserved1);
    expect(reparsedPreserved.doc.content?.map((n) => n.type)).toEqual([
      "taskList",
      "bulletList",
      "taskList",
    ]);

    const orderedTasks = "1. [x] Step one\n2. [ ] Step two\n";
    const ord1 = roundTrip(orderedTasks);
    const ord2 = roundTrip(ord1);
    expect(ord1).toContain("[x] Step one");
    expect(ord1).toContain("[ ] Step two");
    expect(ord2).toBe(ord1);
  });

  it("keeps adjacent lists separate during block-level preservation after deleting an intervening block", () => {
    const raw =
      "- bullet item\n\nMiddle paragraph.\n\n- [x] task item\n\n1. first\n\nAnother break.\n\n5. fifth\n";
    const parsed = parseMarkdownDocument(raw);
    const editedDoc = structuredClone(parsed.doc);
    editedDoc.content = (editedDoc.content ?? []).filter(
      (block) => block.type !== "paragraph",
    );

    const out = serializeMarkdownDocument({
      doc: editedDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsed.blockMap,
    });
    const reparsed = parseMarkdownDocument(out);
    expect(reparsed.doc.content?.map((b) => b.type)).toEqual([
      "bulletList",
      "taskList",
      "orderedList",
      "orderedList",
    ]);
    expect(reparsed.doc.content?.[3]?.attrs?.start).toBe(5);
  });

  it("does not duplicate container prefixes for multi-line raw blocks inside blockquotes", () => {
    const raw = '> [ref]: https://example.com\n>   "Title"\n';
    const md1 = roundTrip(raw);
    const md2 = roundTrip(md1);
    const md3 = roundTrip(md2);
    expect(md2).toBe(md1);
    expect(md3).toBe(md1);
    expect(md1).not.toContain("> >");
  });

  it("does not hijack leading horizontal rules as YAML frontmatter", () => {
    const hrWithBlank = "---\n\nHello world\n\n---\n";
    const split1 = splitFrontmatter(hrWithBlank);
    expect(split1.rawFrontmatter).toBeNull();
    expect(split1.parseError).toBeNull();
    expect(split1.body).toBe(hrWithBlank);

    const hrWithColonAfterBlank = "---\n\nNote: important\n\n---\n";
    const split2 = splitFrontmatter(hrWithColonAfterBlank);
    expect(split2.rawFrontmatter).toBeNull();
    expect(split2.parseError).toBeNull();

    const hrWithPlainProse = "---\nHello world\n---\n";
    const split3 = splitFrontmatter(hrWithPlainProse);
    expect(split3.rawFrontmatter).toBeNull();
    expect(split3.parseError).toBeNull();
    expect(split3.body).toBe(hrWithPlainProse);

    const validFm = "---\ntitle: Inkstone\n---\n\nBody\n";
    const splitValid = splitFrontmatter(validFm);
    expect(splitValid.rawFrontmatter).not.toBeNull();
    expect(splitValid.data).toEqual({ title: "Inkstone" });
    expect(splitValid.parseError).toBeNull();

    const malformedFm = "---\ntitle: [unclosed\n---\n\nBody\n";
    const splitBad = splitFrontmatter(malformedFm);
    expect(splitBad.rawFrontmatter).not.toBeNull();
    expect(splitBad.parseError).not.toBeNull();
  });

  it("preserves outer marks on rawInline/hardBreak, code block meta, and empty links", () => {
    const raw = [
      "Read **[spec][s]** and empty link [](https://example.com).",
      "",
      '```ts title="main.ts" showLineNumbers',
      "export const ok = true;",
      "```",
      "",
      "[s]: https://example.com/spec",
      "",
    ].join("\n");

    const md1 = roundTrip(raw);
    const md2 = roundTrip(md1);
    expect(md1).toContain("**[spec][s]**");
    expect(md1).toContain("[](https://example.com)");
    expect(md1).toContain('```ts title="main.ts" showLineNumbers');
    expect(md2).toBe(md1);
  });

  it("preserves line breaks inside GFM table cells as <br> idempotently", () => {
    const raw = [
      "| Col A | Col B |",
      "| --- | --- |",
      "| line 1<br>line 2 | **bold**<br>next |",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    const firstBodyCell =
      parsed.doc.content?.[0]?.content?.[1]?.content?.[0]?.content;
    expect(firstBodyCell?.some((n) => n.type === "hardBreak")).toBe(true);

    const md1 = roundTrip(raw);
    const md2 = roundTrip(md1);
    expect(md1).toContain("line 1<br>line 2");
    expect(md1).toContain("**bold**<br>next");
    expect(md2).toBe(md1);
  });

  it("distinguishes Pandoc/GitHub inline math ($...$) from currency ($10 and $20) and preserves untouched math blocks verbatim", () => {
    const raw = [
      "Prices are $10 and $20 today, or $5-$15 range, plus shell $HOME.",
      "",
      "Formula $x_1 + x_2$ and single-line display:",
      "",
      "$$E = mc^2$$",
      "",
      "Edit this trailing line.",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    // First paragraph must contain ONLY plain text (zero false-positive mathInline nodes!).
    const firstPara = parsed.doc.content?.[0];
    expect(firstPara?.type).toBe("paragraph");
    expect(firstPara?.content?.every((child) => child.type === "text")).toBe(
      true,
    );

    // Second paragraph parses `$x_1 + x_2$` as `mathInline` without `_1 + x_` turning into italic!
    const secondPara = parsed.doc.content?.[1];
    expect(
      secondPara?.content?.some(
        (child) =>
          child.type === "mathInline" && child.attrs?.latex === "x_1 + x_2",
      ),
    ).toBe(true);

    // Standalone `$$E = mc^2$$` promotes to `mathBlock`.
    expect(parsed.doc.content?.[2]).toMatchObject({
      type: "mathBlock",
      attrs: { latex: "E = mc^2" },
    });

    // Editing only the trailing paragraph preserves both the unescaped `$10 and $20` paragraph and `$$E = mc^2$$` byte-for-byte!
    const editedDoc = structuredClone(parsed.doc);
    editedDoc.content![3] = {
      type: "paragraph",
      content: [{ type: "text", text: "Updated trailing line." }],
    };
    const preserved = serializeMarkdownDocument({
      doc: editedDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsed.blockMap,
    });
    expect(preserved).toBe(
      raw.replace("Edit this trailing line.", "Updated trailing line."),
    );
  });

  it("preserves idempotency for $$x$$2 digit adjacency, consecutive table-cell pipes, and BOM-prefixed inputs", () => {
    for (const sample of [
      "$$x$$2\n",
      "**$$x$$2** and [$$x_1$$2](https://example.com)\n",
      "| Norm | Ref |\n| --- | --- |\n| $\\|\\|x\\|\\| = 1$ | [a \\| b][r] |\n\n[r]: https://example.com\n",
    ]) {
      const md1 = roundTrip(sample);
      const md2 = roundTrip(md1);
      expect(md2).toBe(md1);
    }

    const edgeDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mathInline", attrs: { latex: "a\\" } },
            { type: "text", text: " and $10" },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  content: [{ type: "text", text: "Expr" }],
                },
              ],
            },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [
                    { type: "mathInline", attrs: { latex: "\\text{a}\\\\|" } },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "callout",
          attrs: { variant: "note" },
          content: [
            { type: "paragraph" },
            { type: "paragraph", content: [{ type: "text", text: "Second" }] },
          ],
        },
      ],
    };
    const edgeMd1 = serializeMarkdownDocument({
      doc: edgeDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    const edgeMd2 = roundTrip(edgeMd1);
    expect(edgeMd2).toBe(edgeMd1);

    const bomRaw =
      "\uFEFF---\ntitle: BOM Test\n---\n\n# Heading\n\nFirst paragraph.\n\nUntouched __second__.\n";
    const parsed = parseMarkdownDocument(bomRaw);
    expect(parsed.frontmatterData).toEqual({ title: "BOM Test" });
    const edited = structuredClone(parsed.doc);
    edited.content![1] = {
      type: "paragraph",
      content: [{ type: "text", text: "Edited first." }],
    };
    const out = serializeMarkdownDocument({
      doc: edited,
      rawFrontmatter: parsed.rawFrontmatter,
      lineEnding: parsed.lineEnding,
      blockMap: parsed.blockMap,
    });
    expect(out).toContain(
      "# Heading\n\nEdited first.\n\nUntouched __second__.",
    );
    const sampleOutlineMd =
      "---\ntitle: T\n---\n\n# Intro `code` $E=mc^2$\n\n## Intro `code` $E=mc^2$\n";
    expect(extractMarkdownOutline(sampleOutlineMd)).toEqual(
      extractOutline(parseMarkdownDocument(sampleOutlineMd).doc),
    );
  });

  it("preserves block-first non-task list items, marks spanning boundary hardBreaks, strict Callout headers, and $$a\\$$ math idempotently", () => {
    const blockFirstList = [
      "- > Quote inside list",
      "",
      "  Follow-up paragraph.",
      "",
      "- # Heading inside list",
      "",
    ].join("\n");
    const listMd1 = roundTrip(blockFirstList);
    const listMd2 = roundTrip(listMd1);
    expect(listMd2).toBe(listMd1);
    expect(parseMarkdownDocument(listMd1).doc.content?.[0]?.type).toBe(
      "bulletList",
    );

    const markAcrossBreakDoc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Hello", marks: [{ type: "bold" }] },
            { type: "hardBreak", marks: [{ type: "bold" }] },
            { type: "text", text: "World" },
          ],
        },
      ],
    };
    const breakMd1 = serializeMarkdownDocument({
      doc: markAcrossBreakDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    const breakMd2 = roundTrip(breakMd1);
    expect(breakMd2).toBe(breakMd1);
    expect(breakMd1).not.toContain("\\*\\*");

    const sameLineQuote = parseMarkdownDocument("> [!NOTE]**not an alert**\n");
    expect(sameLineQuote.doc.content?.[0]?.type).toBe("blockquote");

    const trailingSpacesAlert = roundTrip("> [!NOTE]  \n> Body\n");
    expect(trailingSpacesAlert).not.toContain("> \\");
    expect(roundTrip(trailingSpacesAlert)).toBe(trailingSpacesAlert);

    const doubleDollarBackslash = parseMarkdownDocument("Value $$a\\$$ end.\n");
    const inlineNodes = doubleDollarBackslash.doc.content?.[0]?.content ?? [];
    expect(
      inlineNodes.some(
        (n) => n.type === "mathInline" && n.attrs?.latex === "a\\",
      ),
    ).toBe(true);

    // Escaped `> \[!NOTE]` must remain a literal blockquote rather than converting into a Callout.
    const escapedAlert = "> \\[!NOTE]\n> Literal body\n";
    expect(parseMarkdownDocument(escapedAlert).doc.content?.[0]?.type).toBe(
      "blockquote",
    );
    const escapedMd1 = roundTrip(escapedAlert);
    expect(roundTrip(escapedMd1)).toBe(escapedMd1);

    // Bold spanning a trailing `hardBreak` inside a GFM table cell hoists `<br>` outside `**` without hex-entity escapes.
    const cellBreakDoc = {
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                {
                  type: "tableHeader",
                  content: [{ type: "text", text: "H" }],
                },
              ],
            },
            {
              type: "tableRow",
              content: [
                {
                  type: "tableCell",
                  content: [
                    { type: "text", text: "Hello", marks: [{ type: "bold" }] },
                    { type: "hardBreak", marks: [{ type: "bold" }] },
                    { type: "text", text: "World" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const cellBreakMd = serializeMarkdownDocument({
      doc: cellBreakDoc,
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(cellBreakMd).toContain("**Hello**<br>World");
    expect(cellBreakMd).not.toContain("&#x");

    // Adjacent lists whose first list starts with an empty item remain distinct lists on preserved save.
    const emptyFirstLists = "1.\n2. First list\n\n1) Second list\n";
    const parsedLists = parseMarkdownDocument(emptyFirstLists);
    const editedLists = structuredClone(parsedLists.doc);
    editedLists.content![1].content![0].content![0].content = [
      { type: "text", text: "Second list edited" },
    ];
    const preservedLists = serializeMarkdownDocument({
      doc: editedLists,
      rawFrontmatter: null,
      lineEnding: "\n",
      blockMap: parsedLists.blockMap,
    });
    expect(parseMarkdownDocument(preservedLists).doc.content).toHaveLength(2);
  });
});
