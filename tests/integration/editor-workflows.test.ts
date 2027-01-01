import { markdownLanguage } from "@codemirror/lang-markdown";
import {
  EditorSelection as CmEditorSelection,
  EditorState as CmEditorState,
} from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import {
  extensions as tiptapCoreExtensions,
  getExtensionField,
  getSchema,
  resolveExtensions,
  sortExtensions,
  type AnyConfig,
  type Editor,
} from "@tiptap/core";
import { history as pmHistory, undo as pmUndo } from "@tiptap/pm/history";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  AllSelection,
  EditorState,
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
} from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { updateSelectedImageAltCommand } from "@/components/md-editor/asset-image";
import {
  deleteTopLevelBlockAtCommand,
  insertParagraphBelowAtCommand,
  resolveTopLevelBlockAt,
  serializeBlockMarkdown,
} from "@/components/md-editor/block-handle-actions";
import { computeInsertedSpaceOffsets } from "@/components/md-editor/cjk-spacing-extension";
import {
  indentCodeBlockCommand,
  INKSTONE_SELECT_ALL_META,
  outdentCodeBlockCommand,
  selectAllInCodeBlockCommand,
  selectAllTwoStageCommand,
} from "@/components/md-editor/code-block-keymap";
import {
  buildCodeLanguageOptions,
  filterCodeLanguageOptions,
} from "@/components/md-editor/code-block-languages";
import {
  extractCodeBlockTitle,
  sanitizeCodeBlockTitleInput,
  updateCodeBlockMetaTitle,
} from "@/components/md-editor/code-block-meta";
import {
  buildFocusDecorations,
  getMountedEditorDom,
  getMountedEditorView,
} from "@/components/md-editor/focus-mode";
import {
  flattenBlocksToInline,
  serializeClipboardSliceText,
} from "@/components/md-editor/markdown-clipboard";
import {
  CODE_INPUT_REGEX,
  CODE_PASTE_REGEX,
} from "@/components/md-editor/markdown-code";
import {
  joinAdjacentOrderedListBackwardCommand,
  joinAdjacentOrderedListForwardCommand,
  MarkdownOrderedList,
  shouldJoinAdjacentOrderedLists,
} from "@/components/md-editor/markdown-list";
import { MarkdownClipboard } from "@/components/md-editor/markdown-clipboard";
import { createHeadlessMarkdownExtensions } from "@/components/md-editor/markdown-schema";
import { createMdEditorExtensions } from "@/components/md-editor/md-editor-extensions";
import {
  appendTableColumnAtCommand,
  appendTableRowAtCommand,
  getActiveTableColumnAlign,
  setTableColumnAlignCommand,
} from "@/components/md-editor/markdown-table";
import {
  parseHtmlTableToInlineTable,
  parseTsvToInlineTable,
} from "@/components/md-editor/table-paste";
import {
  getCachedKatexHtml,
  renderKatexHtml,
} from "@/components/md-editor/katex-renderer";
import {
  BLOCK_MATH_INPUT_REGEX,
  INLINE_MATH_INPUT_REGEX,
  insertEmptyMathBlock,
  updateSelectedMathInlineCommand,
} from "@/components/md-editor/math";
import {
  getCachedMermaidDiagram,
  isMermaidLanguage,
  renderMermaidDiagram,
  sanitizeMermaidSvg,
} from "@/components/md-editor/mermaid-renderer";
import { HTML_COMMENT_RE } from "@/components/md-editor/raw-block-view";
import {
  computeMatchReplacement,
  computeSearchMatches,
  DEFAULT_SEARCH_OPTIONS,
  extractSingleLineSelectionSearchSeed,
} from "@/components/md-editor/search";
import { filterSlashCommands } from "@/components/md-editor/slash-menu";
import {
  parseStandalonePasteUrl,
  PUNCTUATION_WRAP_PAIRS,
  wrapProseMirrorSelectionWithPair,
} from "@/components/md-editor/smart-input";
import {
  buildSourceSelectionWrapSpec,
  buildSourceUrlPasteLinkSpec,
  extractCodeMirrorSingleLineSelectionSeed,
  extractSourceHeadingLocations,
  formatSourceImageMarkdown,
  insertSourceLinkCommand,
  resolveActiveSourceHeadingIndex,
  toggleSourceBoldCommand,
  toggleSourceInlineCodeCommand,
  toggleSourceItalicCommand,
  toggleSourceStrikeCommand,
} from "@/components/source-editor-commands";
import { inkstoneHighlightStyle } from "@/components/source-editor-theme";
import {
  computeScrollRatio,
  EditorSessionCache,
  resolveScrollTopFromRatio,
} from "@/features/editor-pane/editor-session-cache";
import { spaceCjkLatin } from "@/lib/cjk-spacing";
import {
  extractImageFilesFromDataTransfer,
  inferImageExtension,
  shouldAttemptNativeClipboardImagePaste,
} from "@/lib/clipboard-images";
import {
  extractOutline,
  joinVaultDiskPath,
  parseMarkdownBody,
  parseMarkdownDocument,
  resolveVaultImagePath,
  resolveVaultMarkdownLink,
  resolveVaultRelativeImagePath,
  serializeMarkdownBody,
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

  it("serializes in-block code and heading selections without leaking wrapper fences or # markers while preserving multi-block Markdown", () => {
    const parsed = parseMarkdownDocument(
      [
        "## **Section** Title",
        "",
        "```ts",
        "const a = 1;",
        "const b = 2;",
        "```",
        "",
        "After paragraph.",
        "",
      ].join("\n"),
    );
    const doc = ProseMirrorNode.fromJSON(schema, parsed.doc);

    let headingStart = -1;
    let codeStart = -1;
    let codeBlockPos = -1;
    let codeBlockEnd = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === "heading" && headingStart < 0) {
        headingStart = pos + 1;
      }
      if (node.type.name === "codeBlock" && codeStart < 0) {
        codeBlockPos = pos;
        codeStart = pos + 1;
        codeBlockEnd = pos + node.nodeSize;
      }
    });

    const partialCodeSlice = TextSelection.create(
      doc,
      codeStart,
      codeStart + "const a = 1;".length,
    ).content();
    expect(serializeClipboardSliceText(partialCodeSlice)).toBe("const a = 1;");

    const multiLineCodeSlice = TextSelection.create(
      doc,
      codeStart,
      codeStart + "const a = 1;\nconst b = 2;".length,
    ).content();
    expect(serializeClipboardSliceText(multiLineCodeSlice)).toBe(
      "const a = 1;\nconst b = 2;",
    );

    const partialHeadingSlice = TextSelection.create(
      doc,
      headingStart,
      headingStart + "Section Title".length,
    ).content();
    expect(serializeClipboardSliceText(partialHeadingSlice)).toBe(
      "**Section** Title",
    );

    const crossBlockSlice = TextSelection.create(
      doc,
      headingStart,
      doc.content.size - 1,
    ).content();
    const crossBlockCopied = serializeClipboardSliceText(crossBlockSlice);
    expect(crossBlockCopied).toContain("## **Section** Title");
    expect(crossBlockCopied).toContain(
      "```ts\nconst a = 1;\nconst b = 2;\n```",
    );
    expect(crossBlockCopied).toContain("After paragraph.");

    const wholeCodeBlockSlice = doc.slice(codeBlockPos, codeBlockEnd);
    expect(serializeClipboardSliceText(wholeCodeBlockSlice)).toBe(
      "```ts\nconst a = 1;\nconst b = 2;\n```",
    );
  });

  it("applies pure color-only syntax highlighting in Source mode without font-weight, italic, or pill-padding glyph shifts", () => {
    for (const spec of inkstoneHighlightStyle.specs) {
      expect(spec.fontWeight).toBeUndefined();
      expect(spec.fontStyle).toBeUndefined();
      expect(spec.textDecoration).toBeUndefined();
      expect(spec.backgroundColor).toBeUndefined();
    }

    const raw = [
      "## Heading with `inline` and **bold** and [link](https://example.com)",
      "",
      "```typescript",
      "const x = 1;",
      "```",
    ].join("\n");

    const tree = markdownLanguage.parser.parse(raw);
    const tokens: { text: string; cls: string }[] = [];
    highlightTree(tree, inkstoneHighlightStyle, (from, to, cls) => {
      tokens.push({ text: raw.slice(from, to), cls });
    });

    const tokenFor = (text: string) =>
      tokens.find((entry) => entry.text === text)?.cls;
    expect(tokenFor("##")).toBeTruthy();
    expect(tokenFor(" Heading with ")).toBeTruthy();
    expect(tokenFor("inline")).toBeTruthy();
    expect(tokenFor("typescript")).toBeTruthy();
    const monoClass = tokenFor("const x = 1;");
    expect(monoClass).toBeTruthy();
    expect(tokenFor("inline")).toContain(monoClass!);
    expect(tokenFor("link")).not.toBe(tokenFor("https://example.com"));
  });
});

