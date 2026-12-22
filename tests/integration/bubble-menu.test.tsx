import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import { getSchema } from "@tiptap/core";
import { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  AllSelection,
  EditorState,
  NodeSelection,
  Selection,
  TextSelection,
} from "@tiptap/pm/state";
import type { Editor } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { TextFormattingBubbleControls } from "@/components/md-editor/bubble-format-controls";
import {
  BUBBLE_MENU_UPDATE_DELAY_MS,
  formatBubbleSelectionKey,
  MARK_ACTIONS,
  shouldShowEditorBubbleMenu,
  type BubbleMenuVisibilityContext,
} from "@/components/md-editor/bubble-menu-actions";
import { createHeadlessMarkdownExtensions } from "@/components/md-editor/markdown-schema";
import { WritingSectionPanel } from "@/features/settings/panels/typography-writing-panels";
import { i18n } from "@/i18n";
import { parseMarkdownBody } from "@/lib/markdown";
import { DEFAULT_PREFERENCES } from "@/lib/preferences";

const schema = getSchema(createHeadlessMarkdownExtensions());

function createStateFromMarkdown(
  markdown: string,
  buildSelection?: (doc: ProseMirrorNode) => Selection,
): EditorState {
  const doc = ProseMirrorNode.fromJSON(schema, parseMarkdownBody(markdown));
  return EditorState.create({
    doc,
    selection: buildSelection ? buildSelection(doc) : undefined,
  });
}

function findTextRange(
  doc: ProseMirrorNode,
  needle: string,
): { from: number; to: number } {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.isText && node.text?.includes(needle)) {
      const start = pos + node.text.indexOf(needle);
      found = { from: start, to: start + needle.length };
      return false;
    }
  });
  if (!found) {
    throw new Error(`Text "${needle}" not found in test document`);
  }
  return found;
}

function findNodePos(doc: ProseMirrorNode, typeName: string): number {
  let targetPos = -1;
  doc.descendants((node, pos) => {
    if (targetPos < 0 && node.type.name === typeName) {
      targetPos = pos;
      return false;
    }
  });
  if (targetPos < 0) {
    throw new Error(`Node "${typeName}" not found in test document`);
  }
  return targetPos;
}

function baseContext(
  state: EditorState,
  overrides: Partial<BubbleMenuVisibilityContext> = {},
): BubbleMenuVisibilityContext {
  return {
    state,
    isEditable: true,
    isCodeBlockActive: false,
    isTableActive: false,
    hasFocusWithin: true,
    linkOpen: false,
    enableTextBubble: true,
    pointerSelecting: false,
    suppressedSelectionKey: null,
    ...overrides,
  };
}

function renderControls(inTable: boolean): string {
  const stubEditor = {} as Editor;
  return renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <div>
        <TextFormattingBubbleControls
          editor={stubEditor}
          activeMarks={MARK_ACTIONS.map(() => false)}
          linkActive={false}
          inTable={inTable}
          tableAlign={null}
          onOpenLink={() => {}}
        />
      </div>
    </I18nextProvider>,
  );
}

describe("BubbleMenu slimmed inline formatting controls", () => {
  it("renders only the 6 inline formatting actions without block-level buttons outside tables", () => {
    const html = renderControls(false);
    const ariaLabels = Array.from(
      html.matchAll(/aria-label="([^"]+)"/g),
      (match) => match[1],
    );

    expect(ariaLabels).toEqual([
      "Bold",
      "Italic",
      "Strikethrough",
      "Inline code",
      "Edit link",
      "Clear formatting",
    ]);

    const separatorCount = (html.match(/data-orientation="vertical"/g) ?? [])
      .length;
    expect(separatorCount).toBe(1);
  });

  it("appends table column alignment and row/column actions when inside a table", () => {
    const html = renderControls(true);
    const ariaLabels = Array.from(
      html.matchAll(/aria-label="([^"]+)"/g),
      (match) => match[1],
    );

    expect(ariaLabels).toContain("Bold");
    expect(ariaLabels).toContain("Edit link");
    expect(ariaLabels).toContain("Align column left");
    expect(ariaLabels).toContain("+Row");
    expect(ariaLabels).toContain("Delete table");
  });
});

