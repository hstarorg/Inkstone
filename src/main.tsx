import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyTypographyPreferences, loadPreferences } from "./lib/preferences";
import { initTheme } from "./lib/theme";
import "./index.css";

initTheme();
applyTypographyPreferences(loadPreferences());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
