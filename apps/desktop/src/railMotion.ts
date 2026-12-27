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

/** A second click advances from the queued destination, even mid-animation. */
export function railTarget(current: number, pending: number | undefined, direction: number, step: number, maximum: number, rtl: boolean): number {
  const sign = rtl ? -1 : 1;
  return sign * Math.min(Math.max(0, maximum), Math.max(0, sign * (pending ?? current) + direction * step));
}

export function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
