import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";

export function ImageLightboxDialog({
  open,
  src,
  alt,
  caption,
  monoCaption = false,
  onClose,
}: {
  open: boolean;
  src: string;
  alt: string;
  caption?: string;
  monoCaption?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-label={alt || t("editor.image.preview")}
        className="print-hide inset-0 top-0 left-0 h-full max-h-none w-full max-w-none translate-x-0 translate-y-0 gap-0 rounded-none border-0 bg-black/80 p-0 shadow-none ring-0 backdrop-blur-xs sm:max-w-none"
      >
        <div
          data-testid="editor-image-lightbox"
          className="relative flex size-full flex-col items-center justify-center p-8"
          onClick={onClose}
        >
          <DialogClose
            onClick={(event) => event.stopPropagation()}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("editor.closeImagePreview")}
                className="absolute top-4 right-4 size-9 rounded-full bg-white/10 text-white hover:bg-white/20 hover:text-white"
              />
            }
          >
            <X className="size-5" />
          </DialogClose>

          {src && (
            <img
              src={src}
              alt={alt}
              className="max-h-[calc(100%-3rem)] min-h-0 max-w-full rounded-lg object-contain shadow-2xl"
              onClick={(event) => event.stopPropagation()}
            />
          )}

          {caption && (
            <p
              className={
                monoCaption
                  ? "mt-3 max-w-full shrink-0 truncate rounded-full bg-black/50 px-3 py-1 font-mono text-xs text-white/85"
                  : "mt-3 max-w-2xl shrink-0 text-center text-xs text-white/80"
              }
              onClick={(event) => event.stopPropagation()}
            >
              {caption}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
