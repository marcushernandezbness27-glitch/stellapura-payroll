// Real SaraPlus client. Parsing verified against a live response (diagnostic
// call, 2026-06-25) — the data shape turned out to be entirely different from
// the original draft-code guess: attribute-based XML (<Tag attr="value" />),
// not child-element XML, and no dollar amount anywhere in the payload at all.
// Commission is purely a rate-table lookup by category/item; SaleRecord.amountCents
// is intentionally left undefined for every record this client produces.
//
// Category/item derivation (NEW vs UPGRADE branching, Migration/Air/Copper
// resolution, the OPUS_BASIC speed remap, and fiber-to-fiber non-commissionable
// detection) replicated from the real engine (v189_engine_new.py)'s
// derive_export_cat_item / main-loop logic. NOT yet replicated: the
// fuzzy-match fallback for unrecognized category/item combos (falls back to
// a fixed default here instead), and the broader cancellation-evidence
// builder (only per-service cancelDate/currentStatus is used, not the
// cross-row SPM/line-status heuristics).
import type { CRMSourceClient, SaleRecord, CRMAgentRecord } from "./crm-source";

const SOAP_ENDPOINT = "https://webservice.saraplus.com/spAPI.asmx";
const OPUS_COMP_MARKER = "OPUS_BASIC_NP_2025EDSP-7-20-25-CURRENT";
const F2F_PREV_PACKAGE_TOKENS = ["INTERNET HSIA500G DYNAMIC", "INTERNET HSIA300G DYNAMIC", "INTERNET HSIA1000G DYNAMIC"];

function formatSoapDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// "3/30/2026" -> "2026-03-30". SaraPlus dates are M/D/YYYY, not ISO.
function parseSaraPlusDate(mdy: string): string {
  const [m, d, y] = mdy.split("/");
  if (!m || !d || !y) return new Date().toISOString();
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
}

// Same M/D/YYYY parsing but returns a real Date for cutoff comparison —
// parseSaraPlusDate returns a display string, not something comparable.
function parseSaraPlusDateToDate(mdy: string | undefined): Date | null {
  if (!mdy) return null;
  const [m, d, y] = mdy.split("/");
  if (!m || !d || !y) return null;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return Number.isNaN(date.getTime()) ? null : date;
}

// Real engine's "two Thursdays prior" cutoff: walk backward day by day from
// `today`, counting Thursdays; the 2nd one encountered (inclusive of today,
// if today is a Thursday) is the cutoff. A roughly one-to-two-week lag
// before an installed/activated sale actually becomes commission-eligible —
// it's visible to the seller immediately, but pays nothing until this date
// has passed.
function computeCutoffDate(today: Date): Date {
  const d = new Date(today);
  let thursdays = 0;
  while (true) {
    if (d.getUTCDay() === 4) {
      thursdays++;
      if (thursdays === 2) return d;
    }
    d.setUTCDate(d.getUTCDate() - 1);
  }
}

function isOnOrBeforeCutoff(dateStr: string | undefined, cutoff: Date): boolean {
  const d = parseSaraPlusDateToDate(dateStr);
  return d !== null && d.getTime() <= cutoff.getTime();
}

// Status check + cutoff date, combined exactly like the real engine: a
// service must report an "active"-equivalent status AND have an
// install/activate date on or before the cutoff to actually pay this run.
function isEligible(statusActive: boolean, dates: (string | undefined)[], cutoff: Date): boolean {
  return statusActive && dates.some((d) => isOnOrBeforeCutoff(d, cutoff));
}

// Matches every <Tag>...</Tag> block, used only for the outer <Order>...</Order>
// split — those are simple open/close tags, unlike everything inside them.
function extractTagBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1] ?? "");
  }
  return out;
}

function parseAttrString(attrString: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /(\w+)="([^"]*)"/g;
  let am: RegExpExecArray | null;
  while ((am = attrRe.exec(attrString)) !== null) {
    attrs[am[1]!] = am[2]!;
  }
  return attrs;
}

