import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const { farm_id, county_id } = req.query;
  let sql = `
    SELECT i.*, f.name AS farm_name, c.name AS county_name, b.name AS breed_name, h.name AS house_name
    FROM inventory i
    LEFT JOIN farms f ON i.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON i.breed_id = b.id
    LEFT JOIN houses h ON i.house_id = h.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (farm_id) {
    sql += " AND i.farm_id = ?";
    params.push(farm_id);
  }
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  sql += " ORDER BY i.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.get("/summary", (req: Request, res: Response) => {
  const { county_id } = req.query;
  let sql = `
    SELECT
      f.county_id, c.name AS county_name,
      COALESCE(SUM(i.quantity), 0) AS total_stock,
      COUNT(DISTINCT f.id) AS farm_count,
      SUM(CASE WHEN f.type = '散户' THEN i.quantity ELSE 0 END) AS household_stock,
      SUM(CASE WHEN f.type = '规模场' THEN i.quantity ELSE 0 END) AS scale_stock,
      SUM(CASE WHEN f.type = '龙头场' THEN i.quantity ELSE 0 END) AS leading_stock
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN inventory i ON i.farm_id = f.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  sql += " GROUP BY f.county_id";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.post("/", (req: Request, res: Response) => {
  const { farm_id, house_id, breed_id, quantity, age_days } = req.body;
  if (!farm_id || !breed_id || quantity == null) {
    return res.json(fail("养殖场、品种、数量不能为空"));
  }
  const info = db
    .prepare(
      `
    INSERT INTO inventory (farm_id, house_id, breed_id, quantity, age_days)
    VALUES (?, ?, ?, ?, ?)
  `,
    )
    .run(farm_id, house_id || null, breed_id, quantity, age_days || 0);
  res.json(success({ id: info.lastInsertRowid }, "登记成功"));
});

router.put("/:id", (req: Request, res: Response) => {
  const { farm_id, house_id, breed_id, quantity, age_days } = req.body;
  const safeQty = Math.max(0, Number(quantity) || 0);
  db.prepare(
    `
    UPDATE inventory SET farm_id=?, house_id=?, breed_id=?, quantity=?, age_days=?
    WHERE id=?
  `,
  ).run(
    farm_id,
    house_id || null,
    breed_id,
    safeQty,
    age_days || 0,
    req.params.id,
  );
  res.json(success(null, "更新成功"));
});

router.delete("/:id", (req: Request, res: Response) => {
  db.prepare("DELETE FROM inventory WHERE id = ?").run(req.params.id);
  res.json(success(null, "删除成功"));
});

export default router;
