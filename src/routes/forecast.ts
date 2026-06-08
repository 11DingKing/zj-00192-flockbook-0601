import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, getYearMonth, getNextYearMonths } from "../utils";

const router = Router();

router.get("/laying", (req: Request, res: Response) => {
  const { county_id, months = 6 } = req.query;
  const monthCount = Number(months) || 6;
  const list = getNextYearMonths(monthCount);

  let sql = `
    SELECT r.laying_date, r.quantity, f.county_id, c.name AS county_name,
      f.id AS farm_id, f.name AS farm_name, b.name AS breed_name
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON r.breed_id = b.id
    WHERE r.laying_date IS NOT NULL
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  sql += " ORDER BY r.laying_date";

  const batches = db.prepare(sql).all(...params) as any[];

  const byMonth: Record<
    string,
    {
      month: string;
      total: number;
      by_county: Record<
        string,
        { county_id: number; county_name: string; quantity: number }
      >;
      detail: any[];
    }
  > = {};

  for (const m of list) {
    byMonth[m] = { month: m, total: 0, by_county: {}, detail: [] };
  }

  for (const b of batches) {
    const m = getYearMonth(b.laying_date);
    if (!byMonth[m]) continue;
    byMonth[m].total += b.quantity;
    byMonth[m].detail.push(b);
    const cid = String(b.county_id);
    if (!byMonth[m].by_county[cid]) {
      byMonth[m].by_county[cid] = {
        county_id: b.county_id,
        county_name: b.county_name,
        quantity: 0,
      };
    }
    byMonth[m].by_county[cid].quantity += b.quantity;
  }

  const result = list.map((m) => ({
    month: byMonth[m].month,
    total_new_laying: byMonth[m].total,
    by_county: Object.values(byMonth[m].by_county),
    detail: byMonth[m].detail,
  }));

  res.json(success(result));
});

router.get("/supply-gap", (req: Request, res: Response) => {
  const {
    county_id,
    threshold_ratio = 0.3,
    months = 6,
    lookback_months = 6,
  } = req.query;
  const mCount = Number(months) || 6;
  const lookback = Math.max(3, Number(lookback_months) || 6);
  const list = getNextYearMonths(mCount);

  const currentYM = getYearMonth();
  const [cy, cm] = currentYM.split("-").map(Number);
  const lookbackMonthsList: string[] = [];
  for (let i = lookback; i >= 1; i--) {
    const d = new Date(cy, cm - i, 1);
    lookbackMonthsList.push(getYearMonth(d));
  }

  const stockSql = `
    SELECT f.county_id, c.name AS county_name,
      COALESCE(SUM(i.quantity), 0) AS current_stock
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN inventory i ON i.farm_id = f.id
    ${county_id ? "WHERE f.county_id = ?" : ""}
    GROUP BY f.county_id
  `;
  const stockParams = county_id ? [county_id] : [];
  const stocks = db.prepare(stockSql).all(...stockParams) as any[];

  const cullMonthlySql = `
    SELECT f.county_id,
      strftime('%Y-%m', cr.cull_date) AS ym,
      COALESCE(SUM(cr.quantity), 0) AS monthly_total
    FROM cull_records cr
    LEFT JOIN farms f ON cr.farm_id = f.id
    ${county_id ? "WHERE f.county_id = ?" : ""}
    GROUP BY f.county_id, strftime('%Y-%m', cr.cull_date)
  `;
  const cullMonthlyParams = county_id ? [county_id] : [];
  const cullMonthly = db
    .prepare(cullMonthlySql)
    .all(...cullMonthlyParams) as any[];

  const cullMap: Record<string, number> = {};
  const cullByCountyMonth: Record<string, Record<string, number>> = {};
  for (const c of cullMonthly) {
    const cid = String(c.county_id);
    if (!cullByCountyMonth[cid]) cullByCountyMonth[cid] = {};
    cullByCountyMonth[cid][c.ym] = c.monthly_total;
  }
  for (const s of stocks) {
    const cid = String(s.county_id);
    const monthlyTotals: number[] = [];
    for (const lm of lookbackMonthsList) {
      monthlyTotals.push(cullByCountyMonth[cid]?.[lm] || 0);
    }
    const nonZeroCount = monthlyTotals.filter((v) => v > 0).length;
    const sum = monthlyTotals.reduce((a, b) => a + b, 0);
    let avg: number;
    if (nonZeroCount >= 2) {
      avg = sum / lookback;
    } else {
      avg = Math.round(s.current_stock * 0.08);
    }
    cullMap[cid] = avg;
  }

  let layingSql = `
    SELECT r.laying_date, r.quantity, f.county_id
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    WHERE r.laying_date IS NOT NULL
  `;
  const layingParams: any[] = [];
  if (county_id) {
    layingSql += " AND f.county_id = ?";
    layingParams.push(county_id);
  }
  const layings = db.prepare(layingSql).all(...layingParams) as any[];

  const layingByCountyMonth: Record<string, Record<string, number>> = {};
  for (const l of layings) {
    const m = getYearMonth(l.laying_date);
    const cid = String(l.county_id);
    if (!layingByCountyMonth[cid]) layingByCountyMonth[cid] = {};
    layingByCountyMonth[cid][m] =
      (layingByCountyMonth[cid][m] || 0) + l.quantity;
  }

  const threshold = Number(threshold_ratio) || 0.3;
  const result: any[] = [];
  for (const s of stocks) {
    const cid = String(s.county_id);
    let runningStock = s.current_stock;
    const avgCull = cullMap[cid] || Math.round(runningStock * 0.08);
    const countyMonths: any[] = [];
    for (const m of list) {
      const newLaying = layingByCountyMonth[cid]?.[m] || 0;
      runningStock = runningStock - avgCull + newLaying;
      const gapRatio =
        runningStock > 0 ? (avgCull - newLaying) / runningStock : 1;
      const risk =
        newLaying < avgCull * (1 - threshold)
          ? "high"
          : newLaying < avgCull
            ? "medium"
            : "low";
      countyMonths.push({
        month: m,
        projected_stock: Math.max(0, Math.round(runningStock)),
        expected_cull: Math.round(avgCull),
        new_laying: newLaying,
        risk_level: risk,
        supply_gap: Math.max(0, Math.round(avgCull - newLaying)),
      });
    }
    result.push({
      county_id: s.county_id,
      county_name: s.county_name,
      current_stock: s.current_stock,
      avg_monthly_cull: Math.round(avgCull),
      lookback_months: lookback,
      projection: countyMonths,
    });
  }

  res.json(success(result));
});

export default router;
