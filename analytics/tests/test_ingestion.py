import pandas as pd
from pathlib import Path
from analytics.app.db import AnalyticsDB
from analytics.app.services.ingestion import ingest_file, activate_dataset

def test_ingest_csv(tmp_path: Path):
    p = tmp_path / "sales.csv"
    p.write_text("order_id,order_date,customer_id,product_name,category,quantity,unit_price,region\n1,2024-01-01,C1,Widget,A,2,10,North\n2,2024-01-02,C2,Gadget,B,1,20,South\n", encoding="utf-8")
    db = AnalyticsDB(tmp_path/"a.sqlite")
    res = ingest_file(db,p,"sales.csv")
    assert res["status"]=="staging"
    act = activate_dataset(db,res["datasetId"])
    assert act["status"]=="active"
    ds = db.get_active_dataset()
    assert ds["row_count"]==2
    db.close()
