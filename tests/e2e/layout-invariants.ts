import { browser, expect } from "@wdio/globals";

export interface BoxInvariantOptions {
  label: string;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  expectedFontSizePx?: number;
  withinViewport?: boolean;
}

export interface HorizontalRowInvariantOptions {
  label: string;
  exactCount?: number;
  minItems?: number;
  minContainerHeight?: number;
  maxContainerHeight?: number;
  minItemWidth?: number;
  minItemHeight?: number;
  maxItemHeight?: number;
  maxCenterYDeltaPx?: number;
}

export interface VerticalStackInvariantOptions {
  label: string;
  exactCount?: number;
  minItems?: number;
  minItemWidth?: number;
  minItemHeight?: number;
  maxItemHeight?: number;
  maxLeftDeltaPx?: number;
}

export interface VerticalSeparatorInvariantOptions {
  label: string;
  expectedCount: number;
  minHeight: number;
  maxHeight: number;
}

export interface SwitchGeometryInvariantOptions {
  label: string;
  minCount: number;
}

export async function assertControlBoxAndStyle(
  selector: string,
  options: BoxInvariantOptions,
): Promise<void> {
  const probe = await browser.execute((sel: string) => {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(sel));
    const el =
      candidates.find(
        (node) =>
          !node.closest("[hidden]") &&
          window.getComputedStyle(node).display !== "none" &&
          window.getComputedStyle(node).visibility !== "hidden",
      ) ?? null;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      fontSizePx: Number.parseFloat(style.fontSize),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    };
  }, selector);

  if (!probe) {
    throw new Error(
      `[${options.label}] visible element not found: ${selector}`,
    );
  }

  if (options.withinViewport !== false) {
    expect(probe.left).toBeGreaterThanOrEqual(-1);
    expect(probe.top).toBeGreaterThanOrEqual(-1);
    expect(probe.right).toBeLessThanOrEqual(probe.viewportWidth + 1);
    expect(probe.bottom).toBeLessThanOrEqual(probe.viewportHeight + 1);
  }
  if (options.minWidth !== undefined) {
    expect(probe.width).toBeGreaterThanOrEqual(options.minWidth);
  }
  if (options.maxWidth !== undefined) {
    expect(probe.width).toBeLessThanOrEqual(options.maxWidth);
  }
  if (options.minHeight !== undefined) {
    expect(probe.height).toBeGreaterThanOrEqual(options.minHeight);
  }
  if (options.maxHeight !== undefined) {
    expect(probe.height).toBeLessThanOrEqual(options.maxHeight);
  }
  if (options.expectedFontSizePx !== undefined) {
    expect(Math.round(probe.fontSizePx)).toBe(options.expectedFontSizePx);
  }
}

export async function assertHorizontalRowLayout(
  containerSelector: string,
  itemSelector: string,
  options: HorizontalRowInvariantOptions,
): Promise<void> {
  const probe = await browser.execute(
    (cSel: string, iSel: string) => {
      const containers = Array.from(
        document.querySelectorAll<HTMLElement>(cSel),
      );
      const container =
        containers.find(
          (node) =>
            !node.closest("[hidden]") &&
            window.getComputedStyle(node).display !== "none" &&
            window.getComputedStyle(node).visibility !== "hidden",
        ) ?? null;
      if (!container) return null;
      const cRect = container.getBoundingClientRect();
      const items = Array.from(container.querySelectorAll<HTMLElement>(iSel))
        .filter(
          (node) =>
            !node.closest("[hidden]") &&
            window.getComputedStyle(node).display !== "none" &&
            window.getComputedStyle(node).visibility !== "hidden",
        )
        .map((node) => {
          const r = node.getBoundingClientRect();
          return {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            centerY: r.top + r.height / 2,
          };
        });
      return {
        container: {
          left: cRect.left,
          top: cRect.top,
          right: cRect.right,
          bottom: cRect.bottom,
          width: cRect.width,
          height: cRect.height,
        },
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        items,
      };
    },
    containerSelector,
    itemSelector,
  );

  if (!probe) {
    throw new Error(
      `[${options.label}] visible container not found: ${containerSelector}`,
    );
  }

  expect(probe.container.left).toBeGreaterThanOrEqual(-1);
  expect(probe.container.top).toBeGreaterThanOrEqual(-1);
  expect(probe.container.right).toBeLessThanOrEqual(probe.viewportWidth + 1);
  expect(probe.container.bottom).toBeLessThanOrEqual(probe.viewportHeight + 1);

  if (options.minContainerHeight !== undefined) {
    expect(probe.container.height).toBeGreaterThanOrEqual(
      options.minContainerHeight,
    );
  }
  if (options.maxContainerHeight !== undefined) {
    expect(probe.container.height).toBeLessThanOrEqual(
      options.maxContainerHeight,
    );
  }
  if (options.exactCount !== undefined) {
    expect(probe.items).toHaveLength(options.exactCount);
  } else {
    expect(probe.items.length).toBeGreaterThanOrEqual(options.minItems ?? 2);
  }

  const maxCenterYDelta = options.maxCenterYDeltaPx ?? 3;
  const minItemWidth = options.minItemWidth ?? 16;
  const minItemHeight = options.minItemHeight ?? 16;

  for (let i = 0; i < probe.items.length; i += 1) {
    const item = probe.items[i];
    expect(item.width).toBeGreaterThanOrEqual(minItemWidth);
    expect(item.height).toBeGreaterThanOrEqual(minItemHeight);
    if (options.maxItemHeight !== undefined) {
      expect(item.height).toBeLessThanOrEqual(options.maxItemHeight);
    }
    expect(item.left).toBeGreaterThanOrEqual(probe.container.left - 1.5);
    expect(item.right).toBeLessThanOrEqual(probe.container.right + 1.5);
    expect(Math.abs(item.centerY - probe.items[0].centerY)).toBeLessThanOrEqual(
      maxCenterYDelta,
    );
    if (i > 0) {
      expect(item.left).toBeGreaterThanOrEqual(probe.items[i - 1].right - 1.5);
    }
  }
}

