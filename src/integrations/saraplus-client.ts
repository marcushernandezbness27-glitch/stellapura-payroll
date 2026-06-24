// Real SaraPlus client. UNLIKE the ADP client, this is NOT ported from
// working legacy code — the SaraPlus integration in the old codebase was
// entirely commented out and never ran successfully. This is a best-effort
// reconstruction from the draft SOAP request shape that WAS present, plus
// a guess at the response shape based on a one-line comment ("parses Order
// elements"). Treat the response-parsing logic here as unverified until it's
// actually been run against a real response and adjusted to match.
import type { CRMSourceClient, SaleRecord, CRMAgentRecord } from "./crm-source";

const SOAP_ENDPOINT = "https://webservice.saraplus.com/spAPI.asmx";

function formatSoapDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Crude but dependency-free: extracts every top-level <Tag>...</Tag> match.
// A real XML parser would be more robust to nested/attribute variations —
// worth upgrading to one once a real response is in hand to test against.
function extractTagValues(xml: string, tag: string): string[] {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1] ?? "");
  }
  return out;
}

function extractFirstTagValue(xml: string, tag: string): string | null {
  const values = extractTagValues(xml, tag);
  return values[0] ?? null;
}

export class SaraPlusCrmClient implements CRMSourceClient {
  constructor(private env: Env) {}

  async extractSales(start: Date, end: Date): Promise<SaleRecord[]> {
    if (!this.env.SARAPLUS_ACCESS_KEY || !this.env.SARAPLUS_CONN_ID) {
      throw new Error("SaraPlus credentials not configured (SARAPLUS_ACCESS_KEY / SARAPLUS_CONN_ID)");
    }

    const soapBody =
      `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/">` +
      `<soap:Body>` +
      `<SARAPlus_OrderHistory xmlns="https://webservice.saraplus.com/spAPI">` +
      `<AccessKey>${this.env.SARAPLUS_ACCESS_KEY}</AccessKey>` +
      `<ConnectionID>${this.env.SARAPLUS_CONN_ID}</ConnectionID>` +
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
      throw new Error(`SaraPlus request failed: ${res.status} ${await res.text()}`);
    }

    const xml = await res.text();
    const resultXml = extractFirstTagValue(xml, "SARAPlus_OrderHistoryResult");
    if (!resultXml) {
      throw new Error("SaraPlus response did not contain SARAPlus_OrderHistoryResult — response shape may differ from expected");
    }

    // The legacy draft only confirmed there's an "Order" element per sale —
    // these inner field names (SaleId/AgentId/Amount/Type/Date) are a guess,
    // not verified against a real payload. Expect to need to fix these once
    // tested against the live endpoint.
    const decoded = resultXml.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    const orderBlocks = extractTagValues(decoded, "Order");

    return orderBlocks.map((block, i) => {
      const saleId = extractFirstTagValue(block, "SaleId") ?? `unknown-${i}`;
      const agentId = extractFirstTagValue(block, "AgentId") ?? "";
      const amountStr = extractFirstTagValue(block, "Amount") ?? "0";
      const typeStr = extractFirstTagValue(block, "Type") ?? "sale";
      const dateStr = extractFirstTagValue(block, "Date") ?? formatSoapDate(start);

      return {
        externalSaleId: saleId,
        externalAgentId: agentId,
        amountCents: Math.round(parseFloat(amountStr) * 100),
        type: typeStr.toLowerCase().includes("cancel") ? "cancellation" : "sale",
        occurredAt: dateStr,
      };
    });
  }

  async getAgent(_externalAgentId: string): Promise<CRMAgentRecord | null> {
    // No equivalent endpoint existed in the legacy draft code at all —
    // SaraPlus's OrderHistory call returns sales, not agent profile data.
    // Agent identity in this system comes from the onboarding form instead.
    return null;
  }
}
