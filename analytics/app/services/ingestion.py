import json
import re
from pathlib import Path

import numpy as np
import pandas as pd

CANONICAL = {
    "order_id": ["order_id", "order id", "orderid", "invoice", "invoice_id", "transaction_id", "order"],
    "order_date": ["order_date", "date", "order date", "purchase_date", "transaction_date", "invoice_date", "created_at"],
    "customer_id": ["customer_id", "customer id", "customerid", "client_id", "user_id", "customer"],
    "customer_name": ["customer_name", "customer", "client_name", "name", "buyer"],
    "product_id": ["product_id", "product id", "sku", "item_id", "product_code"],
    "product_name": ["product_name", "product", "item", "item_name", "product title", "sku_name"],
    "category": ["category", "product_category", "segment_category", "type", "product_type"],
    "quantity": ["quantity", "qty", "units", "units_sold", "count"],
    "unit_price": ["unit_price", "price", "unit price", "selling_price", "sale_price"],
    "revenue": ["revenue", "sales", "amount", "total", "total_sales", "line_total", "net_sales", "gross_sales", "total_amount"],
    "discount": ["discount", "discount_amount", "discount value", "discount_amt"],
    "region": ["region", "state", "country", "market", "city", "location"],
    "channel": ["channel", "sales_channel", "platform", "source", "store"],
    "status": ["status", "order_status", "fulfillment_status"],
    "cost": ["cost", "unit_cost", "cogs", "cost_price"],
    "profit": ["profit", "gross_profit", "margin_amount", "net_profit"],
}

REQUIRED_CANONICAL = ["order_date"]  # revenue or qty*unit_price checked separately


class IngestionError(ValueError):
    pass


def normalize_col(c: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(c).strip().lower()).strip("_")


def infer_mapping(columns: list[str]) -> dict[str, str]:
    norm = {c: normalize_col(c) for c in columns}
    mapping: dict[str, str] = {}
    for canon, aliases in CANONICAL.items():
        found = None
        alias_norms = {canon} | {normalize_col(a) for a in aliases}
        for src, n in norm.items():
            if n in alias_norms:
                found = src
                break
        if found:
            mapping[canon] = found
    return mapping


def validate_mapping(columns: list[str], mapping: dict[str, str]) -> dict[str, str]:
    cols = set(columns)
    clean: dict[str, str] = {}
    for canon, src in mapping.items():
        if canon not in CANONICAL:
            continue
        if src not in cols:
            raise IngestionError(f"Mapped column '{src}' for '{canon}' not found in dataset.")
        clean[canon] = src
    if "revenue" not in clean and not ("quantity" in clean and "unit_price" in clean):
        raise IngestionError("Dataset mapping must include 'revenue', or both 'quantity' and 'unit_price'.")
    return clean


def read_table(path: Path) -> pd.DataFrame:
    ext = path.suffix.lower()
    if ext == ".csv":
        return pd.read_csv(path)
    if ext == ".xlsx":
        return pd.read_excel(path, engine="openpyxl")
    if ext == ".xls":
        return pd.read_excel(path, engine="xlrd")
    raise IngestionError("Unsupported file format. Supported: CSV, XLSX, XLS.")


def _json_safe(v):
    if pd.isna(v):
        return None
    if isinstance(v, (pd.Timestamp,)):
        return v.isoformat()
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.floating,)):
        f = float(v)
        return f if np.isfinite(f) else None
    if isinstance(v, (np.bool_,)):
        return bool(v)
    if hasattr(v, "isoformat"):
        try:
            return v.isoformat()
        except Exception:
            return str(v)
    return v


def coerce_types(df: pd.DataFrame, mapping: dict[str, str]) -> pd.DataFrame:
    out = df.copy()
    if "order_date" in mapping:
        out[mapping["order_date"]] = pd.to_datetime(out[mapping["order_date"]], errors="coerce")
    for k in ["quantity", "unit_price", "revenue", "discount", "cost", "profit"]:
        if k in mapping:
            out[mapping[k]] = pd.to_numeric(out[mapping[k]], errors="coerce")
    return out


