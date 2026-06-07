import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const { county_id, type, keyword } = req.query;
  let sql = `
    SELECT f.*, c.name AS county_name,
      (SELECT COALESCE(SUM(i.quantity), 0) FROM inventory i WHERE i.farm_id = f.id) AS current_stock,
      (SELECT COUNT(*) FROM houses h WHERE h.farm_id = f.id) AS house_count
    FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  if (type) {
    sql += " AND f.type = ?";
    params.push(type);
  }
  if (keyword) {
    sql += " AND f.name LIKE ?";
    params.push(`%${keyword}%`);
  }
  sql += " ORDER BY f.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.get("/stats", (req: Request, res: Response) => {
  const { county_id } = req.query;
  let sql = `
    SELECT type, COUNT(*) AS farm_count, COALESCE(SUM(registered_scale), 0) AS total_registered
    FROM farms WHERE 1=1
  `;
  const params: any[] = [];
  if (county_id) {
    sql += " AND county_id = ?";
    params.push(county_id);
  }
  sql += " GROUP BY type";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.get("/:id", (req: Request, res: Response) => {
  const row = db
    .prepare(
      `
    SELECT f.*, c.name AS county_name FROM farms f
    LEFT JOIN counties c ON f.county_id = c.id
    WHERE f.id = ?
  `,
    )
    .get(req.params.id);
  if (!row) return res.json(fail("养殖场不存在"));
  res.json(success(row));
});

router.post("/", (req: Request, res: Response) => {
  const { county_id, name, type, registered_scale, contact, phone, address } =
    req.body;
  if (!county_id || !name || !type) {
    return res.json(fail("所属区县、场名、类型不能为空"));
  }
  try {
    const info = db
      .prepare(
        `
      INSERT INTO farms (county_id, name, type, registered_scale, contact, phone, address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        county_id,
        name,
        type,
        registered_scale || 0,
        contact || null,
        phone || null,
        address || null,
      );
    res.json(success({ id: info.lastInsertRowid }, "添加成功"));
  } catch (e: any) {
    res.json(fail(e.message || "添加失败"));
  }
});

router.put("/:id", (req: Request, res: Response) => {
  const { county_id, name, type, registered_scale, contact, phone, address } =
    req.body;
  const { id } = req.params;
  try {
    db.prepare(
      `
      UPDATE farms SET county_id=?, name=?, type=?, registered_scale=?, contact=?, phone=?, address=?
      WHERE id=?
    `,
    ).run(
      county_id,
      name,
      type,
      registered_scale || 0,
      contact || null,
      phone || null,
      address || null,
      id,
    );
    res.json(success(null, "更新成功"));
  } catch (e: any) {
    res.json(fail(e.message || "更新失败"));
  }
});

router.delete("/:id", (req: Request, res: Response) => {
  db.prepare("DELETE FROM farms WHERE id = ?").run(req.params.id);
  res.json(success(null, "删除成功"));
});

router.get("/:id/houses", (req: Request, res: Response) => {
  const rows = db
    .prepare("SELECT * FROM houses WHERE farm_id = ? ORDER BY name")
    .all(req.params.id);
  res.json(success(rows));
});

router.post("/:id/houses", (req: Request, res: Response) => {
  const { name, capacity } = req.body;
  if (!name) return res.json(fail("栏舍名称不能为空"));
  try {
    const info = db
      .prepare("INSERT INTO houses (farm_id, name, capacity) VALUES (?, ?, ?)")
      .run(req.params.id, name, capacity || 0);
    res.json(success({ id: info.lastInsertRowid }, "添加成功"));
  } catch (e: any) {
    res.json(fail(e.message || "添加失败"));
  }
});

export default router;
