import { createContext, useContext } from "react";
import type {
  LayoutController,
  LayoutState,
} from "@/features/workspace/layout-controller";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";
import type { WorkspaceState } from "@/features/workspace/workspace-types";
import { useStore } from "@/hooks/use-store";

export interface WorkspaceContextValue {
  workspace: WorkspaceController;
  layout: LayoutController;
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(
  null,
);

export function useWorkspaceController(): WorkspaceController {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error(
      "useWorkspaceController must be used within WorkspaceProvider",
    );
  }
  return ctx.workspace;
}

export function useLayoutController(): LayoutController {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error(
      "useLayoutController must be used within WorkspaceProvider",
    );
  }
  return ctx.layout;
}

export function useWorkspaceSelector<U>(
  selector: (state: WorkspaceState) => U,
  isEqual?: (a: U, b: U) => boolean,
): U {
  const controller = useWorkspaceController();
  return useStore(controller, selector, isEqual);
}

export function useLayoutSelector<U>(
  selector: (state: LayoutState) => U,
  isEqual?: (a: U, b: U) => boolean,
): U {
  const controller = useLayoutController();
  return useStore(controller, selector, isEqual);
}
