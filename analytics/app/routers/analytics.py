from fastapi import APIRouter, HTTPException, Query
from pathlib import Path

from ..db import AnalyticsDB
from ..services.analytics import compute_dashboard, compute_forecast

router = APIRouter()


def db():
    root = Path(__file__).resolve().parents[3]
    return AnalyticsDB(root / "storage" / "analytics.sqlite")


@router.get("/dashboard")
def dashboard(
    dataset_id: str | None = Query(default=None),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    region: str | None = Query(default=None),
    category: str | None = Query(default=None),
    channel: str | None = Query(default=None),
):
    d = db()
    try:
        ds = d.get_dataset(dataset_id) if dataset_id else d.get_active_dataset()
        if not ds:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "No active dataset"})
        filters = {"dateFrom": date_from, "dateTo": date_to, "region": region, "category": category, "channel": channel}
        payload = compute_dashboard(d, ds["id"], filters=filters)
        return {"data": payload}
    finally:
        d.close()


@router.get("/forecast")
def forecast(dataset_id: str | None = Query(default=None), horizon: int = 30):
    d = db()
    try:
        ds = d.get_dataset(dataset_id) if dataset_id else d.get_active_dataset()
        if not ds:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "No active dataset"})
        payload = compute_forecast(d, ds["id"], horizon=horizon)
        return {"data": payload}
    finally:
        d.close()