// Real SaraPlus data is attribute-based: <Tag attr1="v1" attr2="v2" ... />
// (self-closing) or <Tag attr1="v1" ...> (opening a block of children).
// Returns the attribute map for the FIRST match of `tag` in `xml`, or null.
function extractAttributes(xml: string, tag: string): Record<string, string> | null {
  const re = new RegExp(`<${tag}\\b([^>]*?)\\/?>`);
  const m = re.exec(xml);
  if (!m) return null;
  return parseAttrString(m[1] ?? "");
}

// Same as extractAttributes but returns every match — needed for repeating
// elements like <Line> within <WirelessInfo><LineInfo>.
function extractAllAttributes(xml: string, tag: string): Record<string, string>[] {
  const re = new RegExp(`<${tag}\\b([^>]*?)\\/?>`, "g");
  const out: Record<string, string>[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(parseAttrString(m[1] ?? ""));
  }
  return out;
}

// Confirmed convention: a managing partner/leader's numeric agent ID is
// embedded as a trailing-number suffix on userLastName (e.g. "Hernandez
// 503916" -> 503916), used for MPOS matching. Regular reps have no suffix —
// userID is their agent id instead.
function deriveExternalAgentId(agentInfo: Record<string, string>): string {
  const lastName = agentInfo.userLastName ?? "";
  const suffixMatch = /\s(\d+)$/.exec(lastName);
  if (suffixMatch) return suffixMatch[1]!;
  return agentInfo.userID ?? "unknown";
}

function isCancelled(serviceAttrs: Record<string, string>): boolean {
  if (serviceAttrs.cancelDate) return true;
  const status = (serviceAttrs.currentStatus ?? "").toLowerCase();
  return status.includes("cancel") || status.includes("disco");
}

interface CategoryItem {
  category: string;
  item: string;
}

// Parses bare numbers plus Kbit/Mbit/Gbit-style suffixes — matches the real
// parse_speed_mbps regex chain (Kbps -> /1000, Gbps/Gig -> *1000, else bare Mbps).
function parseSpeedMbps(text: string | undefined): number | null {
  if (!text) return null;
  const s = text.toUpperCase();
  let m = /(\d+(?:\.\d+)?)\s*(KBIT\/S|KBPS|KBS|KB\/S|K)\b/.exec(s);
  if (m) return parseFloat(m[1]!) / 1000;
  m = /(\d+(?:\.\d+)?)\s*(MBIT\/S|MBPS|MB\/S|M)\b/.exec(s);
  if (m) return parseFloat(m[1]!);
  m = /(\d+(?:\.\d+)?)\s*(GBIT\/S|GBPS|GB\/S|GIG|G)\b/.exec(s);
  if (m) return parseFloat(m[1]!) * 1000;
  m = /(\d+(?:\.\d+)?)G\b/.exec(s);
  if (m) return parseFloat(m[1]!) * 1000;
  m = /(\d{1,4})(?:\.\d+)?/.exec(s);
  if (m) return parseFloat(m[1]!);
  return null;
}

// Fiber/Copper speed-tier bucketing, matching the legacy engine's
// speed_bucket() exactly.
function speedBucket(text: string | undefined): CategoryItem | null {
  const mb = parseSpeedMbps(text);
  if (mb === null) return null;
  if (mb >= 1000) return { category: "Fiber Internet", item: "1 Gig" };
  if (mb >= 400) return { category: "Fiber Internet", item: "500Mbps" };
  if (mb >= 250) return { category: "Fiber Internet", item: "300Mbps" };
  if (mb >= 90) return { category: "Copper Internet", item: "100Mbps" };
  if (mb >= 50) return { category: "Copper Internet", item: "50-75Mbps" };
  return { category: "Copper Internet", item: "<50 Mbps" };
}

