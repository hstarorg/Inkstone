import { useEffect } from "react";
import type { LayoutController } from "@/features/workspace/layout-controller";

export function useSidebarResize(
  resizingSidebar: boolean,
  layout: LayoutController,
): void {
  useEffect(() => {
    if (!resizingSidebar) return;
    const handleMouseMove = (event: MouseEvent) => {
      layout.setSidebarWidth(event.clientX);
    };
    const handleMouseUp = () => {
      layout.setResizingSidebar(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [layout, resizingSidebar]);
}