describe("BubbleMenu trigger timing, anti-distraction filtering, and Escape suppression", () => {
  it("uses a calm 180ms update delay instead of hair-trigger popping", () => {
    expect(BUBBLE_MENU_UPDATE_DELAY_MS).toBe(180);
  });

  it("shows on single-block text selections (including across inline marks) only after pointer release", () => {
    const state = createStateFromMarkdown(
      "Hello **bold** and $x + 1$ world\n",
      (doc) => {
        const start = findTextRange(doc, "Hello").from;
        const end = findTextRange(doc, "world").to;
        return TextSelection.create(doc, start, end);
      },
    );

    expect(
      shouldShowEditorBubbleMenu(
        baseContext(state, { pointerSelecting: true }),
      ),
    ).toBe(false);
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(state, { pointerSelecting: false }),
      ),
    ).toBe(true);
  });

  it("suppresses whitespace-only, multi-block, and AllSelection ranges", () => {
    const whitespaceState = createStateFromMarkdown(
      "Hello   world\n",
      (doc) => {
        const helloEnd = findTextRange(doc, "Hello").to;
        return TextSelection.create(doc, helloEnd, helloEnd + 3);
      },
    );
    expect(shouldShowEditorBubbleMenu(baseContext(whitespaceState))).toBe(
      false,
    );

    const multiParagraphState = createStateFromMarkdown(
      "# Heading\n\nFirst paragraph.\n\nSecond paragraph.\n",
      (doc) => {
        const start = findTextRange(doc, "First").from;
        const end = findTextRange(doc, "Second").to;
        return TextSelection.create(doc, start, end);
      },
    );
    expect(shouldShowEditorBubbleMenu(baseContext(multiParagraphState))).toBe(
      false,
    );

    const allSelectedState = createStateFromMarkdown(
      "Single line note\n",
      (doc) => new AllSelection(doc),
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(allSelectedState, { isTableActive: true }),
      ),
    ).toBe(false);
  });

  it("hides when dismissed via Escape or Select-All key until selection changes, except explicit link editing", () => {
    const state = createStateFromMarkdown("Open Inkstone Website\n", (doc) => {
      const range = findTextRange(doc, "Inkstone");
      return TextSelection.create(doc, range.from, range.to);
    });
    const dismissedKey = formatBubbleSelectionKey(state.selection);

    expect(
      shouldShowEditorBubbleMenu(
        baseContext(state, { suppressedSelectionKey: dismissedKey }),
      ),
    ).toBe(false);

    // Explicit Mod+Shift+K link editor still opens even on a previously dismissed selection.
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(state, {
          suppressedSelectionKey: dismissedKey,
          linkOpen: true,
        }),
      ),
    ).toBe(true);

    // Moving the selection to another word clears the match and shows again.
    const nextState = createStateFromMarkdown(
      "Open Inkstone Website\n",
      (doc) => {
        const range = findTextRange(doc, "Website");
        return TextSelection.create(doc, range.from, range.to);
      },
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(nextState, { suppressedSelectionKey: dismissedKey }),
      ),
    ).toBe(true);
  });

  it("keeps image, inline math, collapsed table, and link editor popovers active when text bubble is disabled", () => {
    const textState = createStateFromMarkdown("Plain text\n", (doc) => {
      const range = findTextRange(doc, "Plain");
      return TextSelection.create(doc, range.from, range.to);
    });
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(textState, { enableTextBubble: false }),
      ),
    ).toBe(false);
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(textState, { enableTextBubble: false, linkOpen: true }),
      ),
    ).toBe(true);

    const imageState = createStateFromMarkdown(
      "![cover](./assets/cover.png)\n",
      (doc) => NodeSelection.create(doc, findNodePos(doc, "image")),
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(imageState, {
          enableTextBubble: false,
          pointerSelecting: true,
        }),
      ),
    ).toBe(true);

    const mathState = createStateFromMarkdown(
      "Formula $E=mc^2$ inline\n",
      (doc) => NodeSelection.create(doc, findNodePos(doc, "mathInline")),
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(mathState, {
          enableTextBubble: false,
          pointerSelecting: true,
        }),
      ),
    ).toBe(true);

    const tableCollapsedState = createStateFromMarkdown(
      "| Col A | Col B |\n| --- | --- |\n| Cell 1 | Cell 2 |\n",
      (doc) => {
        const cellPos = findTextRange(doc, "Cell 1").from;
        return TextSelection.create(doc, cellPos, cellPos);
      },
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(tableCollapsedState, {
          enableTextBubble: false,
          isTableActive: true,
        }),
      ),
    ).toBe(true);

    const tableTextSelectedState = createStateFromMarkdown(
      "| Col A | Col B |\n| --- | --- |\n| Cell 1 | Cell 2 |\n",
      (doc) => {
        const range = findTextRange(doc, "Cell 1");
        return TextSelection.create(doc, range.from, range.to);
      },
    );
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(tableTextSelectedState, {
          enableTextBubble: false,
          isTableActive: true,
        }),
      ),
    ).toBe(false);
    expect(
      shouldShowEditorBubbleMenu(
        baseContext(tableTextSelectedState, {
          enableTextBubble: true,
          isTableActive: true,
        }),
      ),
    ).toBe(true);
  });

  it("renders the Floating formatting toolbar switch unchecked by default in Writing settings", () => {
    const defaultHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <WritingSectionPanel
          preferences={DEFAULT_PREFERENCES}
          onUpdate={() => {}}
        />
      </I18nextProvider>,
    );
    expect(defaultHtml).toContain('aria-label="Floating formatting toolbar"');
    expect(defaultHtml).toMatch(
      /aria-label="Floating formatting toolbar"[^>]*aria-checked="false"|aria-checked="false"[^>]*aria-label="Floating formatting toolbar"/,
    );

    const enabledHtml = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <WritingSectionPanel
          preferences={{ ...DEFAULT_PREFERENCES, enableBubbleMenu: true }}
          onUpdate={() => {}}
        />
      </I18nextProvider>,
    );
    expect(enabledHtml).toMatch(
      /aria-label="Floating formatting toolbar"[^>]*aria-checked="true"|aria-checked="true"[^>]*aria-label="Floating formatting toolbar"/,
    );
  });
});
