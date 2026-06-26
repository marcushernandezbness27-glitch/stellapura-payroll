import { describe, it, expect } from "vitest";
import { __test } from "./saraplus-client";

const {
  deriveExternalAgentId,
  isCancelled,
  parseSaraPlusDate,
  parseSpeedMbps,
  speedBucket,
  migrationTierFromSpeed,
  tvKey,
  deriveInternetCategoryItem,
  applyOpusBasicOverride,
  isFiberToFiber,
  extractServiceSales,
  computeCutoffDate,
  isEligible,
} = __test;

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

describe("parseSpeedMbps / speedBucket", () => {
  it("parses a bare number as Mbps", () => {
    expect(parseSpeedMbps("1000")).toBe(1000);
  });

  it("parses Gbps/Gig suffixes by multiplying by 1000", () => {
    expect(parseSpeedMbps("1 GIG")).toBe(1000);
  });

  it("buckets speeds into the real engine's Fiber/Copper tiers", () => {
    expect(speedBucket("1000")).toEqual({ category: "Fiber Internet", item: "1 Gig" });
    expect(speedBucket("500")).toEqual({ category: "Fiber Internet", item: "500Mbps" });
    expect(speedBucket("300")).toEqual({ category: "Fiber Internet", item: "300Mbps" });
    expect(speedBucket("100")).toEqual({ category: "Copper Internet", item: "100Mbps" });
    expect(speedBucket("60")).toEqual({ category: "Copper Internet", item: "50-75Mbps" });
    expect(speedBucket("20")).toEqual({ category: "Copper Internet", item: "<50 Mbps" });
  });
});

describe("migrationTierFromSpeed", () => {
  it("buckets into the real Migration tiers", () => {
    expect(migrationTierFromSpeed(1000)).toEqual({ category: "Migration", item: "1 GIG +" });
    expect(migrationTierFromSpeed(500)).toEqual({ category: "Migration", item: "500 Mbps" });
    expect(migrationTierFromSpeed(300)).toEqual({ category: "Migration", item: "300 < Mbps" });
    expect(migrationTierFromSpeed(null)).toEqual({ category: "Migration", item: "300 < Mbps" });
  });
});

describe("tvKey", () => {
  it("flags satellite descriptions as the satellite tier", () => {
    expect(tvKey("DirecTV Satellite Package", "")).toEqual({ category: "TV", item: "DirecTV Satellite low credit risk" });
  });

  it("flags DIRECTV-mentioning or ATV-comp descriptions as the internet tier", () => {
    expect(tvKey("DIRECTV Streaming App CHOICE", "")).toEqual({ category: "TV", item: "DirecTV Internet low credit risk" });
    expect(tvKey("Something Else", "ATV")).toEqual({ category: "TV", item: "DirecTV Internet low credit risk" });
  });

  it("returns null for an unrecognized description", () => {
    expect(tvKey("Random Package", "")).toBeNull();
  });
});

describe("deriveInternetCategoryItem", () => {
  it("buckets a NEW order by speed", () => {
    expect(deriveInternetCategoryItem({ speed: "1000" }, "NEW")).toEqual({ category: "Fiber Internet", item: "1 Gig" });
  });

  it("flags a NEW order mentioning Air as AT&T Air", () => {
    expect(deriveInternetCategoryItem({ package: "AT&T AIR Internet" }, "NEW")).toEqual({ category: "Air", item: "AT&T Air" });
  });

  it("routes an UPGRADE order through the Migration tier instead of the Fiber/Copper bucket", () => {
    expect(deriveInternetCategoryItem({ speed: "1000" }, "UPGRADE")).toEqual({ category: "Migration", item: "1 GIG +" });
  });

  it("treats a blank order type with a previous package on file as a Migration", () => {
    expect(deriveInternetCategoryItem({ speed: "1000", previousInternetPackage: "Internet HSIA500G Dynamic" }, "")).toEqual({
      category: "Migration",
      item: "1 GIG +",
    });
  });

  it("treats a blank order type with no previous package the same as NEW", () => {
    expect(deriveInternetCategoryItem({ speed: "1000" }, "")).toEqual({ category: "Fiber Internet", item: "1 Gig" });
  });
});

describe("applyOpusBasicOverride", () => {
  it("leaves a non-OPUS_BASIC sale untouched", () => {
    const key = { category: "Fiber Internet", item: "1 Gig" };
    expect(applyOpusBasicOverride(key, "SOME-OTHER-COMP", "1000")).toBe(key);
  });

  it("remaps an OPUS_BASIC sale to Copper Internet by speed", () => {
    const key = { category: "Fiber Internet", item: "1 Gig" };
    expect(applyOpusBasicOverride(key, "OPUS_BASIC_NP_2025EDSP-7-20-25-CURRENT", "20")).toEqual({ category: "Copper Internet", item: "<50 Mbps" });
    expect(applyOpusBasicOverride(key, "OPUS_BASIC_NP_2025EDSP-7-20-25-CURRENT", "60")).toEqual({ category: "Copper Internet", item: "50-75Mbps" });
    expect(applyOpusBasicOverride(key, "OPUS_BASIC_NP_2025EDSP-7-20-25-CURRENT", "100")).toEqual({ category: "Copper Internet", item: "100Mbps" });
  });
});

