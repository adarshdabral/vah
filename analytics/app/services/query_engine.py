from __future__ import annotations

import json
import re
from typing import Any

import numpy as np
import pandas as pd


def _df(db, dataset_id: str) -> pd.DataFrame:
    rows = db.query(
        "SELECT normalized_json, source_row FROM dataset_rows WHERE dataset_id=? ORDER BY source_row",
        (dataset_id,),
    )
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


def _money(n: Any) -> str:
    try:
        v = float(n)
        if not np.isfinite(v):
            return "N/A"
        return f"${v:,.2f}"
    except Exception:
        return "N/A"


def _pct(n: Any) -> str:
    try:
        v = float(n)
        if not np.isfinite(v):
            return "N/A"
        return f"{v:.2f}%"
    except Exception:
        return "N/A"


def _num(n: Any, digits: int = 2) -> str:
    try:
        v = float(n)
        if not np.isfinite(v):
            return "N/A"
        if digits == 0:
            return f"{int(round(v)):,}"
        return f"{v:,.{digits}f}"
    except Exception:
        return "N/A"


def _has(df: pd.DataFrame, col: str) -> bool:
    return col in df.columns and df[col].notna().any()


def _period_filter(df: pd.DataFrame, q: str) -> tuple[pd.DataFrame, str | None]:
    if "order_date" not in df.columns or not df["order_date"].notna().any():
        return df, None
    ql = q.lower()
    now = df["order_date"].max()
    if pd.isna(now):
        return df, None
    label = None
    start = None
    end = None
    if "last month" in ql or "previous month" in ql:
        first_this = now.to_period("M").to_timestamp()
        first_prev = (first_this - pd.offsets.MonthBegin(1))
        start = first_prev
        end = first_this - pd.Timedelta(seconds=1)
        label = f"{start.strftime('%Y-%m')}"
    elif "this month" in ql:
        start = now.to_period("M").to_timestamp()
        end = now
        label = start.strftime('%Y-%m')
    elif "last 30 days" in ql:
        end = now
        start = now - pd.Timedelta(days=30)
        label = "last 30 days"
    elif "last 7 days" in ql:
        end = now
        start = now - pd.Timedelta(days=7)
        label = "last 7 days"
    elif "last quarter" in ql:
        qtr = now.to_period("Q")
        prev_q = qtr - 1
        start = prev_q.to_timestamp()
        end = qtr.to_timestamp() - pd.Timedelta(seconds=1)
        label = str(prev_q)
    elif "this year" in ql:
        start = pd.Timestamp(year=now.year, month=1, day=1)
        end = now
        label = str(now.year)
    m = re.search(r"\b(20\d{2})[-/](0?[1-9]|1[0-2])\b", ql)
    if m and start is None:
        y, mo = int(m.group(1)), int(m.group(2))
        start = pd.Timestamp(year=y, month=mo, day=1)
        end = (start + pd.offsets.MonthEnd(1)).normalize() + pd.Timedelta(days=1) - pd.Timedelta(seconds=1)
        label = f"{y}-{mo:02d}"
    if start is not None:
        mask = df["order_date"] >= start
        if end is not None:
            mask &= df["order_date"] <= end
        return df[mask].copy(), label
    return df, None


def _profit_series(df: pd.DataFrame) -> tuple[pd.Series | None, str | None, list[str]]:
    """Return (profit_series, formula_note, missing_columns)."""
    if _has(df, "profit"):
        return pd.to_numeric(df["profit"], errors="coerce"), "Used the dataset's Profit column (missing Profit values treated as 0 in totals).", []
    has_rev = _has(df, "revenue")
    has_cost = _has(df, "cost")
    if has_rev and has_cost:
        rev = pd.to_numeric(df["revenue"], errors="coerce").fillna(0)
        cost = pd.to_numeric(df["cost"], errors="coerce").fillna(0)
        profit = rev - cost
        note = "Profit calculated as Revenue - Cost (dataset has no Profit column)."
        if _has(df, "discount"):
            note += " Discount column exists; verify whether Revenue/Cost already reflect discounts."
        return profit, note, []
    missing = []
    if not has_rev:
        missing.append("revenue")
    if not has_cost and not _has(df, "profit"):
        missing.append("cost or profit")
    return None, None, missing


