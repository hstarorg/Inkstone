export function StatusToast({ message }: { message: string | null }) {
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="print-hide pointer-events-none fixed bottom-4 left-1/2 z-[65] -translate-x-1/2 rounded-lg border bg-popover/95 px-3.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-xs"
    >
      {message}
    </div>
  );
}
