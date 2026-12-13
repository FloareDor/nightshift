import { describe, expect, it, vi } from "vitest";
import { fingerprint, normalizeMessage, parseFrames } from "../src/fingerprint.js";
import { nightshift } from "../src/next.js";
import { redact, redactPath } from "../src/redact.js";
import type { ErrorEvent } from "../src/types.js";

const stackA = `TypeError: Cannot read properties of undefined (reading 'toFixed')
    at formatPrice (/var/task/.next/server/chunks/412-3f9a2c1b.js:1:2345)
    at CheckoutPage (/var/task/.next/server/app/checkout/page-9c1d2e3f.js:1:999)
    at renderWithHooks (/var/task/node_modules/react-dom/cjs/react-dom-server.js:1:1)`;

const stackB = stackA.replace(/:1:2345/, ":1:2400").replace("412-3f9a2c1b", "412-aa11bb22");

describe("fingerprint", () => {
  it("groups the same bug across deploys and different ids", () => {
    const a = fingerprint("TypeError", "Cannot read 'toFixed' of order 123", stackA, "/checkout");
    const b = fingerprint("TypeError", "Cannot read 'toFixed' of order 98765", stackB, "/checkout");
    expect(a).toBe(b);
  });

  it("separates different bugs", () => {
    const a = fingerprint("TypeError", "x is undefined", stackA, "/checkout");
    const b = fingerprint("TypeError", "x is undefined", stackA, "/cart");
    expect(a).not.toBe(b);
  });

  it("ignores node_modules frames and line numbers", () => {
    const frames = parseFrames(stackA);
    expect(frames.map((f) => f.fn)).toEqual(["formatPrice", "CheckoutPage"]);
    expect(frames[0].file).toBe(".next/server/chunks/412.js");
  });

  it("normalizes messages", () => {
    expect(normalizeMessage(`User 42 not found at "https://x.com/a?b=1" id 3f9a2c1bdeadbeef`)).toBe(
      "User <n> not found at <str> id <hex>",
    );
  });
});

describe("redact", () => {
  it("removes secrets and personal data", () => {
    const s = redact(
      "failed for ravi@example.com with sk_live_abcdefgh12345678 card 4242 4242 4242 4242 Bearer abc.def.ghi123",
    );
    expect(s).not.toContain("ravi@example.com");
    expect(s).not.toContain("sk_live_");
    expect(s).not.toContain("4242 4242");
    expect(s).toContain("<email>");
    expect(s).toContain("<card>");
    expect(s).toContain("Bearer <token>");
  });

  it("keeps normal numbers", () => {
    expect(redact("order 1234567 failed")).toBe("order 1234567 failed");
  });

  it("redacts sensitive query params", () => {
    expect(redactPath("/reset?token=abc123&page=2")).toBe("/reset?token=<redacted>&page=2");
  });
});

describe("onRequestError hook", () => {
  function setup() {
    const sent: ErrorEvent[] = [];
    const hook = nightshift({ repo: "o/r", token: "t", send: async (e) => void sent.push(e) });
    return { sent, hook };
  }
  const req = { path: "/checkout?email=a@b.co", method: "POST", headers: {} };
  const ctx = { routePath: "/checkout", routeType: "render", routerKind: "App Router" };

  it("sends one dispatch per error group", async () => {
    const { sent, hook } = setup();
    for (let i = 0; i < 50; i++) {
      const err = new TypeError(`Cannot read 'toFixed' of order ${i}`);
      err.stack = stackA;
      await hook(err, req, ctx);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe("/checkout?email=<redacted>");
  });

  it("ignores redirects and not-found", async () => {
    const { sent, hook } = setup();
    const err = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" });
    await hook(err, req, ctx);
    expect(sent).toHaveLength(0);
  });

  it("never throws even if sending fails", async () => {
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    const hook = nightshift({
      repo: "o/r",
      token: "t",
      send: async () => {
        throw new Error("network down");
      },
    });
    await expect(hook(new Error("boom"), req, ctx)).resolves.toBeUndefined();
  });

  it("warns once when it can't send, instead of failing silently", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const saved = process.env.NIGHTSHIFT_GITHUB_TOKEN;
    delete process.env.NIGHTSHIFT_GITHUB_TOKEN;
    try {
      const noToken = nightshift({ repo: "o/r" });
      await noToken(new Error("a"), req, ctx);
      await noToken(new Error("b"), req, ctx);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain("NIGHTSHIFT_GITHUB_TOKEN is not set");

      const refused = nightshift({
        repo: "o/r",
        token: "t",
        send: async () => {
          throw new Error("GitHub answered 401 for o/r.");
        },
      });
      await refused(new Error("c"), req, ctx);
      await refused(new Error("d"), req, ctx);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(String(warn.mock.calls[1][0])).toContain("401");
    } finally {
      if (saved !== undefined) process.env.NIGHTSHIFT_GITHUB_TOKEN = saved;
      warn.mockRestore();
    }
  });
});
