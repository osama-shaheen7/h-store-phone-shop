# H Store - deployment

The deployment side of H Store, on a plain Ubuntu machine: a small read-only
service over the shop database, started and supervised by systemd, behind
Nginx, with a one-command deploy and a nightly database backup.

No Docker, no Kubernetes, no cloud account. Everything here runs on one machine.

## Architecture

```
  Windows laptop (shop)                    Ubuntu server
  +-------------------------+              +----------------------------------+
  | H Store desktop app     |              |  Nginx  :80                      |
  |   +- SQLite database    |   scp        |    +- proxy -> 127.0.0.1:8080    |
  |      (the real data)    | ---------->  |         +- hstore-api (systemd)  |
  +-------------------------+   a backup   |              +- reads SQLite    |
                                file       |  /var/lib/hstore/phone-shop.db   |
                                           +----------------------------------+
```

The service only reads. It never writes to the shop database: every query is a
`SELECT`, and the connection is opened read-only.

## What each file is

| File | What it does |
| --- | --- |
| `server.py` | The service. Python 3, standard library only, no pip installs. Three endpoints: `/health` (is the process alive), `/ready` (can it read the database), `/api/summary` (today's completed sales, devices in stock, accessories at or below their low-stock threshold), plus a small status page at `/`. |
| `systemd/hstore-api.service` | Starts the service on boot, restarts it when it crashes, runs it as the unprivileged `hstore` user with a restricted filesystem view. |
| `nginx/hstore-api.conf` | Nginx in front on port 80, proxying to `127.0.0.1:8080` and adding access logs. |
| `deploy.sh` | Pulls the latest commit, checks it, restarts the service, waits for `/ready`, and rolls back to the previous commit if the health check fails. |
| `healthcheck.sh` | One command that answers "is it healthy right now?". Exit code 0 or 1, so cron or a monitor can use it. |
| `backup-db.sh` | Consistent copy of the database using SQLite's backup API (not a file copy), verified with `PRAGMA integrity_check`, 14-day retention. |
| `cron/hstore-backup` | The nightly cron entry that runs `backup-db.sh` at 02:17. |
| `.gitattributes` | Keeps Unix line endings on the scripts, so a Windows checkout still runs on Linux. |

## Install on a fresh Ubuntu machine

```bash
# 1. tools
sudo apt update && sudo apt install -y nginx git curl

# 2. a service account with no login shell
sudo useradd --system --no-create-home --shell /usr/sbin/nologin hstore

# 3. data folder, owned by the service account
sudo mkdir -p /var/lib/hstore /var/backups/hstore
sudo chown hstore:hstore /var/lib/hstore

# 4. the code
sudo git clone https://github.com/osama-shaheen7/h-store-phone-shop.git /opt/hstore

# 5. the service
sudo cp /opt/hstore/deploy/systemd/hstore-api.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hstore-api

# 6. Nginx in front
sudo cp /opt/hstore/deploy/nginx/hstore-api.conf /etc/nginx/sites-available/hstore-api
sudo ln -sf /etc/nginx/sites-available/hstore-api /etc/nginx/sites-enabled/hstore-api
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx

# 7. nightly backup
sudo cp /opt/hstore/deploy/cron/hstore-backup /etc/cron.d/hstore-backup
sudo chown root:root /etc/cron.d/hstore-backup
sudo chmod 644 /etc/cron.d/hstore-backup
```

The database must be at `/var/lib/hstore/phone-shop.db`, readable by `hstore`:

```bash
sudo chown hstore:hstore /var/lib/hstore/phone-shop.db
sudo chmod 640 /var/lib/hstore/phone-shop.db
```

Use the app's own **Backup** button to produce the file you copy to the server.
Do not copy `phone-shop.db` while the app is running: in WAL mode the newest
transactions may still be in `phone-shop.db-wal` and the copy would be behind.

## Day to day

| Task | Command |
| --- | --- |
| Deploy the latest commit | `sudo /opt/hstore/deploy/deploy.sh` |
| Is it healthy? | `bash /opt/hstore/deploy/healthcheck.sh` |
| Service status | `systemctl status hstore-api` |
| Logs | `journalctl -u hstore-api -n 50 --no-pager` |
| Back up now | `sudo /opt/hstore/deploy/backup-db.sh` |
| Restart | `sudo systemctl restart hstore-api` |
| Check Nginx config | `sudo nginx -t` |

`/health` is liveness: the process is up. `/ready` is readiness: the database is
readable. They are separate on purpose - a missing database should stop traffic
to the service, not get the service killed and restarted in a loop.

The "today" figures use the server's local date, because the app stores local
wall-clock timestamps. Keep the server timezone the same as the shop's
(`timedatectl` to check, `sudo timedatectl set-timezone Africa/Cairo` to set it).

## Public deployment (Render)

The VM sits inside VirtualBox on a laptop, so it is not a link anyone can open.
The same service also runs on Render's free tier, which gives a public HTTPS URL
without a credit card.

What changes:

| On the VM | On Render |
| --- | --- |
| systemd starts it and restarts it | Render starts it, health-checks `/ready` every few seconds, and restarts it when it stops answering |
| Nginx owns port 80 and proxies to `127.0.0.1:8080` | Render terminates TLS and forwards to the port in `$PORT`; the service binds `0.0.0.0` |
| `deploy.sh` pulls a commit and restarts the service | a push to `main` triggers a build and a deploy; the previous deploy is one click to roll back in the dashboard |
| `backup-db.sh` + cron, real shop database | not applicable: the filesystem is ephemeral and the data is generated demo data, rebuilt at every deploy |

Files: `render.yaml` at the repo root describes the service, `requirements.txt`
declares no dependencies, and `deploy/demo/make-demo-db.py` builds the demo
database the public service reads.

**The public service never reads the shop's real database.** The URL is open to
the internet and the API has no login, so the public instance runs on generated
demo data. The real numbers stay on the VM.

Limits of the free instance (Render's docs, checked 2026-12-24):

- 750 instance hours per month, enough for one service running all month
- spins down after 15 idle minutes; the next request takes about a minute to wake it
- ephemeral filesystem: the demo database is rebuilt on every deploy
- no shell access, a single instance, and Render may restart it at any time
- 512 MB RAM, less than one CPU

Nothing on the public instance writes data, so an ephemeral disk costs nothing
here. If the shop ever wrote through the API, the database would have to move to
a managed database or a paid disk.

## What it does not do yet

- **No Docker, no Kubernetes.** The service runs directly under systemd. Containerising it is the next step when the course reaches Docker.
- **No CI/CD.** `deploy.sh` is run by hand over SSH. The GitHub Actions workflow in `.github/workflows/ci.yml` runs the app's tests on every push, but nothing deploys automatically yet.
- **No cloud VM, no domain of its own, no HTTPS on the VM.** The VM answers on its own address over plain HTTP on port 80. The public option above gets HTTPS from Render, but that is a managed platform, not a cloud machine you administer.
- **The desktop app still runs on the shop laptop.** The server holds a copy of the database and serves read-only numbers from it. The app does not talk to the server and the copy is refreshed by hand. Making the shop write through the server is a much bigger change than this project.
- **No authentication.** Everything is read-only and the machine is only reachable from the local network, but the API itself has no login.
- **One machine.** No load balancer, no second copy, no metrics stack (no Prometheus or Grafana). Health is one curl call.
- **No automatic database migration.** The service only reads; schema changes are made by the app itself.

Each of these is a later step, not a flaw in this one: the point of the project
is the operating layer - a service that survives a reboot and a crash, sits
behind a proxy, deploys from git with a rollback, and backs up its data.

## Live demo

https://oosama7.pythonanywhere.com — Python WSGI demo on PythonAnywhere,
read-only SQLite snapshot with synthetic demo data.

Run locally:

```bash
python3 deploy/demo/make-demo-db.py deploy/demo/phone-shop.db
HSTORE_DB=deploy/demo/phone-shop.db python3 deploy/server.py
```

## إيه الحقيقي وإيه اللي مش حقيقي

- التطبيق وقاعدة البيانات حقيقيين وشغالين في محل.
- الديمو العام بيخدم بيانات مولّدة (synthetic demo)، مش بيانات المحل.
- الـendpoints بتثبت نشر وخدمة شغالة، مش ترافيك إنتاج.
