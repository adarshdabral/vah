import sqlite3, json, uuid
from pathlib import Path
from datetime import datetime, timezone

SCHEMA = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  file_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('staging','active','failed','replaced','deleted','activating')),
  row_count INTEGER NOT NULL DEFAULT 0,
  column_count INTEGER NOT NULL DEFAULT 0,
  schema_json TEXT NOT NULL DEFAULT '{}',
  mapping_json TEXT NOT NULL DEFAULT '{}',
  quality_json TEXT NOT NULL DEFAULT '{}',
  profile_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  activated_at TEXT,
  error TEXT
);
CREATE TABLE IF NOT EXISTS dataset_columns (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  canonical_name TEXT,
  inferred_type TEXT,
  nullable INTEGER NOT NULL DEFAULT 1,
  sample_values_json TEXT NOT NULL DEFAULT '[]',
  stats_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_dataset_columns_dataset ON dataset_columns(dataset_id);
CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_customer_id TEXT,
  name TEXT,
  email TEXT,
  segment TEXT,
  region TEXT,
  first_seen TEXT,
  last_seen TEXT,
  order_count INTEGER NOT NULL DEFAULT 0,
  total_revenue REAL NOT NULL DEFAULT 0,
  avg_order_value REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_customers_dataset ON customers(dataset_id);
CREATE INDEX IF NOT EXISTS idx_customers_dataset_source ON customers(dataset_id, source_customer_id);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_product_id TEXT,
  name TEXT NOT NULL,
  category TEXT,
  unit_price REAL,
  cost REAL
);
CREATE INDEX IF NOT EXISTS idx_products_dataset ON products(dataset_id);
CREATE INDEX IF NOT EXISTS idx_products_dataset_name ON products(dataset_id, name);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_order_id TEXT,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  order_date TEXT,
  region TEXT,
  channel TEXT,
  status TEXT,
  gross_sales REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  net_sales REAL NOT NULL DEFAULT 0,
  profit REAL,
  item_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_orders_dataset ON orders(dataset_id);
CREATE INDEX IF NOT EXISTS idx_orders_dataset_date ON orders(dataset_id, order_date);
CREATE INDEX IF NOT EXISTS idx_orders_dataset_customer ON orders(dataset_id, customer_id);
CREATE TABLE IF NOT EXISTS line_items (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  source_row INTEGER,
  quantity REAL NOT NULL DEFAULT 0,
  unit_price REAL,
  line_revenue REAL NOT NULL DEFAULT 0,
  discount_amount REAL NOT NULL DEFAULT 0,
  cost REAL,
  profit REAL
);
CREATE INDEX IF NOT EXISTS idx_line_items_dataset ON line_items(dataset_id);
CREATE INDEX IF NOT EXISTS idx_line_items_order ON line_items(order_id);
CREATE INDEX IF NOT EXISTS idx_line_items_product ON line_items(product_id);
CREATE TABLE IF NOT EXISTS dataset_rows (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  source_row INTEGER NOT NULL,
  raw_json TEXT NOT NULL,
  normalized_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_dataset_rows_dataset ON dataset_rows(dataset_id);
CREATE TABLE IF NOT EXISTS analytics_cache (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  cache_key TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(dataset_id, cache_key)
);
CREATE TABLE IF NOT EXISTS dataset_conversations (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  title TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dataset_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES dataset_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dataset_messages_conv ON dataset_messages(conversation_id, created_at);
CREATE TABLE IF NOT EXISTS dataset_events (
  id TEXT PRIMARY KEY,
  dataset_id TEXT,
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dataset_events_dataset ON dataset_events(dataset_id, created_at);
"""

class AnalyticsDB:
    def __init__(self, db_path: Path):
        self.db_path = db_path
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys=ON")
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    def close(self):
        self.conn.close()

    def now(self):
        return datetime.now(timezone.utc).isoformat()

    def new_id(self, prefix=""):
        return f"{prefix}{uuid.uuid4().hex}"

    def execute(self, sql, params=()):
        cur = self.conn.execute(sql, params)
        self.conn.commit()
        return cur

    def query(self, sql, params=()):
        cur = self.conn.execute(sql, params)
        return [dict(r) for r in cur.fetchall()]

    def query_one(self, sql, params=()):
        cur = self.conn.execute(sql, params)
        row = cur.fetchone()
        return dict(row) if row else None

    def get_active_dataset(self):
        return self.query_one("SELECT * FROM datasets WHERE status='active' ORDER BY activated_at DESC, updated_at DESC LIMIT 1")

    def get_dataset(self, dataset_id):
        return self.query_one("SELECT * FROM datasets WHERE id=?", (dataset_id,))

    def log_event(self, dataset_id, event_type, payload=None):
        self.execute(
            "INSERT INTO dataset_events(id,dataset_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)",
            (self.new_id("evt_"), dataset_id, event_type, json.dumps(payload or {}, default=str), self.now()),
        )
