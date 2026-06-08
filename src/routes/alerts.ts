import { Router, Request, Response } from "express";
import { db } from "../db";
import {
  success,
  getYearMonth,
  getNextYearMonths,
  addDays,
  getTodayStr,
} from "../utils";

const router = Router();

router.get("/low-stock", (req: Request, res: Response) => {
  const {
    county_id,
    ratio = 0.7,
    include_future_months = 4,
  } = req.query;
  const thresholdRatio = Number(ratio) || 0.7;
  const futureMonths = Math.max(0, Math.min(6, Number(include_future_months) || 4));

  let stockSql = `
    SELECT f.id, f.name, f.type, f.registered_scale, f.contact, f.phone,
      c.id AS county_id, c.name AS county_name,
      COALESCE(SUM(i.quantity), 0) AS current_stock
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN inventory i ON i.farm_id = f.id
    WHERE f.registered_scale > 0
  `;
  const params: any[] = [];
  if (county_id) {
    stockSql += " AND f.county_id = ?";
    params.push(county_id);
  }
  stockSql += " GROUP BY f.id";
  const farms = db.prepare(stockSql).all(...params) as any[];

  const today = getTodayStr();
  const futureCutoff = futureMonths > 0 ? addDays(today, futureMonths * 30) : null;

  const futureLayingByFarm: Record<number, number> = {};
  if (futureMonths > 0) {
    let futureSql = `
      SELECT r.farm_id,
        COALESCE(SUM(CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END), 0) AS future_qty
      FROM restock_batches r
      LEFT JOIN breeds b ON r.breed_id = b.id
      WHERE r.status != '已结束'
        AND COALESCE(r.actual_laying_date, r.laying_date) IS NOT NULL
        AND COALESCE(r.actual_laying_date, r.laying_date) <= ?
    `;
    const fParams: any[] = [futureCutoff];
    if (county_id) {
      futureSql += " AND r.farm_id IN (SELECT id FROM farms WHERE county_id = ?)";
      fParams.push(county_id);
    }
    futureSql += " GROUP BY r.farm_id";
    const futureRows = db.prepare(futureSql).all(...fParams) as any[];
    for (const fr of futureRows) {
      futureLayingByFarm[Number(fr.farm_id)] = Number(fr.future_qty);
    }
  }

  const enriched = farms.map((f) => {
    const futureQty = futureLayingByFarm[f.id] || 0;
    const effectiveStock = f.current_stock + futureQty;
    const stockRatioPct = f.registered_scale > 0
      ? Math.round((effectiveStock * 10000) / f.registered_scale) / 100
      : 0;
    const currentRatioPct = f.registered_scale > 0
      ? Math.round((f.current_stock * 10000) / f.registered_scale) / 100
      : 0;
    const targetStock = Math.round(f.registered_scale * thresholdRatio);
    const suggestedRestock = Math.max(0, targetStock - effectiveStock);
    const currentGap = Math.max(0, targetStock - f.current_stock);
    let alertLevel: 'normal' | 'warning' | 'danger' = 'normal';
    if (currentRatioPct < thresholdRatio * 50) {
      alertLevel = 'danger';
    } else if (currentRatioPct < thresholdRatio * 100) {
      alertLevel = 'warning';
    }
    return {
      ...f,
      future_laying_months: futureMonths,
      future_laying_quantity: futureQty,
      effective_stock: effectiveStock,
      current_stock_ratio_pct: currentRatioPct,
      effective_stock_ratio_pct: stockRatioPct,
      target_stock: targetStock,
      current_gap: currentGap,
      effective_gap: suggestedRestock,
      suggested_restock: suggestedRestock,
      threshold: `${Math.round(thresholdRatio * 100)}%`,
      alert_level: alertLevel,
      needs_restock: effectiveStock < targetStock,
    };
  });

  const lowStockFarms = enriched.filter(
    (f) => f.effective_stock_ratio_pct < thresholdRatio * 100,
  ).sort((a, b) => a.effective_stock_ratio_pct - b.effective_stock_ratio_pct);

  res.json(
    success({
      threshold_ratio: thresholdRatio,
      include_future_months: futureMonths,
      count: lowStockFarms.length,
      total_farms: enriched.length,
      danger_count: lowStockFarms.filter((f) => f.alert_level === 'danger').length,
      warning_count: lowStockFarms.filter((f) => f.alert_level === 'warning').length,
      total_suggested_restock: lowStockFarms.reduce(
        (s, f) => s + f.suggested_restock,
        0,
      ),
      farms: lowStockFarms,
    }),
  );
});

