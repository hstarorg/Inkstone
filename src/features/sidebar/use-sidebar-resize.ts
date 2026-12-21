import { useEffect } from "react";
import type { LayoutController } from "@/features/workspace/layout-controller";

export function useSidebarResize(
  resizingSidebar: boolean,
  layout: LayoutController,
): void {
  useEffect(() => {
    if (!resizingSidebar) return;
    const handleMouseUp = () => {
      layout.setResizingSidebar(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    const handleMouseMove = (event: MouseEvent) => {
      if ((event.buttons & 1) !== 1) {
        handleMouseUp();
        return;
      }
      layout.setSidebarWidth(event.clientX);
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("blur", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("blur", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [layout, resizingSidebar]);
}