describe("isFiberToFiber", () => {
  const orderInfo = { isWSC: "Y" };
  const extraData = { fpvStatus: "" };

  it("flags a >=1000mbps WSC upgrade with blank fpvStatus as fiber-to-fiber", () => {
    expect(isFiberToFiber("Migration", "UPGRADE", orderInfo, extraData, { speed: "1000" })).toBe(true);
  });

  it("flags a 300/500mbps move off a known prior dynamic package", () => {
    const internet = { speed: "300", previousInternetPackage: "INTERNET HSIA300G DYNAMIC" };
    expect(isFiberToFiber("Migration", "UPGRADE", orderInfo, extraData, internet)).toBe(true);
  });

  it("does not flag a 300/500mbps move off an unrecognized prior package", () => {
    const internet = { speed: "300", previousInternetPackage: "SOME OTHER PACKAGE" };
    expect(isFiberToFiber("Migration", "UPGRADE", orderInfo, extraData, internet)).toBe(false);
  });

  it("does not flag a non-Migration or non-UPGRADE sale", () => {
    expect(isFiberToFiber("Fiber Internet", "NEW", orderInfo, extraData, { speed: "1000" })).toBe(false);
  });

  it("does not flag when isWSC isn't Y or fpvStatus isn't blank", () => {
    expect(isFiberToFiber("Migration", "UPGRADE", {}, extraData, { speed: "1000" })).toBe(false);
    expect(isFiberToFiber("Migration", "UPGRADE", orderInfo, { fpvStatus: "Approved" }, { speed: "1000" })).toBe(false);
  });
});