def compute_revenue_series(df: pd.DataFrame, mapping: dict[str, str]) -> pd.Series:
    if "revenue" in mapping:
        return pd.to_numeric(df[mapping["revenue"]], errors="coerce").fillna(0.0)
    if "quantity" in mapping and "unit_price" in mapping:
        q = pd.to_numeric(df[mapping["quantity"]], errors="coerce").fillna(0.0)
        p = pd.to_numeric(df[mapping["unit_price"]], errors="coerce").fillna(0.0)
        disc = pd.to_numeric(df[mapping["discount"]], errors="coerce").fillna(0.0) if "discount" in mapping else 0.0
        return (q * p - disc).clip(lower=0.0)
    return pd.Series([0.0] * len(df), index=df.index, dtype=float)


def quality_report(df: pd.DataFrame, mapping: dict[str, str]) -> dict:
    missing = {str(k): int(v) for k, v in df.isna().sum().to_dict().items()}
    dup_rows = int(df.duplicated().sum())
    issues = []
    for col, cnt in missing.items():
        if cnt > 0:
            issues.append({"type": "missing_values", "column": col, "count": cnt, "severity": "warning" if cnt / max(len(df), 1) < 0.2 else "error"})
    if dup_rows > 0:
        issues.append({"type": "duplicate_rows", "count": dup_rows, "severity": "warning"})
    if "revenue" not in mapping and not ("quantity" in mapping and "unit_price" in mapping):
        issues.append({"type": "missing_required", "message": "Need revenue, or quantity and unit_price to compute revenue.", "severity": "error"})
    if "order_date" in mapping:
        invalid_dates = int(pd.to_datetime(df[mapping["order_date"]], errors="coerce").isna().sum())
        if invalid_dates > 0:
            issues.append({"type": "invalid_dates", "column": mapping["order_date"], "count": invalid_dates, "severity": "warning"})
    return {"missing": missing, "duplicateRows": dup_rows, "issues": issues, "rowCount": int(len(df)), "columnCount": int(len(df.columns))}


def build_profile(df: pd.DataFrame, mapping: dict[str, str]) -> dict:
    profile = {
        "rows": int(len(df)),
        "columns": int(len(df.columns)),
        "mapped": mapping,
        "columnNames": [str(c) for c in df.columns],
    }
    if "order_date" in mapping:
        d = pd.to_datetime(df[mapping["order_date"]], errors="coerce")
        valid = d.dropna()
        if not valid.empty:
            profile["dateRange"] = {"min": valid.min().date().isoformat(), "max": valid.max().date().isoformat()}
            profile["invalidDateCount"] = int(d.isna().sum())
    rev = compute_revenue_series(df, mapping)
    profile["revenueTotal"] = float(rev.sum())
    profile["revenueMean"] = float(rev.mean()) if len(rev) else 0.0
    return profile


def _preview(df: pd.DataFrame, limit: int = 20) -> list[dict]:
    rows = []
    for _, row in df.head(limit).iterrows():
        rows.append({str(k): _json_safe(v) for k, v in row.to_dict().items()})
    return rows


def preview_file(path: Path, original_filename: str, mapping_override: dict[str, str] | None = None) -> dict:
    df = read_table(path)
    if df.empty:
        raise IngestionError("Uploaded file has no rows.")
    df.columns = [str(c).strip() for c in df.columns]
    inferred = infer_mapping(list(df.columns))
    mapping = validate_mapping(list(df.columns), mapping_override) if mapping_override else inferred
    # if override absent, we still want inferred mapping but not hard-fail for missing revenue until user confirms?
    # for preview, be permissive but report issues.
    working_mapping = mapping if mapping_override else inferred
    coerced = coerce_types(df, working_mapping)
    quality = quality_report(coerced, working_mapping)
    profile = build_profile(coerced, working_mapping)
    columns = []
    for c in df.columns:
        series = df[c]
        samples = [_json_safe(v) for v in series.dropna().head(3).tolist()]
        columns.append({
            "source": str(c),
            "normalized": normalize_col(str(c)),
            "canonical": next((k for k, v in working_mapping.items() if v == c), None),
            "dtype": str(series.dtype),
            "missing": int(series.isna().sum()),
            "samples": samples,
        })
    return {
        "originalFilename": original_filename,
        "fileType": path.suffix.lower().lstrip('.'),
        "columns": columns,
        "rows": int(len(df)),
        "previewRows": _preview(df, 20),
        "inferredMapping": inferred,
        "mapping": working_mapping,
        "quality": quality,
        "profile": profile,
        "canActivate": not any(i.get("severity") == "error" and i.get("type") == "missing_required" for i in quality.get("issues", [])) and ("revenue" in working_mapping or ("quantity" in working_mapping and "unit_price" in working_mapping)),
    }


