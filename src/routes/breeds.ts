import { Router, Request, Response } from "express";
import { db } from "../db";
import { success, fail } from "../utils";

const router = Router();

router.get("/", (req: Request, res: Response) => {
  const rows = db.prepare("SELECT * FROM breeds ORDER BY id").all();
  res.json(success(rows));
});

router.post("/", (req: Request, res: Response) => {
  const { name, description, laying_age_days } = req.body;
  if (!name) return res.json(fail("品种名称不能为空"));
  try {
    const info = db
      .prepare(
        "INSERT INTO breeds (name, description, laying_age_days) VALUES (?, ?, ?)",
      )
      .run(name, description || null, laying_age_days || 120);
    res.json(success({ id: info.lastInsertRowid }, "添加成功"));
  } catch (e: any) {
    res.json(fail(e.message || "添加失败"));
  }
});

router.put("/:id", (req: Request, res: Response) => {
  const { name, description, laying_age_days } = req.body;
  db.prepare(
    "UPDATE breeds SET name=?, description=?, laying_age_days=? WHERE id=?",
  ).run(name, description || null, laying_age_days || 120, req.params.id);
  res.json(success(null, "更新成功"));
});

router.delete("/:id", (req: Request, res: Response) => {
  db.prepare("DELETE FROM breeds WHERE id = ?").run(req.params.id);
  res.json(success(null, "删除成功"));
});

export default router;
