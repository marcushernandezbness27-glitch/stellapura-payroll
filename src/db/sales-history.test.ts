import { describe, it, expect } from "vitest";
import { classifySaleChange, type ExistingSaleSnapshot } from "./sales-history";
import type { SaleRecord } from "../integrations/crm-source";

function sale(overrides: Partial<SaleRecord> = {}): SaleRecord {
  return {
    externalSaleId: "sale-1",
    externalAgentId: "10001",
    amountCents: 5000,
    type: "sale",
    occurredAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("classifySaleChange", () => {
  it("classifies a record with no prior history as new", () => {
    expect(classifySaleChange(undefined, sale())).toEqual({ isNew: true, isChanged: false });
  });

  it("classifies an identical record as unchanged", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 5000, type: "sale", is_eligible: 1 };
    expect(classifySaleChange(existing, sale())).toEqual({ isNew: false, isChanged: false });
  });

  it("classifies a record with a different amount as changed", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 4000, type: "sale", is_eligible: 1 };
    expect(classifySaleChange(existing, sale({ amountCents: 5000 }))).toEqual({ isNew: false, isChanged: true });
  });

  it("classifies a record that flipped to cancellation as changed", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 5000, type: "sale", is_eligible: 1 };
    expect(classifySaleChange(existing, sale({ type: "cancellation" }))).toEqual({ isNew: false, isChanged: true });
  });

  it("classifies a record with both amount and type changed as changed (not double-counted)", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 4000, type: "sale", is_eligible: 1 };
    expect(classifySaleChange(existing, sale({ amountCents: 5000, type: "cancellation" }))).toEqual({ isNew: false, isChanged: true });
  });

  it("classifies a sale that flipped from ineligible (Pending) to eligible (Active) as changed", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 5000, type: "sale", is_eligible: 0 };
    expect(classifySaleChange(existing, sale({ eligible: true }))).toEqual({ isNew: false, isChanged: true });
  });

  it("treats an omitted eligible field as eligible:true for comparison purposes", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 5000, type: "sale", is_eligible: 1 };
    expect(classifySaleChange(existing, sale())).toEqual({ isNew: false, isChanged: false }); // no eligible field, defaults true, matches stored true
  });

  it("does not flag a change when eligibility stays ineligible across fetches", () => {
    const existing: ExistingSaleSnapshot = { amount_cents: 5000, type: "sale", is_eligible: 0 };
    expect(classifySaleChange(existing, sale({ eligible: false }))).toEqual({ isNew: false, isChanged: false });
  });
});
