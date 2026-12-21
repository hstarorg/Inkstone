import {
  Component,
  Suspense,
  useEffect,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { i18n } from "@/i18n";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  variant?: "inline" | "overlay";
  title?: string | (() => string);
  description?: string | (() => string);
  actionLabel?: string | (() => string);
  onAction?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export function OverlayErrorFallback({
  title,
  description,
  closeLabel,
  tryAgainLabel,
  onRetry,
  onClose,
}: {
  title: string;
  description: string;
  closeLabel: string;
  tryAgainLabel: string;
  onRetry: () => void;
  onClose?: () => void;
}) {
  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [onClose]);

  return (
    <div
      data-testid="overlay-error-fallback"
      role="alertdialog"
      aria-modal="true"
      aria-label={title}
      className="print-hide fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className="px-5 pt-5 pb-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
              <AlertTriangle className="size-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-semibold text-foreground">{title}</p>
              <p className="text-xs leading-relaxed break-words text-muted-foreground">
                {description}
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center justify-end gap-2 border-t bg-muted/20 px-5 py-3">
          {onClose && (
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              {closeLabel}
            </Button>
          )}
          <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
            <RotateCcw className="size-3.5" />
            {tryAgainLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Render error caught by ErrorBoundary:", error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    const {
      variant = "inline",
      title = () => i18n.t("errorBoundary.defaultTitle"),
      description = () => i18n.t("errorBoundary.defaultDescription"),
      actionLabel,
      onAction,
    } = this.props;
    const resolvedTitle = typeof title === "function" ? title() : title;
    const resolvedDescription =
      typeof description === "function" ? description() : description;
    const resolvedActionLabel =
      typeof actionLabel === "function" ? actionLabel() : actionLabel;

    if (variant === "overlay") {
      return (
        <OverlayErrorFallback
          title={resolvedTitle}
          description={resolvedDescription}
          closeLabel={resolvedActionLabel ?? i18n.t("common.close")}
          tryAgainLabel={i18n.t("common.tryAgain")}
          onRetry={() => this.setState({ error: null })}
          onClose={
            onAction
              ? () => {
                  this.setState({ error: null });
                  onAction();
                }
              : undefined
          }
        />
      );
    }

    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-8 text-center">
        <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
          <AlertTriangle className="size-4" />
        </div>
        <div className="max-w-sm space-y-1">
          <p className="text-sm font-medium text-foreground">{resolvedTitle}</p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {resolvedDescription}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => this.setState({ error: null })}
          >
            <RotateCcw className="size-3.5" />
            {i18n.t("common.tryAgain")}
          </Button>
          {resolvedActionLabel && onAction && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                this.setState({ error: null });
                onAction();
              }}
            >
              {resolvedActionLabel}
            </Button>
          )}
        </div>
      </div>
    );
  }
}

export function LazyOverlayBoundary({
  children,
  onClose,
  resetKey,
  fallback = null,
}: {
  children: ReactNode;
  onClose: () => void;
  resetKey?: string;
  fallback?: ReactNode;
}) {
  return (
    <ErrorBoundary
      variant="overlay"
      resetKey={resetKey}
      actionLabel={() => i18n.t("common.close")}
      onAction={onClose}
    >
      <Suspense fallback={fallback}>{children}</Suspense>
    </ErrorBoundary>
  );
}
