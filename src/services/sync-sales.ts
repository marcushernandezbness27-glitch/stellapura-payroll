import { getCRMSourceClient } from "../integrations";
import type { SaleRecord } from "../integrations/crm-source";
import { upsertSaleRecord, findDisappearedSales, markCancelled, insertFetchLog } from "../db/sales-history";

// Fetches the latest sales for a period from the CRM source, diffs against
// everything we've already stored, and returns a SaleRecord[] that folds in
// synthetic cancellations for anything that disappeared or flipped state —
// so the commission engine still just sees a flat sales array and never
// needs to know history exists. The diffing happens entirely upstream of
// EngineInput.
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

    let recordsNew = 0;
    let recordsChanged = 0;
    for (const sale of fetched) {
      const result = await upsertSaleRecord(env, sale, payrollId);
      if (result.isNew) recordsNew++;
      else if (result.isChanged) recordsChanged++;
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

    return [...fetched, ...syntheticCancellations];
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
