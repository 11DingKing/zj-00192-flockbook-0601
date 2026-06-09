import { db } from "./db";
import { getYearMonth, getNextMonthDay1 } from "./utils";

export function getPrevMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  const prev = new Date(y, m - 2, 1);
  return getYearMonth(prev);
}

export function calcClosingQuantity(
  opening: number,
  restock: number,
  cull: number,
): number {
  return Math.max(0, opening + restock - cull);
}

export function updateMonthlyBalanceOnRestock(
  farmId: number,
  breedId: number,
  yearMonth: string,
  quantityDelta: number,
): void {
  const mb = db
    .prepare(
      "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
    )
    .get(farmId, breedId, yearMonth) as any;
  if (mb) {
    const newRestock = Math.max(0, mb.restock_quantity + quantityDelta);
    const newClosing = calcClosingQuantity(
      mb.opening_quantity,
      newRestock,
      mb.cull_quantity,
    );
    db.prepare(
      "UPDATE monthly_balance SET restock_quantity = ?, closing_quantity = ? WHERE id = ?",
    ).run(newRestock, newClosing, mb.id);
  }
}

export function updateMonthlyBalanceOnCull(
  farmId: number,
  breedId: number,
  yearMonth: string,
  quantityDelta: number,
): void {
  const mb = db
    .prepare(
      "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
    )
    .get(farmId, breedId, yearMonth) as any;
  if (mb) {
    const newCull = Math.max(0, mb.cull_quantity + quantityDelta);
    const newClosing = calcClosingQuantity(
      mb.opening_quantity,
      mb.restock_quantity,
      newCull,
    );
    db.prepare(
      "UPDATE monthly_balance SET cull_quantity = ?, closing_quantity = ? WHERE id = ?",
    ).run(newCull, newClosing, mb.id);
  }
}

export function rollupOneMonth(yearMonth: string): {
  created: number;
  updated: number;
  month: string;
} {
  const farms = db.prepare("SELECT id FROM farms").all() as any[];
  const breeds = db.prepare("SELECT id FROM breeds").all() as any[];

  const prevMonth = getPrevMonth(yearMonth);
  const monthStart = `${yearMonth}-01`;
  const monthEnd = getNextMonthDay1(yearMonth);

  let created = 0,
    updated = 0;

  for (const farm of farms) {
    for (const breed of breeds) {
      const farmId = farm.id;
      const breedId = breed.id;

      const prevMb = db
        .prepare(
          "SELECT closing_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
        )
        .get(farmId, breedId, prevMonth) as any;
      const opening = Math.max(0, prevMb?.closing_quantity || 0);

      const restockSum = db
        .prepare(
          `
          SELECT COALESCE(SUM(quantity), 0) AS s FROM restock_batches
          WHERE farm_id=? AND breed_id=? AND arrival_date >= ? AND arrival_date < ?
        `,
        )
        .get(farmId, breedId, monthStart, monthEnd) as any;

      const cullSum = db
        .prepare(
          `
          SELECT COALESCE(SUM(quantity), 0) AS s FROM cull_records
          WHERE farm_id=? AND breed_id=? AND cull_date >= ? AND cull_date < ?
        `,
        )
        .get(farmId, breedId, monthStart, monthEnd) as any;

      const layingSum = db
        .prepare(
          `
          SELECT COALESCE(SUM(quantity), 0) AS s FROM restock_batches
          WHERE farm_id=? AND breed_id=? AND laying_date >= ? AND laying_date < ?
        `,
        )
        .get(farmId, breedId, monthStart, monthEnd) as any;

      const closing = calcClosingQuantity(opening, restockSum.s, cullSum.s);

      const existing = db
        .prepare(
          "SELECT id FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
        )
        .get(farmId, breedId, yearMonth) as any;

      if (existing) {
        db.prepare(
          `
            UPDATE monthly_balance SET opening_quantity=?, restock_quantity=?, cull_quantity=?,
              closing_quantity=?, laying_quantity=? WHERE id=?
          `,
        ).run(
          opening,
          restockSum.s,
          cullSum.s,
          closing,
          layingSum.s,
          existing.id,
        );
        updated++;
      } else if (opening > 0 || restockSum.s > 0 || cullSum.s > 0) {
        db.prepare(
          `
            INSERT INTO monthly_balance
            (farm_id, breed_id, year_month, opening_quantity, restock_quantity, cull_quantity, closing_quantity, laying_quantity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `,
        ).run(
          farmId,
          breedId,
          yearMonth,
          opening,
          restockSum.s,
          cullSum.s,
          closing,
          layingSum.s,
        );
        created++;
      }
    }
  }
  return { created, updated, month: yearMonth };
}
