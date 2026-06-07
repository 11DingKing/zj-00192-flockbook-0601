import { Router, Request, Response } from "express";
import { db } from "../db";
import { success } from "../utils";

const router = Router();

router.get("/low-stock", (req: Request, res: Response) => {
  const { county_id, ratio = 0.7 } = req.query;
  const thresholdRatio = Number(ratio) || 0.7;

  let sql = `
    SELECT f.id, f.name, f.type, f.registered_scale,
      c.id AS county_id, c.name AS county_name,
      COALESCE(SUM(i.quantity), 0) AS current_stock,
      ROUND(
        CASE WHEN f.registered_scale > 0
          THEN COALESCE(SUM(i.quantity), 0) * 100.0 / f.registered_scale
          ELSE 0 END,
        2
      ) AS stock_ratio_pct
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN inventory i ON i.farm_id = f.id
    WHERE f.registered_scale > 0
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  sql += `
    GROUP BY f.id
    HAVING stock_ratio_pct < ? * 100
    ORDER BY stock_ratio_pct ASC
  `;
  params.push(thresholdRatio);

  const rows = db.prepare(sql).all(...params);
  const enriched = (rows as any[]).map((r) => ({
    ...r,
    suggested_restock: Math.max(
      0,
      Math.round(r.registered_scale * thresholdRatio - r.current_stock),
    ),
    threshold: `${Math.round(thresholdRatio * 100)}%`,
  }));

  res.json(
    success({
      threshold_ratio: thresholdRatio,
      count: enriched.length,
      farms: enriched,
    }),
  );
});

router.get("/summary", (req: Request, res: Response) => {
  const { county_id, ratio = 0.7 } = req.query;
  const thresholdRatio = Number(ratio) || 0.7;

  let sql = `
    SELECT
      COUNT(*) AS total_farms,
      COUNT(CASE WHEN f.registered_scale > 0 AND
        COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.farm_id = f.id), 0)
        < f.registered_scale * ? THEN 1 END) AS low_stock_farms,
      SUM(f.registered_scale) AS total_registered,
      COALESCE(SUM((SELECT SUM(i.quantity) FROM inventory i WHERE i.farm_id = f.id)), 0) AS total_stock
    FROM farms f
  `;
  const params: any[] = [thresholdRatio];
  if (county_id) {
    sql += " WHERE f.county_id = ?";
    params.push(county_id);
  }

  const row = db.prepare(sql).get(...params) as any;

  let byTypeSql = `
    SELECT f.type,
      COUNT(*) AS farm_count,
      COUNT(CASE WHEN f.registered_scale > 0 AND
        COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.farm_id = f.id), 0)
        < f.registered_scale * ? THEN 1 END) AS low_stock_count
    FROM farms f
  `;
  const typeParams: any[] = [thresholdRatio];
  if (county_id) {
    byTypeSql += " WHERE f.county_id = ?";
    typeParams.push(county_id);
  }
  byTypeSql += " GROUP BY f.type";
  const byType = db.prepare(byTypeSql).all(...typeParams);

  res.json(
    success({
      ...row,
      low_stock_ratio:
        row.total_farms > 0
          ? Math.round((row.low_stock_farms * 10000) / row.total_farms) / 100
          : 0,
      overall_stock_ratio:
        row.total_registered > 0
          ? Math.round((row.total_stock * 10000) / row.total_registered) / 100
          : 0,
      by_type: byType,
    }),
  );
});

export default router;
