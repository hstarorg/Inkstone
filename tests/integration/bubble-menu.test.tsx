import { renderToStaticMarkup } from "react-dom/server";
import { I18nextProvider } from "react-i18next";
import type { Editor } from "@tiptap/react";
import { describe, expect, it } from "vitest";
import { TextFormattingBubbleControls } from "@/components/md-editor/bubble-format-controls";
import { MARK_ACTIONS } from "@/components/md-editor/bubble-menu-actions";
import { i18n } from "@/i18n";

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
