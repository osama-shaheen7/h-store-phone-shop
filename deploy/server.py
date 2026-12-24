#!/usr/bin/env python3
"""H Store read-only status API.

A small HTTP service that reads the shop's SQLite database (the same file the
H Store desktop app writes) and answers three questions:

    GET /health        is the process alive?            (liveness)
    GET /ready         can it read the database?        (readiness)
    GET /api/summary   today's completed sales, stock counts

It only ever runs SELECT statements. It never writes to the database.

Configuration (environment variables, set by the systemd unit):

    HSTORE_DB    path to the database   default /var/lib/hstore/phone-shop.db
    HSTORE_BIND  address to listen on   default 127.0.0.1
    HSTORE_PORT  port to listen on      default 8080
    PORT         same as HSTORE_PORT, used by platforms such as Render, which
                 tell the service which port to listen on

Standard library only: no pip packages to install on the server.
"""

import json
import os
import sqlite3
import time
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DB_PATH = os.environ.get("HSTORE_DB", "/var/lib/hstore/phone-shop.db")
BIND_ADDR = os.environ.get("HSTORE_BIND", "127.0.0.1")
# Platforms (Render and similar) pass the port to listen on as PORT.
PORT = int(os.environ.get("HSTORE_PORT") or os.environ.get("PORT") or "8080")
STARTED_AT = time.time()


def open_db():
    """Open the database read-only.

    mode=ro is the first choice: the service then cannot change shop data even
    if it has a bug. If the file still needs WAL recovery SQLite refuses a
    read-only connection, so we fall back to a normal connection - the service
    only ever runs SELECT statements either way.
    """
    if not os.path.exists(DB_PATH):
        raise FileNotFoundError(DB_PATH)
    try:
        return sqlite3.connect("file:%s?mode=ro" % DB_PATH, uri=True, timeout=3)
    except sqlite3.Error:
        return sqlite3.connect(DB_PATH, timeout=3)


def schema_version(db):
    row = db.execute("SELECT MAX(version) FROM schema_migrations").fetchone()
    return row[0] if row and row[0] is not None else 0