def ingest_file(db, path: Path, original_filename: str, mapping_override: dict[str, str] | None = None, activate: bool = False) -> dict:
    df = read_table(path)
    if df.empty:
        raise IngestionError("Uploaded file has no rows.")
    df.columns = [str(c).strip() for c in df.columns]
    inferred = infer_mapping(list(df.columns))
    mapping = validate_mapping(list(df.columns), mapping_override) if mapping_override else validate_mapping(list(df.columns), inferred)
    df = coerce_types(df, mapping)
    quality = quality_report(df, mapping)
    profile = build_profile(df, mapping)

    dataset_id = db.new_id("ds_")
    now = db.now()
    db.execute("BEGIN IMMEDIATE")
    try:
        db.conn.execute(
            "INSERT INTO datasets(id,name,original_filename,file_type,status,row_count,column_count,schema_json,mapping_json,quality_json,profile_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (dataset_id, Path(original_filename).stem, original_filename, path.suffix.lower().lstrip('.'), 'staging', len(df), len(df.columns), json.dumps({"columns": list(df.columns)}), json.dumps(mapping), json.dumps(quality), json.dumps(profile), now, now),
        )
        for c in df.columns:
            samples = [_json_safe(v) for v in df[c].dropna().head(3).tolist()]
            db.conn.execute(
                "INSERT INTO dataset_columns(id,dataset_id,source_name,canonical_name,inferred_type,nullable,sample_values_json,stats_json) VALUES(?,?,?,?,?,?,?,?)",
                (db.new_id("col_"), dataset_id, str(c), next((k for k, v in mapping.items() if v == c), None), str(df[c].dtype), int(df[c].isna().any()), json.dumps(samples, default=str), json.dumps({"missing": int(df[c].isna().sum()), "unique": int(df[c].nunique(dropna=True))}, default=str)),
            )

        rev_series = compute_revenue_series(df, mapping).fillna(0.0)
        customers: dict[str, str] = {}
        products: dict[str, str] = {}
        orders: dict[str, str] = {}

        for i, row in df.iterrows():
            raw = {str(k): _json_safe(v) for k, v in row.to_dict().items()}
            norm: dict[str, object] = {}
            for k, src in mapping.items():
                norm[k] = _json_safe(row[src])
            norm["revenue"] = float(rev_series.iloc[i]) if len(rev_series) > i else 0.0

            db.conn.execute(
                "INSERT INTO dataset_rows(id,dataset_id,source_row,raw_json,normalized_json) VALUES(?,?,?,?,?)",
                (db.new_id("row_"), dataset_id, int(i) + 1, json.dumps(raw, default=str), json.dumps(norm, default=str)),
            )

            cust_key = str(norm.get("customer_id") or norm.get("customer_name") or f"unknown-{i}")
            if cust_key not in customers:
                cid = db.new_id("cust_")
                customers[cust_key] = cid
                db.conn.execute(
                    "INSERT INTO customers(id,dataset_id,source_customer_id,name,email,segment,region,first_seen,last_seen,order_count,total_revenue,avg_order_value) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (cid, dataset_id, str(norm.get("customer_id") or ""), norm.get("customer_name"), None, None, norm.get("region"), norm.get("order_date"), norm.get("order_date"), 0, 0.0, 0.0),
                )

            prod_name = str(norm.get("product_name") or norm.get("product_id") or f"Unknown Product {i}")
            prod_key = str(norm.get("product_id") or prod_name)
            if prod_key not in products:
                pid = db.new_id("prod_")
                products[prod_key] = pid
                db.conn.execute(
                    "INSERT INTO products(id,dataset_id,source_product_id,name,category,unit_price,cost) VALUES(?,?,?,?,?,?,?)",
                    (pid, dataset_id, str(norm.get("product_id") or ""), prod_name, norm.get("category"), norm.get("unit_price"), norm.get("cost")),
                )

            order_key = str(norm.get("order_id") or f"row-{i}")
            if order_key not in orders:
                oid = db.new_id("ord_")
                orders[order_key] = oid
                db.conn.execute(
                    "INSERT INTO orders(id,dataset_id,source_order_id,customer_id,order_date,region,channel,status,gross_sales,discount_amount,net_sales,profit,item_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (oid, dataset_id, str(norm.get("order_id") or ""), customers[cust_key], norm.get("order_date"), norm.get("region"), norm.get("channel"), norm.get("status"), 0.0, 0.0, 0.0, norm.get("profit"), 0),
                )

            oid = orders[order_key]
            pid = products[prod_key]
            line_rev = float(norm.get("revenue") or 0.0)
            disc = float(norm.get("discount") or 0.0)
            qty = float(norm.get("quantity") or 0.0)
            db.conn.execute(
                "INSERT INTO line_items(id,dataset_id,order_id,product_id,source_row,quantity,unit_price,line_revenue,discount_amount,cost,profit) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (db.new_id("li_"), dataset_id, oid, pid, int(i) + 1, qty, norm.get("unit_price"), line_rev, disc, norm.get("cost"), norm.get("profit")),
            )
            db.conn.execute(
                "UPDATE orders SET gross_sales=gross_sales+?, discount_amount=discount_amount+?, net_sales=net_sales+?, item_count=item_count+?, profit=COALESCE(profit,0)+COALESCE(?,0) WHERE id=?",
                (line_rev, disc, line_rev, 1, norm.get("profit"), oid),
            )
            db.conn.execute(
                "UPDATE customers SET order_count=order_count+1, total_revenue=total_revenue+?, last_seen=CASE WHEN ? IS NOT NULL THEN ? ELSE last_seen END WHERE id=?",
                (line_rev, norm.get("order_date"), norm.get("order_date"), customers[cust_key]),
            )

        db.conn.execute("UPDATE customers SET avg_order_value=CASE WHEN order_count>0 THEN total_revenue/order_count ELSE 0 END WHERE dataset_id=?", (dataset_id,))
        db.conn.commit()
    except Exception:
        db.conn.rollback()
        db.execute("UPDATE datasets SET status='failed', error=?, updated_at=? WHERE id=?", (str("ingestion failed"), db.now(), dataset_id))
        raise

    db.log_event(dataset_id, "dataset.ingested", {"rows": int(len(df)), "columns": int(len(df.columns))})
    result = {
        "datasetId": dataset_id,
        "status": "staging",
        "profile": profile,
        "quality": quality,
        "mapping": mapping,
        "inferredMapping": inferred,
        "columns": [str(c) for c in df.columns],
        "previewRows": _preview(df, 20),
    }
    if activate:
        activation = activate_dataset(db, dataset_id)
        result["activation"] = activation
        result["status"] = activation.get("status", "active")
        result["activated"] = True
    else:
        result["activated"] = False
    return result


