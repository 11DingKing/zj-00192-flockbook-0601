import { Router, Request, Response } from "express";
import { db } from "../db";
import {
  success,
  fail,
  addDays,
  getYearMonth,
  calcBatchStatus,
  calcBatchAgeDays,
  calcDaysToLaying,
  getProgressPct,
  getTodayStr,
} from "../utils";

const router = Router();

function enrichBatch(row: any) {
  if (!row) return row;
  const layingAgeDays = row.laying_age_days || 120;
  const status =
    row.status === "已结束"
      ? "已结束"
      : calcBatchStatus(
          row.arrival_date,
          layingAgeDays,
          row.actual_laying_date,
        );
  const ageDays = calcBatchAgeDays(row.arrival_date);
  const daysToLaying = calcDaysToLaying(row.arrival_date, layingAgeDays);
  const progressPct = getProgressPct(ageDays, layingAgeDays);
  return {
    ...row,
    current_status: status,
    age_days: ageDays,
    days_to_laying: daysToLaying,
    progress_pct: progressPct,
  };
}

router.get("/", (req: Request, res: Response) => {
  const { farm_id, county_id, start_date, end_date, status, breed_id } =
    req.query;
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
  if (breed_id) {
    sql += " AND r.breed_id = ?";
    params.push(breed_id);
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
  const enriched = (rows as any[]).map(enrichBatch);

  let resultRows = enriched;
  if (status) {
    resultRows = enriched.filter((r) => r.current_status === status);
  }

  res.json(success(resultRows));
});

router.get("/summary", (req: Request, res: Response) => {
  const { farm_id, county_id } = req.query;
  let sql = `
    SELECT r.*, b.laying_age_days
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN breeds b ON r.breed_id = b.id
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
  const rows = db.prepare(sql).all(...params) as any[];
  const enriched = rows.map(enrichBatch);

  const summary = {
    total_batches: enriched.length,
    total_chicks: enriched.reduce((s, r) => s + (r.quantity || 0), 0),
    total_remaining: enriched.reduce(
      (s, r) => s + (r.remaining_quantity || 0),
      0,
    ),
    by_status: {
      育雏期: enriched.filter((r) => r.current_status === "育雏期").length,
      育成期: enriched.filter((r) => r.current_status === "育成期").length,
      已开产: enriched.filter((r) => r.current_status === "已开产").length,
      已结束: enriched.filter((r) => r.current_status === "已结束").length,
    },
    by_status_qty: {
      育雏期: enriched
        .filter((r) => r.current_status === "育雏期")
        .reduce((s, r) => s + (r.remaining_quantity || 0), 0),
      育成期: enriched
        .filter((r) => r.current_status === "育成期")
        .reduce((s, r) => s + (r.remaining_quantity || 0), 0),
      已开产: enriched
        .filter((r) => r.current_status === "已开产")
        .reduce((s, r) => s + (r.remaining_quantity || 0), 0),
      已结束: enriched
        .filter((r) => r.current_status === "已结束")
        .reduce((s, r) => s + (r.remaining_quantity || 0), 0),
    },
  };
  res.json(success(summary));
});

router.get("/:id", (req: Request, res: Response) => {
  const row = db
    .prepare(
      `
    SELECT r.*, f.name AS farm_name, c.name AS county_name,
      b.name AS breed_name, b.laying_age_days, h.name AS house_name
    FROM restock_batches r
    LEFT JOIN farms f ON r.farm_id = f.id
    LEFT JOIN counties c ON f.county_id = c.id
    LEFT JOIN breeds b ON r.breed_id = b.id
    LEFT JOIN houses h ON r.house_id = h.id
    WHERE r.id = ?
  `,
    )
    .get(req.params.id);
  if (!row) {
    return res.json(fail("批次不存在"));
  }
  const enriched = enrichBatch(row);
  const transitions = db
    .prepare(
      "SELECT * FROM batch_transitions WHERE batch_id = ? ORDER BY transition_date ASC, id ASC",
    )
    .all(req.params.id);
  res.json(success({ ...enriched, transitions }));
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
  const initialStatus = calcBatchStatus(arrival_date, layingAgeDays);

  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `
      INSERT INTO restock_batches (farm_id, breed_id, quantity, remaining_quantity, house_id, arrival_date, laying_date, status, unit_price, supplier, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        farm_id,
        breed_id,
        quantity,
        quantity,
        house_id || null,
        arrival_date,
        laying_date,
        initialStatus,
        unit_price || null,
        supplier || null,
        remark || null,
      );
    const batchId = Number(info.lastInsertRowid);

    db.prepare(
      `INSERT INTO batch_transitions (batch_id, from_status, to_status, transition_date, remark)
       VALUES (?, NULL, ?, ?, ?)`,
    ).run(batchId, initialStatus, arrival_date, "批次进场");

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
      const newClosing = Math.max(
        0,
        mb.opening_quantity + newRestock - mb.cull_quantity,
      );
      db.prepare(
        "UPDATE monthly_balance SET restock_quantity = ?, closing_quantity = ? WHERE id = ?",
      ).run(newRestock, newClosing, mb.id);
    }

    return batchId;
  });

  try {
    const id = tx();
    res.json(success({ id }, "补栏登记成功，批次已建立跟踪"));
  } catch (e: any) {
    res.json(fail(e.message || "登记失败"));
  }
});

