import express from "express";
import cors from "cors";
import morgan from "morgan";
import { initDatabase, migrateDatabase } from "./db";
import countiesRouter from "./routes/counties";
import farmsRouter from "./routes/farms";
import breedsRouter from "./routes/breeds";
import inventoryRouter from "./routes/inventory";
import restockRouter from "./routes/restock";
import cullRouter from "./routes/cull";
import monthlyRouter from "./routes/monthly";
import forecastRouter from "./routes/forecast";
import alertsRouter from "./routes/alerts";
import statisticsRouter from "./routes/statistics";
import { success } from "./utils";

const app = express();
const PORT = process.env.PORT || 3001;

initDatabase();
migrateDatabase();

app.use(cors());
app.use(express.json());
app.use(morgan("dev"));

app.get("/", (req, res) => {
  res.json(
    success(
      {
        name: "蛋鸡养殖存栏台账管理系统 API",
        version: "2.0.0",
        endpoints: {
          counties: "/api/counties - 区县管理",
          farms: "/api/farms - 养殖场管理",
          breeds: "/api/breeds - 品种管理",
          inventory: "/api/inventory - 存栏台账",
          restock: "/api/restock - 补栏批次跟踪(含批次状态/开产标记/刷新)",
          restock_summary: "GET /api/restock/summary - 批次汇总统计",
          restock_detail: "GET /api/restock/:id - 批次详情(含状态流转历史)",
          restock_mark_laying: "POST /api/restock/:id/mark-laying - 标记开产",
          restock_close: "POST /api/restock/:id/close - 结束批次",
          restock_refresh: "POST /api/restock/refresh-status - 刷新批次状态",
          cull: "/api/cull - 淘汰登记",
          monthly: "/api/monthly - 月度结存",
          forecast: "/api/forecast - 开产预测/供应预警",
          forecast_capacity:
            "GET /api/forecast/capacity-curve - 按品种新增产能曲线(3-6个月)",
          alerts: "/api/alerts - 存栏预警",
          alerts_low_stock:
            "GET /api/alerts/low-stock - 低存栏场清单(含未来产能)",
          alerts_recommendations:
            "GET /api/alerts/restock-recommendations - 补栏建议清单(按紧急度/品种)",
          alerts_summary: "GET /api/alerts/summary - 预警汇总",
          statistics: "/api/statistics - 年度统计",
          statistics_batch:
            "GET /api/statistics/batch-overview - 批次全链路概览",
          statistics_pipeline:
            "GET /api/statistics/pipeline - 产能管线(育雏/育成/开产/存栏)",
        },
      },
      "服务运行中 - 已启用批次跟踪与产能预警模块",
    ),
  );
});

app.use("/api/counties", countiesRouter);
app.use("/api/farms", farmsRouter);
app.use("/api/breeds", breedsRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/restock", restockRouter);
app.use("/api/cull", cullRouter);
app.use("/api/monthly", monthlyRouter);
app.use("/api/forecast", forecastRouter);
app.use("/api/alerts", alertsRouter);
app.use("/api/statistics", statisticsRouter);

app.use((req, res) => {
  res.status(404).json({ code: 404, message: "接口不存在" });
});

app.listen(PORT, () => {
  console.log(`\n🐔 蛋鸡养殖存栏台账管理系统 API 已启动`);
  console.log(`📡 服务地址: http://localhost:${PORT}`);
  console.log(`📖 API 文档根路径: http://localhost:${PORT}/\n`);
});
