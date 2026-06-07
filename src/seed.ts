import { initDatabase, db } from "./db";
import { addDays, getYearMonth } from "./utils";

function rand(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function dateOffset(daysAgo: number) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export function seedData() {
  initDatabase();

  const existingCounties = db
    .prepare("SELECT COUNT(*) AS c FROM counties")
    .get() as any;
  if (existingCounties.c > 0) {
    console.log(
      "数据已存在，跳过种子数据生成。如需重新生成请先删除 flockbook.db 文件。",
    );
    return;
  }

  const counties = [
    { code: "330782", name: "义乌市" },
    { code: "330783", name: "东阳市" },
    { code: "330784", name: "永康市" },
    { code: "330726", name: "浦江县" },
    { code: "330723", name: "武义县" },
  ];

  const insertCounty = db.prepare(
    "INSERT INTO counties (code, name) VALUES (?, ?)",
  );
  const countyIds: number[] = [];
  for (const c of counties) {
    const info = insertCounty.run(c.code, c.name);
    countyIds.push(Number(info.lastInsertRowid));
  }
  console.log(`已生成 ${counties.length} 个区县`);

  const breeds = [
    {
      name: "海兰褐",
      description: "经典褐壳蛋鸡，产蛋性能稳定",
      laying_age_days: 115,
    },
    {
      name: "海兰灰",
      description: "粉壳蛋鸡，蛋品质优良",
      laying_age_days: 120,
    },
    {
      name: "罗曼褐",
      description: "德国引进，高产褐壳蛋鸡",
      laying_age_days: 118,
    },
    {
      name: "京红1号",
      description: "国产褐壳蛋鸡配套系",
      laying_age_days: 120,
    },
    {
      name: "仙居鸡",
      description: "浙江地方品种，蛋肉兼用",
      laying_age_days: 140,
    },
  ];
  const insertBreed = db.prepare(
    "INSERT INTO breeds (name, description, laying_age_days) VALUES (?, ?, ?)",
  );
  const breedIds: number[] = [];
  for (const b of breeds) {
    const info = insertBreed.run(b.name, b.description, b.laying_age_days);
    breedIds.push(Number(info.lastInsertRowid));
  }
  console.log(`已生成 ${breeds.length} 个品种`);

  const farmNames: Record<string, string[]> = {
    义乌市: [
      "义乌市绿源蛋鸡场",
      "义乌市康泰养殖场",
      "义乌市金丰牧业",
      "义乌市鸿运养鸡场",
      "义乌市顺达禽业",
      "义乌市兴旺家庭农场",
      "义乌市富民养殖场",
      "义乌市利农蛋鸡场",
      "义乌市向阳禽业",
      "义乌市惠民养鸡户",
    ],
    东阳市: [
      "东阳市富达蛋鸡场",
      "东阳市顺发养殖场",
      "东阳市华丰禽业",
      "东阳市兴农养鸡场",
      "东阳市恒泰牧业",
      "东阳市利民养殖场",
      "东阳市朝阳家庭农场",
      "东阳市盛达禽业",
    ],
    永康市: [
      "永康市绿野蛋鸡场",
      "永康市鑫源养殖场",
      "永康市发达养鸡场",
      "永康市旺盛禽业",
      "永康市丰收养殖场",
      "永康市兴隆牧业",
      "永康市富民家庭农场",
    ],
    浦江县: [
      "浦江县大众蛋鸡场",
      "浦江县金山养殖场",
      "浦江县联合养鸡场",
      "浦江县新华禽业",
      "浦江县丰源牧业",
      "浦江县利民家庭农场",
    ],
    武义县: [
      "武义县大自然蛋鸡场",
      "武义县康乐养殖场",
      "武义县双丰养鸡场",
      "武义县田园禽业",
      "武义县青山牧业",
      "武义县合兴家庭农场",
      "武义县绿源养鸡户",
    ],
  };

  const insertFarm = db.prepare(`
    INSERT INTO farms (county_id, name, type, registered_scale, contact, phone, address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertHouse = db.prepare(
    "INSERT INTO houses (farm_id, name, capacity) VALUES (?, ?, ?)",
  );
  const insertInventory = db.prepare(`
    INSERT INTO inventory (farm_id, house_id, breed_id, quantity, age_days)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertRestock = db.prepare(`
    INSERT INTO restock_batches (farm_id, breed_id, quantity, house_id, arrival_date, laying_date, unit_price, supplier, remark)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertCull = db.prepare(`
    INSERT INTO cull_records (farm_id, breed_id, quantity, house_id, cull_date, reason, remark)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let farmCount = 0;
  for (let ci = 0; ci < counties.length; ci++) {
    const countyName = counties[ci].name;
    const countyId = countyIds[ci];
    const names = farmNames[countyName] || [];
    for (let fi = 0; fi < names.length; fi++) {
      let type: "散户" | "规模场" | "龙头场";
      let registeredScale: number;
      if (fi === 0) {
        type = "龙头场";
        registeredScale = rand(300000, 500000);
      } else if (fi < 4) {
        type = "规模场";
        registeredScale = rand(50000, 200000);
      } else {
        type = "散户";
        registeredScale = rand(2000, 20000);
      }

      const farmInfo = insertFarm.run(
        countyId,
        names[fi],
        type,
        registeredScale,
        ["张建国", "李卫东", "王桂芳", "陈美丽", "刘德旺", "赵金福"][fi % 6],
        "138" + rand(10000000, 99999999),
        `${countyName}XX镇XX村${fi + 1}号`,
      );
      const farmId = Number(farmInfo.lastInsertRowid);
      farmCount++;

      const houseCount =
        type === "龙头场"
          ? rand(6, 10)
          : type === "规模场"
            ? rand(3, 6)
            : rand(1, 2);
      const houseIds: number[] = [];
      for (let hi = 0; hi < houseCount; hi++) {
        const hInfo = insertHouse.run(
          farmId,
          `${type === "散户" ? "鸡舍" : "蛋鸡舍"}${hi + 1}号`,
          Math.ceil(registeredScale / houseCount),
        );
        houseIds.push(Number(hInfo.lastInsertRowid));
      }

      const breedCount = Math.min(houseCount, rand(1, 3));
      const usedBreeds = new Set<number>();
      for (let bi = 0; bi < breedCount; bi++) {
        let bid = pick(breedIds);
        while (usedBreeds.has(bid) && usedBreeds.size < breedIds.length)
          bid = pick(breedIds);
        usedBreeds.add(bid);
        const hid = houseIds[bi % houseIds.length];
        const baseStock =
          type === "龙头场"
            ? rand(80000, 150000)
            : type === "规模场"
              ? rand(15000, 60000)
              : rand(1000, 8000);
        const age = rand(30, 400);
        insertInventory.run(farmId, hid, bid, baseStock, age);
      }
    }
  }
  console.log(`已生成 ${farmCount} 个养殖场`);

  const allFarms = db
    .prepare("SELECT id, registered_scale, type FROM farms")
    .all() as any[];
  const allHouses = db.prepare("SELECT id, farm_id FROM houses").all() as any[];
  const housesByFarm: Record<number, number[]> = {};
  for (const h of allHouses) {
    if (!housesByFarm[h.farm_id]) housesByFarm[h.farm_id] = [];
    housesByFarm[h.farm_id].push(h.id);
  }

  let restockCount = 0;
  for (const farm of allFarms) {
    const batchCount =
      farm.type === "龙头场"
        ? rand(8, 15)
        : farm.type === "规模场"
          ? rand(4, 8)
          : rand(1, 3);
    for (let i = 0; i < batchCount; i++) {
      const daysAgo = rand(5, 300);
      const arrival = dateOffset(daysAgo);
      const bid = pick(breedIds);
      const breed = db
        .prepare("SELECT laying_age_days FROM breeds WHERE id=?")
        .get(bid) as any;
      const laying = addDays(arrival, breed.laying_age_days);
      const qty =
        farm.type === "龙头场"
          ? rand(5000, 20000)
          : farm.type === "规模场"
            ? rand(2000, 8000)
            : rand(200, 1500);
      const hids = housesByFarm[farm.id] || [];
      const hid = hids.length > 0 ? pick(hids) : null;
      insertRestock.run(
        farm.id,
        bid,
        qty,
        hid,
        arrival,
        laying,
        rand(250, 450) / 10,
        pick(["浙江某某禽业", "江苏某某孵化场", "山东某某种禽", "本地孵化场"]),
        daysAgo < 30 ? "本月新进雏鸡" : daysAgo > 120 ? "已开产" : "育成期",
      );
      restockCount++;
    }
  }
  console.log(`已生成 ${restockCount} 条补栏记录`);

  let cullCount = 0;
  for (const farm of allFarms) {
    const cullTimes =
      farm.type === "龙头场"
        ? rand(5, 10)
        : farm.type === "规模场"
          ? rand(2, 6)
          : rand(0, 2);
    for (let i = 0; i < cullTimes; i++) {
      const daysAgo = rand(10, 365);
      const cullDate = dateOffset(daysAgo);
      const bid = pick(breedIds);
      const qty =
        farm.type === "龙头场"
          ? rand(3000, 15000)
          : farm.type === "规模场"
            ? rand(1000, 5000)
            : rand(100, 800);
      const hids = housesByFarm[farm.id] || [];
      const hid = hids.length > 0 ? pick(hids) : null;
      insertCull.run(
        farm.id,
        bid,
        qty,
        hid,
        cullDate,
        pick(["正常淘汰", "疫病淘汰", "换羽淘汰", "老化淘汰"]),
        "",
      );
      cullCount++;
    }
  }
  console.log(`已生成 ${cullCount} 条淘汰记录`);

  const currentYM = getYearMonth();
  const [y, m] = currentYM.split("-").map(Number);
  for (let offset = 0; offset < 18; offset++) {
    const d = new Date(y, m - 1 - offset, 1);
    const ym = getYearMonth(d);
    const result = (global as any).__rollup_result;
  }
  console.log("种子数据生成完成！");
  console.log(
    `请运行 npm run dev 启动服务后，调用 POST /api/monthly/rollup 生成各月历史结存数据。`,
  );
}

if (require.main === module) {
  seedData();
}
