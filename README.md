# 蛋鸡养殖存栏台账管理系统 API

面向县农业农村局的蛋鸡存栏摸底系统，提供养殖场登记、存栏台账、补栏淘汰、月度结存、开产预测、存栏预警、年度统计等接口。

## 技术栈

- Node.js + Express + TypeScript
- SQLite (better-sqlite3)

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 生成种子数据（浙江5个县、40家养殖场、补栏淘汰历史记录）
npm run seed

# 3. 启动开发服务器
npm run dev
```

服务启动后访问：http://localhost:3001

首次启动后建议先调用：
```bash
# 生成近18个月的月度结存数据（可循环调用多个月）
curl -X POST http://localhost:3001/api/monthly/rollup \
  -H "Content-Type: application/json" \
  -d '{"target_month": "2026-05"}'
```

## API 接口一览

### 一、基础数据

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/counties` | 区县列表（带存栏汇总） |
| POST | `/api/counties` | 新增区县 |
| GET | `/api/breeds` | 蛋鸡品种 |
| GET | `/api/farms` | 养殖场列表（支持按县/类型/关键字筛选） |
| GET | `/api/farms/stats` | 按类型统计养殖场数量 |
| GET | `/api/farms/:id` | 养殖场详情 |
| POST | `/api/farms` | 新增养殖场（类型：散户/规模场/龙头场） |
| GET | `/api/farms/:id/houses` | 养殖场栏舍列表 |
| POST | `/api/farms/:id/houses` | 新增栏舍 |

### 二、存栏台账

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/inventory` | 存栏明细（按养殖场/区县筛选） |
| GET | `/api/inventory/summary` | 各区县存栏汇总（按场类型拆分） |
| POST | `/api/inventory` | 登记存栏（品种+栏舍+数量） |

### 三、补栏与淘汰

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/restock` | 补栏批次记录 |
| POST | `/api/restock` | 登记补栏（雏鸡进场，自动推算4个月后开产日期，自动更新存栏） |
| GET | `/api/cull` | 淘汰记录 |
| POST | `/api/cull` | 登记淘汰老母鸡（自动核减存栏，存栏不足会报错） |

### 四、月度滚动结存

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/monthly` | 月度结存明细（按养殖场/品种） |
| GET | `/api/monthly/county-summary` | 按区县汇总的月度结存表 |
| POST | `/api/monthly/rollup` | 执行某月滚动结存（自动期初+补栏-淘汰=期末） |

请求体：`{"target_month": "2026-06"}`，不传则默认当月。

### 五、未来开产预测 & 供应断档预警

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/forecast/laying` | 未来 N 个月新开产蛋鸡预测（默认6个月，按月/按县汇总） |
| GET | `/api/forecast/supply-gap` | 供应断档风险分析（新开产 vs 预计淘汰，分级高/中/低风险） |

参数：`county_id`（可选，指定县）、`months`（默认6）。

### 六、存栏预警（低于备案规模）

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/alerts/low-stock` | 存栏低于备案规模一定比例的场清单（默认70%阈值） |
| GET | `/api/alerts/summary` | 预警汇总（多少场低于阈值，按类型拆分） |

参数：`ratio`（默认 0.7，即低于备案 70% 即报警）。

### 七、年度增减统计

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/statistics/yearly` | 各区县年度存栏增减（含同比变化量和百分比，近3年） |
| GET | `/api/statistics/yearly-by-type` | 按散户/规模场/龙头场分类汇总存栏 |

如：返回"义乌市 2024年末 1120万羽，2025年末 1050万羽，同比-70万羽（-6.25%）"这种一目了然的账。

## 数据模型要点

- **Farm.type**：`散户` / `规模场` / `龙头场`
- **Farm.registered_scale**：备案规模（羽），用于预警计算
- **Breed.laying_age_days**：品种开产日龄，默认120天（4个月）
- **RestockBatch.laying_date**：补栏时自动推算的开产日期（进场日 + 开产日龄）
- **MonthlyBalance**：按月记录期初/补栏/淘汰/期末/新开产，支持年度同比
