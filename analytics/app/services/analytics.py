import json
from datetime import timedelta

import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression


def _json(ds: dict | None, key: str, default):
    if not ds:
        return default
    try:
        return json.loads(ds.get(key) or "")
    except Exception:
        return default


def _df(db, dataset_id: str) -> pd.DataFrame:
    rows = db.query("SELECT normalized_json, source_row FROM dataset_rows WHERE dataset_id=? ORDER BY source_row", (dataset_id,))
    data = []
    for r in rows:
        try:
            obj = json.loads(r["normalized_json"])
            obj["_source_row"] = r["source_row"]
            data.append(obj)
        except Exception:
            continue
    if not data:
        return pd.DataFrame()
    df = pd.DataFrame(data)
    if "order_date" in df.columns:
        df["order_date"] = pd.to_datetime(df["order_date"], errors="coerce")
    for c in ["revenue", "quantity", "unit_price", "discount", "cost", "profit"]:
        if c in df.columns:
            df[c] = pd.to_numeric(df[c], errors="coerce")
    if "revenue" not in df.columns:
        df["revenue"] = 0.0
    df["revenue"] = df["revenue"].fillna(0.0)
    return df


def _safe_pct_change(cur: float, prev: float):
    if prev == 0:
        return None
    return float(((cur - prev) / abs(prev)) * 100.0)


def _dataset_meta(ds: dict) -> dict:
    return {
        k: ds.get(k)
        for k in ["id", "name", "original_filename", "file_type", "status", "row_count", "column_count", "created_at", "updated_at", "activated_at"]
    }


