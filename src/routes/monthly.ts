import { Router, Request, Response } from "express";
import { db } from "../db";
import {
  success,
  fail,
  getYearMonth,
  getNextYearMonths,
  getNextMonthDay1,
} from "../utils";

const router = Router();

function rollupOneMonth(month: string): {
  created: number;
  updated: number;
  month: string;
} {
  const farms = db.prepare("SELECT id FROM farms").all() as any[];
  const breeds = db.prepare("SELECT id FROM breeds").all() as any[];

  const [y, m] = month.split("-").map(Number);
  const prev = new Date(y, m - 2, 1);
  const prevMonth = getYearMonth(prev);
  const monthStart = `${month}-01`;
  const monthEnd = getNextMonthDay1(month);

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

      const closing = Math.max(0, opening + restockSum.s - cullSum.s);

      const existing = db
        .prepare(
          "SELECT id FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
        )
        .get(farmId, breedId, month) as any;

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
          month,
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
  return { created, updated, month };
}

router.get("/", (req: Request, res: Response) => {
  const { farm_id, county_id, year_month } = req.query;
  let sql = `
    SELECT mb.*, f.name AS farm_name, c.name AS county_name, b.name AS breed_name
    FROM monthly_balance mb
    LEFT JOIN farms f ON mb.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON mb.breed_id = b.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (farm_id) {
    sql += " AND mb.farm_id = ?";
    params.push(farm_id);
  }
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  if (year_month) {
    sql += " AND mb.year_month = ?";
    params.push(year_month);
  }
  sql += " ORDER BY mb.year_month DESC, mb.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.get("/county-summary", (req: Request, res: Response) => {
  const { county_id, start_month, end_month } = req.query;
  let sql = `
    SELECT mb.year_month, c.id AS county_id, c.name AS county_name,
      SUM(mb.opening_quantity) AS opening_quantity,
      SUM(mb.restock_quantity) AS restock_quantity,
      SUM(mb.cull_quantity) AS cull_quantity,
      SUM(mb.closing_quantity) AS closing_quantity,
      SUM(mb.laying_quantity) AS laying_quantity
    FROM monthly_balance mb
    LEFT JOIN farms f ON mb.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  if (start_month) {
    sql += " AND mb.year_month >= ?";
    params.push(start_month);
  }
  if (end_month) {
    sql += " AND mb.year_month <= ?";
    params.push(end_month);
  }
  sql += " GROUP BY mb.year_month, c.id ORDER BY mb.year_month";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.post("/rollup", (req: Request, res: Response) => {
  const { target_month } = req.body;
  const month = target_month || getYearMonth();

  const tx = db.transaction(() => {
    return rollupOneMonth(month);
  });

  try {
    const result = tx();
    res.json(
      success(
        {
          month: result.month,
          created: result.created,
          updated: result.updated,
        },
        `月度结存完成：新增${result.created}条，更新${result.updated}条`,
      ),
    );
  } catch (e: any) {
    res.json(fail(e.message || "结存失败"));
  }
});

router.post("/rollup-range", (req: Request, res: Response) => {
  const { start_month, months = 6 } = req.body;
  const start = start_month || getYearMonth();
  const list = getNextYearMonths(Number(months) || 6, start);

  const tx = db.transaction(() => {
    const results: any[] = [];
    for (const m of list) {
      const r = rollupOneMonth(m);
      results.push(r);
    }
    return results;
  });

  try {
    const results = tx();
    const totalCreated = results.reduce((a, b) => a + b.created, 0);
    const totalUpdated = results.reduce((a, b) => a + b.updated, 0);
    res.json(
      success(
        {
          months: list,
          detail: results,
          total_created: totalCreated,
          total_updated: totalUpdated,
        },
        `范围结存完成：共处理${list.length}个月，新增${totalCreated}条，更新${totalUpdated}条`,
      ),
    );
  } catch (e: any) {
    res.json(fail(e.message || "范围结存失败"));
  }
});

export default router;