def _margin(df: pd.DataFrame) -> tuple[float | None, str | None, list[str]]:
    profit, note, missing = _profit_series(df)
    if profit is None:
        return None, None, missing
    rev = pd.to_numeric(df.get("revenue", pd.Series(dtype=float)), errors="coerce").fillna(0)
    total_rev = float(rev.sum())
    total_profit = float(profit.fillna(0).sum())
    if total_rev == 0:
        return None, note, []
    return (total_profit / total_rev) * 100.0, note, []


def _group_dim(df: pd.DataFrame, q: str) -> str | None:
    ql = q.lower()
    mapping = [
        ("product", "product_name"),
        ("category", "category"),
        ("region", "region"),
        ("channel", "channel"),
        ("customer", "customer_name"),
        ("status", "status"),
        ("month", "_month"),
        ("date", "_month"),
        ("time", "_month"),
    ]
    for needle, col in mapping:
        if needle in ql:
            if col == "_month":
                return "_month" if _has(df, "order_date") else None
            if _has(df, col):
                return col
    return None


def _ensure_month(df: pd.DataFrame) -> pd.DataFrame:
    if _has(df, "order_date") and "_month" not in df.columns:
        df = df.copy()
        df["_month"] = df["order_date"].dt.to_period("M").astype(str)
    return df


def _top_n(q: str, default: int = 5) -> int:
    m = re.search(r"\btop\s+(\d+)\b", q.lower())
    if m:
        return max(1, min(20, int(m.group(1))))
    m = re.search(r"\bbottom\s+(\d+)\b", q.lower())
    if m:
        return max(1, min(20, int(m.group(1))))
    return default


def _source(dataset_meta: dict, excerpt: str) -> dict:
    return {
        "documentId": dataset_meta.get("id") or "active-dataset",
        "documentName": dataset_meta.get("name") or "Active dataset",
        "pageNumber": None,
        "chunkId": "analytics",
        "excerpt": excerpt,
        "score": 1,
    }


def _ok(answer: str, sources: list[dict], intent: str = "ANALYTICS") -> dict:
    return {
        "handled": True,
        "intent": intent,
        "answer": answer,
        "sources": sources,
        "validation": {"evidenceSufficient": True, "grounded": True, "conflictDetected": False},
        "abstained": False,
    }


def _missing(missing: list[str], dataset_meta: dict, requested: str) -> dict:
    cols = ", ".join(f"`{m}`" for m in missing)
    answer = (
        f"I can't compute **{requested}** from the active dataset because required column(s) are missing or insufficient: {cols}. "
        "Please upload/remap a dataset with those fields, or ask for a metric available in the current dataset."
    )
    return {
        "handled": True,
        "intent": "ANALYTICS_MISSING_DATA",
        "answer": answer,
        "sources": [_source(dataset_meta, "Checked active dataset schema/mapping for required fields.")],
        "validation": {"evidenceSufficient": False, "grounded": True, "conflictDetected": False},
        "abstained": True,
        "reason": "INSUFFICIENT_EVIDENCE",
        "missingColumns": missing,
    }


