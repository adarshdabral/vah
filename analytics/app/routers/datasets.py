import json
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from ..db import AnalyticsDB
from ..services.ingestion import activate_dataset, delete_dataset_everywhere, finalize_activation_cleanup, ingest_file, preview_file, rollback_activation, IngestionError

router = APIRouter()


def db():
    root = Path(__file__).resolve().parents[3]
    return AnalyticsDB(root / "storage" / "analytics.sqlite")


def _http_error(e: Exception, status=400, code="INGESTION_ERROR"):
    if isinstance(e, HTTPException):
        raise e
    if isinstance(e, IngestionError):
        raise HTTPException(status_code=status, detail={"code": code, "message": str(e)})
    raise HTTPException(status_code=status, detail={"code": code, "message": str(e)})


@router.get("/datasets/active")
def get_active():
    d = db()
    try:
        ds = d.get_active_dataset()
        return {"data": {"dataset": ds}}
    finally:
        d.close()


@router.get("/datasets")
def list_datasets():
    d = db()
    try:
        rows = d.query(
            "SELECT id,name,original_filename,file_type,status,row_count,column_count,created_at,updated_at,activated_at,error FROM datasets ORDER BY created_at DESC"
        )
        return {"data": {"datasets": rows}}
    finally:
        d.close()


def _save_upload(file: UploadFile) -> Path:
    root = Path(__file__).resolve().parents[3]
    uploads = root / "storage" / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    ext = Path(file.filename or "").suffix.lower()
    if ext not in [".csv", ".xlsx", ".xls"]:
        raise HTTPException(status_code=400, detail={"code": "VALIDATION_ERROR", "message": "Unsupported file format. Supported: CSV, XLSX, XLS."})
    tmp_path = uploads / f"{uuid.uuid4().hex}{ext}"
    with tmp_path.open("wb") as f:
        shutil.copyfileobj(file.file, f)
    return tmp_path


@router.post("/datasets/preview")
async def preview_dataset(file: UploadFile = File(...), mapping: str = Form(default="")):
    tmp_path = _save_upload(file)
    d = db()
    try:
        mapping_obj = None
        if mapping:
            try:
                mapping_obj = json.loads(mapping)
            except Exception as e:
                raise HTTPException(status_code=400, detail={"code":"VALIDATION_ERROR","message":f"Invalid mapping JSON: {e}"})
        result = preview_file(tmp_path, file.filename or tmp_path.name, mapping_obj)
        return {"data": result}
    except Exception as e:
        _http_error(e)
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        d.close()


@router.post("/datasets/upload")
async def upload_dataset(file: UploadFile = File(...), mapping: str = Form(default=""), activate: str = Form(default="true")):
    tmp_path = _save_upload(file)
    d = db()
    try:
        mapping_obj = None
        if mapping:
            try:
                mapping_obj = json.loads(mapping)
            except Exception as e:
                raise HTTPException(status_code=400, detail={"code":"VALIDATION_ERROR","message":f"Invalid mapping JSON: {e}"})
        should_activate = str(activate).lower() not in ["false", "0", "no"]
        result = ingest_file(d, tmp_path, file.filename or tmp_path.name, mapping_obj, activate=should_activate)
        return {"data": result}
    except Exception as e:
        _http_error(e)
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except Exception:
            pass
        d.close()


@router.post("/datasets/{dataset_id}/activate")
def activate(dataset_id: str):
    d = db()
    try:
        result = activate_dataset(d, dataset_id)
        return {"data": result}
    except Exception as e:
        _http_error(e)
    finally:
        d.close()


@router.post("/datasets/{dataset_id}/finalize-activation")
def finalize_activation(dataset_id: str):
    d = db()
    try:
        ds = d.get_dataset(dataset_id)
        if not ds:
            raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Dataset not found"})
        previous_dataset_id = None
        # find most recent replaced dataset (the one that was active before)
        prev = d.query_one("SELECT id FROM datasets WHERE status='replaced' ORDER BY updated_at DESC LIMIT 1")
        if prev:
            previous_dataset_id = prev["id"]
        result = finalize_activation_cleanup(d, previous_dataset_id)
        return {"data": {"datasetId": dataset_id, **result}}
    except Exception as e:
        _http_error(e)
    finally:
        d.close()


@router.post("/datasets/{dataset_id}/rollback-activation")
def rollback(dataset_id: str):
    d = db()
    try:
        result = rollback_activation(d, dataset_id)
        return {"data": result}
    except Exception as e:
        _http_error(e)
    finally:
        d.close()


@router.delete("/datasets/{dataset_id}")
def delete_dataset(dataset_id: str):
    d = db()
    try:
        result = delete_dataset_everywhere(d, dataset_id)
        return {"data": result}
    except Exception as e:
        _http_error(e)
    finally:
        d.close()
