from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STORAGE = ROOT / "storage"
DATASETS_DIR = STORAGE / "datasets"
UPLOADS_DIR = STORAGE / "uploads"
ANALYTICS_DB = STORAGE / "analytics.sqlite"
for p in [STORAGE, DATASETS_DIR, UPLOADS_DIR]:
    p.mkdir(parents=True, exist_ok=True)
