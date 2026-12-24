#!/usr/bin/env bash
#
# Nightly backup of the H Store SQLite database.
#
#   sudo /opt/hstore/deploy/backup-db.sh
#
# Why not just 'cp phone-shop.db backup.db'? Because SQLite may be in the middle
# of writing when the copy starts, and the copy can then be a half-written file.
# SQLite's own backup API (used below through Python) produces a consistent
# snapshot, and we check it with PRAGMA integrity_check before trusting it.
#
# Backups land in /var/backups/hstore and are kept for 14 days.

set -euo pipefail

DB="${HSTORE_DB:-/var/lib/hstore/phone-shop.db}"
DEST_DIR="${HSTORE_BACKUP_DIR:-/var/backups/hstore}"
KEEP_DAYS="${HSTORE_BACKUP_KEEP_DAYS:-14}"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
DEST="$DEST_DIR/phone-shop-$STAMP.db"

if [ ! -f "$DB" ]; then
    echo "error: database not found at $DB" >&2
    exit 1
fi

mkdir -p "$DEST_DIR"

echo "== backing up $DB"
python3 - "$DB" "$DEST" <<'PY'
import sqlite3
import sys

src_path, dst_path = sys.argv[1], sys.argv[2]

# Read-only source: the backup must never change shop data.
try:
    source = sqlite3.connect("file:%s?mode=ro" % src_path, uri=True)
    source.execute("SELECT count(*) FROM sqlite_master").fetchone()
except sqlite3.Error:
    # Needs WAL recovery, which a read-only connection cannot do.
    source = sqlite3.connect(src_path)

target = sqlite3.connect(dst_path)
with target:
    source.backup(target)
target.close()
source.close()
print("   copied to", dst_path)
PY

echo "== checking the backup"
python3 - "$DEST" <<'PY'
import sqlite3
import sys

path = sys.argv[1]
db = sqlite3.connect("file:%s?mode=ro" % path, uri=True)
result = db.execute("PRAGMA integrity_check").fetchone()[0]
tables = db.execute(
    "SELECT count(*) FROM sqlite_master WHERE type='table'"
).fetchone()[0]
db.close()

if result != "ok":
    print("   FAILED: integrity_check said: %s" % result, file=sys.stderr)
    sys.exit(1)
if tables < 10:
    print("   FAILED: only %d tables in the backup - wrong file?" % tables, file=sys.stderr)
    sys.exit(1)
print("   ok: integrity_check=ok, %d tables" % tables)
PY

echo "== removing backups older than $KEEP_DAYS days"
find "$DEST_DIR" -maxdepth 1 -type f -name 'phone-shop-*.db' -mtime +"$KEEP_DAYS" -print -delete

echo "== done: $(ls -lh "$DEST" | awk '{print $5, $9}')"
