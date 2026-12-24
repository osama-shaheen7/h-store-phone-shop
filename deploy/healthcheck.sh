#!/usr/bin/env bash
#
# Is the service working right now?
#
#   bash /opt/hstore/deploy/healthcheck.sh
#
# Exit code 0 = healthy, 1 = not healthy. Safe to call from cron or a monitor.
# Set HEALTH_URL to check through Nginx instead of the service port:
#   HEALTH_URL=http://127.0.0.1/ready bash deploy/healthcheck.sh

set -uo pipefail

URL="${HEALTH_URL:-http://127.0.0.1:8080/ready}"

if ! command -v curl >/dev/null 2>&1; then
    echo "UNHEALTHY: curl is not installed (sudo apt install curl)" >&2
    exit 1
fi

BODY="$(curl -fsS --max-time 3 "$URL" 2>/dev/null)"
if [ $? -ne 0 ]; then
    echo "UNHEALTHY: no healthy answer from $URL"
    exit 1
fi

echo "OK: $BODY"
exit 0
