import React from "react";
import ReactDOM from "react-dom/client";
import "./i18n";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { i18n } from "./i18n";
import { applyTypographyPreferences, loadPreferences } from "./lib/preferences";
import { initTheme } from "./lib/theme";
import "./index.css";

initTheme();
applyTypographyPreferences(loadPreferences());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary
      title={() => i18n.t("errorBoundary.appTitle")}
      description={() => i18n.t("errorBoundary.appDescription")}
      actionLabel={() => i18n.t("errorBoundary.reloadWindow")}
      onAction={() => window.location.reload()}
    >
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