router.get("/restock-recommendations", (req: Request, res: Response) => {
  const {
    county_id,
    ratio = 0.7,
    urgency_days = 60,
  } = req.query;
  const thresholdRatio = Number(ratio) || 0.7;
  const urgencyDays = Number(urgency_days) || 60;
  const today = getTodayStr();

  let farmSql = `
    SELECT f.id, f.name, f.type, f.registered_scale, f.contact, f.phone, f.address,
      c.id AS county_id, c.name AS county_name
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE f.registered_scale > 0
  `;
  const farmParams: any[] = [];
  if (county_id) {
    farmSql += " AND f.county_id = ?";
    farmParams.push(county_id);
  }
  const farms = db.prepare(farmSql).all(...farmParams) as any[];

  const farmIds = farms.map((f) => f.id);
  const placeholders = farmIds.map(() => '?').join(',');

  const currentStockByFarm: Record<number, number> = {};
  const stockByFarmBreed: Record<number, Record<number, number>> = {};
  if (farmIds.length > 0) {
    const stockRows = db.prepare(
      `SELECT farm_id, breed_id, SUM(quantity) AS qty FROM inventory
       WHERE farm_id IN (${placeholders}) GROUP BY farm_id, breed_id`,
    ).all(...farmIds) as any[];
    for (const s of stockRows) {
      currentStockByFarm[s.farm_id] = (currentStockByFarm[s.farm_id] || 0) + s.qty;
      if (!stockByFarmBreed[s.farm_id]) stockByFarmBreed[s.farm_id] = {};
      stockByFarmBreed[s.farm_id][s.breed_id] = s.qty;
    }
  }

  const futureLayingByFarm: Record<number, number> = {};
  const futureLayingByFarmBreed: Record<number, Record<number, number>> = {};
  const upcomingBatchesByFarm: Record<number, any[]> = {};
  if (farmIds.length > 0) {
    const batchRows = db.prepare(
      `SELECT r.farm_id, r.breed_id, r.quantity, r.remaining_quantity,
              r.arrival_date, r.laying_date, r.actual_laying_date, r.status,
              b.name AS breed_name, b.laying_age_days
       FROM restock_batches r
       LEFT JOIN breeds b ON r.breed_id = b.id
       WHERE r.farm_id IN (${placeholders}) AND r.status != '已结束'
       ORDER BY COALESCE(r.actual_laying_date, r.laying_date) ASC`,
    ).all(...farmIds) as any[];
    for (const br of batchRows) {
      const layingDate = br.actual_laying_date || br.laying_date;
      const qty = br.remaining_quantity || br.quantity;
      futureLayingByFarm[br.farm_id] = (futureLayingByFarm[br.farm_id] || 0) + qty;
      if (!futureLayingByFarmBreed[br.farm_id]) futureLayingByFarmBreed[br.farm_id] = {};
      futureLayingByFarmBreed[br.farm_id][br.breed_id] =
        (futureLayingByFarmBreed[br.farm_id][br.breed_id] || 0) + qty;
      if (!upcomingBatchesByFarm[br.farm_id]) upcomingBatchesByFarm[br.farm_id] = [];
      upcomingBatchesByFarm[br.farm_id].push({ ...br, effective_laying_date: layingDate });
    }
  }

  const recommendations: any[] = [];
  for (const farm of farms) {
    const fid = farm.id;
    const currentStock = currentStockByFarm[fid] || 0;
    const futureStock = futureLayingByFarm[fid] || 0;
    const effectiveStock = currentStock + futureStock;
    const targetStock = Math.round(farm.registered_scale * thresholdRatio);
    const gap = Math.max(0, targetStock - effectiveStock);

    if (effectiveStock < targetStock || currentStock < targetStock * 0.8) {
      const currentRatio = farm.registered_scale > 0
        ? Math.round((currentStock * 10000) / farm.registered_scale) / 100
        : 0;
      const effectiveRatio = farm.registered_scale > 0
        ? Math.round((effectiveStock * 10000) / farm.registered_scale) / 100
        : 0;

      let urgency: 'low' | 'medium' | 'high' | 'critical' = 'low';
      if (currentRatio < thresholdRatio * 30) urgency = 'critical';
      else if (currentRatio < thresholdRatio * 50) urgency = 'high';
      else if (currentRatio < thresholdRatio * 80) urgency = 'medium';

      const breedRecommendations: any[] = [];
      const breedStock = stockByFarmBreed[fid] || {};
      const breedFuture = futureLayingByFarmBreed[fid] || {};
      const breedIds = new Set([
        ...Object.keys(breedStock).map(Number),
        ...Object.keys(breedFuture).map(Number),
      ]);
      for (const bid of breedIds) {
        const bs = breedStock[bid] || 0;
        const bf = breedFuture[bid] || 0;
        const total = bs + bf;
        if (total > 0) {
          const breedRatio = total / (effectiveStock || 1);
          breedRecommendations.push({
            breed_id: bid,
            suggested_ratio: Math.round(breedRatio * 100) / 100,
            suggested_quantity: Math.round(gap * breedRatio),
          });
        }
      }

      recommendations.push({
        farm_id: farm.id,
        farm_name: farm.name,
        county_id: farm.county_id,
        county_name: farm.county_name,
        farm_type: farm.type,
        registered_scale: farm.registered_scale,
        current_stock: currentStock,
        future_laying_quantity: futureStock,
        effective_stock: effectiveStock,
        target_stock: targetStock,
        current_stock_ratio_pct: currentRatio,
        effective_stock_ratio_pct: effectiveRatio,
        threshold_pct: Math.round(thresholdRatio * 100),
        gap_quantity: gap,
        urgency,
        upcoming_batches: upcomingBatchesByFarm[fid] || [],
        breed_recommendations: breedRecommendations,
        contact: farm.contact,
        phone: farm.phone,
        address: farm.address,
      });
    }
  }

  recommendations.sort((a, b) => {
    const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
    const ao = order[a.urgency as string] ?? 99;
    const bo = order[b.urgency as string] ?? 99;
    if (ao !== bo) return ao - bo;
    return a.effective_stock_ratio_pct - b.effective_stock_ratio_pct;
  });

  res.json(
    success({
      threshold_ratio: thresholdRatio,
      urgency_days: urgencyDays,
      as_of_date: today,
      total_farms: farms.length,
      recommendation_count: recommendations.length,
      total_gap: recommendations.reduce((s, r) => s + r.gap_quantity, 0),
      critical_count: recommendations.filter((r) => r.urgency === 'critical').length,
      high_count: recommendations.filter((r) => r.urgency === 'high').length,
      medium_count: recommendations.filter((r) => r.urgency === 'medium').length,
      recommendations,
    }),
  );
});

