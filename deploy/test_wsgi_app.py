import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["HSTORE_DB"] = "/nonexistent/phone-shop.db"
import wsgi_app

def call(method="GET", path="/ready"):
    seen = {}
    body = b"".join(wsgi_app.application(
        {"REQUEST_METHOD": method, "PATH_INFO": path},
        lambda status, headers: seen.update(status=status, headers=dict(headers))))
    return seen, body

def test_missing_db_503_no_path():
    seen, body = call()
    assert seen["status"].startswith("503")
    assert b"nonexistent" not in body

def test_post_405():
    seen, _ = call("POST", "/api/summary")
    assert seen["status"].startswith("405")
    assert seen["headers"]["Allow"] == "GET, HEAD"

def test_report_date_from_data(tmp_path=None):
    import subprocess, tempfile
    here = os.path.dirname(os.path.abspath(__file__))
    with tempfile.TemporaryDirectory() as d:
        db = os.path.join(d, "demo.db")
        subprocess.run([sys.executable, os.path.join(here, "demo", "make-demo-db.py"), db], check=True)
        os.environ["HSTORE_DB"] = db
        import importlib, server
        server.DB_PATH = db
        data = server.summary()
        assert "date" not in data and "completed_sales" in data
        assert data["data_source"] == "synthetic demo"

if __name__ == "__main__":
    test_missing_db_503_no_path(); test_post_405(); test_report_date_from_data()
    print("3 tests passed")
