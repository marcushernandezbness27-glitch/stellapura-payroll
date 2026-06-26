// CRM-source integration (stands in for SaraPlus). Swappable behind one interface
// so wiring the real API later is a binding change, not a rewrite.
import type { AgentRole } from "../engine/types";

export interface SaleRecord {
  externalSaleId: string;
  externalAgentId: string;
  // Optional — confirmed against a real SaraPlus response that the source
  // data carries no dollar amount at all, only service metadata (category/item).
  // Real commission is purely a rate-table lookup; amountCents only matters
  // for engines using a percentage-of-sale fallback (the stub, mainly).
  amountCents?: number;
  type: "sale" | "cancellation";
  occurredAt: string; // ISO date
  category?: string; // e.g. "Fiber Internet" — used by rate-table-driven engines, optional for engines that don't need it
  item?: string; // e.g. "1 Gig"
  // Whether this sale is currently commission-eligible — matches the real
  // engine's "Pending vs Active" status gate plus its install/activate
  // cutoff date. Defaults to true (engines/sources that don't model this
  // concept, like the stub, always pay immediately).
  eligible?: boolean;
}

export interface CRMAgentRecord {
  externalAgentId: string;
  name: string;
  email: string;
  role: AgentRole;
}

export interface CRMSourceClient {
  extractSales(start: Date, end: Date): Promise<SaleRecord[]>;
  getAgent(externalAgentId: string): Promise<CRMAgentRecord | null>;
}

// Deterministic PRNG so demo runs are repeatable across requests, not just random noise.
function seededRandom(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (Math.imul(31, h) + seed.charCodeAt(i)) | 0;
  }
  return ((h >>> 0) % 1000) / 1000;
}

const STUB_AGENTS: CRMAgentRecord[] = [
  { externalAgentId: "10001", name: "Juan Martinez", email: "juan.martinez@example.com", role: "senior_associate" },
  { externalAgentId: "10002", name: "Rosa Lopez", email: "rosa.lopez@example.com", role: "jr_associate" },
  { externalAgentId: "10003", name: "Tien Nguyen", email: "tien.nguyen@example.com", role: "managing_partner" },
  { externalAgentId: "10004", name: "Amara Okafor", email: "amara.okafor@example.com", role: "trainee" },
];

const STUB_CATEGORY_ITEMS: { category: string; item: string }[] = [
  { category: "Fiber Internet", item: "1 Gig" },
  { category: "Fiber Internet", item: "500Mbps" },
  { category: "Wireless", item: "Standard" },
];

export class StubCRMSourceClient implements CRMSourceClient {
  async extractSales(start: Date, end: Date): Promise<SaleRecord[]> {
    const records: SaleRecord[] = [];
    for (const agent of STUB_AGENTS) {
      const count = 3 + Math.floor(seededRandom(agent.externalAgentId + start.toISOString()) * 5);
      for (let i = 0; i < count; i++) {
        const isCancellation = seededRandom(`${agent.externalAgentId}-${i}`) < 0.08;
        const ci = STUB_CATEGORY_ITEMS[Math.floor(seededRandom(`${agent.externalAgentId}-ci-${i}`) * STUB_CATEGORY_ITEMS.length)] ?? STUB_CATEGORY_ITEMS[0]!;
        records.push({
          externalSaleId: `${agent.externalAgentId}-${start.getTime()}-${i}`,
          externalAgentId: agent.externalAgentId,
          amountCents: 4000 + Math.floor(seededRandom(`${agent.externalAgentId}-amt-${i}`) * 12000),
          type: isCancellation ? "cancellation" : "sale",
          occurredAt: new Date(start.getTime() + i * 86400000).toISOString(),
          category: ci.category,
          item: ci.item,
        });
      }
    }
    return records;
  }

  async getAgent(externalAgentId: string): Promise<CRMAgentRecord | null> {
    return STUB_AGENTS.find((a) => a.externalAgentId === externalAgentId) ?? null;
  }
}