router.post("/:id/mark-laying", (req: Request, res: Response) => {
  const { actual_laying_date, remark } = req.body;
  const batchId = req.params.id;
  const batch = db
    .prepare("SELECT * FROM restock_batches WHERE id = ?")
    .get(batchId) as any;
  if (!batch) {
    return res.json(fail("批次不存在"));
  }
  if (batch.status === "已结束") {
    return res.json(fail("批次已结束，不能标记开产"));
  }
  const layingDate = actual_laying_date || getTodayStr();

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE restock_batches SET actual_laying_date = ?, status = '已开产' WHERE id = ?",
    ).run(layingDate, batchId);

    db.prepare(
      `INSERT INTO batch_transitions (batch_id, from_status, to_status, transition_date, remark)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(batchId, batch.status, "已开产", layingDate, remark || "开产登记");
  });

  try {
    tx();
    res.json(success(null, "已标记开产，批次转入存栏统计"));
  } catch (e: any) {
    res.json(fail(e.message || "操作失败"));
  }
});

router.post("/:id/close", (req: Request, res: Response) => {
  const { close_date, remark } = req.body;
  const batchId = req.params.id;
  const batch = db
    .prepare("SELECT * FROM restock_batches WHERE id = ?")
    .get(batchId) as any;
  if (!batch) {
    return res.json(fail("批次不存在"));
  }
  if (batch.status === "已结束") {
    return res.json(fail("批次已结束"));
  }
  const closeDate = close_date || getTodayStr();

  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE restock_batches SET remaining_quantity = 0, status = '已结束' WHERE id = ?",
    ).run(batchId);

    db.prepare(
      `INSERT INTO batch_transitions (batch_id, from_status, to_status, transition_date, remark)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(batchId, batch.status, "已结束", closeDate, remark || "批次结束");
  });

  try {
    tx();
    res.json(success(null, "批次已结束"));
  } catch (e: any) {
    res.json(fail(e.message || "操作失败"));
  }
});

router.post("/refresh-status", (req: Request, res: Response) => {
  const rows = db
    .prepare(
      `SELECT r.id, r.arrival_date, r.status, r.actual_laying_date, b.laying_age_days
     FROM restock_batches r
     LEFT JOIN breeds b ON r.breed_id = b.id
     WHERE r.status IN ('育雏期', '育成期')`,
    )
    .all() as any[];

  let updated = 0;
  const tx = db.transaction(() => {
    for (const row of rows) {
      const layingAgeDays = row.laying_age_days || 120;
      const newStatus = calcBatchStatus(
        row.arrival_date,
        layingAgeDays,
        row.actual_laying_date,
      );
      if (newStatus !== row.status) {
        db.prepare("UPDATE restock_batches SET status = ? WHERE id = ?").run(
          newStatus,
          row.id,
        );
        db.prepare(
          `INSERT INTO batch_transitions (batch_id, from_status, to_status, transition_date, remark)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(row.id, row.status, newStatus, getTodayStr(), "系统自动更新");
        updated++;
      }
    }
  });
  tx();
  res.json(success({ updated }, `批次状态刷新完成，更新 ${updated} 条`));
});

router.delete("/:id", (req: Request, res: Response) => {
  const tx = db.transaction(() => {
    const batch = db
      .prepare("SELECT * FROM restock_batches WHERE id = ?")
      .get(req.params.id) as any;
    if (!batch) {
      throw new Error("批次不存在");
    }

    const existing = db
      .prepare(
        "SELECT id, quantity FROM inventory WHERE farm_id = ? AND breed_id = ?" +
          (batch.house_id ? " AND house_id = ?" : " AND house_id IS NULL") +
          " ORDER BY quantity DESC LIMIT 1",
      )
      .get(
        batch.farm_id,
        batch.breed_id,
        ...(batch.house_id ? [batch.house_id] : []),
      ) as any;

    if (existing) {
      db.prepare(
        "UPDATE inventory SET quantity = MAX(0, quantity - ?) WHERE id = ?",
      ).run(batch.quantity, existing.id);
    }

    const ym = getYearMonth(batch.arrival_date);
    const mb = db
      .prepare(
        "SELECT id, opening_quantity, restock_quantity, cull_quantity FROM monthly_balance WHERE farm_id=? AND breed_id=? AND year_month=?",
      )
      .get(batch.farm_id, batch.breed_id, ym) as any;
    if (mb) {
      const newRestock = Math.max(0, mb.restock_quantity - batch.quantity);
      const newClosing = Math.max(
        0,
        mb.opening_quantity + newRestock - mb.cull_quantity,
      );
      db.prepare(
        "UPDATE monthly_balance SET restock_quantity = ?, closing_quantity = ? WHERE id = ?",
      ).run(newRestock, newClosing, mb.id);
    }

    db.prepare("DELETE FROM batch_transitions WHERE batch_id = ?").run(
      req.params.id,
    );
    db.prepare("DELETE FROM restock_batches WHERE id = ?").run(req.params.id);
  });
  try {
    tx();
    res.json(success(null, "删除成功，已回滚存栏"));
  } catch (e: any) {
    res.json(fail(e.message || "删除失败"));
  }
});

export default router;