def compute_dashboard(db, dataset_id: str, filters: dict | None = None) -> dict:
    ds = db.get_dataset(dataset_id)
    df = _df(db, dataset_id)
    filters = filters or {}
    quality = _json(ds, "quality_json", {})
    mapping = _json(ds, "mapping_json", {})
    if df.empty:
        return {
            "dataset": _dataset_meta(ds) if ds else None,
            "kpis": {},
            "charts": {},
            "tables": {},
            "segments": [],
            "insights": [],
            "quality": quality,
            "mapping": mapping,
            "filtersApplied": filters,
        }

    # filters
    f = df.copy()
    date_from = filters.get("dateFrom")
    date_to = filters.get("dateTo")
    if "order_date" in f.columns and (date_from or date_to):
        if date_from:
            f = f[f["order_date"] >= pd.to_datetime(date_from, errors="coerce")]
        if date_to:
            end = pd.to_datetime(date_to, errors="coerce")
            if pd.notna(end):
                f = f[f["order_date"] <= end + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)]
    for key, col in [("region", "region"), ("category", "category"), ("channel", "channel")]:
        val = filters.get(key)
        if val and col in f.columns:
            f = f[f[col].fillna("Unknown").astype(str) == str(val)]

    if f.empty:
        f = f  # keep empty; return empty metrics cleanly

    total_revenue = float(f["revenue"].sum()) if not f.empty else 0.0
    if "order_id" in f.columns and f["order_id"].notna().any():
        total_orders = int(f["order_id"].nunique())
    else:
        total_orders = int(len(f))
    avg_order_value = float(total_revenue / total_orders) if total_orders else 0.0

    sales_over_time = []
    revenue_growth = None
    if "order_date" in f.columns and f["order_date"].notna().any():
        tmp = f.dropna(subset=["order_date"]).copy()
        tmp["period"] = tmp["order_date"].dt.to_period("M").astype(str)
        g = tmp.groupby("period", as_index=False).agg(revenue=("revenue", "sum"), orders=("order_id", "nunique") if "order_id" in tmp.columns else ("revenue", "size"))
        g = g.sort_values("period")
        sales_over_time = [{"period": str(r["period"]), "revenue": float(r["revenue"]), "orders": int(r["orders"])} for _, r in g.iterrows()]
        if len(sales_over_time) >= 2:
            revenue_growth = _safe_pct_change(sales_over_time[-1]["revenue"], sales_over_time[-2]["revenue"])

    # profit metrics
    total_profit = float(f["profit"].fillna(0).sum()) if "profit" in f.columns else None
    margin_pct = float((total_profit / total_revenue) * 100) if total_profit is not None and total_revenue else None

    by_region = []
    if "region" in f.columns:
        g = f.groupby(f["region"].fillna("Unknown"), as_index=False)["revenue"].sum().sort_values("revenue", ascending=False)
        by_region = [{"region": str(r["region"]), "revenue": float(r["revenue"])} for _, r in g.head(12).iterrows()]
    by_category = []
    if "category" in f.columns:
        g = f.groupby(f["category"].fillna("Unknown"), as_index=False)["revenue"].sum().sort_values("revenue", ascending=False)
        by_category = [{"category": str(r["category"]), "revenue": float(r["revenue"])} for _, r in g.head(12).iterrows()]

    name_col = "product_name" if "product_name" in f.columns else ("product_id" if "product_id" in f.columns else None)
    top_products = []
    bottom_products = []
    if name_col:
        g = f.groupby(f[name_col].fillna("Unknown"), as_index=False).agg(revenue=("revenue", "sum"), quantity=("quantity", "sum") if "quantity" in f.columns else ("revenue", "size"))
        g = g.sort_values("revenue", ascending=False)
        top_products = [{"product": str(r[name_col]), "revenue": float(r["revenue"]), "quantity": float(r["quantity"])} for _, r in g.head(10).iterrows()]
        bottom = g[g["revenue"] > 0].tail(10).sort_values("revenue", ascending=True)
        bottom_products = [{"product": str(r[name_col]), "revenue": float(r["revenue"]), "quantity": float(r["quantity"])} for _, r in bottom.iterrows()]

    # customer metrics + RFM
    cust_col = "customer_id" if "customer_id" in f.columns else ("customer_name" if "customer_name" in f.columns else None)
    customer_count = None
    repeat_rate = None
    segments = []
    rfm_summary = []
    if cust_col:
        cust = f.copy()
        cust[cust_col] = cust[cust_col].fillna("Unknown").astype(str)
        agg = {"revenue": "sum"}
        if "order_id" in cust.columns:
            agg["order_id"] = "nunique"
        grouped = cust.groupby(cust_col, as_index=False).agg(agg)
        if "order_id" in grouped.columns:
            grouped = grouped.rename(columns={"order_id": "orders"})
        else:
            grouped["orders"] = cust.groupby(cust_col).size().values
        customer_count = int(grouped.shape[0])
        repeat_rate = float((grouped["orders"] >= 2).mean() * 100) if customer_count else 0.0

        if "order_date" in cust.columns and cust["order_date"].notna().any():
            max_date = cust["order_date"].max()
            rfm = cust.groupby(cust_col, as_index=False).agg(
                last=("order_date", "max"),
                frequency=("order_id", "nunique") if "order_id" in cust.columns else ("revenue", "size"),
                monetary=("revenue", "sum"),
            )
            rfm["recency_days"] = (max_date - rfm["last"]).dt.days.fillna(9999)
            # quartile scoring, robust to small datasets
            for col, invert in [("recency_days", True), ("frequency", False), ("monetary", False)]:
                try:
                    scores = pd.qcut(rfm[col].rank(method="first"), 4, labels=[1, 2, 3, 4])
                    rfm[f"{col}_score"] = scores.astype(int)
                except Exception:
                    rfm[f"{col}_score"] = 2
                if invert:
                    rfm[f"{col}_score"] = 5 - rfm[f"{col}_score"]
            rfm["rfm_score"] = rfm["recency_days_score"] + rfm["frequency_score"] + rfm["monetary_score"]

            def seg(score):
                if score >= 12:
                    return "Champions"
                if score >= 10:
                    return "Loyal"
                if score >= 8:
                    return "Potential"
                if score >= 6:
                    return "At Risk"
                return "Needs Attention"

            rfm["segment"] = rfm["rfm_score"].apply(seg)
            seg_summary = rfm.groupby("segment", as_index=False).agg(customers=(cust_col, "count"), revenue=("monetary", "sum"), avg_recency=("recency_days", "mean"))
            rfm_summary = [
                {
                    "segment": str(r["segment"]),
                    "customers": int(r["customers"]),
                    "revenue": float(r["revenue"]),
                    "avgRecencyDays": float(r["avg_recency"]),
                }
                for _, r in seg_summary.sort_values("revenue", ascending=False).iterrows()
            ]
            seg_rows = rfm.sort_values("monetary", ascending=False).head(25)
            segments = [
                {
                    "customer": str(r[cust_col]),
                    "recencyDays": int(r["recency_days"]) if pd.notna(r["recency_days"]) else None,
                    "frequency": int(r["frequency"]) if pd.notna(r["frequency"]) else 0,
                    "monetary": float(r["monetary"]),
                    "rfmScore": int(r["rfm_score"]),
                    "segment": str(r["segment"]),
                    "lastOrderDate": r["last"].date().isoformat() if pd.notna(r["last"]) else None,
                }
                for _, r in seg_rows.iterrows()
            ]

    # anomalies: simple z-score on daily revenue
    anomalies = []
    if "order_date" in f.columns and f["order_date"].notna().any():
        daily = f.dropna(subset=["order_date"]).groupby(f["order_date"].dt.date, as_index=False)["revenue"].sum()
        if len(daily) >= 7:
            mu = daily["revenue"].mean()
            sigma = daily["revenue"].std(ddof=0) or 0
            if sigma > 0:
                daily["z"] = (daily["revenue"] - mu) / sigma
                out = daily[daily["z"].abs() >= 2].sort_values("z")
                anomalies = [
                    {"date": str(r["order_date"]), "revenue": float(r["revenue"]), "zScore": float(r["z"]), "direction": "spike" if r["z"] > 0 else "drop"}
                    for _, r in out.tail(10).iterrows()
                ]

    # recommendations / insights
    insights = []
    if revenue_growth is not None:
        direction = "up" if revenue_growth >= 0 else "down"
        insights.append({
            "type": "trend",
            "severity": "positive" if revenue_growth >= 0 else "warning",
            "title": "Revenue trend",
            "text": f"Revenue moved {abs(revenue_growth):.1f}% {direction} in the latest period versus the previous period.",
        })
    if top_products:
        insights.append({
            "type": "product",
            "severity": "info",
            "title": "Top revenue driver",
            "text": f"{top_products[0]['product']} leads revenue at {top_products[0]['revenue']:.2f}. Protect availability and margin for this product.",
        })
    if repeat_rate is not None:
        insights.append({
            "type": "customer",
            "severity": "warning" if repeat_rate < 25 else "info",
            "title": "Customer retention",
            "text": f"Repeat customer rate is {repeat_rate:.1f}%. {'Consider loyalty or reactivation campaigns.' if repeat_rate < 25 else 'Retention is contributing to stable revenue.'}",
        })
    if anomalies:
        last_anom = anomalies[-1]
        insights.append({
            "type": "anomaly",
            "severity": "warning",
            "title": "Revenue anomaly detected",
            "text": f"{last_anom['date']} shows a revenue {last_anom['direction']} (z-score {last_anom['zScore']:.2f}). Investigate promotions, stock, or channel effects.",
        })
    if quality.get("duplicateRows", 0):
        insights.append({"type": "quality", "severity": "warning", "title": "Data quality", "text": f"{quality['duplicateRows']} duplicate rows were detected. Review ingestion rules before making decisions."})

    recommendations = []
    if top_products:
        recommendations.append(f"Double down on {top_products[0]['product']} through bundling or featured placement while monitoring margin.")
    if by_region:
        weakest = sorted(by_region, key=lambda x: x["revenue"])[0]
        recommendations.append(f"Investigate underperformance in {weakest['region']} and test localized campaigns or pricing.")
    if repeat_rate is not None and repeat_rate < 30:
        recommendations.append("Launch retention flows for one-time buyers: post-purchase offers, replenishment reminders, or loyalty incentives.")
    if not recommendations:
        recommendations.append("Collect more complete order, customer, and date fields to unlock stronger recommendations.")

    # filter options
    filter_options = {
        "regions": sorted([str(x) for x in f.get("region", pd.Series(dtype=str)).dropna().unique()]) if "region" in df.columns else sorted([str(x) for x in df.get("region", pd.Series(dtype=str)).dropna().unique()]),
        "categories": sorted([str(x) for x in df.get("category", pd.Series(dtype=str)).dropna().unique()]) if "category" in df.columns else [],
        "channels": sorted([str(x) for x in df.get("channel", pd.Series(dtype=str)).dropna().unique()]) if "channel" in df.columns else [],
    }
    # prefer full-dataset options, not filtered-down options
    for key, col in [("regions", "region"), ("categories", "category"), ("channels", "channel")]:
        if col in df.columns:
            filter_options[key] = sorted([str(x) for x in df[col].fillna("Unknown").astype(str).unique()])

    return {
        "dataset": _dataset_meta(ds) if ds else None,
        "kpis": {
            "totalRevenue": total_revenue,
            "totalOrders": total_orders,
            "avgOrderValue": avg_order_value,
            "revenueGrowthPct": revenue_growth,
            "customerCount": customer_count,
            "repeatCustomerRatePct": repeat_rate,
            "totalProfit": total_profit,
            "profitMarginPct": margin_pct,
        },
        "charts": {
            "salesOverTime": sales_over_time,
            "salesByRegion": by_region,
            "salesByCategory": by_category,
            "topProducts": top_products,
            "bottomProducts": bottom_products,
            "rfmSegments": rfm_summary,
        },
        "tables": {
            "topProducts": top_products,
            "bottomProducts": bottom_products,
            "rfmCustomers": segments,
            "anomalies": anomalies,
        },
        "segments": segments,
        "insights": insights,
        "recommendations": recommendations,
        "quality": quality,
        "mapping": mapping,
        "filtersApplied": filters,
        "filterOptions": filter_options,
    }