describe("extractServiceSales", () => {
  const orderInfo = { orderNumber: "SPM000001", orderDate: "3/30/2026", orderType: "NEW" };

  it("extracts one sale per service block present in the order", () => {
    const orderBlock = `
      <InternetInfo orderNumber="99-111" speed="1000" currentStatus="Active" cancelDate="" />
      <VideoInfo orderNumber="99-222" package="DIRECTV CHOICE" currentStatus="Active" cancelDate="" />
    `;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales).toHaveLength(2);
    expect(sales[0]).toMatchObject({ externalSaleId: "99-111", category: "Fiber Internet", item: "1 Gig", type: "sale" });
    expect(sales[1]).toMatchObject({ externalSaleId: "99-222", category: "TV", item: "DirecTV Internet low credit risk", type: "sale" });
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

  it("skips a fiber-to-fiber upgrade entirely instead of emitting a non-commissionable sale", () => {
    const orderBlock = `<OrderInfo isWSC="Y" /><ExtraData fpvStatus="" /><InternetInfo orderNumber="99-555" speed="1000" currentStatus="Active" cancelDate="" />`;
    const f2fOrderInfo = { ...orderInfo, orderType: "UPGRADE", isWSC: "Y" };
    expect(extractServiceSales(orderBlock, f2fOrderInfo, "A1")).toEqual([]);
  });

  it("emits one sale per Line for a multi-line Wireless order, not one per order", () => {
    const orderBlock = `
      <WirelessInfo orderNumber="99-666" componentCode="WRLS-COMP-NEW" currentStatus="Active" cancelDate="">
        <LineInfo>
          <Line tn="1111111111" isBYOD="0" />
          <Line tn="2222222222" isBYOD="True" />
        </LineInfo>
      </WirelessInfo>
    `;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales).toHaveLength(2);
    expect(sales[0]).toMatchObject({ externalSaleId: "SPM000001-1111111111", category: "Wireless", item: "Installment Plan Gross Add" });
    expect(sales[1]).toMatchObject({ externalSaleId: "SPM000001-2222222222", category: "Wireless", item: "Bring Your Own Device" });
  });

  it("classifies a WRLS-COMP-EXG line on an UPGRADE order as a Wireless Upgrade", () => {
    const orderBlock = `<WirelessInfo orderNumber="99-777" componentCode="WRLS-COMP-EXG" currentStatus="Active" cancelDate=""><LineInfo><Line tn="3333333333" isBYOD="0" /></LineInfo></WirelessInfo>`;
    const upgradeOrderInfo = { ...orderInfo, orderType: "UPGRADE" };
    const sales = extractServiceSales(orderBlock, upgradeOrderInfo, "A1");
    expect(sales[0]).toMatchObject({ category: "Wireless", item: "Wireless Upgrade" });
  });

  it("emits an additional bonus sale for an Extra/Elite data plan, alongside the base line sale", () => {
    const orderBlock = `
      <WirelessInfo orderNumber="99-888" componentCode="WRLS-COMP-NEW" currentStatus="Active" cancelDate="">
        <LineInfo>
          <Line tn="4444444444" isBYOD="0" dataPlanName="AT&amp;T Extra 2.0" />
          <Line tn="5555555555" isBYOD="0" dataPlanName="AT&amp;T Premium Elite" />
          <Line tn="6666666666" isBYOD="0" dataPlanName="AT&amp;T Value 2.0" />
        </LineInfo>
      </WirelessInfo>
    `;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    // 3 base line sales + 2 bonus sales (Extra + Elite) — the Value plan has no bonus.
    expect(sales).toHaveLength(5);
    expect(sales.filter((s) => s.item === "Installment Plan Unlimited Extra")).toHaveLength(1);
    expect(sales.filter((s) => s.item === "Installment Plan Unlimited Elite")).toHaveLength(1);
  });

  it("marks an Active service with no install/active date on file as ineligible", () => {
    const orderBlock = `<InternetInfo orderNumber="99-999" speed="1000" currentStatus="Active" cancelDate="" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.eligible).toBe(false);
  });

  it("marks an Active service installed well before the cutoff as eligible", () => {
    const orderBlock = `<InternetInfo orderNumber="99-1010" speed="1000" currentStatus="Active" installDate="1/1/2024" cancelDate="" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.eligible).toBe(true);
  });

  it("marks a Pending (not yet Active) service as ineligible even with an install date on file", () => {
    const orderBlock = `<InternetInfo orderNumber="99-1111" speed="1000" currentStatus="Scheduled" installDate="1/1/2024" cancelDate="" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.eligible).toBe(false);
  });

  it("marks a cancellation as eligible regardless of status/date (the reversal must always process)", () => {
    const orderBlock = `<InternetInfo orderNumber="99-1212" speed="1000" currentStatus="Disco" cancelDate="1/1/2026" />`;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    expect(sales[0]?.eligible).toBe(true);
    expect(sales[0]?.type).toBe("cancellation");
  });

  it("uses Line-level status and activeDate for Wireless eligibility, not the order-level status", () => {
    const orderBlock = `
      <WirelessInfo orderNumber="99-1313" componentCode="WRLS-COMP-NEW" currentStatus="Active" cancelDate="">
        <LineInfo>
          <Line tn="7777777777" isBYOD="0" status="Active" activeDate="1/1/2024" />
          <Line tn="8888888888" isBYOD="0" status="Pending" activeDate="1/1/2024" />
        </LineInfo>
      </WirelessInfo>
    `;
    const sales = extractServiceSales(orderBlock, orderInfo, "A1");
    const line1 = sales.find((s) => s.externalSaleId === "SPM000001-7777777777");
    const line2 = sales.find((s) => s.externalSaleId === "SPM000001-8888888888");
    expect(line1?.eligible).toBe(true);
    expect(line2?.eligible).toBe(false);
  });
});

describe("computeCutoffDate", () => {
  it("always returns a Thursday", () => {
    const cutoff = computeCutoffDate(new Date(Date.UTC(2026, 5, 27))); // Sat
    expect(cutoff.getUTCDay()).toBe(4);
  });

  it("returns a date 7-13 days before today (the two-Thursdays-prior window)", () => {
    const today = new Date(Date.UTC(2026, 5, 27));
    const cutoff = computeCutoffDate(today);
    const daysBack = (today.getTime() - cutoff.getTime()) / 86_400_000;
    expect(daysBack).toBeGreaterThanOrEqual(7);
    expect(daysBack).toBeLessThanOrEqual(13);
  });

  it("includes today itself as the first Thursday when today is a Thursday", () => {
    // Find the next Thursday from an arbitrary date, then verify the cutoff
    // for that day is exactly 7 days earlier (today counts as the 1st Thursday).
    const probe = new Date(Date.UTC(2026, 5, 27));
    while (probe.getUTCDay() !== 4) probe.setUTCDate(probe.getUTCDate() + 1);
    const cutoff = computeCutoffDate(probe);
    expect((probe.getTime() - cutoff.getTime()) / 86_400_000).toBe(7);
  });
});

describe("isEligible", () => {
  const cutoff = new Date(Date.UTC(2026, 5, 18));

  it("is false when status isn't active, regardless of date", () => {
    expect(isEligible(false, ["1/1/2024"], cutoff)).toBe(false);
  });

  it("is false when active but no date is on/before the cutoff", () => {
    expect(isEligible(true, [undefined, "6/25/2026"], cutoff)).toBe(false);
  });

  it("is true when active and at least one date is on/before the cutoff", () => {
    expect(isEligible(true, [undefined, "6/18/2026"], cutoff)).toBe(true);
  });
});
