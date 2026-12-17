import { useEffect, type ReactNode } from "react";
import type { LayoutController } from "@/features/workspace/layout-controller";
import { WorkspaceContext } from "@/features/workspace/use-workspace";
import type { WorkspaceController } from "@/features/workspace/workspace-controller";

export function WorkspaceProvider({
  workspace,
  layout,
  children,
}: {
  workspace: WorkspaceController;
  layout: LayoutController;
  children: ReactNode;
}) {
  useEffect(() => {
    return workspace.start();
  }, [workspace]);

  return (
    <WorkspaceContext.Provider value={{ workspace, layout }}>
      {children}
    </WorkspaceContext.Provider>
  );
}