describe("CJK auto-spacing & Frontmatter verbatim isolation workflow", () => {
  it("spaces CJK-Latin boundaries while preserving embedded URLs and staying idempotent", () => {
    expect(
      spaceCjkLatin(
        "在2026年使用Inkstone阅读https://example.com/path1, 然后用Markdown记录。",
      ),
    ).toBe(
      "在 2026 年使用 Inkstone 阅读https://example.com/path1, 然后用 Markdown 记录。",
    );

    // Plain-string helper also protects non-linkified raw URLs bounded by CJK characters.
    expect(
      spaceCjkLatin("访问https://example.com/a1b2后使用Inkstone写作"),
    ).toBe("访问https://example.com/a1b2后使用 Inkstone 写作");

    // Second pass is strictly idempotent.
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

  it("extracts structured read-only Frontmatter metadata while keeping raw YAML untouched across body edits", () => {
    const rawYaml =
      "---\n# Preserved comment\ntitle: Inkstone Spec\ntags: [markdown, local-first]\npublished: true\n---\n\n";
    const parsed = parseMarkdownDocument(`${rawYaml}# Original Heading\n`);
    expect(parsed.frontmatterData).toEqual({
      title: "Inkstone Spec",
      tags: ["markdown", "local-first"],
      published: true,
    });

    const editedBody = {
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Updated Heading" }],
        },
      ],
    };
    const out = serializeMarkdownDocument({
      doc: editedBody,
      rawFrontmatter: parsed.rawFrontmatter,
      lineEnding: parsed.lineEnding,
    });
    expect(out.startsWith(rawYaml)).toBe(true);
    expect(out).toContain("# Updated Heading");
  });

  it("spotlights the active leaf block across nested lists, callouts, and table rows without double-dimming ancestors", () => {
    const raw = [
      "# Focus Title",
      "",
      "- Item one",
      "- Item two",
      "  - Nested active",
      "  - Nested sibling",
      "- Item three",
      "",
      "> [!NOTE]",
      "> Callout intro",
      ">",
      "> Callout active",
      "",
      "| Name | Role |",
      "| --- | --- |",
      "| RowOne | Alpha |",
      "| RowTwo | Beta |",
      "",
    ].join("\n");

    const parsed = parseMarkdownDocument(raw);
    const doc = ProseMirrorNode.fromJSON(schema, parsed.doc);

    const findTextPos = (needle: string): number => {
      let found = -1;
      doc.descendants((node, pos) => {
        if (found !== -1) return false;
        if (node.isText && node.text?.includes(needle)) {
          found = pos + node.text.indexOf(needle) + 1;
          return false;
        }
        return true;
      });
      if (found === -1) throw new Error(`missing text: ${needle}`);
      return found;
    };

    const dimmedTextsAt = (needle: string) => {
      const pos = findTextPos(needle);
      const state = EditorState.create({
        schema,
        doc,
        selection: TextSelection.create(doc, pos),
      });
      const decos = buildFocusDecorations(state).find();
      // Verify no dimmed range ever nests inside another dimmed range (prevents 0.28 * 0.28 double dimming).
      for (let i = 0; i < decos.length; i += 1) {
        for (let j = 0; j < decos.length; j += 1) {
          if (i === j) continue;
          const outer = decos[i];
          const inner = decos[j];
          expect(inner.from >= outer.from && inner.to <= outer.to).toBe(false);
        }
      }
      // Verify the active cursor position itself is never inside any dimmed decoration.
      for (const d of decos) {
        expect(pos > d.from && pos < d.to).toBe(false);
      }
      return decos.map((d) => doc.textBetween(d.from, d.to, " ").trim());
    };

    const nestedDimmed = dimmedTextsAt("Nested active");
    expect(nestedDimmed).toContain("Focus Title");
    expect(nestedDimmed).toContain("Item one");
    expect(nestedDimmed).toContain("Item two");
    expect(nestedDimmed).toContain("Nested sibling");
    expect(nestedDimmed).toContain("Item three");
    expect(nestedDimmed.some((t) => t.includes("Nested active"))).toBe(false);

    const calloutDimmed = dimmedTextsAt("Callout active");
    expect(calloutDimmed).toContain("Callout intro");
    expect(calloutDimmed.some((t) => t.includes("Callout active"))).toBe(false);

    const tableDimmed = dimmedTextsAt("RowTwo");
    expect(tableDimmed.some((t) => t.includes("RowOne"))).toBe(true);
    expect(
      tableDimmed.some((t) => t.includes("Name") && t.includes("Role")),
    ).toBe(true);
    expect(tableDimmed.some((t) => t.includes("RowTwo"))).toBe(false);
  });

  it("caches per-tab ProseMirror/CodeMirror EditorStates, syncs Edit <-> Source scroll ratios, and evicts closed tabs", () => {
    const cache = new EditorSessionCache<EditorState, CmEditorState>();
    const docA = ProseMirrorNode.fromJSON(
      schema,
      parseMarkdownBody("# Tab A\n\nParagraph in Tab A.\n"),
    );
    const stateA = EditorState.create({
      schema,
      doc: docA,
      selection: TextSelection.create(docA, 5),
    });
    const cmStateA = CmEditorState.create({
      doc: "# Tab A\n\nParagraph in Tab A.\n",
      selection: { anchor: 12 },
    });

    const ratio = computeScrollRatio(450, 1450, 450);
    expect(ratio).toBeCloseTo(0.45, 5);
    expect(resolveScrollTopFromRatio(ratio, 2600, 600)).toBe(900);
    expect(computeScrollRatio(0, 400, 500)).toBe(0);
    expect(resolveScrollTopFromRatio(0.5, 400, 500)).toBe(0);

    // 1. Save Edit snapshot for Tab A, switch away, and verify exact EditorState (selection/plugins) & scrollTop restore.
    cache.saveEditSnapshot("/vault:a.md", {
      state: stateA,
      externalRevision: 2,
      scrollTop: 450,
      scrollRatio: ratio,
    });
    const restoredEdit = cache.getEditSnapshot("/vault:a.md");
    expect(restoredEdit?.state).toBe(stateA);
    expect(restoredEdit?.state.selection.from).toBe(5);
    expect(restoredEdit?.scrollTop).toBe(450);

    // 2. Live scroll update in Edit view followed by Edit -> Source view switch transfers proportional scroll ratio once
    // without requiring any parent useLayoutEffect notification (child mount useLayoutEffect runs first in React).
    cache.updateLiveScroll("/vault:a.md", "edit", 750, 0.75);
    expect(
      cache.consumePendingCrossViewRatio("/vault:a.md", "edit"),
    ).toBeNull();
    expect(
      cache.consumePendingCrossViewRatio("/vault:a.md", "source"),
    ).toBeCloseTo(0.75, 5);
    // Consuming a second time returns null so subsequent same-view tab switches use exact pixel scrollTop.
    expect(
      cache.consumePendingCrossViewRatio("/vault:a.md", "source"),
    ).toBeNull();

    // 3. Save Source snapshot and verify Source -> Edit transfer works symmetrically.
    cache.saveSourceSnapshot("/vault:a.md", {
      state: cmStateA,
      rawMarkdown: cmStateA.doc.toString(),
      scrollTop: 320,
      scrollRatio: 0.4,
    });
    expect(
      cache.getSourceSnapshot("/vault:a.md")?.state.selection.main.head,
    ).toBe(12);
    expect(
      cache.consumePendingCrossViewRatio("/vault:a.md", "edit"),
    ).toBeCloseTo(0.4, 5);

    // 4. Closing Tab A evicts its cached EditorStates cleanly.
    cache.retainOnly(["/vault:b.md"]);
    expect(cache.getEditSnapshot("/vault:a.md")).toBeUndefined();
    expect(cache.getSourceSnapshot("/vault:a.md")).toBeUndefined();
  });

  it("rebinds cached ProseMirror EditorState within the same mounted instance and rebuilds against the live Schema across remounts", () => {
    const historyPlugin = pmHistory();
    const ephemeralKey = new PluginKey("ephemeralUiPlugin");
    let firstMountAlive = true;

    const firstUiPlugin = new Plugin({
      key: ephemeralKey,
      state: {
        init: () => "instance-1",
        apply: (_tr, val) => {
          if (!firstMountAlive) {
            throw new Error("stale destroyed UI plugin invoked after remount!");
          }
          return val;
        },
      },
    });

    const parsed = parseMarkdownDocument("# Hello\n");
    let cachedState = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
      plugins: [historyPlugin, firstUiPlugin],
    });
    cachedState = cachedState.apply(
      cachedState.tr.setSelection(TextSelection.create(cachedState.doc, 6)),
    );
    cachedState = cachedState.apply(cachedState.tr.insertText(" World"));
    expect(cachedState.doc.textContent).toBe("Hello World");
    expect(cachedState.selection.from).toBe(12);

    // 1. Same-mount tab switch (ownerInstanceId matches): reconfigure preserves undo stack & selection.
    let sameMountState = cachedState.reconfigure({
      plugins: [historyPlugin, firstUiPlugin],
    });
    expect(sameMountState.doc.textContent).toBe("Hello World");
    expect(
      pmUndo(sameMountState, (tr) => {
        sameMountState = sameMountState.apply(tr);
      }),
    ).toBe(true);
    expect(sameMountState.doc.textContent).toBe("Hello");

    // 2. Cross-mount restore (Edit -> Source -> Edit): Tiptap creates a brand-new Schema instance and brand-new Plugin instances.
    firstMountAlive = false;
    const remountSchema = getSchema(createHeadlessMarkdownExtensions());
    expect(remountSchema).not.toBe(schema);

    const secondUiPlugin = new Plugin({
      key: ephemeralKey,
      state: {
        init: () => "instance-2",
        apply: (_tr, val) => val,
      },
    });

    // Materializing doc through `remountSchema.nodeFromJSON(cachedState.doc.toJSON())` guarantees schema identity and never invokes `firstUiPlugin`.
    const remountDoc = remountSchema.nodeFromJSON(cachedState.doc.toJSON());
    const clampedFrom = Math.min(
      cachedState.selection.from,
      remountDoc.content.size,
    );
    const clampedTo = Math.min(
      cachedState.selection.to,
      remountDoc.content.size,
    );
    let remountState = EditorState.create({
      doc: remountDoc,
      selection: TextSelection.between(
        remountDoc.resolve(clampedFrom),
        remountDoc.resolve(clampedTo),
      ),
      plugins: [pmHistory(), secondUiPlugin],
    });
    expect(remountState.doc.type.schema).toBe(remountSchema);
    expect(remountState.doc.textContent).toBe("Hello World");
    expect(remountState.selection.from).toBe(cachedState.selection.from);

    // Subsequent typing on the remounted instance succeeds cleanly with zero cross-schema RangeError.
    remountState = remountState.apply(
      remountState.tr.insertText("!", remountState.selection.from),
    );
    expect(remountState.doc.textContent).toBe("Hello World!");
  });
});

