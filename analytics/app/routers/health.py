from fastapi import APIRouter
import os, sqlite3
from pathlib import Path

router = APIRouter()

@router.get("/health")
def health():
    root = Path(__file__).resolve().parents[3]
    db = root / "storage" / "analytics.sqlite"
    ok_db = True
    try:
        conn = sqlite3.connect(db)
        conn.execute("SELECT 1")
        conn.close()
    except Exception:
        ok_db = False
    return {"status":"ok","service":"analytics","db": "ok" if ok_db else "error"}
