/** Prefer a regional translation, then its language, then the supplied default. */
export function translate(
  messages: Readonly<Record<string, string>>,
  locale: string,
  fallback: string,
) {
  return messages[locale] ?? messages[locale.split("-")[0]] ?? fallback;
}
