// Real SaraPlus client. Parsing verified against a live response (diagnostic
// call, 2026-06-25) — the data shape turned out to be entirely different from
// the original draft-code guess: attribute-based XML (<Tag attr="value" />),
// not child-element XML, and no dollar amount anywhere in the payload at all.
// Commission is purely a rate-table lookup by category/item; SaleRecord.amountCents
// is intentionally left undefined for every record this client produces.
import type { CRMSourceClient, SaleRecord, CRMAgentRecord } from "./crm-source";

const SOAP_ENDPOINT = "https://webservice.saraplus.com/spAPI.asmx";

function formatSoapDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// "3/30/2026" -> "2026-03-30". SaraPlus dates are M/D/YYYY, not ISO.
function parseSaraPlusDate(mdy: string): string {
  const [m, d, y] = mdy.split("/");
  if (!m || !d || !y) return new Date().toISOString();
  return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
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

// Real SaraPlus data is attribute-based: <Tag attr1="v1" attr2="v2" ... />
// (self-closing) or <Tag attr1="v1" ...> (opening a block of children).
// Returns the attribute map for the FIRST match of `tag` in `xml`, or null.
function extractAttributes(xml: string, tag: string): Record<string, string> | null {
  const re = new RegExp(`<${tag}\\b([^>]*?)\\/?>`);
  const m = re.exec(xml);
  if (!m) return null;
  const attrs: Record<string, string> = {};
  const attrRe = /(\w+)="([^"]*)"/g;
  let am: RegExpExecArray | null;
  while ((am = attrRe.exec(m[1] ?? "")) !== null) {
    attrs[am[1]!] = am[2]!;
  }
  return attrs;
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

// Fiber speed-tier bucketing, matching the legacy engine's convention
// (confirmed against real package strings like "Internet 1000 (Fiber 1 GIG)").
function fiberTierItem(speedMbps: number): string {
  if (speedMbps >= 5000) return "5 Gig";
  if (speedMbps >= 1000) return "1 Gig";
  if (speedMbps >= 500) return "500Mbps";
  if (speedMbps >= 300) return "300Mbps";
  return "Other";
}

function isCancelled(serviceAttrs: Record<string, string>): boolean {
  if (serviceAttrs.cancelDate) return true;
  const status = (serviceAttrs.currentStatus ?? "").toLowerCase();
  return status.includes("cancel") || status.includes("disco");
}

// Each Order can carry multiple service lines (Internet AND Video, or just
// Wireless) — each is its own commission-eligible sale, not one row per order.
// Category/item naming here is a best-effort mapping pending confirmation
// once a real rate-table config defines the exact category/item strings to
// match against.
function extractServiceSales(orderBlock: string, orderInfo: Record<string, string>, externalAgentId: string): SaleRecord[] {
  const sales: SaleRecord[] = [];
  const occurredAt = parseSaraPlusDate(orderInfo.orderDate ?? "");
  const baseOrderNumber = orderInfo.orderNumber ?? "unknown";

  const internet = extractAttributes(orderBlock, "InternetInfo");
  if (internet) {
    const speed = parseFloat(internet.speed ?? "0");
    sales.push({
      externalSaleId: internet.orderNumber || `${baseOrderNumber}-internet`,
      externalAgentId,
      type: isCancelled(internet) ? "cancellation" : "sale",
      occurredAt,
      category: "Fiber Internet",
      item: fiberTierItem(speed),
    });
  }

  const wireless = extractAttributes(orderBlock, "WirelessInfo");
  if (wireless) {
    sales.push({
      externalSaleId: wireless.orderNumber || `${baseOrderNumber}-wireless`,
      externalAgentId,
      type: isCancelled(wireless) ? "cancellation" : "sale",
      occurredAt,
      category: "Wireless",
      item: "Line",
    });
  }

  const video = extractAttributes(orderBlock, "VideoInfo");
  if (video) {
    sales.push({
      externalSaleId: video.orderNumber || `${baseOrderNumber}-video`,
      externalAgentId,
      type: isCancelled(video) ? "cancellation" : "sale",
      occurredAt,
      category: "TV",
      item: video.package || "Streaming",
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
export const __test = { deriveExternalAgentId, fiberTierItem, isCancelled, parseSaraPlusDate, extractServiceSales };
