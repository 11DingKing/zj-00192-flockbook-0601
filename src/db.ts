import Database from 'better-sqlite3';
import path from 'path';

const dbPath = path.join(process.cwd(), 'flockbook.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS counties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS farms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      county_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('散户', '规模场', '龙头场')),
      registered_scale INTEGER NOT NULL DEFAULT 0,
      contact TEXT,
      phone TEXT,
      address TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (county_id) REFERENCES counties(id)
    );

    CREATE TABLE IF NOT EXISTS breeds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      description TEXT,
      laying_age_days INTEGER DEFAULT 120,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS houses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      farm_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      capacity INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (farm_id) REFERENCES farms(id),
      UNIQUE (farm_id, name)
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      farm_id INTEGER NOT NULL,
      house_id INTEGER,
      breed_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      age_days INTEGER DEFAULT 0,
      recorded_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (farm_id) REFERENCES farms(id),
      FOREIGN KEY (house_id) REFERENCES houses(id),
      FOREIGN KEY (breed_id) REFERENCES breeds(id)
    );

    CREATE TABLE IF NOT EXISTS restock_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      farm_id INTEGER NOT NULL,
      breed_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      house_id INTEGER,
      arrival_date TEXT NOT NULL,
      laying_date TEXT,
      unit_price REAL,
      supplier TEXT,
      remark TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (farm_id) REFERENCES farms(id),
      FOREIGN KEY (breed_id) REFERENCES breeds(id),
      FOREIGN KEY (house_id) REFERENCES houses(id)
    );

    CREATE TABLE IF NOT EXISTS cull_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      farm_id INTEGER NOT NULL,
      breed_id INTEGER NOT NULL,
      house_id INTEGER,
      quantity INTEGER NOT NULL,
      cull_date TEXT NOT NULL,
      reason TEXT,
      remark TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (farm_id) REFERENCES farms(id),
      FOREIGN KEY (breed_id) REFERENCES breeds(id),
      FOREIGN KEY (house_id) REFERENCES houses(id)
    );

    CREATE TABLE IF NOT EXISTS monthly_balance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      farm_id INTEGER NOT NULL,
      breed_id INTEGER NOT NULL,
      year_month TEXT NOT NULL,
      opening_quantity INTEGER NOT NULL DEFAULT 0,
      restock_quantity INTEGER NOT NULL DEFAULT 0,
      cull_quantity INTEGER NOT NULL DEFAULT 0,
      closing_quantity INTEGER NOT NULL DEFAULT 0,
      laying_quantity INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (farm_id) REFERENCES farms(id),
      FOREIGN KEY (breed_id) REFERENCES breeds(id),
      UNIQUE (farm_id, breed_id, year_month)
    );
  `);
}
