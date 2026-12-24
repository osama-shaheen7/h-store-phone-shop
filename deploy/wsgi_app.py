"""WSGI wrapper for PythonAnywhere. Routing lives in server.route()."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("HSTORE_DB", os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "demo", "phone-shop.db"))
import server

def application(environ, start_response):
    status, ctype, body, extra = server.route(
        environ.get("REQUEST_METHOD", "GET"), environ.get("PATH_INFO") or "/")
    reasons = {200:"200 OK",404:"404 Not Found",405:"405 Method Not Allowed",
               503:"503 Service Unavailable"}
    start_response(reasons[status], [
        ("Content-Type", ctype), ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff")] + extra)
    return [b"" if environ.get("REQUEST_METHOD") == "HEAD" else body]
