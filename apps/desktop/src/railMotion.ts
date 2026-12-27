export type RailEdges = { start: boolean; end: boolean };

/** Modern WebKit/Chromium use negative scrollLeft in RTL. */
export function railEdges(scrollLeft: number, clientWidth: number, scrollWidth: number): RailEdges {
  const maximum = Math.max(0, scrollWidth - clientWidth);
  const offset = Math.min(maximum, Math.abs(scrollLeft));
  return { start: offset <= 2, end: offset >= maximum - 2 };
}

export function railStep(card: number, gap: number, viewport: number): number {
  const stride = Math.max(1, card + gap);
  return Math.max(stride, Math.max(1, Math.floor(viewport / stride)) * stride);
}

export function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
