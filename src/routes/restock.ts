import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail, addDays, getYearMonth } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const { farm_id, county_id, start_date, end_date } = req.query;
  let sql = `
    SELECT r.*, f.name AS farm_name, c.name AS county_name,
      b.name AS breed_name, b.laying_age_days, h.name AS house_name
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON r.breed_id = b.id
    LEFT JOIN houses h ON r.house_id = h.id
    WHERE 1=1
  `;
  const params: any[] = [];
  if (farm_id) {
    sql += " AND r.farm_id = ?";
    params.push(farm_id);
  }
  if (county_id) {
    sql += " AND f.county_id = ?";
    params.push(county_id);
  }
  if (start_date) {
    sql += " AND r.arrival_date >= ?";
    params.push(start_date);
  }
  if (end_date) {
    sql += " AND r.arrival_date <= ?";
    params.push(end_date);
  }
  sql += " ORDER BY r.arrival_date DESC, r.id DESC";
  const rows = db.prepare(sql).all(...params);
  res.json(success(rows));
});

router.post("/", (req: Request, res: Response) => {
  const {
    farm_id,
    breed_id,
    quantity,
    house_id,
    arrival_date,
    unit_price,
    supplier,
    remark,
  } = req.body;
  if (!farm_id || !breed_id || !quantity || !arrival_date) {
    return res.json(fail("养殖场、品种、数量、进场日期不能为空"));
  }
  const breed = db
    .prepare("SELECT laying_age_days FROM breeds WHERE id = ?")
    .get(breed_id) as any;
  const layingAgeDays = breed?.laying_age_days || 120;
  const laying_date = addDays(arrival_date, layingAgeDays);

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `
      INSERT INTO restock_batches (farm_id, breed_id, quantity, house_id, arrival_date, laying_date, unit_price, supplier, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        farm_id,
        breed_id,
        quantity,
        house_id || null,
        arrival_date,
        laying_date,
        unit_price || null,
        supplier || null,
        remark || null,
      );

    const existing = db
      .prepare(
        "SELECT id, quantity FROM inventory WHERE farm_id = ? AND breed_id = ? AND (house_id = ? OR (house_id IS NULL AND ? IS NULL))",
      )
      .get(farm_id, breed_id, house_id || null, house_id || null) as any;

    if (existing) {
      db.prepare(
        "UPDATE inventory SET quantity = quantity + ? WHERE id = ?",
      ).run(quantity, existing.id);
    } else {
      db.prepare(
        `
        INSERT INTO inventory (farm_id, house_id, breed_id, quantity, age_days)
        VALUES (?, ?, ?, ?, 1)
      `,
      ).run(farm_id, house_id || null, breed_id, quantity);
    }

    const ym = getYearMonth(arrival_date);
    const mb = db
      .prepare(
        "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
      )
      .get(farm_id, breed_id, ym) as any;
    if (mb) {
      const newRestock = mb.restock_quantity + quantity;
      const newClosing = mb.opening_quantity + newRestock - mb.cull_quantity;
      db.prepare(
        "UPDATE monthly_balance SET restock_quantity = ?, closing_quantity = ? WHERE id = ?",
      ).run(newRestock, newClosing, mb.id);
    }

    return info.lastInsertRowid;
  });

  try {
    const id = tx();
    res.json(success({ id }, "补栏登记成功，已同步更新存栏"));
  } catch (e: any) {
    res.json(fail(e.message || "登记失败"));
  }
});

router.delete("/:id", (req: Request, res: Response) => {
  db.prepare("DELETE FROM restock_batches WHERE id = ?").run(req.params.id);
  res.json(success(null, "删除成功"));
});

export default router;
