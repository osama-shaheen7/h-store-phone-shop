#!/usr/bin/env bash
#
# Deploy the latest commit of the repository to this server.
#
#   sudo /opt/hstore/deploy/deploy.sh
#
# What it does:
#   1. remembers the commit that is running now
#   2. makes /opt/hstore match origin/main exactly (git fetch + git reset --hard)
#   3. checks that server.py is valid Python
#   4. restarts the systemd service
#   5. calls /ready until the service answers (up to ~20 seconds)
#   6. if the service never answers, puts the previous commit back and restarts
#
# Exit code 0 means the new version is live. Anything else means it is not.

set -euo pipefail

APP_DIR="/opt/hstore"
SERVICE="hstore-api"
HEALTH_URL="http://127.0.0.1:8080/ready"
BRANCH="main"

# This script lives inside the repository it deploys, and step 2 rewrites that
# repository - including this file - while bash is still reading it. Copy
# ourselves to /tmp and run from there so the running script cannot change
# underneath us.
if [ "${HSTORE_DEPLOY_COPIED:-0}" != "1" ]; then
    cp "$0" /tmp/hstore-deploy.sh
    HSTORE_DEPLOY_COPIED=1 exec bash /tmp/hstore-deploy.sh "$@"
fi

if [ "$(id -u)" -ne 0 ]; then
    echo "error: run this with sudo (it restarts a system service)" >&2
    exit 1
fi

cd "$APP_DIR"

PREVIOUS="$(git rev-parse HEAD)"
echo "== commit running now: $PREVIOUS"

echo "== fetching origin/$BRANCH"
git fetch --quiet origin "$BRANCH"
TARGET="$(git rev-parse "origin/$BRANCH")"
echo "== commit to deploy:   $TARGET"

# --hard: the server folder is not edited by hand, it only mirrors GitHub.
git reset --hard --quiet "$TARGET"

echo "== checking server.py"
python3 -c "compile(open('deploy/server.py', encoding='utf-8').read(), 'deploy/server.py', 'exec')"

echo "== restarting $SERVICE"
systemctl restart "$SERVICE"

echo "== waiting for the service to become ready"
READY=0
for _ in $(seq 1 20); do
    if curl -fsS --max-time 2 "$HEALTH_URL" >/tmp/hstore-ready.json 2>/dev/null; then
        READY=1
        break
    fi
    sleep 1
done

if [ "$READY" -eq 1 ]; then
    echo "== deployed: $(cat /tmp/hstore-ready.json)"
    echo "== version: $(git rev-parse --short HEAD)"
    exit 0
fi

echo "== health check failed, rolling back to $PREVIOUS" >&2
git reset --hard --quiet "$PREVIOUS"
systemctl restart "$SERVICE"
sleep 3
if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
    echo "== rolled back; the previous version is answering again" >&2
else
    echo "== WARNING: the previous version is not answering either - check 'journalctl -u $SERVICE -n 50'" >&2
fi
echo "== recent log lines:" >&2
journalctl -u "$SERVICE" -n 20 --no-pager >&2 || true
exit 1
