import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const rows = db
    .prepare(
      `
    SELECT c.*,
      (SELECT COUNT(*) FROM farms f WHERE f.county_id = c.id) AS farm_count,
      (SELECT COALESCE(SUM(i.quantity), 0) FROM inventory i
       JOIN farms f ON i.farm_id = f.id WHERE f.county_id = c.id) AS total_stock
    FROM counties c
    ORDER BY c.code
  `,
    )
    .all();
  res.json(success(rows));
});

router.post("/", (req: Request, res: Response) => {
  const { code, name } = req.body;
  if (!code || !name) {
    return res.json(fail("区县编码和名称不能为空"));
  }
  try {
    const info = db
      .prepare("INSERT INTO counties (code, name) VALUES (?, ?)")
      .run(code, name);
    res.json(success({ id: info.lastInsertRowid }, "添加成功"));
  } catch (e: any) {
    res.json(fail(e.message || "添加失败"));
  }
});

router.put("/:id", (req: Request, res: Response) => {
  const { code, name } = req.body;
  const { id } = req.params;
  try {
    db.prepare("UPDATE counties SET code = ?, name = ? WHERE id = ?").run(
      code,
      name,
      id,
    );
    res.json(success(null, "更新成功"));
  } catch (e: any) {
    res.json(fail(e.message || "更新失败"));
  }
});

router.delete("/:id", (req: Request, res: Response) => {
  const { id } = req.params;
  db.prepare("DELETE FROM counties WHERE id = ?").run(id);
  res.json(success(null, "删除成功"));
});

export default router;
