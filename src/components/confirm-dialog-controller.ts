import { createContext, useContext } from "react";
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

export const ConfirmDialogContext = createContext<ConfirmFn | null>(null);

export function useConfirmDialog(): ConfirmFn {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error(
      "useConfirmDialog must be used within ConfirmDialogProvider",
    );
  }
  return ctx;
}
