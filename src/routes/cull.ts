import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail, getYearMonth } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const { farm_id, county_id, start_date, end_date } = req.query;
  let sql = `
    SELECT cr.*, f.name AS farm_name, c.name AS county_name,
      b.name AS breed_name, h.name AS house_name
    FROM cull_records cr
    LEFT JOIN farms f ON cr.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON cr.breed_id = b.id
    LEFT JOIN houses h ON cr.house_id = h.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (farm_id) {
    sql += " AND cr.farm_id = ?";
    params.push(farm_id);
  }
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  if (start_date) {
    sql += " AND cr.cull_date >= ?";
    params.push(start_date);
  }
  if (end_date) {
    sql += " AND cr.cull_date <= ?";
    params.push(end_date);
  }
  sql += " ORDER BY cr.cull_date DESC, cr.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.post("/", (req: Request, res: Response) => {
  const { farm_id, breed_id, quantity, house_id, cull_date, reason, remark } =
    req.body;
  if (!farm_id || !breed_id || !quantity || !cull_date) {
    return res.json(fail("养殖场、品种、数量、淘汰日期不能为空"));
  }

  const tx = db.transaction(() => {
    const inv = db
      .prepare(
        `
      SELECT id, quantity FROM inventory
      WHERE farm_id = ? AND breed_id = ? AND (house_id = ? OR house_id IS NULL)
      ORDER BY quantity DESC LIMIT 1
    `,
      )
      .get(farm_id, breed_id, house_id || null) as any;

    if (!inv || inv.quantity < quantity) {
      throw new Error(`存栏不足，当前存栏${inv?.quantity || 0}羽`);
    }

    const info = db
      .prepare(
        `
      INSERT INTO cull_records (farm_id, breed_id, quantity, house_id, cull_date, reason, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        farm_id,
        breed_id,
        quantity,
        house_id || null,
        cull_date,
        reason || null,
        remark || null,
      );

    db.prepare("UPDATE inventory SET quantity = quantity - ? WHERE id = ?").run(
      quantity,
      inv.id,
    );

    const ym = getYearMonth(cull_date);
    const mb = db
      .prepare(
        "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
      )
      .get(farm_id, breed_id, ym) as any;
    if (mb) {
      const newCull = mb.cull_quantity + quantity;
      const newClosing = mb.opening_quantity + mb.restock_quantity - newCull;
      db.prepare(
        "UPDATE monthly_balance SET cull_quantity = ?, closing_quantity = ? WHERE id = ?",
      ).run(newCull, newClosing, mb.id);
    }

    return info.lastInsertRowid;
  });

  try {
    const id = tx();
    res.json(success({ id }, "淘汰登记成功，已同步核减存栏"));
  } catch (e: any) {
    res.json(fail(e.message || "登记失败"));
  }
});

router.delete("/:id", (req: Request, res: Response) => {
  db.prepare("DELETE FROM cull_records WHERE id = ?").run(req.params.id);
  res.json(success(null, "删除成功"));
});

export default router;
