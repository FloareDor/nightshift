/** Language for greetings, from the Accept-Language header. */
export function preferredLanguage(acceptLanguage: string | null): string {
  if (!acceptLanguage) return "en";
  const first = acceptLanguage.split(",")[0]?.trim().toLowerCase() ?? "en";
  return first.split("-")[0] || "en";
}

const GREETINGS: Record<string, string> = { en: "Thanks for your order", de: "Danke für deine Bestellung", fr: "Merci pour votre commande" };

export function greeting(lang: string): string {
  return GREETINGS[lang] ?? GREETINGS.en;
}
