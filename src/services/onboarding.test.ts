import { describe, it, expect } from "vitest";
import { validateOnboardingPayload } from "./onboarding";
import type { OnboardingFormPayload } from "../db/agent-requests";

function basePayload(overrides: Partial<OnboardingFormPayload> = {}): OnboardingFormPayload {
  return {
    firstName: "Jane",
    lastName: "Doe",
    address1: "123 Main St",
    city: "Springfield",
    state: "IL",
    zip: "62701",
    country: "US",
    phone: "5551234567",
    saraplusId: "123456",
    ...overrides,
  };
}

describe("validateOnboardingPayload", () => {
  it("passes with a fully valid payload", () => {
    expect(validateOnboardingPayload(basePayload(), "jane@example.com")).toEqual([]);
  });

  it("rejects a missing SaraPlus ID", () => {
    const errors = validateOnboardingPayload(basePayload({ saraplusId: "" }), "jane@example.com");
    expect(errors).toContain("SaraPlus ID is required");
  });

  it("rejects a non-numeric SaraPlus ID", () => {
    const errors = validateOnboardingPayload(basePayload({ saraplusId: "abc123" }), "jane@example.com");
    expect(errors.some((e) => e.includes("should be a valid number"))).toBe(true);
  });

  it("rejects a SaraPlus ID shorter than 6 digits", () => {
    const errors = validateOnboardingPayload(basePayload({ saraplusId: "12345" }), "jane@example.com");
    expect(errors.some((e) => e.includes("6-12 digit"))).toBe(true);
  });

  it("rejects a SaraPlus ID longer than 12 digits", () => {
    const errors = validateOnboardingPayload(basePayload({ saraplusId: "1234567890123" }), "jane@example.com");
    expect(errors.some((e) => e.includes("6-12 digit"))).toBe(true);
  });

  it("accepts the boundary values 6 and 12 digits", () => {
    expect(validateOnboardingPayload(basePayload({ saraplusId: "123456" }), "jane@example.com")).toEqual([]);
    expect(validateOnboardingPayload(basePayload({ saraplusId: "123456789012" }), "jane@example.com")).toEqual([]);
  });

  it("rejects an invalid email", () => {
    const errors = validateOnboardingPayload(basePayload(), "not-an-email");
    expect(errors.some((e) => e.includes("valid one"))).toBe(true);
  });

  it("rejects a malformed zip when provided", () => {
    const errors = validateOnboardingPayload(basePayload({ zip: "123" }), "jane@example.com");
    expect(errors.some((e) => e.includes("5-digit"))).toBe(true);
  });

  it("does not require zip at all (optional field)", () => {
    const errors = validateOnboardingPayload(basePayload({ zip: "" }), "jane@example.com");
    expect(errors.some((e) => e.includes("zip") || e.includes("Zip"))).toBe(false);
  });

  it("accumulates multiple errors at once rather than short-circuiting", () => {
    const errors = validateOnboardingPayload(basePayload({ saraplusId: "12", zip: "1" }), "bad-email");
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});
