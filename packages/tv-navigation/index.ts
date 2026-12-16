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
