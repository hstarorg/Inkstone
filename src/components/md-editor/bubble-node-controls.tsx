import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Editor } from "@tiptap/react";
import { Check, FolderOpen, Maximize2, Trash2 } from "lucide-react";
import { CompactInput, ToolbarSeparator } from "@/components/form-controls";
import { Button } from "@/components/ui/button";
import { resolvePlatformKind } from "@/lib/platform";
import { updateSelectedImageAltCommand } from "./asset-image";
import { updateSelectedMathInlineCommand } from "./math";

function revealImageLabelKey():
  | "fileTree.revealInFinder"
  | "fileTree.revealInExplorer"
  | "fileTree.revealInFileManager" {
  const kind = resolvePlatformKind();
  if (kind === "mac") return "fileTree.revealInFinder";
  if (kind === "windows") return "fileTree.revealInExplorer";
  return "fileTree.revealInFileManager";
}

function hideBubbleMenuWhenFocusLeavesEditor(
  editor: Editor,
  container: HTMLElement,
  relatedTarget: EventTarget | null,
): void {
  const next = relatedTarget as Node | null;
  if (
    next &&
    (container.contains(next) ||
      editor.view.dom === next ||
      editor.view.dom.contains(next))
  ) {
    return;
  }
  editor.view.dispatch(
    editor.state.tr
      .setMeta("bubbleMenu", "hide")
      .setMeta("addToHistory", false),
  );
}

export function ImageBubbleControls({
  editor,
  imageSrc,
  imageAlt,
  imageBroken,
  onPreviewImage,
  canRevealImage,
  onRevealImage,
}: {
  editor: Editor;
  imageSrc: string;
  imageAlt: string;
  imageBroken: boolean;
  onPreviewImage?: (canonicalSrc: string, alt: string) => void;
  canRevealImage?: (canonicalSrc: string) => boolean;
  onRevealImage?: (canonicalSrc: string) => void;
}) {
  const { t } = useTranslation();
  const [altDraft, setAltDraft] = useState(imageAlt);

  const commitAlt = () => {
    updateSelectedImageAltCommand(editor.state, altDraft, (tr) =>
      editor.view.dispatch(tr),
    );
    editor.view.focus();
  };

  const showReveal = Boolean(
    !imageBroken && imageSrc && canRevealImage?.(imageSrc) && onRevealImage,
  );
  const revealLabel = t(revealImageLabelKey());
  const previewLabel = t("editor.image.preview");
  const removeLabel = t("editor.image.remove");
  const applyAltLabel = t("editor.image.applyAlt");

  return (
    <div
      data-testid="image-bubble-controls"
      className="flex items-center gap-1"
      onBlur={(event) =>
        hideBubbleMenuWhenFocusLeavesEditor(
          editor,
          event.currentTarget,
          event.relatedTarget,
        )
      }
    >
      <span className="px-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase select-none">
        {t("editor.image.altLabel")}
      </span>
      <CompactInput
        data-testid="image-alt-input"
        surface="subtle"
        value={altDraft}
        onChange={(event) => setAltDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            commitAlt();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setAltDraft(imageAlt);
            editor.view.focus();
          }
        }}
        placeholder={t("editor.image.altPlaceholder")}
        className="h-7 w-48 rounded-md px-2"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={applyAltLabel}
        title={applyAltLabel}
        disabled={altDraft === imageAlt}
        onMouseDown={(event) => event.preventDefault()}
        onClick={commitAlt}
        className="size-7 rounded-md"
      >
        <Check className="size-3.5" />
      </Button>
      <ToolbarSeparator />
      {onPreviewImage && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={previewLabel}
          title={previewLabel}
          disabled={imageBroken || !imageSrc}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onPreviewImage(imageSrc, imageAlt)}
          className="size-7 rounded-md"
        >
          <Maximize2 className="size-3.5" />
        </Button>
      )}
      {showReveal && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={revealLabel}
          title={revealLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onRevealImage?.(imageSrc)}
          className="size-7 rounded-md"
        >
          <FolderOpen className="size-3.5" />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={removeLabel}
        title={removeLabel}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().deleteSelection().run()}
        className="size-7 rounded-md"
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

export function MathInlineBubbleControls({
  editor,
  initialLatex,
}: {
  editor: Editor;
  initialLatex: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(initialLatex);
  const originalRef = useRef(initialLatex);

  const applyAndExit = () => {
    if (!draft.trim()) {
      editor.chain().focus().deleteSelection().run();
      return;
    }
    updateSelectedMathInlineCommand(
      editor.state,
      draft,
      (tr) => editor.view.dispatch(tr),
      { moveCursorAfter: true },
    );
    editor.view.focus();
  };

  return (
    <div
      data-testid="math-inline-bubble-controls"
      className="flex items-center gap-1"
      onBlur={(event) =>
        hideBubbleMenuWhenFocusLeavesEditor(
          editor,
          event.currentTarget,
          event.relatedTarget,
        )
      }
    >
      <span className="px-1 font-mono text-xs font-semibold text-muted-foreground select-none">
        $
      </span>
      <CompactInput
        data-testid="math-inline-input"
        surface="subtle"
        value={draft}
        spellCheck={false}
        onChange={(event) => {
          const nextVal = event.target.value;
          setDraft(nextVal);
          if (nextVal.trim().length > 0) {
            updateSelectedMathInlineCommand(editor.state, nextVal, (tr) =>
              editor.view.dispatch(tr),
            );
          }
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            applyAndExit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(originalRef.current);
            updateSelectedMathInlineCommand(
              editor.state,
              originalRef.current,
              (tr) => editor.view.dispatch(tr),
            );
            editor.view.focus();
          }
        }}
        placeholder={t("editor.math.inlinePlaceholder")}
        className="h-7 w-48 rounded-md px-2 font-mono"
      />
      <span className="px-1 font-mono text-xs font-semibold text-muted-foreground select-none">
        $
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("editor.math.applyInline")}
        title={t("editor.math.applyInline")}
        disabled={!draft.trim()}
        onMouseDown={(event) => event.preventDefault()}
        onClick={applyAndExit}
        className="size-7 rounded-md"
      >
        <Check className="size-3.5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("editor.math.remove")}
        title={t("editor.math.remove")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => editor.chain().focus().deleteSelection().run()}
        className="size-7 rounded-md"
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}