describe("Code block Tab indentation, Shift+Tab outdent, and 2-stage Mod+A selection", () => {
  it("indents and outdents single-line and multi-line selections inside codeBlock without escaping focus, and passes through outside codeBlock", () => {
    const parsed = parseMarkdownDocument(
      [
        "Intro paragraph",
        "",
        "```ts",
        "function greet() {",
        "const a = 1;",
        "const b = 2;",
        "}",
        "```",
        "",
      ].join("\n"),
    );

    let state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    // Outside codeBlock (in Intro paragraph), commands return false so lists/tables handle Tab normally.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3)),
    );
    expect(indentCodeBlockCommand(state)).toBe(false);
    expect(outdentCodeBlockCommand(state)).toBe(false);
    expect(selectAllInCodeBlockCommand(state)).toBe(false);

    // Locate interior start of the codeBlock.
    let codeStart = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" && codeStart < 0) {
        codeStart = pos + 1;
      }
    });
    expect(codeStart).toBeGreaterThan(0);

    // 1. Collapsed cursor on line 2 ("const a = 1;") -> Tab inserts 2 spaces at cursor.
    const line2Offset = "function greet() {\n".length;
    state = state.apply(
      state.tr.setSelection(
        TextSelection.create(state.doc, codeStart + line2Offset),
      ),
    );
    expect(
      indentCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.nodeAt(codeStart - 1)?.textContent).toBe(
      "function greet() {\n  const a = 1;\nconst b = 2;\n}",
    );

    // Shift+Tab on that indented line removes the 2 leading spaces and keeps focus consumed (returns true).
    expect(
      outdentCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.nodeAt(codeStart - 1)?.textContent).toBe(
      "function greet() {\nconst a = 1;\nconst b = 2;\n}",
    );
    // Shift+Tab again on an already unindented line still returns true so Shift+Tab never blurs the editor!
    expect(
      outdentCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);

    // 2. Multi-line selection spanning lines 2 and 3 -> Tab indents every touched line and preserves the selection span.
    const multiFrom = codeStart + line2Offset + 2;
    const multiTo =
      codeStart + "function greet() {\nconst a = 1;\nconst ".length;
    state = state.apply(
      state.tr.setSelection(
        TextSelection.create(state.doc, multiFrom, multiTo),
      ),
    );
    expect(
      indentCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.nodeAt(codeStart - 1)?.textContent).toBe(
      "function greet() {\n  const a = 1;\n  const b = 2;\n}",
    );
    expect(
      state.doc.textBetween(state.selection.from, state.selection.to, "\n"),
    ).toBe("nst a = 1;\n  const ");

    // Shift+Tab on the multi-line selection outdents both lines back cleanly.
    expect(
      outdentCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.nodeAt(codeStart - 1)?.textContent).toBe(
      "function greet() {\nconst a = 1;\nconst b = 2;\n}",
    );
  });

  it("scopes first Mod+A press inside codeBlock to code contents and lets second Mod+A select the whole document", () => {
    const parsed = parseMarkdownDocument(
      [
        "# Title",
        "",
        "```rs",
        "let x = 1;",
        "let y = 2;",
        "```",
        "",
        "Outro",
        "",
      ].join("\n"),
    );

    let state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    let codeStart = -1;
    let codeEnd = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" && codeStart < 0) {
        codeStart = pos + 1;
        codeEnd = pos + node.nodeSize - 1;
      }
    });

    // Place cursor inside the codeBlock.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, codeStart + 4)),
    );

    // First Mod+A selects strictly [codeStart, codeEnd].
    expect(
      selectAllInCodeBlockCommand(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.selection.from).toBe(codeStart);
    expect(state.selection.to).toBe(codeEnd);
    expect(
      state.doc.textBetween(state.selection.from, state.selection.to, "\n"),
    ).toBe("let x = 1;\nlet y = 2;");

    // Second Mod+A while the whole codeBlock is already selected returns false so ProseMirror's default selectAll selects the entire note.
    expect(selectAllInCodeBlockCommand(state)).toBe(false);
  });

  it("keeps CodeBlock `Mod-a` ahead of global selectAll in `createMdEditorExtensions` and supports two-stage menu Select All", () => {
    const resolved = resolveExtensions([
      tiptapCoreExtensions.Keymap,
      ...createMdEditorExtensions({
        resolveAssetSrc: (src) => src,
        autoCjkSpacing: false,
        enableSlashMenu: true,
      }),
    ]);
    // Match `ExtensionManager.plugins`: Tiptap reverses extensions before sorting by priority.
    const ordered = sortExtensions([...resolved].reverse());
    expect(ordered.some((ext) => ext.name === "nodeRange")).toBe(false);

    const parsed = parseMarkdownDocument(
      [
        "# Intro",
        "",
        "```ts",
        "const a = 1;",
        "const b = 2;",
        "```",
        "",
        "Outro",
        "",
      ].join("\n"),
    );

    let state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    let codeStart = -1;
    let codeEnd = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === "codeBlock" && codeStart < 0) {
        codeStart = pos + 1;
        codeEnd = pos + node.nodeSize - 1;
      }
    });

    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, codeStart + 3)),
    );

    let sawSelectAllMeta = false;
    const fakeEditor = {
      get state() {
        return state;
      },
      view: {
        dispatch: (tr: Parameters<EditorState["apply"]>[0]) => {
          if (tr.getMeta(INKSTONE_SELECT_ALL_META)) {
            sawSelectAllMeta = true;
          }
          state = state.apply(tr);
        },
      },
      commands: {
        selectAll: () => {
          state = state.apply(
            state.tr.setSelection(new AllSelection(state.doc)),
          );
          return true;
        },
      },
    } as unknown as Editor;

    const modAHandlers: Array<{
      name: string;
      run: () => boolean;
    }> = [];
    for (const ext of ordered) {
      const addKeyboardShortcuts = getExtensionField<
        AnyConfig["addKeyboardShortcuts"]
      >(ext, "addKeyboardShortcuts", {
        name: ext.name,
        options: ext.options,
        storage: {},
        editor: fakeEditor,
        type: null,
      });
      const bindings = addKeyboardShortcuts?.();
      if (bindings?.["Mod-a"]) {
        const handler = bindings["Mod-a"];
        modAHandlers.push({
          name: ext.name,
          run: () => handler({ editor: fakeEditor }),
        });
      }
    }

    expect(modAHandlers.map((item) => item.name)).toEqual([
      "codeBlock",
      "keymap",
    ]);

    const pressModA = () => {
      for (const item of modAHandlers) {
        if (item.run()) return item.name;
      }
      return null;
    };

    // 1st Mod+A inside codeBlock is handled by `codeBlock` and selects only the code block body.
    expect(pressModA()).toBe("codeBlock");
    expect(sawSelectAllMeta).toBe(true);
    expect(state.selection.from).toBe(codeStart);
    expect(state.selection.to).toBe(codeEnd);

    // 2nd Mod+A falls through `codeBlock` to `keymap` and selects the entire document.
    expect(pressModA()).toBe("keymap");
    expect(state.selection instanceof AllSelection).toBe(true);

    // macOS native menu `Select All` (`selectAllTwoStageCommand`) follows the exact same two-stage transition.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, codeStart + 2)),
    );
    sawSelectAllMeta = false;
    expect(
      selectAllTwoStageCommand(state, (tr) => {
        if (tr.getMeta(INKSTONE_SELECT_ALL_META)) {
          sawSelectAllMeta = true;
        }
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(sawSelectAllMeta).toBe(true);
    expect(state.selection.from).toBe(codeStart);
    expect(state.selection.to).toBe(codeEnd);

    sawSelectAllMeta = false;
    expect(
      selectAllTwoStageCommand(state, (tr) => {
        if (tr.getMeta(INKSTONE_SELECT_ALL_META)) {
          sawSelectAllMeta = true;
        }
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(sawSelectAllMeta).toBe(true);
    expect(state.selection instanceof AllSelection).toBe(true);
  });
});

describe("GFM table column alignment command & Source mode image Markdown insertion", () => {
  it("sets, updates, and toggles off GFM table column alignment (`:---`, `:---:`, `---:`) across header and body cells with round-trip idempotency", () => {
    const parsed = parseMarkdownDocument(
      [
        "| Feature | Status | Score |",
        "| --- | --- | --- |",
        "| Search | Done | 100 |",
        "| Tabs | Done | 98 |",
        "",
      ].join("\n"),
    );

    let state = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    // Locate a cell in column 1 ("Status") and column 2 ("Score").
    const cellPositions: number[] = [];
    state.doc.descendants((node, pos) => {
      if (node.type.name === "tableCell" || node.type.name === "tableHeader") {
        cellPositions.push(pos + 1);
      }
    });
    // Row 0 has indices 0, 1, 2; Row 1 has indices 3, 4, 5.
    const row1Col1Inside = cellPositions[4];
    const row0Col2Inside = cellPositions[2];

    // Place cursor in Row 1, Column 1 ("Done") and center-align Column 1.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, row1Col1Inside)),
    );
    expect(getActiveTableColumnAlign(state)).toBeNull();
    expect(
      setTableColumnAlignCommand(state, "center", (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(getActiveTableColumnAlign(state)).toBe("center");

    // Place cursor in Row 0, Column 2 ("Score") and right-align Column 2.
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, row0Col2Inside)),
    );
    expect(
      setTableColumnAlignCommand(state, "right", (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(getActiveTableColumnAlign(state)).toBe("right");

    const md1 = serializeMarkdownDocument({
      doc: state.doc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md1).toMatch(/: -{3,}:|:---+:|:----:/);
    expect(md1).toMatch(/\| :-+: \| -+: \|/);

    // Round-trip idempotency (`md1 === md2`) holds strictly.
    const reparsed = parseMarkdownDocument(md1);
    const md2 = serializeMarkdownDocument({
      doc: ProseMirrorNode.fromJSON(schema, reparsed.doc).toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md2).toBe(md1);

    // Clicking the already-active alignment ("right" on Column 2) toggles it back to default unaligned (`null`).
    expect(
      setTableColumnAlignCommand(state, "right", (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(getActiveTableColumnAlign(state)).toBeNull();
  });

  it("formats pasted/dropped asset paths as clean relative Markdown image syntax in Source mode", () => {
    expect(formatSourceImageMarkdown(["assets/9f86d081884c7d65.png"])).toBe(
      "![](assets/9f86d081884c7d65.png)",
    );
    expect(
      formatSourceImageMarkdown([
        "../assets/a1b2c3d4e5f60718.png",
        "../assets/1122334455667788.webp",
      ]),
    ).toBe(
      "![](../assets/a1b2c3d4e5f60718.png)\n![](../assets/1122334455667788.webp)",
    );
  });

  it("extracts clipboard images across items-only screenshots, empty-MIME copied files, standalone HTML data URLs, and native OS fallback gates", async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const screenshotFile = new File([pngBytes], "image.png", {
      type: "image/png",
      lastModified: 100,
    });

    // 1. Screenshot in WKWebView / WebView2: `files` is empty, image lives only in `items`.
    const itemsOnlyTransfer = {
      files: [] as unknown as FileList,
      items: [
        {
          kind: "file",
          type: "image/png",
          getAsFile: () => screenshotFile,
        },
      ] as unknown as DataTransferItemList,
      getData: () => "",
    };
    const fromItems = extractImageFilesFromDataTransfer(itemsOnlyTransfer);
    expect(fromItems).toHaveLength(1);
    expect(inferImageExtension(fromItems[0])).toBe("png");

    // 2. Finder / Explorer / Nautilus file copy where WebView sets empty `file.type` or `image/tiff` and places the same file in both `items` and `files`.
    const untypedWebp = new File([pngBytes], "diagram.WEBP", {
      type: "",
      lastModified: 200,
    });
    const tiffCapture = new File([pngBytes], "paste.tiff", {
      type: "image/tiff",
      lastModified: 201,
    });
    const duplicatedTransfer = {
      files: [untypedWebp, tiffCapture] as unknown as FileList,
      items: [
        { kind: "file", type: "", getAsFile: () => untypedWebp },
        { kind: "file", type: "image/tiff", getAsFile: () => tiffCapture },
      ] as unknown as DataTransferItemList,
      getData: () => "",
    };
    const deduped = extractImageFilesFromDataTransfer(duplicatedTransfer);
    expect(deduped).toHaveLength(2);
    expect(inferImageExtension(deduped[0])).toBe("webp");
    expect(inferImageExtension(deduped[1])).toBe("tiff");

    // 3. Standalone `<img src="data:image/png;base64,...">` HTML clipboard without `files`/`items`.
    const b64 = btoa(String.fromCharCode(...pngBytes));
    const htmlDataTransfer = {
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      getData: (type: string) =>
        type === "text/html"
          ? `<html><body><img src="data:image/png;base64,${b64}" /></body></html>`
          : "",
    };
    const fromHtml = extractImageFilesFromDataTransfer(htmlDataTransfer);
    expect(fromHtml).toHaveLength(1);
    expect(inferImageExtension(fromHtml[0])).toBe("png");
    expect(new Uint8Array(await fromHtml[0].arrayBuffer())).toEqual(pngBytes);

    // Rich HTML containing prose text must NOT be hijacked as a standalone image paste.
    const mixedHtmlTransfer = {
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      getData: (type: string) =>
        type === "text/html"
          ? `<p>Hello world <img src="data:image/png;base64,${b64}" /></p>`
          : type === "text/plain"
            ? "Hello world"
            : "",
    };
    expect(extractImageFilesFromDataTransfer(mixedHtmlTransfer)).toHaveLength(
      0,
    );
    expect(shouldAttemptNativeClipboardImagePaste(mixedHtmlTransfer)).toBe(
      false,
    );

    // 4. Empty WebView DataTransfer (e.g. Finder / Explorer / Linux file manager copied image file) triggers native Rust clipboard fallback, while plain text paste never does.
    const emptyWebTransfer = {
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      types: [],
      getData: () => "",
    };
    expect(shouldAttemptNativeClipboardImagePaste(emptyWebTransfer)).toBe(true);

    const plainTextTransfer = {
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      types: ["text/plain"],
      getData: (type: string) => (type === "text/plain" ? "just text" : ""),
    };
    expect(shouldAttemptNativeClipboardImagePaste(plainTextTransfer)).toBe(
      false,
    );

    // Remote web `<img src="https://...">` HTML with empty `text/plain` must not be swallowed by native clipboard fallback.
    const remoteImgTransfer = {
      files: [] as unknown as FileList,
      items: [] as unknown as DataTransferItemList,
      types: ["text/html"],
      getData: (type: string) =>
        type === "text/html"
          ? '<meta charset="utf-8"><img src="https://example.com/chart.png" alt="Chart">'
          : "",
    };
    expect(shouldAttemptNativeClipboardImagePaste(remoteImgTransfer)).toBe(
      false,
    );

    // Multi-item list, task-list, and same-row multi-cell slices serialize cleanly to non-empty Markdown.
    const multiDoc = ProseMirrorNode.fromJSON(
      schema,
      parseMarkdownDocument(
        "- First\n- Second\n\n- [x] Done\n- [ ] Next\n\n| A | B |\n| --- | --- |\n| c1 | c2 |\n",
      ).doc,
    );
    const bulletListNode = multiDoc.child(0);
    const bulletPos = 1;
    const bulletSlice = multiDoc.slice(
      bulletPos + 2,
      bulletPos + bulletListNode.nodeSize - 2,
    );
    expect(serializeClipboardSliceText(bulletSlice)).toContain("First");
    expect(serializeClipboardSliceText(bulletSlice)).toContain("Second");

    const taskPos = 1 + bulletListNode.nodeSize;
    const taskListNode = multiDoc.child(1);
    const taskSlice = multiDoc.slice(
      taskPos + 2,
      taskPos + taskListNode.nodeSize - 2,
    );
    expect(serializeClipboardSliceText(taskSlice)).toContain("[x] Done");
    expect(serializeClipboardSliceText(taskSlice)).toContain("[ ] Next");
  });

  it("ranks and filters code block languages by exact name, common aliases (ts/py/sh/yml), prefix, and preserves custom fence identifiers", () => {
    const registered = [
      "bash",
      "javascript",
      "markdown",
      "plaintext",
      "python",
      "rust",
      "typescript",
      "yaml",
    ];
    const options = buildCodeLanguageOptions(registered, "plain", "solidity");

    // Plain option comes first, followed by preserved custom fence language ("solidity"), without duplicate "plaintext".
    expect(options[0]).toMatchObject({ value: null, label: "plain" });
    expect(options[1]).toMatchObject({
      value: "solidity",
      label: "solidity",
      isCustom: true,
    });
    expect(options.some((opt) => opt.value === "plaintext")).toBe(false);

    // Alias queries rank their canonical grammar #1 (`ts` -> `typescript`, `py` -> `python`, `sh` -> `bash`, `yml` -> `yaml`).
    expect(filterCodeLanguageOptions(options, "ts")[0]?.value).toBe(
      "typescript",
    );
    expect(filterCodeLanguageOptions(options, "tsx")[0]?.value).toBe(
      "typescript",
    );
    expect(filterCodeLanguageOptions(options, "py")[0]?.value).toBe("python");
    expect(filterCodeLanguageOptions(options, "sh")[0]?.value).toBe("bash");
    expect(filterCodeLanguageOptions(options, "yml")[0]?.value).toBe("yaml");
    expect(filterCodeLanguageOptions(options, "rs")[0]?.value).toBe("rust");
    expect(filterCodeLanguageOptions(options, "plain")[0]?.value).toBeNull();

    // Typing an unlisted valid fence identifier (e.g. "svelte" or "zig") offers a custom fallback option so users can set arbitrary fence tags.
    const customFiltered = filterCodeLanguageOptions(options, "zig");
    expect(customFiltered).toHaveLength(1);
    expect(customFiltered[0]).toMatchObject({
      value: "zig",
      label: "zig",
      isCustom: true,
    });
  });

  it("matches in-note search with Match Case, Whole Word, Regular Expressions, capture-group replacements, invalid-regex safety, and single-line selection seeding", () => {
    const parsed = parseMarkdownDocument(
      [
        "Cat catalog **cat** CAT_1.",
        "",
        "Release v1.2 and v10.45 ready; 砚台编辑与砚台搜索。",
        "",
      ].join("\n"),
    );
    const doc = ProseMirrorNode.fromJSON(schema, parsed.doc);

    // 1. Default case-insensitive substring matches "Cat", "cat" (inside catalog), "**cat**", and "CAT" (inside CAT_1).
    const defaultRes = computeSearchMatches(doc, "cat", DEFAULT_SEARCH_OPTIONS);
    expect(defaultRes.regexError).toBe(false);
    expect(defaultRes.matches.map((m) => m.matchedText)).toEqual([
      "Cat",
      "cat",
      "cat",
      "CAT",
    ]);

    // 2. Match Case narrows strictly to exact casing.
    const caseRes = computeSearchMatches(doc, "Cat", {
      ...DEFAULT_SEARCH_OPTIONS,
      caseSensitive: true,
    });
    expect(caseRes.matches.map((m) => m.matchedText)).toEqual(["Cat"]);

    // 3. Whole Word excludes "catalog" and "CAT_1" (`_` is a word character), keeping standalone "Cat" and "**cat**".
    const wholeWordRes = computeSearchMatches(doc, "cat", {
      ...DEFAULT_SEARCH_OPTIONS,
      wholeWord: true,
    });
    expect(wholeWordRes.matches.map((m) => m.matchedText)).toEqual([
      "Cat",
      "cat",
    ]);

    // 4. Regular expression matching + `$1`/`$2` capture-group replacement + zero-length match termination safety.
    const regexOpts = {
      caseSensitive: false,
      wholeWord: false,
      useRegex: true,
    };
    const regexRes = computeSearchMatches(doc, "v(\\d+)\\.(\\d+)", regexOpts);
    expect(regexRes.regexError).toBe(false);
    expect(regexRes.matches.map((m) => m.matchedText)).toEqual([
      "v1.2",
      "v10.45",
    ]);
    expect(
      computeMatchReplacement(
        regexRes.matches[0].matchedText,
        "version-$1-$2",
        regexOpts,
        regexRes.matches[0],
      ),
    ).toBe("version-1-2");
    const lookbehindRes = computeSearchMatches(doc, "(?<=v)\\d+", regexOpts);
    expect(lookbehindRes.matches[0]?.matchedText).toBe("1");
    expect(
      computeMatchReplacement(
        lookbehindRes.matches[0].matchedText,
        "9",
        regexOpts,
        lookbehindRes.matches[0],
      ),
    ).toBe("9");

    // Zero-length regex like `^` or `(?=v)` terminates cleanly without infinite loops.
    const zeroLenRes = computeSearchMatches(doc, "(?=v\\d)", regexOpts);
    expect(zeroLenRes.regexError).toBe(false);
    expect(zeroLenRes.matches).toHaveLength(0);

    // Invalid regex syntax flags `regexError: true` and returns 0 matches without throwing.
    const badRegexRes = computeSearchMatches(doc, "([unclosed", regexOpts);
    expect(badRegexRes.regexError).toBe(true);
    expect(badRegexRes.matches).toHaveLength(0);

    // 5. Single-line selection seeds Cmd/Ctrl+F, while collapsed or multi-line selections do not.
    const collapsedState = EditorState.create({ schema, doc });
    expect(extractSingleLineSelectionSearchSeed(collapsedState)).toBe("");

    const singleLineState = collapsedState.apply(
      collapsedState.tr.setSelection(TextSelection.create(doc, 1, 4)),
    );
    expect(extractSingleLineSelectionSearchSeed(singleLineState)).toBe("Cat");

    const multiBlockState = collapsedState.apply(
      collapsedState.tr.setSelection(TextSelection.create(doc, 1, 35)),
    );
    expect(extractSingleLineSelectionSearchSeed(multiBlockState)).toBe("");
  });

  it("aligns Source mode heading offsets with Outline (ignoring frontmatter and fenced code comments) and toggles Mod+B / Mod+I / Mod+E formatting cleanly", () => {
    const rawMd = [
      "\uFEFF---",
      "title: Source Parity",
      "# yaml comment that is not a heading",
      "---",
      "",
      "# First Section",
      "",
      "$$",
      "# latex macro inside math block must be ignored",
      "$$",
      "",
      "```bash",
      "# shell comment inside fence must be ignored",
      "echo ok",
      "```",
      "",
      "## Second Section",
      "",
      "> ### Nested Quote Heading",
      "",
    ].join("\n");

    const outline = extractOutline(parseMarkdownDocument(rawMd).doc);
    const locations = extractSourceHeadingLocations(rawMd);

    expect(locations).toHaveLength(outline.length);
    expect(locations.map((loc) => loc.index)).toEqual(
      outline.map((item) => item.index),
    );
    expect(rawMd.slice(locations[0].from, locations[0].to)).toBe(
      "# First Section",
    );
    expect(rawMd.slice(locations[1].from, locations[1].to)).toBe(
      "## Second Section",
    );
    expect(
      resolveActiveSourceHeadingIndex(locations, locations[0].from - 2),
    ).toBe(0);
    expect(
      resolveActiveSourceHeadingIndex(locations, locations[1].from + 4),
    ).toBe(1);
    expect(
      resolveActiveSourceHeadingIndex(locations, locations[2].from + 2),
    ).toBe(2);

    // CodeMirror formatting commands: wrap, unwrap, bold+italic coexistence, and collapsed cursor insertion.
    let cm = CmEditorState.create({
      doc: "Hello world and code",
      selection: CmEditorSelection.range(6, 11), // "world"
    });
    expect(extractCodeMirrorSingleLineSelectionSeed(cm)).toBe("world");

    // Mod+B wraps "world" -> "**world**" and keeps "world" selected inside markers.
    toggleSourceBoldCommand({
      state: cm,
      dispatch: (tr) => {
        cm = tr.state;
      },
    });
    expect(cm.doc.toString()).toBe("Hello **world** and code");
    expect(cm.sliceDoc(cm.selection.main.from, cm.selection.main.to)).toBe(
      "world",
    );

    // Mod+I while "**world**" is wrapped adds italic -> "***world***" instead of corrupting the bold markers.
    toggleSourceItalicCommand({
      state: cm,
      dispatch: (tr) => {
        cm = tr.state;
      },
    });
    expect(cm.doc.toString()).toBe("Hello ***world*** and code");

    // Mod+I again unwraps the italic layer -> "**world**".
    toggleSourceItalicCommand({
      state: cm,
      dispatch: (tr) => {
        cm = tr.state;
      },
    });
    expect(cm.doc.toString()).toBe("Hello **world** and code");

    // Mod+B again unwraps the bold layer -> "world".
    toggleSourceBoldCommand({
      state: cm,
      dispatch: (tr) => {
        cm = tr.state;
      },
    });
    expect(cm.doc.toString()).toBe("Hello world and code");

    // Multi-span `**a** and **b**` must wrap cleanly rather than stripping outer markers into `a** and **b`,
    // and full `***word***` selection unwraps italic cleanly on Mod+I.
    let multiBoldCm = CmEditorState.create({
      doc: "**a** and **b**",
      selection: CmEditorSelection.range(0, 15),
    });
    toggleSourceBoldCommand({
      state: multiBoldCm,
      dispatch: (tr) => {
        multiBoldCm = tr.state;
      },
    });
    expect(multiBoldCm.doc.toString()).toBe("****a** and **b****");

    let tripleStarCm = CmEditorState.create({
      doc: "***word***",
      selection: CmEditorSelection.range(0, 10),
    });
    toggleSourceItalicCommand({
      state: tripleStarCm,
      dispatch: (tr) => {
        tripleStarCm = tr.state;
      },
    });
    expect(tripleStarCm.doc.toString()).toBe("**word**");

    // Collapsed cursor Mod+E inserts "``" and places caret right in the middle.
    cm = CmEditorState.create({
      doc: "Run ",
      selection: CmEditorSelection.cursor(4),
    });
    toggleSourceInlineCodeCommand({
      state: cm,
      dispatch: (tr) => {
        cm = tr.state;
      },
    });
    expect(cm.doc.toString()).toBe("Run ``");
    expect(cm.selection.main.head).toBe(5);
  });

  it("wraps selections with paired ASCII/CJK punctuation in ProseMirror & CodeMirror and turns standalone pasted URLs into Markdown links", () => {
    // 1. Standalone URL validator accepts http/https/mailto and rejects prose, multi-token strings, or relative paths.
    expect(
      parseStandalonePasteUrl("  https://github.com/hstarorg/Inkstone  "),
    ).toBe("https://github.com/hstarorg/Inkstone");
    expect(parseStandalonePasteUrl("mailto:team@example.com")).toBe(
      "mailto:team@example.com",
    );
    expect(
      parseStandalonePasteUrl("https://a.com and https://b.com"),
    ).toBeNull();
    expect(parseStandalonePasteUrl("./relative/note.md")).toBeNull();

    // 2. ProseMirror single-textblock pair wrapping preserves inner selection and marks, and refuses cross-block selections.
    const parsed = parseMarkdownDocument(
      "Read **Inkstone** docs.\n\nNext line.\n",
    );
    let pmState = EditorState.create({
      schema,
      doc: ProseMirrorNode.fromJSON(schema, parsed.doc),
    });

    // Select "**Inkstone**" (positions 6..14 inside first paragraph).
    let targetFrom = -1;
    pmState.doc.descendants((node, pos) => {
      if (targetFrom < 0 && node.isText && node.text === "Inkstone") {
        targetFrom = pos;
        return false;
      }
    });
    expect(targetFrom).toBeGreaterThan(0);
    pmState = pmState.apply(
      pmState.tr.setSelection(
        TextSelection.create(pmState.doc, targetFrom, targetFrom + 8),
      ),
    );

    // Wrap with `(` -> `(**Inkstone**)` and keep `Inkstone` selected so nested wrapping (`《`) chains seamlessly!
    expect(
      wrapProseMirrorSelectionWithPair(
        pmState,
        PUNCTUATION_WRAP_PAIRS["("],
        (tr) => {
          pmState = pmState.apply(tr);
        },
      ),
    ).toBe(true);
    expect(
      pmState.doc.textBetween(
        pmState.selection.from,
        pmState.selection.to,
        "\n",
      ),
    ).toBe("Inkstone");

    expect(
      wrapProseMirrorSelectionWithPair(
        pmState,
        PUNCTUATION_WRAP_PAIRS["《"],
        (tr) => {
          pmState = pmState.apply(tr);
        },
      ),
    ).toBe(true);

    const serializedWrapped = serializeMarkdownDocument({
      doc: pmState.doc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(serializedWrapped).toContain("(《**Inkstone**》)");

    // Cross-paragraph selection must not be wrapped by inline punctuation.
    const crossState = pmState.apply(
      pmState.tr.setSelection(
        TextSelection.create(pmState.doc, 2, pmState.doc.content.size - 2),
      ),
    );
    expect(
      wrapProseMirrorSelectionWithPair(crossState, PUNCTUATION_WRAP_PAIRS["("]),
    ).toBe(false);

    // 3. CodeMirror Source mode pair wrapping, URL-paste-to-link, strike toggle, and Mod+Shift+K link skeleton.
    let cm = CmEditorState.create({
      doc: "Visit Inkstone today",
      selection: CmEditorSelection.range(6, 14), // "Inkstone"
    });
    const wrapSpec = buildSourceSelectionWrapSpec(cm, "「");
    expect(wrapSpec).not.toBeNull();
    cm = cm.update(wrapSpec!).state;
    expect(cm.doc.toString()).toBe("Visit 「Inkstone」 today");
    expect(cm.sliceDoc(cm.selection.main.from, cm.selection.main.to)).toBe(
      "Inkstone",
    );

    const pasteLinkSpec = buildSourceUrlPasteLinkSpec(
      cm,
      "https://inkstone.app",
    );
    expect(pasteLinkSpec).not.toBeNull();
    cm = cm.update(pasteLinkSpec!).state;
    expect(cm.doc.toString()).toBe(
      "Visit 「[Inkstone](https://inkstone.app)」 today",
    );

    // Pasting a URL when another URL is selected replaces normally (returns null spec so default paste runs).
    const urlSelectedCm = CmEditorState.create({
      doc: "https://old.example.com",
      selection: CmEditorSelection.range(0, 23),
    });
    expect(
      buildSourceUrlPasteLinkSpec(urlSelectedCm, "https://new.example.com"),
    ).toBeNull();

    // Mod+Shift+X toggles ~~strike~~ and Mod+Shift+K wraps selection in `[text]()` placing cursor inside `()`.
    let strikeCm = CmEditorState.create({
      doc: "done item",
      selection: CmEditorSelection.range(0, 4),
    });
    toggleSourceStrikeCommand({
      state: strikeCm,
      dispatch: (tr) => {
        strikeCm = tr.state;
      },
    });
    expect(strikeCm.doc.toString()).toBe("~~done~~ item");
    insertSourceLinkCommand({
      state: strikeCm,
      dispatch: (tr) => {
        strikeCm = tr.state;
      },
    });
    expect(strikeCm.doc.toString()).toBe("~~[done]()~~ item");
  });

  it("parses pasted HTML tables and TSV grids into strict inline* GFM tables with round-trip idempotency and preserves alignment on quick-add", () => {
    // 1. HTML table paste (nested <p>, <br>, inline marks, text-align styles, colspan padding, missing <th> header).
    const spreadsheetHtml = `
      <meta charset="utf-8">
      <table>
        <colgroup><col width="120"><col width="90"><col width="140"></colgroup>
        <tbody>
          <tr>
            <td><p><strong>Feature</strong></p></td>
            <td style="text-align: center"><div>Status</div></td>
            <td align="right"><p>Notes</p></td>
          </tr>
          <tr>
            <td><p>Table</p><p>Paste</p></td>
            <td style="text-align: center"><span style="font-weight: 700">Ready</span><br><em>v2</em></td>
            <td><code>inline*</code> &amp; <a href="https://inkstone.app">Docs</a></td>
          </tr>
          <tr>
            <td colspan="2">Merged summary</td>
            <td><s>legacy</s></td>
          </tr>
        </tbody>
      </table>
    `;

    const htmlTableJson = parseHtmlTableToInlineTable(spreadsheetHtml);
    expect(htmlTableJson).not.toBeNull();

    const htmlDocJson = { type: "doc", content: [htmlTableJson!] };
    const pmHtmlDoc = ProseMirrorNode.fromJSON(schema, htmlDocJson);
    // `.check()` strictly enforces `inline*` on every `tableHeader` and `tableCell`.
    expect(() => pmHtmlDoc.check()).not.toThrow();

    const mdFromHtml = serializeMarkdownDocument({
      doc: pmHtmlDoc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    const normalizeTableSpacing = (md: string) =>
      md
        .split("\n")
        .map((line) => line.replace(/ +/g, " ").trim())
        .join("\n");

    const normalizedHtmlMd = normalizeTableSpacing(mdFromHtml);
    expect(normalizedHtmlMd).toContain("| **Feature** | Status | Notes |");
    expect(mdFromHtml).toMatch(/\|\s*-+\s*\|\s*:-+:\s*\|\s*-+:\s*\|/);
    expect(normalizedHtmlMd).toContain(
      "| Table Paste | **Ready** *v2* | `inline*` & [Docs](https://inkstone.app) |",
    );
    expect(normalizedHtmlMd).toContain("| Merged summary | | ~~legacy~~ |");

    // Golden round-trip idempotency (`md1 === md2`).
    const reparsedHtmlMd = parseMarkdownDocument(mdFromHtml);
    const mdFromHtml2 = serializeMarkdownDocument({
      doc: reparsedHtmlMd.doc,
      rawFrontmatter: reparsedHtmlMd.rawFrontmatter,
      lineEnding: reparsedHtmlMd.lineEnding,
    });
    expect(mdFromHtml2).toBe(mdFromHtml);

    // Non-standalone HTML (prose + table) returns null so ProseMirror handles mixed HTML normally.
    expect(
      parseHtmlTableToInlineTable(
        "<p>Intro paragraph</p><table><tr><td>A</td><td>B</td></tr></table>",
      ),
    ).toBeNull();

    // Quoted `>`/`<` in attributes (Excel MSO formats) and typographic named entities (`&rarr;`, `&rsquo;`) parse cleanly.
    const quotedAttrTable = parseHtmlTableToInlineTable(
      '<table><tr><th>Rule</th></tr><tr><td style="mso-number-format:\'[<0]Red\'"><a href="https://example.com" title="a > b">A &rarr; B&rsquo;s</a></td></tr></table>',
    );
    expect(quotedAttrTable).not.toBeNull();
    const quotedAttrMd = serializeMarkdownDocument({
      doc: { type: "doc", content: [quotedAttrTable!] },
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(quotedAttrMd).toContain('[A → B’s](https://example.com "a > b")');
    expect(quotedAttrMd).not.toContain("mso-number-format");

    // 2. Excel / Numbers TSV paste (with quoted multiline cell, inline Markdown, uneven row lengths).
    const tsvPayload = [
      "Module\tLatency\tCommand",
      '"Rust\nWatcher"\t12ms\t`cargo test`',
      "Search\t4ms",
      "",
    ].join("\r\n");

    const tsvTableJson = parseTsvToInlineTable(
      tsvPayload,
      flattenBlocksToInline,
    );
    expect(tsvTableJson).not.toBeNull();
    const pmTsvDoc = ProseMirrorNode.fromJSON(schema, {
      type: "doc",
      content: [tsvTableJson!],
    });
    expect(() => pmTsvDoc.check()).not.toThrow();

    const mdFromTsv = serializeMarkdownDocument({
      doc: pmTsvDoc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    const normalizedTsvMd = normalizeTableSpacing(mdFromTsv);
    expect(normalizedTsvMd).toContain("| Module | Latency | Command |");
    expect(normalizedTsvMd).toContain("| Rust Watcher | 12ms | `cargo test` |");
    expect(normalizedTsvMd).toContain("| Search | 4ms | |");

    const reparsedTsvMd = parseMarkdownDocument(mdFromTsv);
    expect(
      serializeMarkdownDocument({
        doc: reparsedTsvMd.doc,
        rawFrontmatter: null,
        lineEnding: "\n",
      }),
    ).toBe(mdFromTsv);

    // Tab-indented code snippets must NOT be mistaken for TSV tables.
    expect(
      parseTsvToInlineTable(
        "\tconst a = 1;\n\tconst b = 2;\n",
        flattenBlocksToInline,
      ),
    ).toBeNull();

    // TSV cells starting with `1. `, `1) `, or `---` preserve literal text without `\1.` artifacts or empty hr drops.
    const blockTriggerTsv = parseTsvToInlineTable(
      "Step\tDetail\n1. Build\t1) Test\nFallback\t---\nFence\t```ts\nMath\t$$\n",
      flattenBlocksToInline,
    );
    expect(blockTriggerTsv).not.toBeNull();
    const blockTriggerMd = normalizeTableSpacing(
      serializeMarkdownDocument({
        doc: { type: "doc", content: [blockTriggerTsv!] },
        rawFrontmatter: null,
        lineEnding: "\n",
      }),
    );
    expect(blockTriggerMd).not.toContain("\\1.");
    expect(blockTriggerMd).toContain("1) Test");
    expect(blockTriggerMd).toContain("---");
    const reparsedTriggerText = JSON.stringify(
      parseMarkdownDocument(blockTriggerMd).doc,
    );
    expect(reparsedTriggerText).toContain("```ts");
    expect(reparsedTriggerText).toContain("$$");

    // 3. Quick-add row/column commands preserve header column alignment and place cursor inside the new cell.
    let tableState = EditorState.create({
      schema,
      doc: pmHtmlDoc,
    });
    expect(
      appendTableRowAtCommand(tableState, 0, (tr) => {
        tableState = tableState.apply(tr);
      }),
    ).toBe(true);

    const afterRowTable = tableState.doc.firstChild!;
    expect(afterRowTable.childCount).toBe(4);
    const appendedRow = afterRowTable.child(3);
    expect(appendedRow.child(0).attrs.align).toBeNull();
    expect(appendedRow.child(1).attrs.align).toBe("center");
    expect(appendedRow.child(2).attrs.align).toBe("right");

    expect(
      appendTableColumnAtCommand(tableState, 0, (tr) => {
        tableState = tableState.apply(tr);
      }),
    ).toBe(true);
    const afterColTable = tableState.doc.firstChild!;
    expect(afterColTable.child(0).childCount).toBe(4);
    expect(afterColTable.child(0).child(3).type.name).toBe("tableHeader");
    expect(afterColTable.child(3).child(3).type.name).toBe("tableCell");
  });

  it("filters /image slash commands across English/CJK/Pinyin, resolves relative vault image paths safely, and updates selected image alt text with round-trip idempotency", () => {
    // 1. Slash menu `/image` matches English, shorthand, Chinese, and Pinyin queries.
    for (const query of ["image", "img", "tp", "tupian", "图片", "插图"]) {
      const hits = filterSlashCommands(query);
      expect(hits.some((item) => item.key === "image")).toBe(true);
    }

    // 2. Vault-relative & absolute image path resolution blocks external URLs and vault-escape traversal.
    expect(
      resolveVaultRelativeImagePath(
        "projects/specs/design.md",
        "../../assets/9f86d081884c7d65.png#gh-dark-mode-only",
      ),
    ).toBe("assets/9f86d081884c7d65.png");
    expect(
      resolveVaultImagePath(
        "/Users/demo/Vault",
        "projects/specs/design.md",
        "./diagram%20v2.webp?raw=1",
      ),
    ).toBe("/Users/demo/Vault/projects/specs/diagram v2.webp");
    expect(
      resolveVaultImagePath(
        "/Users/demo/Vault",
        "notes/a.md",
        "../assets/C%2B%2B%402x.png",
      ),
    ).toBe("/Users/demo/Vault/assets/C++@2x.png");
    expect(
      resolveVaultMarkdownLink("notes/a.md", "./C%2B%2B%231.md#overview"),
    ).toEqual({
      path: "notes/C++#1.md",
      anchor: "overview",
    });
    expect(
      resolveVaultImagePath("/Users/demo/Vault", "a.md", "..%2Fsecret.png"),
    ).toBeNull();
    expect(
      resolveVaultImagePath("C:\\Vault", "a.md", "C:\\Users\\a.png"),
    ).toBeNull();
    expect(
      resolveVaultImagePath("/Users/demo/Vault", "a.md", "file:///tmp/a.png"),
    ).toBeNull();
    expect(joinVaultDiskPath("/Users/demo/Vault", "assets/Shot #2?.png")).toBe(
      "/Users/demo/Vault/assets/Shot #2?.png",
    );
    expect(
      resolveVaultRelativeImagePath(
        "README.md",
        "https://example.com/banner.png",
      ),
    ).toBeNull();
    expect(
      resolveVaultRelativeImagePath(
        "projects/design.md",
        "../../outside/secret.png",
      ),
    ).toBeNull();

    // 3. Updating `alt` on a selected `image` node preserves `src`/`title`, maintains `NodeSelection`,
    // refuses no-op dirty transactions, and passes golden round-trip `md1 === md2`.
    const initialParsed = parseMarkdownDocument(
      'Intro paragraph\n\n![](../assets/9f86d081884c7d65.png "Diagram Title")\n',
    );
    const pmDoc = ProseMirrorNode.fromJSON(schema, initialParsed.doc);
    let imagePos = -1;
    pmDoc.descendants((node, pos) => {
      if (node.type.name === "image") {
        imagePos = pos;
        return false;
      }
    });
    expect(imagePos).toBeGreaterThan(0);

    let state = EditorState.create({
      schema,
      doc: pmDoc,
      selection: NodeSelection.create(pmDoc, imagePos),
    });

    // Unchanged alt (`""`) returns true without dispatching a dirty transaction.
    let dispatchedCount = 0;
    expect(
      updateSelectedImageAltCommand(state, "", (tr) => {
        dispatchedCount += 1;
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(dispatchedCount).toBe(0);

    // Updating alt sanitizes newlines, updates node attrs, and keeps `NodeSelection` on the image.
    expect(
      updateSelectedImageAltCommand(state, "System\nArchitecture", (tr) => {
        dispatchedCount += 1;
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(dispatchedCount).toBe(1);
    expect(state.selection).toBeInstanceOf(NodeSelection);
    expect((state.selection as NodeSelection).node.attrs).toMatchObject({
      src: "../assets/9f86d081884c7d65.png",
      alt: "System Architecture",
      title: "Diagram Title",
    });

    const md1 = serializeMarkdownDocument({
      doc: state.doc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md1).toContain(
      '![System Architecture](../assets/9f86d081884c7d65.png "Diagram Title")',
    );
    const reparsed = parseMarkdownDocument(md1);
    const md2 = serializeMarkdownDocument({
      doc: reparsed.doc,
      rawFrontmatter: reparsed.rawFrontmatter,
      lineEnding: reparsed.lineEnding,
    });
    expect(md2).toBe(md1);
  });

  it("renders Mermaid diagrams across light/dark themes, caches SVG output, sanitizes dangerous SVG payloads, and preserves ```mermaid fences verbatim", async () => {
    // 1. Language detection, language combobox aliases, and Slash menu `/mermaid` queries.
    expect(isMermaidLanguage("mermaid")).toBe(true);
    expect(isMermaidLanguage(" MERMAID ")).toBe(true);
    expect(isMermaidLanguage("mmd")).toBe(true);
    expect(isMermaidLanguage("typescript")).toBe(false);
    expect(isMermaidLanguage(null)).toBe(false);

    const langOptions = buildCodeLanguageOptions(
      ["rust", "python"],
      "plain",
      "",
    );
    expect(filterCodeLanguageOptions(langOptions, "mmd")[0]?.value).toBe(
      "mermaid",
    );
    expect(filterCodeLanguageOptions(langOptions, "flowchart")[0]?.value).toBe(
      "mermaid",
    );

    for (const q of ["mermaid", "mmd", "lct", "流程图", "架构图"]) {
      expect(
        filterSlashCommands(q).some((item) => item.key === "mermaid"),
      ).toBe(true);
    }

    // 2. Async Mermaid v13 rendering in light & dark modes + synchronous cache lookup + structured syntax error handling.
    const diagramSource = "flowchart LR\n  A[Inkstone UI] --> B[Rust Core]";
    const lightRes = await renderMermaidDiagram(diagramSource, { dark: false });
    expect(lightRes.ok).toBe(true);
    if (lightRes.ok) {
      expect(lightRes.svg).toContain("<svg");
      expect(lightRes.svg).toContain("Inkstone UI");
    }
    expect(getCachedMermaidDiagram(diagramSource, false)?.svg).toContain(
      "<svg",
    );

    const darkRes = await renderMermaidDiagram(diagramSource, { dark: true });
    expect(darkRes.ok).toBe(true);
    if (darkRes.ok) {
      expect(darkRes.svg).toContain("<svg");
    }
    expect(getCachedMermaidDiagram(diagramSource, true)?.svg).toContain("<svg");

    const badRes = await renderMermaidDiagram("flowchart LR\n  A -->", {
      dark: false,
    });
    expect(badRes.ok).toBe(false);
    if (!badRes.ok) {
      expect(badRes.error.length).toBeGreaterThan(0);
    }

    // 3. Defense-in-depth SVG sanitizer strips script/SMIL elements, slash/quote-adjacent event handlers, and entity-encoded javascript:/data: URIs.
    const dirtySvg =
      '<svg/onload="alert(1)" xmlns="http://www.w3.org/2000/svg"><script>alert(2)</script><script href="data:text/javascript,alert(3)"/><set attributeName="onload" to="alert(4)"/><a href="&#106;avascript:evil()"><rect fill="red"onclick="alert(5)"/><text>Safe</text></a></svg>';
    const cleanSvg = sanitizeMermaidSvg(dirtySvg);
    expect(cleanSvg).toContain("<text>Safe</text>");
    expect(cleanSvg).not.toContain("<script");
    expect(cleanSvg).not.toContain("<set");
    expect(cleanSvg).not.toContain("onload");
    expect(cleanSvg).not.toContain("onclick");
    expect(cleanSvg).not.toContain("evil()");

    // 4. Golden round-trip idempotency (`md1 === md2`) for ```mermaid fenced code blocks.
    const rawMd =
      "# Architecture\n\n```mermaid\nflowchart TD\n  UI --> Tauri\n  Tauri --> Disk\n```\n";
    const parsed1 = parseMarkdownDocument(rawMd);
    const md1 = serializeMarkdownDocument({
      doc: parsed1.doc,
      rawFrontmatter: parsed1.rawFrontmatter,
      lineEnding: parsed1.lineEnding,
    });
    const parsed2 = parseMarkdownDocument(md1);
    const md2 = serializeMarkdownDocument({
      doc: parsed2.doc,
      rawFrontmatter: parsed2.rawFrontmatter,
      lineEnding: parsed2.lineEnding,
    });
    expect(md1).toBe(rawMd);
    expect(md2).toBe(md1);
  });

  it("renders inline & display KaTeX math with trust:false safety, caches HTML, filters /math slash queries, and updates inline math selection cleanly", async () => {
    // 1. Slash menu `/math` matches English, LaTeX, Chinese, and Pinyin queries.
    for (const q of [
      "math",
      "latex",
      "katex",
      "gs",
      "gongshi",
      "公式",
      "数学",
    ]) {
      expect(
        filterSlashCommands(q).some((item) => item.key === "mathBlock"),
      ).toBe(true);
    }

    // 2. Input-rule regexes match valid `$...$` / `$$ ` and reject space-padded `$ 10 $`.
    expect(INLINE_MATH_INPUT_REGEX.exec("Energy $E = mc^2$")?.[1]).toBe(
      "E = mc^2",
    );
    expect(INLINE_MATH_INPUT_REGEX.exec("Price $ 10 $")).toBeNull();
    expect(INLINE_MATH_INPUT_REGEX.exec("Escaped \\$x$")).toBeNull();
    expect(BLOCK_MATH_INPUT_REGEX.test("$$ ")).toBe(true);

    // 3. KaTeX renders inline & display equations, populates cache, blocks untrusted `\href{javascript:...}`, and reports syntax errors cleanly.
    const inlineOut = await renderKatexHtml("E = mc^2", false);
    expect(inlineOut.ok).toBe(true);
    if (inlineOut.ok) {
      expect(inlineOut.html).toContain('class="katex"');
      expect(inlineOut.html).not.toContain("katex-display");
    }
    expect(getCachedKatexHtml("E = mc^2", false)).toContain('class="katex"');

    const blockOut = await renderKatexHtml(
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      true,
    );
    expect(blockOut.ok).toBe(true);
    if (blockOut.ok) {
      expect(blockOut.html).toContain("katex-display");
    }

    const untrustedOut = await renderKatexHtml(
      "\\href{javascript:alert(1)}{click}",
      false,
    );
    expect(untrustedOut.ok).toBe(true);
    if (untrustedOut.ok) {
      expect(untrustedOut.html).not.toContain("<a ");
      expect(untrustedOut.html).not.toContain("href=");
    }

    const syntaxErr = await renderKatexHtml("\\frac{1}{", true);
    expect(syntaxErr.ok).toBe(false);
    if (!syntaxErr.ok) {
      expect(syntaxErr.error).toContain("KaTeX parse error");
    }

    // 4. `updateSelectedMathInlineCommand` updates `mathInline` attrs, escapes pipes safely in GFM table cells, and moves cursor after on commit.
    const parsed = parseMarkdownDocument(
      "Solve $x + 1 = 0$ in $\\mathbb{R}$.\n\n| Expr |\n| --- |\n| $a + b$ |\n",
    );
    expect(
      extractOutline(
        parseMarkdownDocument("## Euler $e^{i\\pi} + 1 = 0$\n").doc,
      )[0]?.text,
    ).toBe("Euler e^{i\\pi} + 1 = 0");

    const pmDoc = ProseMirrorNode.fromJSON(schema, parsed.doc);
    let firstMathPos = -1;
    let tableMathPos = -1;
    pmDoc.descendants((node, pos) => {
      if (node.type.name === "mathInline") {
        if (firstMathPos < 0) firstMathPos = pos;
        else tableMathPos = pos;
      }
    });
    expect(firstMathPos).toBeGreaterThan(0);
    expect(tableMathPos).toBeGreaterThan(firstMathPos);

    let state = EditorState.create({
      schema,
      doc: pmDoc,
      selection: NodeSelection.create(pmDoc, tableMathPos),
    });

    // Update table cell formula to include an unescaped pipe `P(A | B)` -> serializer escapes pipe so GFM table round-trips cleanly!
    expect(
      updateSelectedMathInlineCommand(
        state,
        "P(A | B)",
        (tr) => {
          state = state.apply(tr);
        },
        { moveCursorAfter: true },
      ),
    ).toBe(true);
    expect(state.selection).toBeInstanceOf(TextSelection);

    const md1 = serializeMarkdownDocument({
      doc: state.doc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md1).toContain("$P(A \\| B)$");
    const md2 = serializeMarkdownDocument({
      doc: parseMarkdownDocument(md1).doc,
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(md2).toBe(md1);

    // 5. `insertEmptyMathBlock` replaces the slash range with a `mathBlock` and places a `NodeSelection` on the newly inserted block (even adjacent to an existing empty `mathBlock`).
    const slashDoc = ProseMirrorNode.fromJSON(
      schema,
      parseMarkdownDocument("$$\n$$\n\n/gs\n\nIntro /gs\n").doc,
    );
    let firstSlashFrom = -1;
    let secondSlashFrom = -1;
    slashDoc.descendants((node, pos) => {
      if (node.isText && node.text?.includes("/gs")) {
        const at = pos + node.text.indexOf("/gs");
        if (firstSlashFrom < 0) firstSlashFrom = at;
        else secondSlashFrom = at;
      }
    });
    expect(firstSlashFrom).toBeGreaterThan(0);
    expect(secondSlashFrom).toBeGreaterThan(firstSlashFrom);

    let slashState = EditorState.create({
      schema,
      doc: slashDoc,
      selection: TextSelection.create(slashDoc, firstSlashFrom + 3),
    });
    const tr1 = slashState.tr;
    expect(
      insertEmptyMathBlock(tr1, {
        from: firstSlashFrom,
        to: firstSlashFrom + 3,
      }),
    ).toBe(true);
    slashState = slashState.apply(tr1);
    expect(slashState.selection).toBeInstanceOf(NodeSelection);
    expect((slashState.selection as NodeSelection).node.type.name).toBe(
      "mathBlock",
    );
    expect(slashState.selection.from).toBe(1);

    // Inline trigger after text (`Intro /gs`) preserves `Intro ` and selects the newly inserted mathBlock.
    let inlineSlashFrom = -1;
    slashState.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes("/gs")) {
        inlineSlashFrom = pos + node.text.indexOf("/gs");
      }
    });
    slashState = slashState.apply(
      slashState.tr.setSelection(
        TextSelection.create(slashState.doc, inlineSlashFrom + 3),
      ),
    );
    const tr2 = slashState.tr;
    expect(
      insertEmptyMathBlock(tr2, {
        from: inlineSlashFrom,
        to: inlineSlashFrom + 3,
      }),
    ).toBe(true);
    slashState = slashState.apply(tr2);
    expect(slashState.selection).toBeInstanceOf(NodeSelection);
    expect((slashState.selection as NodeSelection).node.type.name).toBe(
      "mathBlock",
    );
    expect(slashState.doc.child(2).textContent).toBe("Intro ");

    // 6. `getMountedEditorView` / `getMountedEditorDom` return null when destroyed or unmounted.
    const fakeDom = {} as HTMLElement;
    const fakeView = { dom: fakeDom };
    expect(getMountedEditorView(null)).toBeNull();
    expect(
      getMountedEditorView({ isDestroyed: true, editorView: fakeView }),
    ).toBeNull();
    expect(
      getMountedEditorDom({ isDestroyed: false, editorView: fakeView }),
    ).toBe(fakeDom);
  });

  it("Executes block drag-handle menu commands: serialize Markdown, insert line below, and delete with undo", () => {
    const schema = getSchema(createHeadlessMarkdownExtensions());
    const initialMarkdown = [
      "# Heading",
      "",
      "> Hey, nice to meet you",
      "",
      "> [!TIP]",
      "> Helpful callout",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const parsedDoc = schema.nodeFromJSON(parseMarkdownBody(initialMarkdown));
    let state = EditorState.create({
      schema,
      doc: parsedDoc,
      plugins: [pmHistory()],
    });

    // 1. Resolve top-level blocks from both boundary pos and nested inner positions, and serialize pure Markdown.
    const topPositions: number[] = [];
    state.doc.forEach((_child, offset) => {
      topPositions.push(offset);
    });
    expect(topPositions).toHaveLength(4);

    const quoteFromBoundary = resolveTopLevelBlockAt(
      state.doc,
      topPositions[1],
    );
    const quoteFromInner = resolveTopLevelBlockAt(
      state.doc,
      topPositions[1] + 3,
    );
    expect(quoteFromBoundary?.node.type.name).toBe("blockquote");
    expect(quoteFromInner?.pos).toBe(topPositions[1]);
    expect(serializeBlockMarkdown(quoteFromBoundary!.node)).toBe(
      "> Hey, nice to meet you",
    );

    const calloutTarget = resolveTopLevelBlockAt(state.doc, topPositions[2]);
    expect(calloutTarget?.node.type.name).toBe("callout");
    expect(serializeBlockMarkdown(calloutTarget!.node)).toBe(
      "> [!TIP]\n> Helpful callout",
    );

    // 2. Insert empty paragraph directly below blockquote and place caret inside it.
    expect(
      insertParagraphBelowAtCommand(state, topPositions[1], (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.childCount).toBe(5);
    expect(state.doc.child(2).type.name).toBe("paragraph");
    expect(state.doc.child(2).textContent).toBe("");
    expect(state.selection.$from.parent).toBe(state.doc.child(2));

    expect(
      pmUndo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.childCount).toBe(4);

    // 3. Delete middle callout block, emit hideDragHandle meta, and verify single-step undo.
    let sawHideMeta = false;
    expect(
      deleteTopLevelBlockAtCommand(state, topPositions[2], (tr) => {
        sawHideMeta = Boolean(tr.getMeta("hideDragHandle"));
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(sawHideMeta).toBe(true);
    expect(state.doc.childCount).toBe(3);
    expect(serializeMarkdownBody(state.doc.toJSON()).trimEnd()).toBe(
      "# Heading\n\n> Hey, nice to meet you\n\n```ts\nconst x = 1;\n```",
    );

    expect(
      pmUndo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.childCount).toBe(4);

    // 4. Deleting the sole block in a 1-block document leaves a clean empty paragraph at caret pos 1.
    const singleDoc = schema.nodeFromJSON(parseMarkdownBody("> Sole quote"));
    let singleState = EditorState.create({ schema, doc: singleDoc });
    expect(
      deleteTopLevelBlockAtCommand(singleState, 0, (tr) => {
        singleState = singleState.apply(tr);
      }),
    ).toBe(true);
    expect(singleState.doc.childCount).toBe(1);
    expect(singleState.doc.firstChild?.type.name).toBe("paragraph");
    expect(singleState.doc.firstChild?.textContent).toBe("");
    expect(singleState.selection.from).toBe(1);
  });

  it("parses and updates code block `title` in info-string `meta` without losing extra flags", () => {
    expect(extractCodeBlockTitle(null)).toBe("");
    expect(extractCodeBlockTitle('{1,3-5} subtitle="ignored"')).toBe("");
    expect(
      extractCodeBlockTitle('{1,3-5} title="src/main.ts" showLineNumbers'),
    ).toBe("src/main.ts");
    expect(extractCodeBlockTitle("title='config/app.yaml'")).toBe(
      "config/app.yaml",
    );
    expect(extractCodeBlockTitle("title=scripts/dev.sh {2}")).toBe(
      "scripts/dev.sh",
    );
    expect(extractCodeBlockTitle('title="say \\"hi\\" \\\\ path"')).toBe(
      'say "hi" \\ path',
    );

    // Strips newlines and backticks so fenced backtick info strings stay strictly valid CommonMark.
    expect(sanitizeCodeBlockTitleInput("  line1\n`line2`  ")).toBe(
      "line1 line2",
    );

    // Adds title to empty meta or prepends before existing non-title flags.
    expect(updateCodeBlockMetaTitle(null, "src/index.ts")).toBe(
      'title="src/index.ts"',
    );
    expect(updateCodeBlockMetaTitle("{1-3}", "备注：初始化")).toBe(
      'title="备注：初始化" {1-3}',
    );

    // Updates existing title in-place while preserving surrounding unknown meta flags verbatim.
    expect(
      updateCodeBlockMetaTitle(
        '{1,3-5} title="old.ts" showLineNumbers',
        'new "quoted"\\file.ts',
      ),
    ).toBe('{1,3-5} title="new \\"quoted\\"\\\\file.ts" showLineNumbers');

    // Clearing title removes only the title token and preserves remaining meta or returns null when empty.
    expect(
      updateCodeBlockMetaTitle('{1,3-5} title="old.ts" showLineNumbers', "   "),
    ).toBe("{1,3-5} showLineNumbers");
    expect(updateCodeBlockMetaTitle('title="only.ts"', "")).toBeNull();

    // Preserves multi-space runs inside neighboring attributes when clearing or updating title.
    expect(
      updateCodeBlockMetaTitle('title="old.ts" caption="two  spaces"', ""),
    ).toBe('caption="two  spaces"');
    expect(
      updateCodeBlockMetaTitle(
        '{1,3-5} title="old.ts" caption="two  spaces"',
        "",
      ),
    ).toBe('{1,3-5} caption="two  spaces"');
    expect(
      updateCodeBlockMetaTitle('caption="two  spaces" title="old.ts"', ""),
    ).toBe('caption="two  spaces"');

    // Never matches or mutates `title=` substrings embedded inside other quoted attributes.
    const quotedTitleLikeOnly =
      'caption="example title=fake  value" note=\'other title="inner" end\'';
    expect(extractCodeBlockTitle(quotedTitleLikeOnly)).toBe("");
    expect(updateCodeBlockMetaTitle(quotedTitleLikeOnly, "")).toBe(
      quotedTitleLikeOnly,
    );
    expect(updateCodeBlockMetaTitle(quotedTitleLikeOnly, "real.ts")).toBe(
      `title="real.ts" ${quotedTitleLikeOnly}`,
    );

    const quotedPlusTopLevel =
      'caption="see title=fake  and \\"title=escaped\\" here" title="old.ts" showLineNumbers';
    expect(extractCodeBlockTitle(quotedPlusTopLevel)).toBe("old.ts");
    expect(updateCodeBlockMetaTitle(quotedPlusTopLevel, "new.ts")).toBe(
      'caption="see title=fake  and \\"title=escaped\\" here" title="new.ts" showLineNumbers',
    );
    expect(updateCodeBlockMetaTitle(quotedPlusTopLevel, "")).toBe(
      'caption="see title=fake  and \\"title=escaped\\" here" showLineNumbers',
    );

    // Leaves malformed unclosed quotes untouched instead of corrupting interior text.
    expect(extractCodeBlockTitle('caption="unclosed title=fake')).toBe("");
    expect(updateCodeBlockMetaTitle('caption="unclosed title=fake', "")).toBe(
      'caption="unclosed title=fake',
    );
  });

  it("maintains orderedList numbering continuity across middle insertions, deletions, pastes, and Backspace/Delete reconnection", () => {
    const editorExtensions = createMdEditorExtensions({
      resolveAssetSrc: (src) => src,
      autoCjkSpacing: false,
      enableSlashMenu: false,
    });
    const schema = getSchema(editorExtensions);

    const resolvePluginsForTest = () => {
      const orderedListPlugins =
        getExtensionField<() => Plugin[]>(
          MarkdownOrderedList,
          "addProseMirrorPlugins",
          {
            name: MarkdownOrderedList.name,
            options: MarkdownOrderedList.options,
            storage: {},
            editor: {} as Editor,
            type: schema.nodes.orderedList,
            parent: undefined,
          },
        )?.() ?? [];
      return [pmHistory(), ...orderedListPlugins];
    };

    const orderedListPlugins = resolvePluginsForTest();
    // Ensure @tiptap/extension-list's plain-text paste plugin is omitted so MarkdownClipboard owns list pastes.
    expect(orderedListPlugins.some((p) => Boolean(p.props.handlePaste))).toBe(
      false,
    );

    const createStateFromMarkdown = (markdown: string) =>
      EditorState.create({
        doc: ProseMirrorNode.fromJSON(
          schema,
          parseMarkdownDocument(markdown).doc,
        ),
        plugins: resolvePluginsForTest(),
      });

    // 1. Deleting an intervening paragraph between <ol>[1..2]</ol> and <ol start=1>[1..2]</ol> auto-joins into 1..4, and undo restores the split.
    let state = createStateFromMarkdown(
      "1. Dockge\n2. Lane\n\nIntervening note\n\n1. DB\n2. Redis\n",
    );
    expect(state.doc.childCount).toBe(3);
    const middleBlockPos = state.doc.child(0).nodeSize;
    expect(
      deleteTopLevelBlockAtCommand(state, middleBlockPos, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild?.type.name).toBe("orderedList");
    expect(state.doc.firstChild?.childCount).toBe(4);
    expect(state.doc.firstChild?.attrs.start).toBe(1);
    const mergedMd = serializeMarkdownDocument({
      doc: state.doc.toJSON(),
      rawFrontmatter: null,
      lineEnding: "\n",
    });
    expect(mergedMd).toBe("1. Dockge\n2. Lane\n3. DB\n4. Redis\n");

    expect(
      pmUndo(state, (tr) => {
        state = state.apply(tr);
      }),
    ).toBe(true);
    expect(state.doc.childCount).toBe(3);

    // 2. Inserting a new orderedList (start=1 or start=3) between two <ol>s joins both backwards and forwards into one list.
    let insertState = createStateFromMarkdown(
      "1. Dockge\n2. Lane\n\nplaceholder\n\n1. DB\n2. Redis\n",
    );
    const pStart = insertState.doc.child(0).nodeSize;
    const pEnd = pStart + insertState.doc.child(1).nodeSize;
    const insertedOl = schema.nodeFromJSON({
      type: "orderedList",
      attrs: { start: 1 },
      content: [
        {
          type: "listItem",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "WeChat" }] },
          ],
        },
      ],
    });
    insertState = insertState.apply(
      insertState.tr.replaceWith(pStart, pEnd, insertedOl),
    );
    expect(insertState.doc.childCount).toBe(1);
    expect(insertState.doc.firstChild?.childCount).toBe(5);
    expect(
      serializeMarkdownDocument({
        doc: insertState.doc.toJSON(),
        rawFrontmatter: null,
        lineEnding: "\n",
      }),
    ).toBe("1. Dockge\n2. Lane\n3. WeChat\n4. DB\n5. Redis\n");

    // 3. Deliberate custom start (e.g. start=5 after 1..2) is preserved, and untouched pre-existing split lists elsewhere are not mutated.
    let customStartState = createStateFromMarkdown(
      "1. Alpha\n2. Beta\n\nbreak\n\n5. Epsilon\n",
    );
    expect(
      shouldJoinAdjacentOrderedLists(
        customStartState.doc.child(0),
        customStartState.doc.child(2),
      ),
    ).toBe(false);
    expect(
      deleteTopLevelBlockAtCommand(
        customStartState,
        customStartState.doc.child(0).nodeSize,
        (tr) => {
          customStartState = customStartState.apply(tr);
        },
      ),
    ).toBe(true);
    expect(customStartState.doc.childCount).toBe(2);
    expect(customStartState.doc.child(1).attrs.start).toBe(5);

    let untouchedSplitState = createStateFromMarkdown(
      "Intro\n\n1. First\n\n1) Second\n",
    );
    expect(untouchedSplitState.doc.childCount).toBe(3);
    untouchedSplitState = untouchedSplitState.apply(
      untouchedSplitState.tr.insertText("!", 6),
    );
    expect(untouchedSplitState.doc.childCount).toBe(3);

    // 4. Already-split adjacent ordered lists reconnect cleanly on Backspace at second list start or Delete at first list end.
    let backState = createStateFromMarkdown(
      "1. Dockge\n2. Lane\n\n1) DB\n2) Redis\n",
    );
    expect(backState.doc.childCount).toBe(2);
    const secondListPos = backState.doc.child(0).nodeSize;
    // Inside second <ol> -> first <li> -> first <p> start is `secondListPos + 3`.
    backState = backState.apply(
      backState.tr.setSelection(
        TextSelection.create(backState.doc, secondListPos + 3),
      ),
    );
    expect(
      joinAdjacentOrderedListBackwardCommand(backState, (tr) => {
        backState = backState.apply(tr);
      }),
    ).toBe(true);
    expect(backState.doc.childCount).toBe(1);
    expect(backState.doc.firstChild?.childCount).toBe(4);
    expect(
      serializeMarkdownDocument({
        doc: backState.doc.toJSON(),
        rawFrontmatter: null,
        lineEnding: "\n",
      }),
    ).toBe("1. Dockge\n2. Lane\n3. DB\n4. Redis\n");

    let fwdState = createStateFromMarkdown(
      "1. Dockge\n2. Lane\n\n1) DB\n2) Redis\n",
    );
    const firstListEndTextPos = fwdState.doc.child(0).nodeSize - 3;
    fwdState = fwdState.apply(
      fwdState.tr.setSelection(
        TextSelection.create(fwdState.doc, firstListEndTextPos),
      ),
    );
    expect(
      joinAdjacentOrderedListForwardCommand(fwdState, (tr) => {
        fwdState = fwdState.apply(tr);
      }),
    ).toBe(true);
    expect(fwdState.doc.childCount).toBe(1);
    expect(fwdState.doc.firstChild?.childCount).toBe(4);

    // 5. Pasting plain-text numbered items into an empty item in the middle of an orderedList merges into the same list without splitting.
    let pasteState = EditorState.create({
      doc: schema.nodeFromJSON({
        type: "doc",
        content: [
          {
            type: "orderedList",
            attrs: { start: 1 },
            content: [
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Dockge" }],
                  },
                ],
              },
              {
                type: "listItem",
                content: [{ type: "paragraph" }],
              },
              {
                type: "listItem",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Redis" }],
                  },
                ],
              },
            ],
          },
        ],
      }),
      plugins: resolvePluginsForTest(),
    });
    const emptySecondItemTextPos =
      1 + pasteState.doc.firstChild!.child(0).nodeSize + 2;
    pasteState = pasteState.apply(
      pasteState.tr.setSelection(
        TextSelection.create(pasteState.doc, emptySecondItemTextPos),
      ),
    );
    const fakeEditor = {
      isEditable: true,
      isActive: () => false,
      get state() {
        return pasteState;
      },
      commands: {
        insertContent: () => true,
      },
    } as unknown as Editor;
    const clipboardPlugins =
      getExtensionField<() => Plugin[]>(
        MarkdownClipboard,
        "addProseMirrorPlugins",
        {
          name: MarkdownClipboard.name,
          options: MarkdownClipboard.options,
          storage: {},
          editor: fakeEditor,
          type: undefined,
          parent: undefined,
        },
      )?.() ?? [];
    const handlePaste = clipboardPlugins[0]?.props.handlePaste;
    expect(handlePaste).toBeTypeOf("function");

    let prevented = false;
    const fakeView = {
      get state() {
        return pasteState;
      },
      dispatch(tr: import("@tiptap/pm/state").Transaction) {
        pasteState = pasteState.apply(tr);
      },
    } as unknown as import("@tiptap/pm/view").EditorView;
    const fakePasteEvent = {
      clipboardData: {
        getData: (mime: string) =>
          mime === "text/plain" ? "9. WeChat\n10. DB" : "",
      },
      preventDefault: () => {
        prevented = true;
      },
    } as unknown as ClipboardEvent;

    const handled = handlePaste!.call(
      clipboardPlugins[0],
      fakeView,
      fakePasteEvent,
      pasteState.doc.slice(0, 0),
    );
    expect(handled).toBe(true);
    expect(prevented).toBe(true);
    expect(pasteState.doc.childCount).toBe(1);
    expect(pasteState.doc.firstChild?.type.name).toBe("orderedList");
    expect(pasteState.doc.firstChild?.childCount).toBe(4);
    expect(
      serializeMarkdownDocument({
        doc: pasteState.doc.toJSON(),
        rawFrontmatter: null,
        lineEnding: "\n",
      }),
    ).toBe("1. Dockge\n2. WeChat\n3. DB\n4. Redis\n");
  });
});
