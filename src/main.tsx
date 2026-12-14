import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { applyTypographyPreferences, loadPreferences } from "./lib/preferences";
import { initTheme } from "./lib/theme";
import "./index.css";

initTheme();
applyTypographyPreferences(loadPreferences());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary
      title="Inkstone encountered an error"
      description="An unexpected error prevented the workspace from rendering."
      actionLabel="Reload window"
      onAction={() => window.location.reload()}
    >
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
