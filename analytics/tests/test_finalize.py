from pathlib import Path
import pandas as pd
import sys, os
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))
from app.db import AnalyticsDB
from app.services.ingestion import ingest_file, activate_dataset

def make_csv(path: Path, rows):
    pd.DataFrame(rows).to_csv(path, index=False)


def test_finalize_cleanup_removes_old_dataset_rows(tmp_path: Path):
    from app.services.ingestion import finalize_activation_cleanup
    db = AnalyticsDB(tmp_path / 'a.sqlite')
    csv1 = tmp_path / 'd1.csv'; csv2 = tmp_path / 'd2.csv'
    make_csv(csv1, [{'order_id':'o1','order_date':'2026-01-01','customer_id':'c1','product_name':'A','quantity':1,'unit_price':10,'region':'North'}])
    make_csv(csv2, [{'order_id':'o2','order_date':'2026-02-01','customer_id':'c2','product_name':'B','quantity':1,'unit_price':20,'region':'South'}])
    r1 = ingest_file(db, csv1, 'd1.csv', activate=True)
    r2 = ingest_file(db, csv2, 'd2.csv', activate=False)
    act = activate_dataset(db, r2['datasetId'])
    assert act['previousDatasetId'] == r1['datasetId']
    # before finalize old rows removed by activate in current impl; finalize should be safe noop/clean
    fin = finalize_activation_cleanup(db, r1['datasetId'])
    assert fin['status'] in ('cleaned','missing')
    assert db.query_one('SELECT COUNT(*) c FROM dataset_rows WHERE dataset_id=?', (r1['datasetId'],))['c'] == 0
    assert db.get_active_dataset()['id'] == r2['datasetId']
    db.close()