// migration_tier(speed_bucket(item)) in the real engine re-parses the
// bucket's item NAME (e.g. "1 Gig"), not the raw speed — net effect
// reproduced directly here from the raw mbps value for clarity.
function migrationTierFromSpeed(mb: number | null): CategoryItem {
  if (mb !== null && mb >= 1000) return { category: "Migration", item: "1 GIG +" };
  if (mb !== null && mb >= 400) return { category: "Migration", item: "500 Mbps" };
  return { category: "Migration", item: "300 < Mbps" };
}

function tvKey(desc: string | undefined, comp: string | undefined): CategoryItem | null {
  const d = (desc ?? "").toUpperCase();
  const c = (comp ?? "").toUpperCase();
  if (d.includes("SATELLITE")) return { category: "TV", item: "DirecTV Satellite low credit risk" };
  if (d.includes("DIRECTV") || c === "ATV") return { category: "TV", item: "DirecTV Internet low credit risk" };
  return null;
}

// Mirrors derive_export_cat_item's Internet branch: NEW -> speed bucket (or
// Air if the package mentions it), UPGRADE -> Migration tier, anything else
// -> Migration if a previous package is on file, otherwise the NEW path.
function deriveInternetCategoryItem(internet: Record<string, string>, orderType: string): CategoryItem {
  const itemText = internet.package || internet.speed || "";
  const isAir = itemText.toUpperCase().includes("AIR");

  if (orderType === "UPGRADE") {
    return migrationTierFromSpeed(parseSpeedMbps(itemText));
  }
  if (orderType === "NEW") {
    if (isAir) return { category: "Air", item: "AT&T Air" };
    return speedBucket(itemText) ?? { category: "Copper Internet", item: "<50 Mbps" };
  }
  // Blank/other order type
  if ((internet.previousInternetPackage ?? "").trim()) {
    return migrationTierFromSpeed(parseSpeedMbps(itemText));
  }
  if (isAir) return { category: "Air", item: "AT&T Air" };
  return speedBucket(itemText) ?? { category: "Copper Internet", item: "<50 Mbps" };
}

// OPUS Basic is reported as an Internet sale by speed, but the comp marker
// means it should actually be commissioned as Copper Internet regardless of
// what speed_bucket said — matches the real engine's post-hoc override.
function applyOpusBasicOverride(key: CategoryItem, comp: string, itemText: string): CategoryItem {
  if (!comp.toUpperCase().includes(OPUS_COMP_MARKER)) return key;
  if (key.category === "Copper Internet") return key;

  const mb = parseSpeedMbps(itemText);
  if (mb === null || mb < 50) return { category: "Copper Internet", item: "<50 Mbps" };
  if (mb < 90) return { category: "Copper Internet", item: "50-75Mbps" };
  return { category: "Copper Internet", item: "100Mbps" };
}

// Fiber-to-fiber upgrade detection — these are non-commissionable (AT&T
// doesn't pay for an existing Fiber customer upgraded to another Fiber
// plan). Matches the real engine's exact gating: only applies to Migration
// category UPGRADE orders, with isWSC=Y, a blank fpvStatus, and either
// >=1000mbps or a 300/500mbps move off specific prior packages.
function isFiberToFiber(
  category: string,
  orderType: string,
  orderInfo: Record<string, string>,
  extraData: Record<string, string> | null,
  internet: Record<string, string>
): boolean {
  if (category !== "Migration" || orderType !== "UPGRADE") return false;

  const isWsc = (orderInfo.isWSC ?? "").toUpperCase() === "Y";
  const fpvBlank = (extraData?.fpvStatus ?? "").trim() === "";
  const speed = parseSpeedMbps(internet.package || internet.speed || "");
  if (!isWsc || !fpvBlank || speed === null) return false;

  if (speed >= 1000) return true;
  if (speed === 300 || speed === 500) {
    const prevPkg = (internet.previousInternetPackage ?? "").toUpperCase();
    return F2F_PREV_PACKAGE_TOKENS.some((tok) => prevPkg.includes(tok));
  }
  return false;
}

