import { Router, Request, Response } from "express";
import { db } from "../db";
import {
  success,
  getNextYearMonths,
  getYearMonth,
  calcBatchStatus,
  getTodayStr,
} from "../utils";

const router = Router();

router.get("/yearly", (req: Request, res: Response) => {
  const { county_id, years = 3 } = req.query;
  const yearCount = Number(years) || 3;
  const currentYear = new Date().getFullYear();
  const yearList: number[] = [];
  for (let i = yearCount - 1; i >= 0; i--) yearList.push(currentYear - i);

  let monthlySql = `
    SELECT mb.year_month, f.county_id, c.name AS county_name,
      SUM(mb.opening_quantity) AS opening_stock,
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

  const byCountyMonth: Record<
    string,
    Record<
      string,
      { opening: number; closing: number; restock: number; cull: number }
    >
  > = {};
  for (const m of monthly) {
    const cid = String(m.county_id);
    const ym = m.year_month;
    if (!byCountyMonth[cid]) byCountyMonth[cid] = {};
    byCountyMonth[cid][ym] = {
      opening: m.opening_stock || 0,
      closing: m.closing_stock || 0,
      restock: m.restock_total || 0,
      cull: m.cull_total || 0,
    };
  }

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

  const countyIds = Object.keys(stockMap);
  const result: any[] = [];
  for (const cid of countyIds) {
    const s = stockMap[cid];
    const yearData: any[] = [];
    let prevEnding: number | null = null;
    for (const y of yearList) {
      const janKey = `${y}-01`;
      const decKey = `${y}-12`;
      const cm = byCountyMonth[cid] || {};

      let yearRestock = 0;
      let yearCull = 0;
      for (let mm = 1; mm <= 12; mm++) {
        const mk = `${y}-${String(mm).padStart(2, "0")}`;
        if (cm[mk]) {
          yearRestock += cm[mk].restock || 0;
          yearCull += cm[mk].cull || 0;
        }
      }

      let opening = 0;
      if (cm[janKey]) {
        opening = cm[janKey].opening || 0;
      } else {
        const lastYear = y - 1;
        const lastDec = `${lastYear}-12`;
        if (cm[lastDec]) opening = cm[lastDec].closing || 0;
      }
      opening = Math.max(0, opening);

      let ending = opening + yearRestock - yearCull;
      if (cm[decKey] && y !== currentYear) {
        ending = Math.max(ending, cm[decKey].closing || 0);
      }
      if (y === currentYear) {
        ending = s.current_stock;
      }
      ending = Math.max(0, ending);

      const diff = prevEnding !== null ? ending - prevEnding : 0;
      const diffPct =
        prevEnding && prevEnding > 0
          ? Math.round((diff * 10000) / prevEnding) / 100
          : 0;
      yearData.push({
        year: y,
        opening_stock: opening,
        ending_stock: ending,
        total_restock: yearRestock,
        total_cull: yearCull,
        net_change: yearRestock - yearCull,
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
          opening_stock: 0,
          ending_stock: 0,
          total_restock: 0,
          total_cull: 0,
        },
    );
    const opening = countyTotals.reduce(
      (a, b) => a + (b.opening_stock || 0),
      0,
    );
    const ending = countyTotals.reduce((a, b) => a + (b.ending_stock || 0), 0);
    const restock = countyTotals.reduce(
      (a, b) => a + (b.total_restock || 0),
      0,
    );
    const cull = countyTotals.reduce((a, b) => a + (b.total_cull || 0), 0);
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
      total_opening_stock: opening,
      total_ending_stock: ending,
      total_restock: restock,
      total_cull: cull,
      total_net_change: restock - cull,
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

router.get("/batch-overview", (req: Request, res: Response) => {
  const { county_id } = req.query;

  let batchSql = `
    SELECT r.id, r.farm_id, r.breed_id, r.quantity, r.remaining_quantity,
      r.arrival_date, r.laying_date, r.actual_laying_date, r.status,
      b.laying_age_days, b.name AS breed_name,
      f.county_id, c.name AS county_name, f.name AS farm_name, f.type AS farm_type
    FROM restock_batches r
    LEFT JOIN breeds b ON r.breed_id = b.id
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE r.status != '已结束'
  `;
  const params: any[] = [];
  if (county_id) {
    batchSql += " AND f.county_id = ?";
    params.push(county_id);
  }
  const batches = db.prepare(batchSql).all(...params) as any[];

  const enriched = batches.map((b) => {
    const layingAgeDays = b.laying_age_days || 120;
    const status = calcBatchStatus(
      b.arrival_date,
      layingAgeDays,
      b.actual_laying_date,
    );
    return { ...b, computed_status: status };
  });

  const byStatus: Record<
    string,
    { count: number; quantity: number; remaining: number }
  > = {
    育雏期: { count: 0, quantity: 0, remaining: 0 },
    育成期: { count: 0, quantity: 0, remaining: 0 },
    已开产: { count: 0, quantity: 0, remaining: 0 },
  };

  for (const b of enriched) {
    const s = b.computed_status;
    if (byStatus[s]) {
      byStatus[s].count++;
      byStatus[s].quantity += b.quantity || 0;
      byStatus[s].remaining += b.remaining_quantity || b.quantity || 0;
    }
  }

  const byBreed: Record<
    string,
    {
      breed_id: number;
      breed_name: string;
      count: number;
      quantity: number;
      by_status: Record<string, number>;
    }
  > = {};
  for (const b of enriched) {
    const bid = String(b.breed_id);
    if (!byBreed[bid]) {
      byBreed[bid] = {
        breed_id: b.breed_id,
        breed_name: b.breed_name,
        count: 0,
        quantity: 0,
        by_status: { 育雏期: 0, 育成期: 0, 已开产: 0 },
      };
    }
    byBreed[bid].count++;
    byBreed[bid].quantity += b.remaining_quantity || b.quantity || 0;
    if (byBreed[bid].by_status[b.computed_status] !== undefined) {
      byBreed[bid].by_status[b.computed_status] +=
        b.remaining_quantity || b.quantity || 0;
    }
  }

  const monthList = getNextYearMonths(6);
  const byMonthLaying: Record<
    string,
    { month: string; quantity: number; by_breed: Record<string, number> }
  > = {};
  for (const m of monthList) {
    byMonthLaying[m] = { month: m, quantity: 0, by_breed: {} };
  }
  for (const b of enriched) {
    if (b.computed_status === "已开产") continue;
    const layingDate = b.actual_laying_date || b.laying_date;
    if (!layingDate) continue;
    const m = getYearMonth(layingDate);
    if (!byMonthLaying[m]) continue;
    const qty = b.remaining_quantity || b.quantity || 0;
    byMonthLaying[m].quantity += qty;
    const bid = String(b.breed_id);
    byMonthLaying[m].by_breed[bid] =
      (byMonthLaying[m].by_breed[bid] || 0) + qty;
  }

  res.json(
    success({
      as_of_date: getTodayStr(),
      total_active_batches: enriched.length,
      total_active_quantity: enriched.reduce(
        (s, b) => s + (b.remaining_quantity || b.quantity || 0),
        0,
      ),
      by_status: byStatus,
      by_breed: Object.values(byBreed),
      upcoming_laying_6m: monthList.map((m) => ({
        month: byMonthLaying[m].month,
        expected_laying_quantity: byMonthLaying[m].quantity,
        by_breed: Object.entries(byMonthLaying[m].by_breed).map(
          ([bid, qty]) => ({
            breed_id: Number(bid),
            quantity: qty,
          }),
        ),
      })),
    }),
  );
});

router.get("/pipeline", (req: Request, res: Response) => {
  const { county_id } = req.query;

  let sql = `
    SELECT
      (SELECT COALESCE(SUM(CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END), 0)
       FROM restock_batches r
       LEFT JOIN farms f ON r.farm_id = f.id
       LEFT JOIN breeds b ON r.breed_id = b.id
       WHERE r.status != '已结束'
         AND (
           (r.actual_laying_date IS NULL AND DATE('now', 'localtime') < DATE(r.arrival_date, '+' || b.laying_age_days || ' days'))
           OR (r.actual_laying_date IS NOT NULL AND DATE('now', 'localtime') < r.actual_laying_date)
         )
         ${county_id ? " AND f.county_id = ?" : ""}
      ) AS pre_laying_total,

      (SELECT COALESCE(SUM(CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END), 0)
       FROM restock_batches r
       LEFT JOIN farms f ON r.farm_id = f.id
       LEFT JOIN breeds b ON r.breed_id = b.id
       WHERE r.status != '已结束'
         AND (
           (r.actual_laying_date IS NULL AND DATE('now', 'localtime') >= DATE(r.arrival_date, '+' || b.laying_age_days || ' days'))
           OR (r.actual_laying_date IS NOT NULL AND DATE('now', 'localtime') >= r.actual_laying_date)
         )
         ${county_id ? " AND f.county_id = ?" : ""}
      ) AS laying_total,

      (SELECT COALESCE(SUM(i.quantity), 0)
       FROM inventory i
       LEFT JOIN farms f ON i.farm_id = f.id
       ${county_id ? "WHERE f.county_id = ?" : ""}
      ) AS inventory_total,

      (SELECT COALESCE(SUM(f.registered_scale), 0)
       FROM farms f
       ${county_id ? "WHERE f.county_id = ?" : ""}
      ) AS registered_total
  `;
  const params = county_id ? [county_id, county_id, county_id, county_id] : [];

  const row = db.prepare(sql).get(...params) as any;

  let breedPipelineSql = `
    SELECT b.id AS breed_id, b.name AS breed_name,
      COALESCE(SUM(CASE WHEN
        (r.actual_laying_date IS NULL AND DATE('now', 'localtime') < DATE(r.arrival_date, '+' || b.laying_age_days || ' days'))
        OR (r.actual_laying_date IS NOT NULL AND DATE('now', 'localtime') < r.actual_laying_date)
      THEN CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END ELSE 0 END), 0) AS pre_laying,
      COALESCE(SUM(CASE WHEN
        (r.actual_laying_date IS NULL AND DATE('now', 'localtime') >= DATE(r.arrival_date, '+' || b.laying_age_days || ' days'))
        OR (r.actual_laying_date IS NOT NULL AND DATE('now', 'localtime') >= r.actual_laying_date)
      THEN CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END ELSE 0 END), 0) AS from_batches_laying,
      COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.breed_id = b.id
        ${county_id ? " AND i.farm_id IN (SELECT id FROM farms WHERE county_id = ?)" : ""}
      ), 0) AS in_inventory
    FROM breeds b
    LEFT JOIN (SELECT * FROM restock_batches r WHERE r.status != '已结束') r ON 1=1
    LEFT JOIN farms f ON r.farm_id = f.id
    ${county_id ? "WHERE f.county_id = ? OR f.county_id IS NULL" : ""}
    GROUP BY b.id, b.name
  `;
  const bpParams = county_id ? [county_id, county_id] : [];
  const breedPipeline = db.prepare(breedPipelineSql).all(...bpParams) as any[];

  res.json(
    success({
      as_of_date: getTodayStr(),
      summary: {
        pre_laying_pipeline: row.pre_laying_total || 0,
        laying_from_batches: row.laying_total || 0,
        total_inventory: row.inventory_total || 0,
        total_registered: row.registered_total || 0,
        coverage_pct:
          row.registered_total > 0
            ? Math.round(
                ((row.inventory_total || 0) * 10000) / row.registered_total,
              ) / 100
            : 0,
        pipeline_plus_inventory:
          (row.pre_laying_total || 0) + (row.inventory_total || 0),
      },
      by_breed: breedPipeline.map((b) => ({
        ...b,
        total_pipeline: (b.pre_laying || 0) + (b.from_batches_laying || 0),
        total_effective:
          (b.pre_laying || 0) +
          (b.from_batches_laying || 0) +
          (b.in_inventory || 0),
      })),
    }),
  );
});

export default router;