export async function assertVerticalStackLayout(
  containerSelector: string,
  itemSelector: string,
  options: VerticalStackInvariantOptions,
): Promise<void> {
  const probe = await browser.execute(
    (cSel: string, iSel: string) => {
      const containers = Array.from(
        document.querySelectorAll<HTMLElement>(cSel),
      );
      const container =
        containers.find(
          (node) =>
            !node.closest("[hidden]") &&
            window.getComputedStyle(node).display !== "none" &&
            window.getComputedStyle(node).visibility !== "hidden",
        ) ?? null;
      if (!container) return null;
      const cRect = container.getBoundingClientRect();
      const items = Array.from(container.querySelectorAll<HTMLElement>(iSel))
        .filter(
          (node) =>
            !node.closest("[hidden]") &&
            window.getComputedStyle(node).display !== "none" &&
            window.getComputedStyle(node).visibility !== "hidden",
        )
        .map((node) => {
          const r = node.getBoundingClientRect();
          return {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        });
      return {
        container: {
          left: cRect.left,
          top: cRect.top,
          right: cRect.right,
          bottom: cRect.bottom,
          width: cRect.width,
          height: cRect.height,
        },
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        items,
      };
    },
    containerSelector,
    itemSelector,
  );

  if (!probe) {
    throw new Error(
      `[${options.label}] visible container not found: ${containerSelector}`,
    );
  }

  expect(probe.container.left).toBeGreaterThanOrEqual(-1);
  expect(probe.container.top).toBeGreaterThanOrEqual(-1);
  expect(probe.container.right).toBeLessThanOrEqual(probe.viewportWidth + 1);
  expect(probe.container.bottom).toBeLessThanOrEqual(probe.viewportHeight + 1);

  if (options.exactCount !== undefined) {
    expect(probe.items).toHaveLength(options.exactCount);
  } else {
    expect(probe.items.length).toBeGreaterThanOrEqual(options.minItems ?? 2);
  }

  const maxLeftDelta = options.maxLeftDeltaPx ?? 2;
  const minItemWidth = options.minItemWidth ?? 80;
  const minItemHeight = options.minItemHeight ?? 22;

  for (let i = 0; i < probe.items.length; i += 1) {
    const item = probe.items[i];
    expect(item.width).toBeGreaterThanOrEqual(minItemWidth);
    expect(item.height).toBeGreaterThanOrEqual(minItemHeight);
    if (options.maxItemHeight !== undefined) {
      expect(item.height).toBeLessThanOrEqual(options.maxItemHeight);
    }
    expect(item.left).toBeGreaterThanOrEqual(probe.container.left - 1.5);
    expect(item.right).toBeLessThanOrEqual(probe.container.right + 1.5);
    expect(Math.abs(item.left - probe.items[0].left)).toBeLessThanOrEqual(
      maxLeftDelta,
    );
    if (i > 0) {
      expect(item.top).toBeGreaterThanOrEqual(probe.items[i - 1].bottom - 1.5);
    }
  }
}

export async function assertVerticalSeparators(
  containerSelector: string,
  options: VerticalSeparatorInvariantOptions,
): Promise<void> {
  const probe = await browser.execute((cSel: string) => {
    const containers = Array.from(document.querySelectorAll<HTMLElement>(cSel));
    const container =
      containers.find(
        (node) =>
          !node.closest("[hidden]") &&
          window.getComputedStyle(node).display !== "none" &&
          window.getComputedStyle(node).visibility !== "hidden",
      ) ?? null;
    if (!container) return null;
    const cRect = container.getBoundingClientRect();
    const seps = Array.from(
      container.querySelectorAll<HTMLElement>(
        '[data-slot="separator"][data-orientation="vertical"]',
      ),
    )
      .filter(
        (node) =>
          !node.closest("[hidden]") &&
          window.getComputedStyle(node).display !== "none" &&
          window.getComputedStyle(node).visibility !== "hidden",
      )
      .map((node) => {
        const r = node.getBoundingClientRect();
        return {
          width: r.width,
          height: r.height,
          centerY: r.top + r.height / 2,
        };
      });
    return {
      containerCenterY: cRect.top + cRect.height / 2,
      seps,
    };
  }, containerSelector);

  if (!probe) {
    throw new Error(
      `[${options.label}] visible container not found: ${containerSelector}`,
    );
  }

  expect(probe.seps).toHaveLength(options.expectedCount);
  for (const sep of probe.seps) {
    expect(sep.width).toBeGreaterThanOrEqual(0.5);
    expect(sep.width).toBeLessThanOrEqual(2.5);
    expect(sep.height).toBeGreaterThanOrEqual(options.minHeight);
    expect(sep.height).toBeLessThanOrEqual(options.maxHeight);
    expect(Math.abs(sep.centerY - probe.containerCenterY)).toBeLessThanOrEqual(
      3,
    );
  }
}

export async function assertSwitchesGeometry(
  containerSelector: string,
  options: SwitchGeometryInvariantOptions,
): Promise<void> {
  const readSwitches = () =>
    browser.execute((cSel: string) => {
      const container = document.querySelector<HTMLElement>(cSel);
      if (!container) return null;
      return Array.from(
        container.querySelectorAll<HTMLElement>('[data-slot="switch"]'),
      )
        .filter(
          (node) =>
            !node.closest("[hidden]") &&
            window.getComputedStyle(node).display !== "none" &&
            window.getComputedStyle(node).visibility !== "hidden",
        )
        .map((sw) => {
          const swRect = sw.getBoundingClientRect();
          const thumb = sw.querySelector<HTMLElement>(
            '[data-slot="switch-thumb"]',
          );
          let thumbRect: DOMRect | undefined;
          if (thumb) {
            const prevTransition = thumb.style.transition;
            thumb.style.transition = "none";
            thumbRect = thumb.getBoundingClientRect();
            thumb.style.transition = prevTransition;
          }
          return {
            checked: sw.getAttribute("aria-checked") === "true",
            width: swRect.width,
            height: swRect.height,
            centerX: swRect.left + swRect.width / 2,
            thumbWidth: thumbRect?.width ?? 0,
            thumbHeight: thumbRect?.height ?? 0,
            thumbCenterX: thumbRect ? thumbRect.left + thumbRect.width / 2 : 0,
          };
        });
    }, containerSelector);

  await browser.waitUntil(
    async () => {
      const current = await readSwitches();
      if (!current || current.length < options.minCount) return false;
      return current.every((sw) =>
        sw.checked
          ? sw.thumbCenterX > sw.centerX
          : sw.thumbCenterX < sw.centerX,
      );
    },
    {
      timeout: 1500,
      interval: 40,
      timeoutMsg: `[${options.label}] expected >= ${options.minCount} settled switches in ${containerSelector}`,
    },
  );

  const switches = await readSwitches();
  if (!switches) {
    throw new Error(
      `[${options.label}] switch container not found: ${containerSelector}`,
    );
  }

  expect(switches.length).toBeGreaterThanOrEqual(options.minCount);
  for (const sw of switches) {
    expect(sw.width).toBeGreaterThanOrEqual(22);
    expect(sw.width).toBeLessThanOrEqual(40);
    expect(sw.height).toBeGreaterThanOrEqual(13);
    expect(sw.height).toBeLessThanOrEqual(24);
    expect(sw.thumbWidth).toBeGreaterThanOrEqual(10);
    expect(Math.abs(sw.thumbWidth - sw.thumbHeight)).toBeLessThanOrEqual(1.5);
    if (sw.checked) {
      expect(sw.thumbCenterX).toBeGreaterThan(sw.centerX);
    } else {
      expect(sw.thumbCenterX).toBeLessThan(sw.centerX);
    }
  }
}