// Each Order can carry multiple service lines (Internet AND Video, or
// several Wireless lines) — each is its own commission-eligible sale.
// Wireless yields one record PER LINE (matching the real per-Line
// flattening), since each activated line is independently commissionable.
function extractServiceSales(
  orderBlock: string,
  orderInfo: Record<string, string>,
  externalAgentId: string,
  now: Date = new Date()
): SaleRecord[] {
  const sales: SaleRecord[] = [];
  const occurredAt = parseSaraPlusDate(orderInfo.orderDate ?? "");
  const baseOrderNumber = orderInfo.orderNumber ?? "unknown";
  const orderType = (orderInfo.orderType ?? "").toUpperCase();
  const extraData = extractAttributes(orderBlock, "ExtraData");
  const cutoff = computeCutoffDate(now);

  const internet = extractAttributes(orderBlock, "InternetInfo");
  if (internet) {
    const itemText = internet.package || internet.speed || "";
    const comp = internet.componentCode ?? "";
    let key = deriveInternetCategoryItem(internet, orderType);
    const cancelled = isCancelled(internet);

    if (isFiberToFiber(key.category, orderType, orderInfo, extraData, internet)) {
      // Non-commissionable — the real engine pushes a $0 audit notice
      // instead of a commission row. We simply don't emit a sale here.
    } else {
      key = applyOpusBasicOverride(key, comp, itemText);
      const statusActive = (internet.currentStatus ?? "").toLowerCase() === "active";
      sales.push({
        externalSaleId: internet.orderNumber || `${baseOrderNumber}-internet`,
        externalAgentId,
        type: cancelled ? "cancellation" : "sale",
        occurredAt,
        category: key.category,
        item: key.item,
        eligible: cancelled || isEligible(statusActive, [internet.installDate, internet.activeDate], cutoff),
      });
    }
  }

  const wireless = extractAttributes(orderBlock, "WirelessInfo");
  if (wireless) {
    const comp = (wireless.componentCode ?? "").toUpperCase();
    const lines = extractAllAttributes(orderBlock, "Line");
    const wirelessCancelled = isCancelled(wireless);

    for (const line of lines.length > 0 ? lines : [{}]) {
      let item: string;
      if (comp === "WRLS-COMP-EXG" && orderType === "UPGRADE") {
        item = "Wireless Upgrade";
      } else if ((line.isBYOD ?? "").toUpperCase() === "TRUE") {
        item = "Bring Your Own Device";
      } else {
        item = "Installment Plan Gross Add";
      }

      const lineStatusActive = (line.status ?? "").toLowerCase() === "active";
      const lineEligible = wirelessCancelled || isEligible(lineStatusActive, [line.activeDate, wireless.activeDate], cutoff);

      const lineSaleId = line.tn ? `${baseOrderNumber}-${line.tn}` : wireless.orderNumber || `${baseOrderNumber}-wireless`;
      sales.push({
        externalSaleId: lineSaleId,
        externalAgentId,
        type: wirelessCancelled ? "cancellation" : "sale",
        occurredAt,
        category: "Wireless",
        item,
        eligible: lineEligible,
      });

      // Plan bonuses are separate, additional commission lines on top of the
      // base Gross Add/Upgrade/BYOD pay — reusing the existing rate-table
      // categories ("Wireless"/"Installment Plan Unlimited Extra"|"...Elite")
      // rather than a special-cased amount, so no engine change is needed.
      const planName = (line.dataPlanName ?? "").toUpperCase();
      let bonusItem: string | null = null;
      if (planName.includes("EXTRA")) bonusItem = "Installment Plan Unlimited Extra";
      else if (/ELITE|PREM/.test(planName)) bonusItem = "Installment Plan Unlimited Elite";

      if (bonusItem) {
        sales.push({
          externalSaleId: `${lineSaleId}-bonus`,
          externalAgentId,
          type: wirelessCancelled ? "cancellation" : "sale",
          occurredAt,
          category: "Wireless",
          item: bonusItem,
          eligible: lineEligible,
        });
      }
    }
  }

  const video = extractAttributes(orderBlock, "VideoInfo");
  if (video) {
    const key = tvKey(video.package, video.componentCode) ?? { category: "TV", item: "DirecTV Internet low credit risk" };
    const cancelled = isCancelled(video);
    const statusActive = (video.currentStatus ?? "").toLowerCase() === "active";
    sales.push({
      externalSaleId: video.orderNumber || `${baseOrderNumber}-video`,
      externalAgentId,
      type: cancelled ? "cancellation" : "sale",
      occurredAt,
      category: key.category,
      item: key.item,
      eligible: cancelled || isEligible(statusActive, [video.installDate, video.activeDate], cutoff),
    });
  }

  return sales;
}

