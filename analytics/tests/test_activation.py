import sys, os
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))
from pathlib import Path
import pandas as pd
from app.db import AnalyticsDB
from app.services.ingestion import ingest_file

def make_csv(path: Path, rows):
    pd.DataFrame(rows).to_csv(path, index=False)

def test_activation_cleans_previous_dataset_data(tmp_path: Path):
    db = AnalyticsDB(tmp_path / 'a.sqlite')
    csv1 = tmp_path / 'd1.csv'
    csv2 = tmp_path / 'd2.csv'
    make_csv(csv1, [
        {'order_id':'o1','order_date':'2026-01-01','customer_id':'c1','product_name':'A','quantity':1,'unit_price':10,'region':'North'},
        {'order_id':'o2','order_date':'2026-01-02','customer_id':'c2','product_name':'B','quantity':2,'unit_price':5,'region':'South'},
    ])
    make_csv(csv2, [
        {'order_id':'x1','order_date':'2026-02-01','customer_id':'c9','product_name':'Z','quantity':1,'unit_price':99,'region':'West'},
    ])
    r1 = ingest_file(db, csv1, 'd1.csv', activate=True)
    r2 = ingest_file(db, csv2, 'd2.csv', activate=True)
    active = db.get_active_dataset()
    assert active['id'] == r2['datasetId']
    old_rows = db.query_one('SELECT COUNT(*) c FROM dataset_rows WHERE dataset_id=?', (r1['datasetId'],))
    assert old_rows['c'] == 0
    old_orders = db.query_one('SELECT COUNT(*) c FROM orders WHERE dataset_id=?', (r1['datasetId'],))
    assert old_orders['c'] == 0
    old_ds = db.get_dataset(r1['datasetId'])
    assert old_ds['status'] == 'replaced'
    db.close()
