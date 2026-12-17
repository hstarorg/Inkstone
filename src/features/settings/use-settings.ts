import { createContext, useContext } from "react";
import type {
  SettingsController,
  SettingsState,
} from "@/features/settings/settings-controller";
import { useStore } from "@/hooks/use-store";

export interface SettingsContextValue {
  controller: SettingsController;
  installUpdate: () => void;
}

export const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettingsController(): SettingsController {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error(
      "useSettingsController must be used within SettingsProvider",
    );
  }
  return ctx.controller;
}

export function useSettingsInstallUpdate(): () => void {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error(
      "useSettingsInstallUpdate must be used within SettingsProvider",
    );
  }
  return ctx.installUpdate;
}

export function useSettingsSelector<U>(
  selector: (state: SettingsState) => U,
): U {
  const controller = useSettingsController();
  return useStore(controller, selector);
}