def analyze_question(db, dataset_id: str, question: str, history: list[dict] | None = None) -> dict:
    history = history or []
    q = (question or "").strip()
    ql = q.lower()
    df = _df(db, dataset_id)
    ds = db.get_dataset(dataset_id)
    dataset_meta = {k: ds.get(k) for k in ["id", "name", "row_count", "original_filename"]} if ds else {"id": dataset_id}

    if df.empty:
        return {
            "handled": True, "intent": "ANALYTICS_EMPTY", "abstained": True, "reason": "INSUFFICIENT_EVIDENCE",
            "answer": "The active dataset has no queryable rows. Upload and activate a valid dataset first.",
            "sources": [_source(dataset_meta, "Dataset contains no rows.")],
            "validation": {"evidenceSufficient": False, "grounded": True, "conflictDetected": False},
        }

    recent = " ".join([m.get("content", "") for m in history[-6:] if isinstance(m, dict)])
    # Prioritize current question. Only use question for period filter unless explicit period inheritance.
    combined = f"{recent}\n{q}".lower()
    period_source = q
    if not re.search(r"\b(last month|previous month|this month|last 30 days|last 7 days|last quarter|this year|last year|yesterday|today|20\d{2}[-/](0?[1-9]|1[0-2]))\b", ql):
        if re.search(r"\b(same period|that period|that month|same month)\b", ql):
            period_source = f"{q} {recent}"
    filtered, period_label = _period_filter(df, period_source)
    if filtered.empty and period_label:
        return {
            "handled": True, "intent": "ANALYTICS_NO_PERIOD_DATA", "abstained": True, "reason": "INSUFFICIENT_EVIDENCE",
            "answer": f"I couldn't find rows for **{period_label}** in the active dataset. Try another period or ask for overall metrics.",
            "sources": [_source(dataset_meta, "Computed from active dataset date filter.")],
            "validation": {"evidenceSufficient": False, "grounded": True, "conflictDetected": False},
        }

    # Dimension from current question first; history only for explicit follow-up "break down by X / what about by X"
    dim = _group_dim(filtered, q) or _group_dim(filtered, ql.split("\n")[-1])
    followup_by = re.search(r"\b(?:break\b.*\bdown|split|show|what about|how about|compare)?\s*\bby\s+(product|category|region|channel|segment|month|date)\b", ql)
    if dim is None and followup_by:
        cand = {"product":"product_name","category":"category","region":"region","channel":"channel","segment":"segment","month":"_month","date":"_month"}.get(followup_by.group(1))
        if cand == "_month" and _has(filtered, "order_date"):
            dim = "_month"
        elif cand and _has(filtered, cand):
            dim = cand
    # For pure period follow-ups, don't inherit unrelated dimension
    if re.search(r"\b(last month|this month|last quarter|this year|last year|yesterday|today)\b", ql) and not re.search(r"\bby\b", ql):
        dim = None
    n = _top_n(q if re.search(r"\btop\s+\d+|bottom\s+\d+", ql) else q)

    wants_profit = any(k in ql for k in ["profit", "profitable", "profitability", "margin"])
    wants_margin = "margin" in ql
    wants_cost = any(k in ql for k in ["cost", "cogs", "expense", "spend"])
    wants_revenue = any(k in ql for k in ["revenue", "sales", "turnover"])
    wants_orders = "order" in ql and any(k in ql for k in ["how many", "total", "count", "number", "orders"])
    wants_aov = "average order" in ql or "aov" in ql or "avg order" in ql
    wants_customers = any(k in ql for k in ["customer", "client", "buyer"])
    wants_repeat = any(k in ql for k in ["repeat", "retention", "returning", "loyal"])
    wants_discount = "discount" in ql
    wants_forecast = any(k in ql for k in ["forecast", "predict", "projection", "next 30", "next month", "next week"])
    wants_trend = any(k in ql for k in ["trend", "trending", "over time", "growth", "declin", "increas", "decreas", "change"])
    wants_compare = any(k in ql for k in ["compare", "comparison", "versus", "vs ", "difference", "across"])
    wants_risk = any(k in ql for k in ["risk", "threat", "concern", "warning"])
    wants_recommend = any(k in ql for k in ["recommend", "strategy", "strategies", "improve", "what should", "how can i", "how do i increase", "suggest"])
    wants_summary = any(k in ql for k in ["executive summary", "summary", "overview", "how is business", "business performance"])
    wants_anomaly = any(k in ql for k in ["anomal", "outlier", "unusual", "spike", "drop"])
    wants_top = any(k in ql for k in ["top", "best", "highest", "most"])
    wants_bottom = any(k in ql for k in ["bottom", "worst", "lowest", "least", "underperform"])

    # Follow-up inheritance from recent history only when the current question is contextual/elliptical.
    hist_l = recent.lower()
    explicit_metric = any([wants_profit, wants_margin, wants_cost, wants_revenue, wants_orders, wants_aov, wants_customers, wants_repeat, wants_discount, wants_forecast, wants_summary, wants_anomaly])
    followup = bool(re.search(r"\b(what about|how about|break.*down|that|those|same|this|it)\b", ql)) or (len(ql.split()) <= 4 and not explicit_metric)
    if followup:
        if not wants_profit and any(k in hist_l for k in ["profit", "margin", "profitable"]):
            wants_profit = True
            if "margin" in ql:
                wants_margin = True
        if not wants_revenue and any(k in hist_l for k in ["revenue", "sales"]):
            wants_revenue = True
        if not wants_customers and any(k in hist_l for k in ["customer", "repeat", "retention"]):
            wants_customers = True
        if not wants_orders and "order" in hist_l:
            wants_orders = True
        if not wants_discount and "discount" in hist_l:
            wants_discount = True
        if not wants_forecast and "forecast" in hist_l:
            wants_forecast = True
        if not wants_trend and any(k in hist_l for k in ["trend", "declin", "growth"]):
            wants_trend = True

    is_analytical = any([wants_profit, wants_margin, wants_cost, wants_revenue, wants_orders, wants_aov, wants_customers,
                         wants_repeat, wants_discount, wants_forecast, wants_trend, wants_compare, wants_risk, wants_recommend, wants_summary,
                         wants_anomaly, period_label is not None, dim is not None, ("by " in ql)])
    doc_cues = ["document", "pdf", "policy", "contract", "file says", "according to the", "in the document", "summarize the document", "uploaded file says"]
    if any(c in ql for c in doc_cues) and not any(k in ql for k in ["dataset", "sales", "revenue", "profit", "order", "customer", "product", "forecast", "margin", "cost", "discount", "region", "category", "channel"]):
        return {"handled": False}
    if not is_analytical:
        return {"handled": False}

    label_suffix = f" for **{period_label}**" if period_label else " for the active dataset"
    sources = [_source(dataset_meta, f"Computed deterministically from active dataset rows{(' ('+period_label+')') if period_label else ''}.")]

    # Only answer pure margin question directly; if user asked for profit generally, let profit handler below include margin.
    if wants_margin and not (wants_profit and not re.search(r"\bmargin\b", ql) is False) and ("margin" in ql) and not wants_compare and dim is None and not wants_trend and not wants_recommend and not wants_summary:
        # pure margin query
        margin, note, missing = _margin(filtered)
        profit, _, _ = _profit_series(filtered)
        if margin is None and missing:
            return _missing(missing, dataset_meta, "profit margin")
        total_profit = float(profit.fillna(0).sum()) if profit is not None else 0.0
        total_rev = float(pd.to_numeric(filtered.get("revenue", 0), errors="coerce").fillna(0).sum())
        # if user also asked profit in same question, include profit
        if wants_profit:
            answer = f"## Profit Margin{label_suffix}\n- **Fact:** Profit margin is **{_pct(margin)}**.\n- **Fact:** Total profit is **{_money(total_profit)}** on **{_money(total_rev)}** revenue.\n- **Calculation note:** {note}"
        else:
            answer = f"## Profit Margin{label_suffix}\n- **Fact:** Profit margin is **{_pct(margin)}**.\n- **Fact:** Total profit is **{_money(total_profit)}** on **{_money(total_rev)}** revenue.\n- **Calculation note:** {note}"
        return _ok(answer, sources)

    if wants_profit and not wants_recommend and not wants_summary:
        profit, note, missing = _profit_series(filtered)
        if profit is None:
            return _missing(missing, dataset_meta, "profit")
        profit = profit.fillna(0)
        total_profit = float(profit.sum())
        total_rev = float(pd.to_numeric(filtered.get("revenue", 0), errors="coerce").fillna(0).sum())
        margin = (total_profit / total_rev * 100.0) if total_rev else None

        # Profit by dimension (comparison/breakdown) — priority for "compare across regions", "by category", etc.
        if dim and dim != "_month":
            gdf = filtered.copy()
            gdf["_profit"] = profit
            agg = gdf.groupby(gdf[dim].fillna("Unknown").astype(str), as_index=False).agg(profit=("_profit", "sum"), revenue=("revenue", "sum"))
            agg = agg.sort_values("profit", ascending=not wants_bottom)
            rows = agg.head(n)
            dim_label = dim.replace("_name", "").replace("_", " ").title()
            lines = [f"- {r[dim]}: {_money(r['profit'])} (revenue {_money(r['revenue'])}, margin {_pct((r['profit']/r['revenue']*100) if r['revenue'] else None)})" for _, r in rows.iterrows()]
            title = "Least Profitable" if wants_bottom else ("Profit Comparison" if wants_compare else "Most Profitable")
            answer = f"## {title} by {dim_label}{label_suffix}\n" + "\n".join(lines) + f"\n\n- **Fact:** Total profit{label_suffix} is **{_money(total_profit)}** (margin {_pct(margin)}).\n- **Calculation note:** {note}"
            return _ok(answer, sources)

        # Profit trend / decline analysis
        if dim == "_month" or wants_trend or ("declin" in ql or "increas" in ql or "dropp" in ql or ("why" in ql and wants_profit)):
            gdf = _ensure_month(filtered).copy()
            if "_month" in gdf.columns:
                gdf["_profit"] = profit
                agg = gdf.dropna(subset=["_month"]).groupby("_month", as_index=False).agg(profit=("_profit", "sum"), revenue=("revenue", "sum")).sort_values("_month")
                lines = []
                for _, r in agg.tail(12).iterrows():
                    pm = (r['profit']/r['revenue']*100) if r['revenue'] else None
                    lines.append(f"- {r['_month']}: {_money(r['profit'])} (revenue {_money(r['revenue'])}, margin {_pct(pm)})")
                growth = None
                if len(agg) >= 2:
                    last, prev = float(agg.iloc[-1]['profit']), float(agg.iloc[-2]['profit'])
                    growth = ((last-prev)/abs(prev)*100) if prev else None
                answer = f"## Profit Trend{label_suffix}\n" + "\n".join(lines) + f"\n\n- **Fact:** Total profit is **{_money(total_profit)}** (margin {_pct(margin)})."
                if growth is not None:
                    answer += f"\n- **Fact:** Latest period-over-period profit change: **{_pct(growth)}**."
                if "why" in ql or "declin" in ql or "dropp" in ql:
                    answer += "\n- **Hypothesis:** Profit changes can be driven by revenue mix, discounting, or cost shifts; validate by comparing profit by product/category/region and checking cost/discount columns for the affected period."
                answer += f"\n- **Calculation note:** {note}"
                return _ok(answer, sources)

        if wants_margin and not wants_compare:
            answer = f"## Profit Margin{label_suffix}\n- **Fact:** Profit margin is **{_pct(margin)}**.\n- **Fact:** Total profit is **{_money(total_profit)}** on **{_money(total_rev)}** revenue.\n- **Calculation note:** {note}"
            return _ok(answer, sources)
        answer = f"## Total Profit{label_suffix}\n- **Fact:** Total profit is **{_money(total_profit)}**.\n- **Fact:** Total revenue is **{_money(total_rev)}**.\n- **Fact:** Profit margin is **{_pct(margin)}**.\n- **Calculation note:** {note}"
        return _ok(answer, sources)

    if wants_cost and not wants_profit and not wants_revenue:
        if not _has(filtered, "cost"):
            return _missing(["cost"], dataset_meta, "cost")
        total_cost = float(pd.to_numeric(filtered["cost"], errors="coerce").fillna(0).sum())
        answer = f"## Total Cost{label_suffix}\n- **Fact:** Total cost is **{_money(total_cost)}**."
        if _has(filtered, "revenue"):
            rev = float(pd.to_numeric(filtered["revenue"], errors="coerce").fillna(0).sum())
            answer += f"\n- **Fact:** Revenue: **{_money(rev)}**. Revenue minus cost: **{_money(rev-total_cost)}**."
        return _ok(answer, sources)

    # General analytics handling (revenue/orders/customers/discount/summary/recommendation/forecast-adjacent)
    if wants_revenue or wants_orders or wants_aov or wants_customers or wants_repeat or wants_discount or wants_summary or wants_trend or wants_risk or wants_recommend or wants_anomaly or wants_forecast or wants_compare or dim is not None:
        total_rev = float(pd.to_numeric(filtered["revenue"], errors="coerce").fillna(0).sum())
        orders = int(filtered["order_id"].nunique()) if _has(filtered, "order_id") else len(filtered)
        aov = total_rev / orders if orders else 0
        profit, note, missing_profit = _profit_series(filtered)
        total_profit = float(profit.fillna(0).sum()) if profit is not None else None
        margin = (total_profit / total_rev * 100.0) if (total_profit is not None and total_rev) else None

        if wants_recommend and wants_profit:
            ans = f"## Profitability Recommendations{label_suffix}\n- **Fact:** Profit: **{_money(total_profit)}** on revenue **{_money(total_rev)}** (margin {_pct(margin)})."
            if _has(filtered, "product_name") and profit is not None:
                gdf = filtered.copy(); gdf['_profit']=profit.fillna(0)
                top = gdf.groupby(gdf['product_name'].fillna('Unknown').astype(str), as_index=False)['_profit'].sum().sort_values('_profit', ascending=False).head(3)
                ans += "\n- **Fact:** Top profit drivers: " + ", ".join([f"{r['product_name']} ({_money(r['_profit'])})" for _,r in top.iterrows()]) + "."
            ans += "\n- **Recommendation:** Protect high-margin top sellers, review discount/cost leakage on low-margin items, and focus retention in high-value segments."
            ans += "\n- **Hypothesis:** If margin leakage is driven by discounting or cost increases, reducing discounts on low-margin SKUs and renegotiating supplier costs can improve profitability; validate with product/category margin breakdowns."
            if note: ans += f"\n- **Calculation note:** {note}"
            return _ok(ans, sources)

        if wants_summary:
            ans = f"## Executive Summary{label_suffix}\n- **Fact:** Revenue: **{_money(total_rev)}**\n- **Fact:** Orders: **{_num(orders,0)}**\n- **Fact:** AOV: **{_money(aov)}**"
            if total_profit is not None:
                ans += f"\n- **Fact:** Profit: **{_money(total_profit)}**\n- **Fact:** Margin: **{_pct(margin)}**"
                if note: ans += f"\n- **Calculation note:** {note}"
            if _has(filtered, "customer_id") or _has(filtered, "customer_name"):
                key = "customer_id" if _has(filtered, "customer_id") else "customer_name"
                cust = filtered.groupby(filtered[key].fillna('Unknown').astype(str))['order_id' if _has(filtered,'order_id') else 'revenue'].nunique() if _has(filtered,'order_id') else filtered.groupby(filtered[key].fillna('Unknown').astype(str)).size()
                # compute repeat properly
                if _has(filtered,'order_id'):
                    cust2=filtered.groupby(filtered[key].fillna('Unknown').astype(str))['order_id'].nunique()
                    rate=(cust2>1).mean()*100 if len(cust2) else None
                    ans += f"\n- **Fact:** Repeat customer rate: **{_pct(rate)}** across {_num(len(cust2),0)} customers."
            ans += "\n- **Recommendation:** Use profit/revenue breakdowns by product, category, and region to prioritize actions."
            return _ok(ans, sources)

        if wants_forecast and (wants_revenue or "sales" in ql or "forecast" in ql or "predict" in ql):
            try:
                from .analytics import compute_forecast
                horizon = 30
                m = re.search(r"next\s+(\d+)\s+day", ql)
                if m: horizon = max(7, min(90, int(m.group(1))))
                if "next month" in ql or "30 day" in ql or "30-day" in ql: horizon = 30
                if "next week" in ql or "7 day" in ql: horizon = 7
                if "90 day" in ql or "quarter" in ql: horizon = 90
                fc = compute_forecast(db, dataset_id, horizon=horizon)
            except Exception as e:
                fc = {"available": False, "reason": f"Forecast computation failed: {e}"}
            if not fc.get("available"):
                return {
                    "handled": True, "intent": "ANALYTICS_FORECAST", "abstained": True, "reason": "INSUFFICIENT_EVIDENCE",
                    "answer": f"I could not generate a revenue forecast from the active dataset: {fc.get('reason','insufficient data')}. I need sufficient dated revenue/order history.",
                    "sources": sources, "validation": {"evidenceSufficient": False, "grounded": True, "conflictDetected": False},
                    "diagnostics": {"forecast": {"available": False, "reason": fc.get("reason")}}
                }
            pts = fc.get("points", [])
            total_forecast = float(sum(p.get("forecast", 0) for p in pts))
            first, last = (pts[0] if pts else {}), (pts[-1] if pts else {})
            lines = [
                f"## Revenue Forecast{label_suffix}",
                f"- **Fact:** Forecast horizon: **{fc.get('horizon', horizon)} days** ({fc.get('method','linear_regression_trend')}).",
                f"- **Fact:** Predicted total revenue: **{_money(total_forecast)}**.",
                f"- **Fact:** Trend: **{fc.get('trend','unknown')}**.",
                f"- **Fact:** First day: {first.get('date','N/A')} {_money(first.get('forecast'))} (range {_money(first.get('lower'))}–{_money(first.get('upper'))}).",
                f"- **Fact:** Last day: {last.get('date','N/A')} {_money(last.get('forecast'))} (range {_money(last.get('lower'))}–{_money(last.get('upper'))}).",
            ]
            if fc.get('mae') is not None: lines.append(f"- **Model quality:** MAE {_money(fc.get('mae'))}, RMSE {_money(fc.get('rmse'))} (backtest).")
            for a in (fc.get('assumptions') or [])[:4]:
                lines.append(f"- **Assumption:** {a}")
            return {
                "handled": True, "intent": "ANALYTICS_FORECAST", "abstained": False,
                "answer": "\n".join(lines),
                "sources": sources,
                "validation": {"evidenceSufficient": True, "grounded": True, "conflictDetected": False},
                "diagnostics": {"forecast": {"available": True, "horizon": fc.get("horizon"), "method": fc.get("method"), "points": len(pts), "mae": fc.get("mae"), "rmse": fc.get("rmse"), "trend": fc.get("trend")}}
            }

        if wants_aov and not wants_revenue and dim is None:
            return _ok(f"## Average Order Value{label_suffix}\n- **Fact:** AOV is **{_money(aov)}** based on {_money(total_rev)} revenue across {_num(orders,0)} orders.", sources)
        if wants_orders and not wants_revenue and not wants_profit and dim is None and not wants_compare:
            return _ok(f"## Total Orders{label_suffix}\n- **Fact:** Total orders: **{_num(orders,0)}**.", sources)

        if (wants_repeat or (wants_customers and ("how many" in ql or "rate" in ql or "repeat" in ql or "retention" in ql))) and (_has(filtered, "customer_id") or _has(filtered, "customer_name")):
            key = "customer_id" if _has(filtered, "customer_id") else "customer_name"
            cust = filtered.groupby(filtered[key].fillna("Unknown").astype(str)).agg(orders=("order_id", "nunique") if _has(filtered, "order_id") else ("revenue", "size"), revenue=("revenue", "sum")).reset_index()
            total_customers = len(cust)
            repeat = int((cust["orders"] > 1).sum())
            rate = (repeat / total_customers * 100) if total_customers else None
            ans = f"## Customers{label_suffix}\n- **Fact:** Customers: **{_num(total_customers,0)}**.\n- **Fact:** Repeat customers: **{_num(repeat,0)}**.\n- **Fact:** Repeat customer rate: **{_pct(rate)}**."
            return _ok(ans, sources)

        if wants_discount:
            if not _has(filtered, "discount"):
                return _missing(["discount"], dataset_meta, "discount analysis")
            disc = pd.to_numeric(filtered["discount"], errors="coerce").fillna(0)
            total_disc = float(disc.sum())
            rate = (total_disc / (total_rev + total_disc) * 100) if (total_rev + total_disc) else None
            return _ok(f"## Discounts{label_suffix}\n- **Fact:** Total discount: **{_money(total_disc)}**.\n- **Fact:** Revenue: **{_money(total_rev)}**.\n- **Fact:** Discount rate: **{_pct(rate)}**.", sources)

        if dim and dim != "_month":
            gdf = filtered.copy()
            metric = "revenue"
            label = "Revenue"
            if wants_profit and profit is not None:
                gdf['_metric']=profit.fillna(0); metric='_metric'; label='Profit'
            else:
                gdf['_metric']=pd.to_numeric(gdf['revenue'], errors='coerce').fillna(0); metric='_metric'; label='Revenue'
            agg = gdf.groupby(gdf[dim].fillna('Unknown').astype(str), as_index=False).agg(metric=(metric,'sum'), revenue=('revenue','sum'))
            if profit is not None and '_profit' not in gdf.columns:
                gdf2=filtered.copy(); gdf2['_p']=profit.fillna(0)
                pagg=gdf2.groupby(gdf2[dim].fillna('Unknown').astype(str))['_p'].sum()
                agg['profit']=agg[dim].map(pagg).fillna(0)
            agg = agg.sort_values('metric', ascending=not wants_bottom)
            rows = agg.head(n)
            dim_label = dim.replace('_name','').replace('_',' ').title()
            lines=[]
            for _,r in rows.iterrows():
                extra = f", revenue {_money(r['revenue'])}" if label=='Profit' else ''
                if 'profit' in r and label!='Profit':
                    extra = f", profit {_money(r['profit'])}"
                lines.append(f"- {r[dim]}: {_money(r['metric'])}{extra}")
            title = f"{'Lowest' if wants_bottom else ('Comparison of' if wants_compare else 'Top')} {label} by {dim_label}"
            ans = f"## {title}{label_suffix}\n" + "\n".join(lines)
            ans += f"\n\n- **Fact:** Total revenue{label_suffix}: **{_money(total_rev)}**."
            if total_profit is not None: ans += f"\n- **Fact:** Total profit{label_suffix}: **{_money(total_profit)}** (margin {_pct(margin)})."
            if note and (wants_profit or total_profit is not None): ans += f"\n- **Calculation note:** {note}"
            return _ok(ans, sources)

        if (wants_trend or wants_compare) and _has(filtered, "order_date"):
            gdf = _ensure_month(filtered)
            agg = gdf.dropna(subset=['_month']).groupby('_month', as_index=False).agg(revenue=('revenue','sum')).sort_values('_month')
            if profit is not None:
                gdf2=gdf.copy(); gdf2['_profit']=profit.fillna(0)
                pagg=gdf2.dropna(subset=['_month']).groupby('_month')['_profit'].sum()
                agg['profit']=agg['_month'].map(pagg).fillna(0)
            lines=[]
            for _,r in agg.tail(12).iterrows():
                line=f"- {r['_month']}: {_money(r['revenue'])}"
                if 'profit' in r: line += f" (profit {_money(r['profit'])})"
                lines.append(line)
            ans = f"## Trend{label_suffix}\n" + "\n".join(lines)
            if len(agg)>=2:
                last,prev=float(agg.iloc[-1]['revenue']), float(agg.iloc[-2]['revenue'])
                rg=((last-prev)/abs(prev)*100) if prev else None
                ans += f"\n\n- **Fact:** Latest revenue change: **{_pct(rg)}**."
                if 'profit' in agg.columns:
                    lp,pp=float(agg.iloc[-1]['profit']), float(agg.iloc[-2]['profit'])
                    pg=((lp-pp)/abs(pp)*100) if pp else None
                    ans += f"\n- **Fact:** Latest profit change: **{_pct(pg)}**."
            return _ok(ans, sources)

        # generic deterministic fallback
        ans = f"## Dataset Analytics{label_suffix}\n- **Fact:** Revenue: **{_money(total_rev)}**\n- **Fact:** Orders: **{_num(orders,0)}**\n- **Fact:** AOV: **{_money(aov)}**"
        if total_profit is not None:
            ans += f"\n- **Fact:** Profit: **{_money(total_profit)}**\n- **Fact:** Margin: **{_pct(margin)}**"
            if note: ans += f"\n- **Calculation note:** {note}"
        ans += "\n\nAsk for a specific breakdown (by product/category/region/channel), trend, comparison, or forecast."
        return _ok(ans, sources)

    return {"handled": False}
