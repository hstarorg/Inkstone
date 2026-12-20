import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useStore } from "@/hooks/use-store";
import { ExternalStore } from "@/lib/store";

export interface ConfirmDialogOptions {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "default" | "destructive";
}

export interface ActiveConfirmRequest extends ConfirmDialogOptions {
  id: number;
}

interface QueuedConfirmEntry {
  request: ActiveConfirmRequest;
  resolve: (approved: boolean) => void;
}

interface ConfirmDialogState {
  active: ActiveConfirmRequest | null;
}

export class ConfirmDialogController extends ExternalStore<ConfirmDialogState> {
  #nextId = 1;
  #current: QueuedConfirmEntry | null = null;
  readonly #queue: QueuedConfirmEntry[] = [];

  constructor() {
    super({ active: null });
  }

  confirm = (options: ConfirmDialogOptions): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      const entry: QueuedConfirmEntry = {
        request: {
          ...options,
          id: this.#nextId++,
        },
        resolve,
      };
      if (!this.#current) {
        this.#current = entry;
        this.setState({ active: entry.request });
      } else {
        this.#queue.push(entry);
      }
    });

  accept = (): void => {
    this.#settleCurrent(true);
  };

  cancel = (): void => {
    this.#settleCurrent(false);
  };

  dispose = (): void => {
    if (this.#current) {
      const prev = this.#current;
      this.#current = null;
      prev.resolve(false);
    }
    while (this.#queue.length > 0) {
      this.#queue.shift()?.resolve(false);
    }
    this.setState({ active: null });
    this.clearListeners();
  };

  #settleCurrent(approved: boolean): void {
    const finished = this.#current;
    if (!finished) return;
    const next = this.#queue.shift() ?? null;
    this.#current = next;
    this.setState({ active: next?.request ?? null });
    finished.resolve(approved);
  }
}

export type ConfirmFn = (options: ConfirmDialogOptions) => Promise<boolean>;

const ConfirmDialogContext = createContext<ConfirmFn | null>(null);

export function useConfirmDialog(): ConfirmFn {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error(
      "useConfirmDialog must be used within ConfirmDialogProvider",
    );
  }
  return ctx;
}

export function ConfirmAlertDialogView({
  request,
  onAccept,
  onCancel,
}: {
  request: ActiveConfirmRequest;
  onAccept: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const variant = request.variant ?? "destructive";

  return (
    <AlertDialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCancel();
        }
      }}
    >
      <AlertDialogContent
        key={request.id}
        initialFocus={cancelButtonRef}
        className="print-hide max-w-md gap-0 overflow-hidden rounded-xl border p-0 shadow-2xl data-[size=default]:max-w-md data-[size=default]:sm:max-w-md"
      >
        <div className="px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <AlertTriangle className="size-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <AlertDialogTitle className="text-sm font-semibold text-foreground">
                {request.title}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-xs leading-relaxed break-words text-muted-foreground">
                {request.description}
              </AlertDialogDescription>
            </div>
          </div>
        </div>

        <AlertDialogFooter className="mx-0 mb-0 flex-row items-center justify-end gap-2 border-t bg-muted/20 px-5 py-3">
          <AlertDialogCancel ref={cancelButtonRef} size="sm">
            {request.cancelLabel ?? t("common.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant={variant}
            size="sm"
            onClick={onAccept}
          >
            {request.confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConfirmDialogProvider({
  controller,
  children,
}: {
  controller: ConfirmDialogController;
  children: ReactNode;
}) {
  const active = useStore(controller, (state) => state.active);

  useEffect(() => {
    return () => {
      controller.dispose();
    };
  }, [controller]);

  return (
    <ConfirmDialogContext.Provider value={controller.confirm}>
      {children}
      {active && (
        <ConfirmAlertDialogView
          request={active}
          onAccept={controller.accept}
          onCancel={controller.cancel}
        />
      )}
    </ConfirmDialogContext.Provider>
  );
}