router.get("/summary", (req: Request, res: Response) => {
  const { county_id, ratio = 0.7 } = req.query;
  const thresholdRatio = Number(ratio) || 0.7;

  let sql = `
    SELECT
      COUNT(*) AS total_farms,
      SUM(f.registered_scale) AS total_registered,
      COALESCE(SUM((SELECT SUM(i.quantity) FROM inventory i WHERE i.farm_id = f.id)), 0) AS total_stock
    FROM farms f
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " WHERE f.county_id = ?";
    params.push(county_id);
  }

  const row = db.prepare(sql).get(...params) as any;

  let farmDetailSql = `
    SELECT f.id, f.name, f.type, f.registered_scale,
      COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.farm_id = f.id), 0) AS current_stock
    FROM farms f
  `;
  const fdParams: any[] = [];
  if (county_id) {
    farmDetailSql += " WHERE f.county_id = ?";
    fdParams.push(county_id);
  }
  const farmDetails = db.prepare(farmDetailSql).all(...fdParams) as any[];

  const today = getTodayStr();
  const futureCutoff = addDays(today, 120);
  const futureLayingByFarm: Record<number, number> = {};
  const farmIds = farmDetails.map((f) => f.id);
  if (farmIds.length > 0) {
    const ph = farmIds.map(() => '?').join(',');
    const futureRows = db.prepare(
      `SELECT r.farm_id,
        COALESCE(SUM(CASE WHEN r.remaining_quantity > 0 THEN r.remaining_quantity ELSE r.quantity END), 0) AS qty
       FROM restock_batches r
       WHERE r.farm_id IN (${ph}) AND r.status != '已结束'
         AND COALESCE(r.actual_laying_date, r.laying_date) <= ?
       GROUP BY r.farm_id`,
    ).all(...farmIds, futureCutoff) as any[];
    for (const fr of futureRows) {
      futureLayingByFarm[fr.farm_id] = fr.qty;
    }
  }

  let lowStockFarms = 0;
  let totalEffective = 0;
  for (const fd of farmDetails) {
    const eff = fd.current_stock + (futureLayingByFarm[fd.id] || 0);
    totalEffective += eff;
    if (fd.registered_scale > 0 && eff < fd.registered_scale * thresholdRatio) {
      lowStockFarms++;
    }
  }

  let byTypeSql = `
    SELECT f.type,
      COUNT(*) AS farm_count,
      SUM(f.registered_scale) AS total_registered
    FROM farms f
  `;
  const typeParams: any[] = [];
  if (county_id) {
    byTypeSql += " WHERE f.county_id = ?";
    typeParams.push(county_id);
  }
  byTypeSql += " GROUP BY f.type";
  const byType = db.prepare(byTypeSql).all(...typeParams) as any[];

  const byTypeWithStats = byType.map((t) => {
    const typeFarms = farmDetails.filter((f) => f.type === t.type);
    const typeStock = typeFarms.reduce((s, f) => s + f.current_stock, 0);
    const typeFuture = typeFarms.reduce(
      (s, f) => s + (futureLayingByFarm[f.id] || 0),
      0,
    );
    const typeEffective = typeStock + typeFuture;
    const typeLow = typeFarms.filter(
      (f) =>
        f.registered_scale > 0 &&
        (f.current_stock + (futureLayingByFarm[f.id] || 0)) <
          f.registered_scale * thresholdRatio,
    ).length;
    return {
      ...t,
      current_stock: typeStock,
      future_laying: typeFuture,
      effective_stock: typeEffective,
      low_stock_count: typeLow,
      effective_ratio_pct:
        t.total_registered > 0
          ? Math.round((typeEffective * 10000) / t.total_registered) / 100
          : 0,
    };
  });

  res.json(
    success({
      ...row,
      future_laying_4m: Object.values(futureLayingByFarm).reduce(
        (s, v) => s + v,
        0,
      ),
      total_effective_stock: totalEffective,
      low_stock_farms: lowStockFarms,
      low_stock_ratio:
        row.total_farms > 0
          ? Math.round((lowStockFarms * 10000) / row.total_farms) / 100
          : 0,
      overall_stock_ratio:
        row.total_registered > 0
          ? Math.round((row.total_stock * 10000) / row.total_registered) / 100
          : 0,
      overall_effective_ratio:
        row.total_registered > 0
          ? Math.round((totalEffective * 10000) / row.total_registered) / 100
          : 0,
      by_type: byTypeWithStats,
    }),
  );
});

export default router;
