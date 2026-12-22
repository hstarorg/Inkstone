import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DragHandle } from "@tiptap/extension-drag-handle-react";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { Editor } from "@tiptap/react";
import { ArrowDownToLine, Copy, GripVertical, Trash2 } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  copyTopLevelBlockToClipboard,
  deleteTopLevelBlockAtCommand,
  insertParagraphBelowAtCommand,
} from "./block-handle-actions";

export function BlockHandleMenu({ editor }: { editor: Editor }) {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuOpenRef = useRef(false);
  const activeBlockPosRef = useRef(-1);
  const didDragRef = useRef(false);
  const wasOpenOnPointerDownRef = useRef(false);

  const setHandleLocked = useCallback(
    (locked: boolean) => {
      if (editor.isDestroyed) return;
      editor.view.dispatch(
        editor.state.tr
          .setMeta("lockDragHandle", locked)
          .setMeta("addToHistory", false),
      );
    },
    [editor],
  );

  const applyMenuOpen = useCallback(
    (nextOpen: boolean) => {
      if (menuOpenRef.current === nextOpen) return;
      menuOpenRef.current = nextOpen;
      setMenuOpen(nextOpen);
      setHandleLocked(nextOpen);
    },
    [setHandleLocked],
  );

  useEffect(
    () => () => {
      if (menuOpenRef.current) {
        menuOpenRef.current = false;
        setHandleLocked(false);
      }
    },
    [setHandleLocked],
  );

  const handleNodeChange = useCallback(
    ({ node, pos }: { node: ProseMirrorNode | null; pos: number }) => {
      if (menuOpenRef.current) return;
      activeBlockPosRef.current = node ? pos : -1;
    },
    [],
  );

  const handleElementDragStart = useCallback(() => {
    didDragRef.current = true;
    wasOpenOnPointerDownRef.current = false;
    if (menuOpenRef.current) {
      applyMenuOpen(false);
    }
  }, [applyMenuOpen]);

  const handleElementDragEnd = useCallback(() => {
    window.setTimeout(() => {
      didDragRef.current = false;
    }, 0);
  }, []);

  const focusEditorAfterMenuClose = () => {
    window.setTimeout(() => {
      if (!editor.isDestroyed) {
        editor.view.focus();
      }
    }, 0);
  };

  return (
    <DragHandle
      editor={editor}
      onNodeChange={handleNodeChange}
      onElementDragStart={handleElementDragStart}
      onElementDragEnd={handleElementDragEnd}
    >
      <DropdownMenu
        open={menuOpen}
        onOpenChange={(nextOpen, eventDetails) => {
          // Suppress Base UI's default mousedown trigger-press so pressing and dragging
          // the grip handle keeps native ProseMirror block drag-and-drop active.
          if (nextOpen && eventDetails.reason === "trigger-press") {
            return;
          }
          applyMenuOpen(nextOpen);
        }}
      >
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              data-testid="block-drag-handle"
              aria-label={t("editor.blockMenu.menuLabel")}
              onPointerDown={(event) => {
                if (event.button === 0) {
                  wasOpenOnPointerDownRef.current = menuOpenRef.current;
                }
              }}
              onClick={(event) => {
                if (didDragRef.current) {
                  didDragRef.current = false;
                  wasOpenOnPointerDownRef.current = false;
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                if (wasOpenOnPointerDownRef.current) {
                  wasOpenOnPointerDownRef.current = false;
                  if (menuOpenRef.current) applyMenuOpen(false);
                  return;
                }
                if (activeBlockPosRef.current < 0) return;
                applyMenuOpen(true);
              }}
              className={cn(
                "print-hide mr-1 flex cursor-grab items-center justify-center rounded-md p-0.5 text-popover-foreground/40 transition-colors hover:bg-accent hover:text-accent-foreground focus:outline-none",
                menuOpen && "bg-accent text-accent-foreground",
              )}
            />
          }
        >
          <GripVertical className="pointer-events-none size-4" />
        </DropdownMenuTrigger>

        <DropdownMenuContent
          finalFocus={false}
          side="bottom"
          align="start"
          sideOffset={6}
          data-tauri-drag-region="false"
          className="print-hide w-48 rounded-xl p-1.5 text-xs shadow-xl"
        >
          <DropdownMenuItem
            className="gap-2 rounded-lg px-2.5 py-2 text-xs"
            onClick={() => {
              const targetPos = activeBlockPosRef.current;
              applyMenuOpen(false);
              if (targetPos < 0) return;
              void copyTopLevelBlockToClipboard(editor, targetPos);
            }}
          >
            <Copy className="size-3.5 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {t("editor.blockMenu.copy")}
            </span>
          </DropdownMenuItem>

          <DropdownMenuItem
            className="gap-2 rounded-lg px-2.5 py-2 text-xs"
            onClick={() => {
              const targetPos = activeBlockPosRef.current;
              applyMenuOpen(false);
              if (targetPos < 0 || editor.isDestroyed) return;
              if (
                insertParagraphBelowAtCommand(editor.state, targetPos, (tr) =>
                  editor.view.dispatch(tr),
                )
              ) {
                focusEditorAfterMenuClose();
              }
            }}
          >
            <ArrowDownToLine className="size-3.5 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">
              {t("editor.blockMenu.insertBelow")}
            </span>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            variant="destructive"
            className="gap-2 rounded-lg px-2.5 py-2 text-xs"
            onClick={() => {
              const targetPos = activeBlockPosRef.current;
              applyMenuOpen(false);
              if (targetPos < 0 || editor.isDestroyed) return;
              if (
                deleteTopLevelBlockAtCommand(editor.state, targetPos, (tr) =>
                  editor.view.dispatch(tr),
                )
              ) {
                focusEditorAfterMenuClose();
              }
            }}
          >
            <Trash2 className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">
              {t("editor.blockMenu.delete")}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </DragHandle>
  );
}
