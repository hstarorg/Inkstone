import { syntaxTree } from "@codemirror/language";
import { type EditorState, RangeSetBuilder } from "@codemirror/state";
import { Decoration, type DecorationSet } from "@codemirror/view";

const codeLineSingleDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-single",
});
const codeLineFirstDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-first",
});
const codeLineMiddleDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-middle",
});
const codeLineLastDeco = Decoration.line({
  class: "cm-md-code-line cm-md-code-line-last",
});
const inlineCodeMarkDeco = Decoration.mark({
  class: "cm-md-inline-code",
});

export function buildSourceCodeDecorations(
  state: EditorState,
  ranges?: readonly { from: number; to: number }[],
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = state;
  const activeRanges = ranges ?? [{ from: 0, to: doc.length }];
  const tree = syntaxTree(state);
  let lastAddedFrom = -1;

  for (const { from, to } of activeRanges) {
    tree.iterate({
      from,
      to,
      enter: (node) => {
        if (node.name === "FencedCode" || node.name === "CodeBlock") {
          const startLine = doc.lineAt(node.from).number;
          const endPos = node.to > node.from ? node.to - 1 : node.from;
          const endLine = doc.lineAt(endPos).number;

          for (let lineNo = startLine; lineNo <= endLine; lineNo += 1) {
            const line = doc.line(lineNo);
            if (line.from <= lastAddedFrom) continue;
            const deco =
              startLine === endLine
                ? codeLineSingleDeco
                : lineNo === startLine
                  ? codeLineFirstDeco
                  : lineNo === endLine
                    ? codeLineLastDeco
                    : codeLineMiddleDeco;
            builder.add(line.from, line.from, deco);
            lastAddedFrom = line.from;
          }
          return false;
        }

        if (node.name === "InlineCode" && node.to > node.from) {
          if (node.from >= lastAddedFrom) {
            builder.add(node.from, node.to, inlineCodeMarkDeco);
            lastAddedFrom = node.from;
          }
          return false;
        }
        return true;
      },
    });
  }

  return builder.finish();
}

export function formatSourceImageMarkdown(paths: readonly string[]): string {
  return paths.map((src) => `![](${src})`).join("\n");
}
