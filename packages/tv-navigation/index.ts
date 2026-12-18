const codes: Record<number, string> = {
  37: "ArrowLeft",
  38: "ArrowUp",
  39: "ArrowRight",
  40: "ArrowDown",
  13: "Enter",
  8: "Back",
  27: "Back",
  461: "Back",
  10009: "Back",
};
export function action(key: string, code: number) {
  if (["Escape", "Backspace", "BrowserBack", "GoBack"].indexOf(key) >= 0)
    return "Back";
  return codes[code] || key;
}
/** Single row of controls. Up/down also move one position for narrow screens. */
export function move(index: number, key: string, count: number) {
  const delta =
    key === "ArrowLeft" || key === "ArrowUp"
      ? -1
      : key === "ArrowRight" || key === "ArrowDown"
        ? 1
        : 0;
  return Math.max(0, Math.min(count - 1, index + delta));
}
export function gridMove(
  index: number,
  key: string,
  columns: number,
  total: number,
) {
  if (total <= 0 || columns <= 0) return 0;
  const current = Math.max(0, Math.min(total - 1, index));
  if (key === "ArrowLeft") return Math.max(0, current - 1);
  if (key === "ArrowRight") return Math.min(total - 1, current + 1);
  if (key === "ArrowUp") return Math.max(0, current - columns);
  if (key === "ArrowDown") return Math.min(total - 1, current + columns);
  return current;
}
/** Restore a remembered focus identifier when it still exists, else a safe fallback. */
export function restoreFocus(
  remembered: string | undefined,
  available: string[],
  fallback: string,
) {
  if (remembered && available.includes(remembered)) return remembered;
  if (available.includes(fallback)) return fallback;
  return available[0] ?? "";
}
export function tvSpacing(viewportWidth: number) {
  if (viewportWidth >= 1920) return 32;
  if (viewportWidth >= 1280) return 24;
  return 16;
}