// Exported separately so a diagnostic caller can inspect the raw response
// without going through extractSales()'s parsing.
export async function fetchRawOrderHistory(env: Env, start: Date, end: Date): Promise<string> {
  if (!env.SARAPLUS_ACCESS_KEY || !env.SARAPLUS_CONN_ID) {
    throw new Error("SaraPlus credentials not configured (SARAPLUS_ACCESS_KEY / SARAPLUS_CONN_ID)");
  }

  const soapBody =
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">` +
    `<soap:Body>` +
    `<SARAPlus_OrderHistory xmlns="https://webservice.saraplus.com/spAPI">` +
    `<AccessKey>${env.SARAPLUS_ACCESS_KEY}</AccessKey>` +
    `<ConnectionID>${env.SARAPLUS_CONN_ID}</ConnectionID>` +
    `<StartDate>${formatSoapDate(start)}</StartDate>` +
    `<EndDate>${formatSoapDate(end)}</EndDate>` +
    `</SARAPlus_OrderHistory>` +
    `</soap:Body>` +
    `</soap:Envelope>`;

  const res = await fetch(SOAP_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "text/xml; charset=utf-8",
      SOAPAction: "https://webservice.saraplus.com/spAPI/SARAPlus_OrderHistory",
    },
    body: soapBody,
  });

  if (!res.ok) {
    const errorText = (await res.text()).replace(env.SARAPLUS_ACCESS_KEY ?? "", "***REDACTED***");
    throw new Error(`SaraPlus request failed: ${res.status} ${errorText}`);
  }

  const xml = await res.text();
  return xml.replace(env.SARAPLUS_ACCESS_KEY ?? "", "***REDACTED***");
}

export class SaraPlusCrmClient implements CRMSourceClient {
  constructor(private env: Env) {}

  async extractSales(start: Date, end: Date): Promise<SaleRecord[]> {
    const xml = await fetchRawOrderHistory(this.env, start, end);
    const resultBlocks = extractTagBlocks(xml, "SARAPlus_OrderHistoryResult");
    const resultXml = resultBlocks[0];
    if (!resultXml) {
      throw new Error("SaraPlus response did not contain SARAPlus_OrderHistoryResult — response shape may differ from expected");
    }

    const decoded = resultXml.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const orderBlocks = extractTagBlocks(decoded, "Order");

    const sales: SaleRecord[] = [];
    for (const orderBlock of orderBlocks) {
      const orderInfo = extractAttributes(orderBlock, "OrderInfo");
      const agentInfo = extractAttributes(orderBlock, "AgentInfo");
      if (!orderInfo || !agentInfo) continue; // malformed order — skip rather than guess

      const externalAgentId = deriveExternalAgentId(agentInfo);
      sales.push(...extractServiceSales(orderBlock, orderInfo, externalAgentId));
    }

    return sales;
  }

  async getAgent(_externalAgentId: string): Promise<CRMAgentRecord | null> {
    // No equivalent endpoint exists — agent identity comes from the
    // onboarding form, not SaraPlus.
    return null;
  }
}

// Exposed for unit testing only — not part of the public integration surface.
export const __test = {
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
};