def activate_dataset(db, dataset_id: str) -> dict:
    ds = db.get_dataset(dataset_id)
    if not ds:
        raise IngestionError("Dataset not found")
    if ds["status"] == "active":
        return {"datasetId": dataset_id, "status": "active", "previousDatasetId": None, "idempotent": True}

    now = db.now()
    db.execute("BEGIN IMMEDIATE")
    try:
        prev_rows = db.conn.execute(
            "SELECT id FROM datasets WHERE status='active' AND id<>? ORDER BY activated_at DESC, updated_at DESC LIMIT 1",
            (dataset_id,),
        ).fetchall()
        prev_id = prev_rows[0]["id"] if prev_rows else None
        # demote any other active datasets to guarantee single-active invariant under concurrency
        others = db.conn.execute("SELECT id FROM datasets WHERE status='active' AND id<>?", (dataset_id,)).fetchall()
        for r in others:
            oid = r["id"]
            db.conn.execute("UPDATE datasets SET status='replaced', updated_at=? WHERE id=?", (now, oid))
            _delete_dataset_data_in_tx(db.conn, oid)
        db.conn.execute("UPDATE datasets SET status='active', activated_at=?, updated_at=?, error=NULL WHERE id=?", (now, now, dataset_id))
        db.conn.commit()
    except Exception:
        db.conn.rollback()
        raise

    db.log_event(dataset_id, "dataset.activated", {"previousDatasetId": prev_id})
    return {"datasetId": dataset_id, "status": "active", "previousDatasetId": prev_id, "idempotent": False}


