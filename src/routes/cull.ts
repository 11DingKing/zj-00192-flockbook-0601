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
  if (quantity <= 0) {
    return res.json(fail("淘汰数量必须大于 0"));
  }

  const tx = db.transaction(() => {
    let invList: any[];
    if (house_id) {
      invList = db
        .prepare(
          `SELECT id, quantity FROM inventory
           WHERE farm_id = ? AND breed_id = ? AND house_id = ?
           ORDER BY quantity DESC`,
        )
        .all(farm_id, breed_id, house_id) as any[];
    } else {
      invList = db
        .prepare(
          `SELECT id, quantity FROM inventory
           WHERE farm_id = ? AND breed_id = ?
           ORDER BY quantity DESC`,
        )
        .all(farm_id, breed_id) as any[];
    }

    const totalStock = invList.reduce((s, r) => s + (r.quantity || 0), 0);
    if (totalStock < quantity) {
      throw new Error(
        `存栏不足，当前${house_id ? "指定鸡舍" : "该场该品种"}存栏共${totalStock}羽`,
      );
    }

    let remaining = quantity;
    for (const inv of invList) {
      if (remaining <= 0) break;
      const deduct = Math.min(remaining, inv.quantity);
      db.prepare(
        "UPDATE inventory SET quantity = quantity - ? WHERE id = ?",
      ).run(deduct, inv.id);
      remaining -= deduct;
    }
    if (remaining > 0) {
      throw new Error("存栏扣减失败，请刷新后重试");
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

    const ym = getYearMonth(cull_date);
    const mb = db
      .prepare(
        "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
      )
      .get(farm_id, breed_id, ym) as any;
    if (mb) {
      const newCull = mb.cull_quantity + quantity;
      const newClosing = Math.max(
        0,
        mb.opening_quantity + mb.restock_quantity - newCull,
      );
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
  const tx = db.transaction(() => {
    const cr = db
      .prepare("SELECT * FROM cull_records WHERE id = ?")
      .get(req.params.id) as any;
    if (!cr) {
      throw new Error("淘汰记录不存在");
    }

    const existing = db
      .prepare(
        "SELECT id, quantity FROM inventory WHERE farm_id = ? AND breed_id = ?" +
          (cr.house_id ? " AND house_id = ?" : " AND house_id IS NULL") +
          " ORDER BY quantity DESC LIMIT 1",
      )
      .get(
        cr.farm_id,
        cr.breed_id,
        ...(cr.house_id ? [cr.house_id] : []),
      ) as any;

    if (existing) {
      db.prepare(
        "UPDATE inventory SET quantity = quantity + ? WHERE id = ?",
      ).run(cr.quantity, existing.id);
    } else {
      db.prepare(
        `INSERT INTO inventory (farm_id, house_id, breed_id, quantity, age_days)
         VALUES (?, ?, ?, ?, 0)`,
      ).run(cr.farm_id, cr.house_id, cr.breed_id, cr.quantity);
    }

    const ym = getYearMonth(cr.cull_date);
    const mb = db
      .prepare(
        "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
      )
      .get(cr.farm_id, cr.breed_id, ym) as any;
    if (mb) {
      const newCull = Math.max(0, mb.cull_quantity - cr.quantity);
      const newClosing = Math.max(
        0,
        mb.opening_quantity + mb.restock_quantity - newCull,
      );
      db.prepare(
        "UPDATE monthly_balance SET cull_quantity = ?, closing_quantity = ? WHERE id = ?",
      ).run(newCull, newClosing, mb.id);
    }

    db.prepare("DELETE FROM cull_records WHERE id = ?").run(req.params.id);
  });

  try {
    tx();
    res.json(success(null, "删除成功，已回滚存栏"));
  } catch (e: any) {
    res.json(fail(e.message || "删除失败"));
  }
});

export default router;
