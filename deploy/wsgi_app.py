"""WSGI wrapper for PythonAnywhere (free hosting, no card).

PythonAnywhere serves WSGI apps, not a listening socket, so this adapts
server.py's read-only functions to WSGI without changing server.py.
"""
import json
import os
import sqlite3
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault(
    "HSTORE_DB",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "demo", "phone-shop.db"),
)

import server  # noqa: E402


def _json(start_response, status, payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    start_response(status, [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
    ])
    return [body]


def application(environ, start_response):
    path = (environ.get("PATH_INFO") or "/").rstrip("/") or "/"
    if environ.get("REQUEST_METHOD", "GET") not in ("GET", "HEAD"):
        body = json.dumps({"error": "method not allowed"}).encode("utf-8")
        start_response("405 Method Not Allowed", [
            ("Allow", "GET, HEAD"),
            ("Content-Type", "application/json; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("X-Content-Type-Options", "nosniff"),
        ])
        return [body]

    if path == "/health":
        return _json(start_response, "200 OK", {
            "status": "ok",
            "service": "hstore-api",
            "uptime_seconds": int(time.time() - server.STARTED_AT),
        })

    if path == "/ready":
        try:
            db = server.open_db()
            try:
                version = server.schema_version(db)
            finally:
                db.close()
        except FileNotFoundError:
            return _json(start_response, "503 Service Unavailable",
                         {"status": "unavailable"})
        except sqlite3.Error as err:
            return _json(start_response, "503 Service Unavailable",
                         {"status": "unavailable"})
        if version == 0:
            return _json(start_response, "503 Service Unavailable",
                         {"status": "unavailable"})
        return _json(start_response, "200 OK",
                     {"status": "ready", "schema_version": version})

    if path == "/api/summary":
        try:
            return _json(start_response, "200 OK", server.summary())
        except FileNotFoundError:
            return _json(start_response, "503 Service Unavailable",
                         {"status": "unavailable"})
        except sqlite3.Error as err:
            return _json(start_response, "503 Service Unavailable",
                         {"status": "unavailable"})

    if path == "/":
        body = server.index_html().encode("utf-8")
        start_response("200 OK", [
            ("Content-Type", "text/html; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("X-Content-Type-Options", "nosniff"),
        ])
        return [body]

    return _json(start_response, "404 Not Found", {
        "error": "not found",
        "paths": ["/", "/health", "/ready", "/api/summary"],
    })
