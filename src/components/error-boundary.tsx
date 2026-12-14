import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { i18n } from "@/i18n";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  title?: string | (() => string);
  description?: string | (() => string);
  actionLabel?: string | (() => string);
  onAction?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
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
