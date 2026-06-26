import { getCRMSourceClient } from "../integrations";
import type { SaleRecord } from "../integrations/crm-source";
import { upsertSaleRecord, findDisappearedSales, markCancelled, insertFetchLog } from "../db/sales-history";

// Fetches the latest sales for a period from the CRM source, diffs against
// everything we've already stored, and returns a SaleRecord[] that folds in
// synthetic cancellations for anything that disappeared or flipped state —
// so the commission engine still just sees a flat sales array and never
// needs to know history exists. The diffing happens entirely upstream of
// EngineInput.
//
// Critically, only NEW and CHANGED sales are returned — a sale that's
// identical to what we already stored has nothing new to commission and is
// dropped here. Without this, a sale that keeps reappearing in every fetch
// (e.g. the CRM source filters by last-updated rather than order date) would
// get its full commission re-paid — base, every override, every MP
// generation — on every single payroll run it appears in. This is a more
// general substitute for the real engine's narrower MP-override-only
// "retro-guard" (which re-scans prior commission CSVs for specific MP rows) —
// here the guard applies to the whole sale, not just MP overrides, since our
// architecture has one natural place (sales_history) to track "have we
// already seen this exact sale" rather than re-deriving it from output history.
export async function syncSalesForPeriod(
  env: Env,
  payrollId: number,
  start: Date,
  end: Date
): Promise<SaleRecord[]> {
  const periodStart = start.toISOString();
  const periodEnd = end.toISOString();

  try {
    const client = getCRMSourceClient(env);
    const fetched = await client.extractSales(start, end);

    const newOrChangedSales: SaleRecord[] = [];
    let recordsNew = 0;
    let recordsChanged = 0;
    for (const sale of fetched) {
      const result = await upsertSaleRecord(env, sale, payrollId);
      if (result.isNew) {
        recordsNew++;
        newOrChangedSales.push(sale);
      } else if (result.isChanged) {
        recordsChanged++;
        newOrChangedSales.push(sale);
      }
      // else: unchanged since the last time we saw it — already commissioned
      // in whichever prior run first saw it, so it's deliberately excluded
      // from this run's EngineInput.
    }

    const fetchedIds = fetched.map((s) => s.externalSaleId);
    const disappeared = await findDisappearedSales(env, fetchedIds);

    const syntheticCancellations: SaleRecord[] = [];
    for (const row of disappeared) {
      await markCancelled(env, row.external_sale_id, payrollId);
      syntheticCancellations.push({
        externalSaleId: row.external_sale_id,
        externalAgentId: row.external_agent_id,
        amountCents: row.amount_cents,
        type: "cancellation",
        occurredAt: new Date().toISOString(),
      });
    }

    await insertFetchLog(env, {
      payrollId,
      periodStart,
      periodEnd,
      recordsFetched: fetched.length,
      recordsNew,
      recordsChanged,
      recordsCancelled: syntheticCancellations.length,
      status: "success",
    });

    return [...newOrChangedSales, ...syntheticCancellations];
  } catch (err) {
    await insertFetchLog(env, {
      payrollId,
      periodStart,
      periodEnd,
      recordsFetched: 0,
      recordsNew: 0,
      recordsChanged: 0,
      recordsCancelled: 0,
      status: "failed",
      error: (err as Error).message,
    });
    throw err;
  }
}
