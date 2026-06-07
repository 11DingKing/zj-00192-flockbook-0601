import { Router, Request, Response } from "express";
import { db } from "../db";
import { success } from "../utils";

const router = Router();

router.get("/yearly", (req: Request, res: Response) => {
  const { county_id, years = 3 } = req.query;
  const yearCount = Number(years) || 3;
  const currentYear = new Date().getFullYear();
  const yearList: number[] = [];
  for (let i = yearCount - 1; i >= 0; i--) yearList.push(currentYear - i);

  let monthlySql = `
    SELECT mb.year_month, f.county_id, c.name AS county_name,
      SUM(mb.closing_quantity) AS closing_stock,
      SUM(mb.restock_quantity) AS restock_total,
      SUM(mb.cull_quantity) AS cull_total
    FROM monthly_balance mb
    LEFT JOIN farms f ON mb.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (county_id) {
    monthlySql += " AND f.county_id = ?";
    params.push(county_id);
  }
  monthlySql += " GROUP BY mb.year_month, f.county_id ORDER BY mb.year_month";
  const monthly = db.prepare(monthlySql).all(...params) as any[];

  const currentStockSql = `
    SELECT f.county_id, c.name AS county_name,
      COALESCE(SUM(i.quantity), 0) AS current_stock
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN inventory i ON i.farm_id = f.id
    ${county_id ? "WHERE f.county_id = ?" : ""}
    GROUP BY f.county_id
  `;
  const csParams = county_id ? [county_id] : [];
  const currentStocks = db.prepare(currentStockSql).all(...csParams) as any[];
  const stockMap: Record<
    string,
    { county_id: number; county_name: string; current_stock: number }
  > = {};
  for (const s of currentStocks) stockMap[String(s.county_id)] = s;

  const byCountyYear: Record<
    string,
    Record<number, { closing: number; restock: number; cull: number }>
  > = {};
  for (const m of monthly) {
    const y = Number(m.year_month.slice(0, 4));
    const cid = String(m.county_id);
    if (!byCountyYear[cid]) byCountyYear[cid] = {};
    if (!byCountyYear[cid][y])
      byCountyYear[cid][y] = { closing: 0, restock: 0, cull: 0 };
    if (m.year_month.endsWith("-12")) {
      byCountyYear[cid][y].closing = m.closing_stock;
    }
    byCountyYear[cid][y].restock += m.restock_total;
    byCountyYear[cid][y].cull += m.cull_total;
  }

  const countyIds = Object.keys(stockMap);
  const result: any[] = [];
  for (const cid of countyIds) {
    const s = stockMap[cid];
    const yearData: any[] = [];
    let prevEnding: number | null = null;
    for (const y of yearList) {
      const d = byCountyYear[cid]?.[y];
      let ending = d?.closing || 0;
      if (y === currentYear) ending = s.current_stock;
      const diff = prevEnding !== null ? ending - prevEnding : 0;
      const diffPct =
        prevEnding && prevEnding > 0
          ? Math.round((diff * 10000) / prevEnding) / 100
          : 0;
      yearData.push({
        year: y,
        ending_stock: ending,
        total_restock: d?.restock || 0,
        total_cull: d?.cull || 0,
        yoy_change: diff,
        yoy_change_pct: diffPct,
        is_estimated: y === currentYear,
      });
      prevEnding = ending;
    }
    const latest = yearData[yearData.length - 1];
    const previous = yearData[yearData.length - 2];
    result.push({
      county_id: s.county_id,
      county_name: s.county_name,
      current_stock: s.current_stock,
      last_year_stock: previous?.ending_stock || 0,
      annual_change: latest?.yoy_change || 0,
      annual_change_pct: latest?.yoy_change_pct || 0,
      year_detail: yearData,
    });
  }

  const totals = yearList.map((y, idx) => {
    const countyTotals = result.map(
      (r) =>
        r.year_detail[idx] || {
          ending_stock: 0,
          total_restock: 0,
          total_cull: 0,
        },
    );
    const ending = countyTotals.reduce((a, b) => a + b.ending_stock, 0);
    const restock = countyTotals.reduce((a, b) => a + b.total_restock, 0);
    const cull = countyTotals.reduce((a, b) => a + b.total_cull, 0);
    const prev =
      idx > 0
        ? result.reduce(
            (a, r) => a + (r.year_detail[idx - 1]?.ending_stock || 0),
            0,
          )
        : 0;
    const diff = prev > 0 ? ending - prev : 0;
    const diffPct = prev > 0 ? Math.round((diff * 10000) / prev) / 100 : 0;
    return {
      year: y,
      total_ending_stock: ending,
      total_restock: restock,
      total_cull: cull,
      yoy_change: diff,
      yoy_change_pct: diffPct,
    };
  });

  res.json(
    success({
      by_county: result,
      jurisdiction_totals: totals,
      latest_summary: {
        total_current: totals[totals.length - 1]?.total_ending_stock || 0,
        total_last_year: totals[totals.length - 2]?.total_ending_stock || 0,
        yoy_change: totals[totals.length - 1]?.yoy_change || 0,
        yoy_change_pct: totals[totals.length - 1]?.yoy_change_pct || 0,
      },
    }),
  );
});

router.get("/yearly-by-type", (req: Request, res: Response) => {
  const { county_id, years = 3 } = req.query;
  const yearCount = Number(years) || 3;
  const currentYear = new Date().getFullYear();
  const types = ["散户", "规模场", "龙头场"];

  const sql = `
    SELECT f.type,
      COALESCE(SUM(i.quantity), 0) AS current_stock,
      COUNT(*) AS farm_count
    FROM farms f
    LEFT JOIN inventory i ON i.farm_id = f.id
    ${county_id ? "WHERE f.county_id = ?" : ""}
    GROUP BY f.type
  `;
  const params = county_id ? [county_id] : [];
  const rows = db.prepare(sql).all(...params);

  const result = types.map((t) => {
    const row = (rows as any[]).find((r) => r.type === t) || {
      type: t,
      current_stock: 0,
      farm_count: 0,
    };
    return {
      type: t,
      farm_count: row.farm_count,
      current_stock: row.current_stock || 0,
    };
  });

  res.json(
    success({
      current_year: currentYear,
      by_type: result,
      total: result.reduce((a, b) => a + b.current_stock, 0),
    }),
  );
});

export default router;
