import { describe, expect, it } from "vitest";
import { buildErrorReport, diagnoseError } from "@/lib/error-diagnostics";

describe("diagnoseError", () => {
  it("detects an offline device", () => {
    expect(diagnoseError(new Error("Failed to fetch"), "es", false).code).toBe("HS-100");
  });

  it("detects a stale or incomplete deployment", () => {
    const error = new Error("Failed to fetch dynamically imported module: /assets/shopping.js");
    const diagnostic = diagnoseError(error, "es", true);

    expect(diagnostic.code).toBe("HS-101");
    expect(diagnostic.retryMode).toBe("reload");
  });

  it("detects Supabase permission errors", () => {
    const error = Object.assign(new Error("permission denied for table profiles"), {
      code: "42501",
      status: 401,
      details: null,
      hint: "Grant the required privileges to the current role",
    });

    expect(diagnoseError(error, "es", true).code).toBe("HS-103");
  });

  it("detects a missing or invalid Supabase configuration", () => {
    expect(
      diagnoseError(new Error("Missing Supabase environment variable(s): SUPABASE_URL"), "es", true)
        .code,
    ).toBe("HS-105");
  });

  it("detects a server error", () => {
    const error = Object.assign(new Error("Internal Server Error"), { status: 503 });

    expect(diagnoseError(error, "es", true).code).toBe("HS-106");
  });

  it("detects rate limiting", () => {
    const error = Object.assign(new Error("Too Many Requests"), { status: 429 });

    expect(diagnoseError(error, "es", true).code).toBe("HS-107");
  });

  it("detects a missing expected record", () => {
    const error = Object.assign(
      new Error("JSON object requested, multiple (or no) rows returned"),
      { code: "PGRST116" },
    );

    expect(diagnoseError(error, "es", true).code).toBe("HS-108");
  });

  it("falls back to the generic code", () => {
    expect(diagnoseError(new Error("something odd happened"), "es", true).code).toBe("HS-199");
  });

  it("does not throw with a circular error object", () => {
    const error: Record<string, unknown> = {};
    error.self = error;

    expect(() => diagnoseError(error, "es", true)).not.toThrow();
  });

  it("builds a copyable report with the code and app version", () => {
    const error = Object.assign(new Error("permission denied for table profiles"), {
      code: "42501",
      status: 401,
    });
    const diagnostic = diagnoseError(error, "es", true);
    const report = buildErrorReport(diagnostic, error, "es");

    expect(report).toContain("HS-103");
    expect(report).toContain("v1.07");
    expect(report).toContain("Supabase:");
    expect(report).toContain("42501");
  });

  it("redacts emails and tokens from the copyable report", () => {
    const error = new Error(
      "Failed for persona@example.com with token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz",
    );
    const report = buildErrorReport(diagnoseError(error, "es", true), error, "es");

    expect(report).not.toContain("persona@example.com");
    expect(report).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(report).toContain("[email]");
    expect(report).toContain("[token]");
  });
});