def rollback_activation(db, dataset_id: str) -> dict:
    ds = db.get_dataset(dataset_id)
    if not ds:
        return {"datasetId": dataset_id, "status": "missing"}
    now = db.now()
    db.execute("BEGIN IMMEDIATE")
    try:
        prev = db.conn.execute(
            "SELECT id FROM datasets WHERE status='replaced' AND id<>? ORDER BY updated_at DESC LIMIT 1",
            (dataset_id,),
        ).fetchone()
        prev_id = prev["id"] if prev else None
        db.conn.execute(
            "UPDATE datasets SET status='staging', updated_at=?, error=? WHERE id=?",
            (now, "activation_rolled_back", dataset_id),
        )
        if prev_id:
            db.conn.execute(
                "UPDATE datasets SET status='active', activated_at=COALESCE(activated_at,?), updated_at=?, error=NULL WHERE id=?",
                (now, now, prev_id),
            )
        db.conn.commit()
    except Exception:
        db.conn.rollback()
        raise
    db.log_event(dataset_id, "dataset.activation_rolled_back", {"restoredDatasetId": prev_id})
    return {"datasetId": dataset_id, "status": "rolled_back", "restoredDatasetId": prev_id}


def finalize_activation_cleanup(db, previous_dataset_id: str | None) -> dict:
    if not previous_dataset_id:
        return {"previousDatasetId": None, "status": "noop"}
    prev = db.get_dataset(previous_dataset_id)
    if not prev:
        return {"previousDatasetId": previous_dataset_id, "status": "missing"}
    # Delete old rows/cache/etc. Keep dataset record for audit/history.
    delete_dataset_everywhere(db, previous_dataset_id, keep_record=True)
    db.log_event(previous_dataset_id, "dataset.cleaned_after_replacement", {})
    return {"previousDatasetId": previous_dataset_id, "status": "cleaned"}


def _delete_dataset_data_in_tx(conn, dataset_id: str):
    conn.execute("DELETE FROM analytics_cache WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM dataset_messages WHERE conversation_id IN (SELECT id FROM dataset_conversations WHERE dataset_id=?)", (dataset_id,))
    conn.execute("DELETE FROM dataset_conversations WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM dataset_rows WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM line_items WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM orders WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM products WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM customers WHERE dataset_id=?", (dataset_id,))
    conn.execute("DELETE FROM dataset_columns WHERE dataset_id=?", (dataset_id,))


def delete_dataset_everywhere(db, dataset_id: str, keep_record: bool = False) -> dict:
    ds = db.get_dataset(dataset_id)
    if not ds:
        return {"datasetId": dataset_id, "status": "missing"}
    db.execute("BEGIN IMMEDIATE")
    try:
        _delete_dataset_data_in_tx(db.conn, dataset_id)
        if keep_record:
            db.conn.execute("UPDATE datasets SET status='replaced', updated_at=? WHERE id=?", (db.now(), dataset_id))
        else:
            db.conn.execute("DELETE FROM datasets WHERE id=?", (dataset_id,))
        db.conn.commit()
    except Exception:
        db.conn.rollback()
        raise
    db.log_event(dataset_id, "dataset.deleted", {"keepRecord": keep_record})
    return {"datasetId": dataset_id, "status": "replaced" if keep_record else "deleted"}
