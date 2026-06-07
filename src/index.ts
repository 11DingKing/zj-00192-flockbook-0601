import express from "express";
import cors from "cors";
import morgan from "morgan";
import { initDatabase } from "./db";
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

app.use(cors());
app.use(express.json());
app.use(morgan("dev"));

app.get("/", (req, res) => {
  res.json(
    success(
      {
        name: "蛋鸡养殖存栏台账管理系统 API",
        version: "1.0.0",
        endpoints: {
          counties: "/api/counties - 区县管理",
          farms: "/api/farms - 养殖场管理",
          breeds: "/api/breeds - 品种管理",
          inventory: "/api/inventory - 存栏台账",
          restock: "/api/restock - 补栏登记",
          cull: "/api/cull - 淘汰登记",
          monthly: "/api/monthly - 月度结存",
          forecast: "/api/forecast - 开产预测/供应预警",
          alerts: "/api/alerts - 存栏预警",
          statistics: "/api/statistics - 年度统计",
        },
      },
      "服务运行中",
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
