import { describe, it, expect } from "vitest";
import { __test } from "./saraplus-client";

const { deriveExternalAgentId, fiberTierItem, isCancelled, parseSaraPlusDate, extractServiceSales } = __test;

describe("deriveExternalAgentId", () => {
  it("extracts a trailing numeric suffix from userLastName as the MP agent id", () => {
    expect(deriveExternalAgentId({ userID: "503921", userLastName: "Hernandez 503916" })).toBe("503916");
  });

  it("falls back to userID when there's no numeric suffix", () => {
    expect(deriveExternalAgentId({ userID: "608827", userLastName: "Fessenden" })).toBe("608827");
  });

  it("falls back to 'unknown' when neither is present", () => {
    expect(deriveExternalAgentId({})).toBe("unknown");
  });
});

describe("fiberTierItem", () => {
  it("buckets known SaraPlus speed values into the legacy tier names", () => {
    expect(fiberTierItem(5000)).toBe("5 Gig");
    expect(fiberTierItem(1000)).toBe("1 Gig");
    expect(fiberTierItem(500)).toBe("500Mbps");
    expect(fiberTierItem(300)).toBe("300Mbps");
    expect(fiberTierItem(50)).toBe("Other");
  });
});

describe("isCancelled", () => {
  it("treats a non-empty cancelDate as cancelled", () => {
    expect(isCancelled({ cancelDate: "4/1/2026", currentStatus: "Active" })).toBe(true);
  });

  it("treats an empty cancelDate with an active status as not cancelled", () => {
    expect(isCancelled({ cancelDate: "", currentStatus: "Active" })).toBe(false);
  });

  it("treats a status containing 'cancel' as cancelled even with no cancelDate", () => {
    expect(isCancelled({ cancelDate: "", currentStatus: "Cancelled" })).toBe(true);
  });
});

describe("parseSaraPlusDate", () => {
  it("converts M/D/YYYY to ISO-style YYYY-MM-DD", () => {
    expect(parseSaraPlusDate("3/30/2026")).toBe("2026-03-30");
  });

  it("pads single-digit month/day", () => {
    expect(parseSaraPlusDate("4/7/2026")).toBe("2026-04-07");
  });
});

describe("extractServiceSales", () => {
  const orderInfo = { orderNumber: "SPM000001", orderDate: "3/30/2026" };

  it("extracts one sale per service block present in the order", () => {
    const orderBlock = `
      <InternetInfo orderNumber="99-111" speed="1000" currentStatus="Active" cancelDate="" />
      <VideoInfo orderNumber="99-222" package="DIRECTV CHOICE" currentStatus="Active" cancelDate="" />
    `;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales).toHaveLength(2);
    expect(sales[0]).toMatchObject({ externalSaleId: "99-111", category: "Fiber Internet", item: "1 Gig", type: "sale" });
    expect(sales[1]).toMatchObject({ externalSaleId: "99-222", category: "TV", item: "DIRECTV CHOICE", type: "sale" });
  });

  it("flags a service as a cancellation when cancelDate is set", () => {
    const orderBlock = `<InternetInfo orderNumber="99-333" speed="300" currentStatus="Disco" cancelDate="4/1/2026" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.type).toBe("cancellation");
  });

  it("produces no sales for an order with no recognized service block", () => {
    const orderBlock = `<SomeOtherInfo foo="bar" />`;
    expect(extractServiceSales(orderBlock, orderInfo, "A1")).toEqual([]);
  });

  it("never sets amountCents — SaraPlus data carries no dollar amount", () => {
    const orderBlock = `<InternetInfo orderNumber="99-444" speed="1000" currentStatus="Active" cancelDate="" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.amountCents).toBeUndefined();
  });
});
