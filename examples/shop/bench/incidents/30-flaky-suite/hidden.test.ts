import { expect, it } from "vitest";
import { preferredLanguage } from "../lib/locale";
it("handles tags with and without a region", () => {
  expect(preferredLanguage("de")).toBe("de");
  expect(preferredLanguage("en-GB,en;q=0.9")).toBe("en-gb");
  expect(preferredLanguage("fr-CA")).toBe("fr");
  expect(preferredLanguage(null)).toBe("en");
});