def compute_forecast(db, dataset_id: str, horizon: int = 30) -> dict:
    df = _df(db, dataset_id)
    horizon = max(7, min(int(horizon or 30), 90))
    if df.empty or "order_date" not in df.columns or df["order_date"].notna().sum() < 10:
        return {"available": False, "reason": "Insufficient date history for reliable forecast.", "horizon": horizon, "points": []}
    tmp = df.dropna(subset=["order_date"]).copy()
    daily = tmp.groupby(tmp["order_date"].dt.date, as_index=False)["revenue"].sum()
    daily.columns = ["date", "revenue"]
    daily = daily.sort_values("date")
    if len(daily) < 14:
        return {"available": False, "reason": "Need at least 14 daily points for forecasting.", "horizon": horizon, "points": []}

    daily["t"] = np.arange(len(daily))
    X = daily[["t"]].values
    y = daily["revenue"].values
    split = max(5, int(len(daily) * 0.8))
    X_train, X_test = X[:split], X[split:]
    y_train, y_test = y[:split], y[split:]
    model = LinearRegression().fit(X_train, y_train)
    preds = model.predict(X_test) if len(X_test) else np.array([])
    mae = float(np.mean(np.abs(preds - y_test))) if len(y_test) else None
    rmse = float(np.sqrt(np.mean((preds - y_test) ** 2))) if len(y_test) else None

    model = LinearRegression().fit(X, y)
    last_t = int(daily["t"].iloc[-1])
    future_t = np.arange(last_t + 1, last_t + horizon + 1).reshape(-1, 1)
    future_preds = model.predict(future_t)
    resid = y - model.predict(X)
    std = float(np.std(resid)) if len(resid) > 1 else 0.0
    last_date = pd.to_datetime(daily["date"].iloc[-1])
    points = []
    for i, p in enumerate(future_preds, start=1):
        d = (last_date + timedelta(days=i)).date().isoformat()
        points.append({
            "date": d,
            "forecast": max(0.0, float(p)),
            "lower": max(0.0, float(p - 1.96 * std)),
            "upper": max(0.0, float(p + 1.96 * std)),
        })
    trend = "upward" if float(model.coef_[0]) > 0 else "downward" if float(model.coef_[0]) < 0 else "flat"
    return {
        "available": True,
        "horizon": horizon,
        "method": "linear_regression_trend",
        "mae": mae,
        "rmse": rmse,
        "trend": trend,
        "points": points,
        "assumptions": [
            "Linear trend over historical daily revenue.",
            "No external seasonality, promotions, or macro events modeled.",
            "Prediction intervals use historical residual spread and are directional, not guarantees.",
        ],
    }


def build_chat_context(db, dataset_id: str, q: str = "") -> dict:
    dash = compute_dashboard(db, dataset_id)
    forecast = compute_forecast(db, dataset_id, 30)
    sample = db.query("SELECT normalized_json, source_row FROM dataset_rows WHERE dataset_id=? ORDER BY source_row LIMIT 8", (dataset_id,))
    sample_rows = []
    for r in sample:
        try:
            obj = json.loads(r["normalized_json"])
            obj["_source_row"] = r["source_row"]
            sample_rows.append(obj)
        except Exception:
            pass
    return {
        "dataset": dash.get("dataset"),
        "kpis": dash.get("kpis", {}),
        "charts": {
            "salesOverTime": dash.get("charts", {}).get("salesOverTime", [])[-12:],
            "topProducts": dash.get("charts", {}).get("topProducts", [])[:5],
            "salesByRegion": dash.get("charts", {}).get("salesByRegion", [])[:5],
        },
        "insights": dash.get("insights", [])[:6],
        "recommendations": dash.get("recommendations", [])[:5],
        "forecast": forecast,
        "mapping": dash.get("mapping", {}),
        "quality": dash.get("quality", {}),
        "sampleRows": sample_rows,
        "query": q,
    }
