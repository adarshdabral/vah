from fastapi import APIRouter, HTTPException, Query
from pathlib import Path
from pydantic import BaseModel
from ..db import AnalyticsDB
from ..services.analytics import build_chat_context
from ..services.query_engine import analyze_question

router = APIRouter()

def db():
    root = Path(__file__).resolve().parents[3]
    return AnalyticsDB(root / "storage" / "analytics.sqlite")

@router.get("/chat/context")
def chat_context(dataset_id: str | None = Query(default=None), q: str = Query(default="")):
    d=db()
    try:
        ds = d.get_dataset(dataset_id) if dataset_id else d.get_active_dataset()
        if not ds: raise HTTPException(status_code=404, detail={"code":"NOT_FOUND","message":"No active dataset"})
        return {"data": build_chat_context(d, ds['id'], q)}
    finally:
        d.close()

class QueryBody(BaseModel):
    question: str
    history: list[dict] = []
    dataset_id: str | None = None

@router.post("/chat/query")
def chat_query(body: QueryBody):
    d=db()
    try:
        ds = d.get_dataset(body.dataset_id) if body.dataset_id else d.get_active_dataset()
        if not ds: raise HTTPException(status_code=404, detail={"code":"NOT_FOUND","message":"No active dataset"})
        return {"data": analyze_question(d, ds['id'], body.question, body.history)}
    finally:
        d.close()