def summary():
    """The numbers on the status page.

    Timestamps in this database are the app's local wall-clock strings
    ('YYYY-MM-DD HH:MM:SS'), so "today" is the server's local date. The server
    timezone must match the shop's timezone.
    """
    db = open_db()
    try:
        db.row_factory = sqlite3.Row
        latest = db.execute(
            "SELECT MAX(substr(sold_at, 1, 10)) FROM sales WHERE status = 'completed'"
        ).fetchone()[0]
        report_date = latest or date.today().isoformat()
        start_dt = datetime.strptime(report_date, "%Y-%m-%d")
        start = start_dt.strftime("%Y-%m-%d %H:%M:%S")
        end = (start_dt + timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
        sales = db.execute(
            "SELECT COUNT(*) AS sales_count, COALESCE(SUM(total_piasters), 0) AS total_piasters "
            "FROM sales WHERE status = 'completed' AND sold_at >= ? AND sold_at < ?",
            (start, end),
        ).fetchone()
        devices = db.execute(
            "SELECT COUNT(*) FROM device_stock_entries WHERE status = 'in_stock'"
        ).fetchone()[0]
        low_stock = db.execute(
            "SELECT COUNT(*) FROM accessory_items WHERE quantity <= low_stock_threshold"
        ).fetchone()[0]
        version = schema_version(db)
    finally:
        db.close()

    return {
        "report_date": report_date,
        "data_source": "synthetic demo",
        "schema_version": version,
        "completed_sales": {
            "count": sales["sales_count"],
            "total_egp": round(sales["total_piasters"] / 100, 2),
        },
        "devices_in_stock": devices,
        "accessories_low_stock": low_stock,
    }


PAGE = """<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>H Store - \u062d\u0627\u0644\u0629 \u0627\u0644\u062e\u062f\u0645\u0629</title>
<style>
  body { font-family: system-ui, "Segoe UI", Tahoma, sans-serif; background: #0f172a; color: #e2e8f0; margin: 0; padding: 40px 16px; }
  .card { background: #1e293b; border-radius: 12px; padding: 24px; max-width: 520px; margin: 0 auto; }
  h1 { font-size: 19px; margin: 0 0 14px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 9px 0; border-bottom: 1px solid #334155; font-size: 15px; }
  td:last-child { text-align: left; font-variant-numeric: tabular-nums; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 13px; }
  .ok { background: #14532d; color: #86efac; }
  .bad { background: #7f1d1d; color: #fca5a5; }
  a { color: #7dd3fc; }
  .note { font-size: 12px; opacity: .65; margin-top: 18px; unicode-bidi: plaintext; }
</style>
</head>
<body>
<div class="card">
<h1>H Store - \u062d\u0627\u0644\u0629 \u0627\u0644\u062e\u062f\u0645\u0629</h1>
<p>\u062e\u062f\u0645\u0629 \u0635\u063a\u064a\u0631\u0629 \u0628\u062a\u0639\u0631\u0636 \u0623\u0631\u0642\u0627\u0645 \u0645\u062d\u0644 \u062a\u0644\u064a\u0641\u0648\u0646\u0627\u062a \u0644\u0644\u0642\u0631\u0627\u0621\u0629 \u0628\u0633.</p><p>\u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a \u062a\u062c\u0631\u064a\u0628\u064a\u0629 \u0645\u0648\u0644\u0651\u062f\u0629 \u2014 \u0628\u062a\u0627\u0631\u064a\u062e __REPORT_DATE__</p><p><a href="https://github.com/osama-shaheen7/h-store-phone-shop">GitHub repo</a></p><p>\u0627\u0644\u062d\u0627\u0644\u0629: <span class="badge __CLS__">__STATE__</span></p>
<table>
__ROWS__
</table>
<p class="note">Python WSGI demo on PythonAnywhere \u00b7 read-only SQLite snapshot</p>
</div>
</body>
</html>
"""


def index_html():
    """The same numbers as /api/summary, as a small page."""
    try:
        data = summary()
        state, cls = "\u0634\u063a\u0627\u0644\u0629", "ok"
    except FileNotFoundError:
        data = {"error": "\u0642\u0627\u0639\u062f\u0629 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a \u0645\u0634 \u0645\u0648\u062c\u0648\u062f\u0629 \u0641\u064a "}
        state, cls = "\u0645\u0634 \u0634\u063a\u0627\u0644\u0629", "bad"
    except sqlite3.Error as err:
        data = {"error": "\u062e\u0637\u0623 \u0641\u064a \u0642\u0627\u0639\u062f\u0629 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a: %s" % err}
        state, cls = "\u0645\u0634 \u0634\u063a\u0627\u0644\u0629", "bad"

    rows = []
    if "error" in data:
        rows.append('<tr><td>\u0627\u0644\u062e\u0637\u0623</td><td style="unicode-bidi:plaintext;text-align:left">%s</td></tr>' % data["error"])
    else:
        sales = data["completed_sales"]
        rows.append("<tr><td>\u0627\u0644\u062a\u0627\u0631\u064a\u062e</td><td>%s</td></tr>" % data["report_date"])
        rows.append("<tr><td>\u0645\u0628\u064a\u0639\u0627\u062a \u064a\u0648\u0645 %s (\u0645\u0643\u062a\u0645\u0644\u0629)" % data["report_date"] + "</td><td>%d</td></tr>" % sales["count"])
        rows.append("<tr><td>\u0625\u062c\u0645\u0627\u0644\u064a \u0645\u0628\u064a\u0639\u0627\u062a \u064a\u0648\u0645 %s (\u062c.\u0645)" % data["report_date"] + "</td><td>%.2f</td></tr>" % sales["total_egp"])
        rows.append("<tr><td>\u0623\u062c\u0647\u0632\u0629 \u0641\u064a \u0627\u0644\u0645\u062e\u0632\u0646</td><td>%d</td></tr>" % data["devices_in_stock"])
        rows.append("<tr><td>\u0623\u0635\u0646\u0627\u0641 \u0642\u0631\u0628\u062a \u062a\u062e\u0644\u0635</td><td>%d</td></tr>" % data["accessories_low_stock"])
        rows.append("<tr><td>\u0625\u0635\u062f\u0627\u0631 \u0642\u0627\u0639\u062f\u0629 \u0627\u0644\u0628\u064a\u0627\u0646\u0627\u062a</td><td>%s</td></tr>" % data["schema_version"])

    # Plain replace, not str.format: the CSS above is full of { } braces.
    return (PAGE.replace("__CLS__", cls)
                .replace("__STATE__", state)
                .replace("__ROWS__", "\n".join(rows))
                .replace("__REPORT_DATE__", str(data.get("report_date", ""))))


def route(method, path):
    """Single routing table shared by the socket server and the WSGI wrapper.
    Returns (status, content_type, body_bytes, extra_headers)."""
    path = path.split("?")[0].rstrip("/") or "/"
    if method not in ("GET", "HEAD"):
        return 405, "application/json; charset=utf-8", json.dumps(
            {"error": "method not allowed"}).encode(), [("Allow", "GET, HEAD")]
    def j(status, payload):
        return status, "application/json; charset=utf-8", json.dumps(
            payload, ensure_ascii=False).encode("utf-8"), []
    if path == "/health":
        return j(200, {"status": "ok", "service": "hstore-api",
                       "uptime_seconds": int(time.time() - STARTED_AT)})
    if path == "/ready":
        try:
            db = open_db()
            try:
                version = schema_version(db)
            finally:
                db.close()
        except (FileNotFoundError, sqlite3.Error):
            return j(503, {"status": "unavailable"})
        return j(200, {"status": "ready", "schema_version": version}) if version else j(503, {"status": "unavailable"})
    if path == "/api/summary":
        try:
            return j(200, summary())
        except (FileNotFoundError, sqlite3.Error):
            return j(503, {"status": "unavailable"})
    if path == "/":
        return 200, "text/html; charset=utf-8", index_html().encode("utf-8"), []
    return j(404, {"error": "not found",
                   "paths": ["/", "/health", "/ready", "/api/summary"]})


class Handler(BaseHTTPRequestHandler):
    server_version = "hstore-api/1.0"

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, status, html):
        body = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _method_not_allowed(self):
        body = json.dumps({"error": "method not allowed"}).encode("utf-8")
        self.send_response(405)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    do_POST = _method_not_allowed
    do_PUT = _method_not_allowed
    do_PATCH = _method_not_allowed
    do_DELETE = _method_not_allowed

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = self.path.split("?")[0].rstrip("/") or "/"

        if path == "/health":
            # Liveness: the process answered. Deliberately does not touch the
            # database, so a broken database does not get the service killed.
            self.send_json(200, {
                "status": "ok",
                "service": "hstore-api",
                "uptime_seconds": int(time.time() - STARTED_AT),
            })

        elif path == "/ready":
            # Readiness: can we actually serve data?
            try:
                db = open_db()
                try:
                    version = schema_version(db)
                finally:
                    db.close()
                if version == 0:
                    self.send_json(503, {"status": "unavailable"})
                else:
                    self.send_json(200, {"status": "ready", "schema_version": version})
            except FileNotFoundError:
                self.send_json(503, {
                    "status": "not-ready",
                    "reason": "database not found",
                    "db_path": DB_PATH,
                })
            except sqlite3.Error as err:
                self.send_json(503, {"status": "unavailable"})

        elif path == "/api/summary":
            try:
                self.send_json(200, summary())
            except FileNotFoundError:
                self.send_json(503, {
                    "status": "not-ready",
                    "reason": "database not found",
                    "db_path": DB_PATH,
                })
            except sqlite3.Error as err:
                self.send_json(503, {"status": "unavailable"})

        elif path == "/":
            self.send_html(200, index_html())

        else:
            self.send_json(404, {
                "error": "not found",
                "paths": ["/", "/health", "/ready", "/api/summary"],
            })


def main():
    server = ThreadingHTTPServer((BIND_ADDR, PORT), Handler)
    server.daemon_threads = True
    print("hstore-api listening on http://%s:%d (database: %s)" % (BIND_ADDR, PORT, DB_PATH), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
