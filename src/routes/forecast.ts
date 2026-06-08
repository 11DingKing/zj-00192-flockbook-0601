import { Router, Request, Response } from "express";
import { db } from "../db";
import {
  success,
  getYearMonth,
  getNextYearMonths,
  getTodayStr,
} from "../utils";

const router = Router();

router.get("/laying", (req: Request, res: Response) => {
  const { county_id, months = 6 } = req.query;
  const monthCount = Number(months) || 6;
  const list = getNextYearMonths(monthCount);

  let sql = `
    SELECT r.laying_date, r.quantity, r.remaining_quantity, r.status,
      f.county_id, c.name AS county_name,
      f.id AS farm_id, f.name AS farm_name,
      b.id AS breed_id, b.name AS breed_name, b.laying_age_days
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON r.breed_id = b.id
    WHERE r.laying_date IS NOT NULL AND r.status != '已结束'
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
      by_breed: Record<
        string,
        { breed_id: number; breed_name: string; quantity: number }
      >;
      detail: any[];
    }
  > = {};

  for (const m of list) {
    byMonth[m] = {
      month: m,
      total: 0,
      by_county: {},
      by_breed: {},
      detail: [],
    };
  }

  for (const b of batches) {
    const m = getYearMonth(b.laying_date);
    if (!byMonth[m]) continue;
    const qty = b.remaining_quantity || b.quantity;
    byMonth[m].total += qty;
    byMonth[m].detail.push(b);
    const cid = String(b.county_id);
    if (!byMonth[m].by_county[cid]) {
      byMonth[m].by_county[cid] = {
        county_id: b.county_id,
        county_name: b.county_name,
        quantity: 0,
      };
    }
    byMonth[m].by_county[cid].quantity += qty;
    const bid = String(b.breed_id);
    if (!byMonth[m].by_breed[bid]) {
      byMonth[m].by_breed[bid] = {
        breed_id: b.breed_id,
        breed_name: b.breed_name,
        quantity: 0,
      };
    }
    byMonth[m].by_breed[bid].quantity += qty;
  }

  const result = list.map((m) => ({
    month: byMonth[m].month,
    total_new_laying: byMonth[m].total,
    by_county: Object.values(byMonth[m].by_county),
    by_breed: Object.values(byMonth[m].by_breed),
    detail: byMonth[m].detail,
  }));

  res.json(success(result));
});

router.get("/capacity-curve", (req: Request, res: Response) => {
  const { county_id, months = 6 } = req.query;
  const monthCount = Math.min(12, Math.max(3, Number(months) || 6));
  const list = getNextYearMonths(monthCount);
  const today = getTodayStr();

  let breedSql = "SELECT id, name FROM breeds ORDER BY id";
  const breeds = db.prepare(breedSql).all() as any[];

  let batchSql = `
    SELECT r.laying_date, r.arrival_date, r.quantity, r.remaining_quantity, r.status, r.actual_laying_date,
      f.county_id, b.id AS breed_id, b.name AS breed_name, b.laying_age_days
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN breeds b ON r.breed_id = b.id
    WHERE r.status != '已结束'
  `;
  const batchParams: any[] = [];
  if (county_id) {
    batchSql += " AND f.county_id = ?";
    batchParams.push(county_id);
  }
  const batches = db.prepare(batchSql).all(...batchParams) as any[];

  let currentStockSql = `
    SELECT f.county_id, i.breed_id, b.name AS breed_name,
      COALESCE(SUM(i.quantity), 0) AS stock_quantity
    FROM inventory i
    LEFT JOIN farms f ON i.farm_id = f.id
    LEFT JOIN breeds b ON i.breed_id = b.id
    ${county_id ? "WHERE f.county_id = ?" : ""}
    GROUP BY f.county_id, i.breed_id
  `;
  const stockParams = county_id ? [county_id] : [];
  const currentStocks = db
    .prepare(currentStockSql)
    .all(...stockParams) as any[];

  const breedTotalCurrent: Record<string, number> = {};
  for (const s of currentStocks) {
    const bid = String(s.breed_id);
    breedTotalCurrent[bid] = (breedTotalCurrent[bid] || 0) + s.stock_quantity;
  }

  const monthCapacity: Record<
    string,
    {
      month: string;
      total_current: number;
      total_new_laying: number;
      total_projected: number;
      by_breed: Record<
        string,
        {
          breed_id: number;
          breed_name: string;
          current_stock: number;
          new_laying: number;
          projected_capacity: number;
        }
      >;
    }
  > = {};

  for (const m of list) {
    const monthData: any = {
      month: m,
      total_current: 0,
      total_new_laying: 0,
      total_projected: 0,
      by_breed: {},
    };
    for (const breed of breeds) {
      const bid = String(breed.id);
      monthData.by_breed[bid] = {
        breed_id: breed.id,
        breed_name: breed.name,
        current_stock: breedTotalCurrent[bid] || 0,
        new_laying: 0,
        projected_capacity: breedTotalCurrent[bid] || 0,
      };
      monthData.total_current += breedTotalCurrent[bid] || 0;
    }
    monthCapacity[m] = monthData;
  }

  for (const b of batches) {
    const layingDate = b.actual_laying_date || b.laying_date;
    if (!layingDate) continue;
    const m = getYearMonth(layingDate);
    if (!monthCapacity[m]) continue;
    const bid = String(b.breed_id);
    const qty = b.remaining_quantity || b.quantity;
    if (monthCapacity[m].by_breed[bid]) {
      monthCapacity[m].by_breed[bid].new_laying += qty;
      monthCapacity[m].by_breed[bid].projected_capacity += qty;
    }
    monthCapacity[m].total_new_laying += qty;
  }

  for (const m of list) {
    monthCapacity[m].total_projected = Object.values(
      monthCapacity[m].by_breed,
    ).reduce((s, b) => s + b.projected_capacity, 0);
  }

  const result = list.map((m) => ({
    month: monthCapacity[m].month,
    total_current_stock: monthCapacity[m].total_current,
    total_new_laying_capacity: monthCapacity[m].total_new_laying,
    total_projected_capacity: monthCapacity[m].total_projected,
    by_breed: Object.values(monthCapacity[m].by_breed),
  }));

  const breedSummary = breeds.map((breed) => {
    const bid = String(breed.id);
    const monthly = list.map((m) => ({
      month: m,
      current_stock: monthCapacity[m].by_breed[bid]?.current_stock || 0,
      new_laying: monthCapacity[m].by_breed[bid]?.new_laying || 0,
      projected: monthCapacity[m].by_breed[bid]?.projected_capacity || 0,
    }));
    return {
      breed_id: breed.id,
      breed_name: breed.name,
      current_stock: breedTotalCurrent[bid] || 0,
      total_new_laying: monthly.reduce((s, m) => s + m.new_laying, 0),
      monthly_detail: monthly,
    };
  });

  res.json(
    success({
      months: monthCount,
      as_of_date: today,
      breed_summary: breedSummary,
      monthly_curve: result,
    }),
  );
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
    SELECT r.laying_date, r.quantity, r.remaining_quantity, r.status, f.county_id
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    WHERE r.laying_date IS NOT NULL AND r.status != '已结束'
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
    const qty = l.remaining_quantity || l.quantity;
    layingByCountyMonth[cid][m] = (layingByCountyMonth[cid][m] || 0) + qty;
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
