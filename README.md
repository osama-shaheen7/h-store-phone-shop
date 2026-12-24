# H Store — Phone Shop Management System

Offline Windows desktop application for a small phone shop, built to replace a paper notebook. Arabic RTL interface designed for fast daily use on a single laptop, with no internet, login, or cloud dependency.

[![CI](https://github.com/osama-shaheen7/h-store-phone-shop/actions/workflows/ci.yml/badge.svg)](https://github.com/osama-shaheen7/h-store-phone-shop/actions/workflows/ci.yml)

**In production use at a real phone shop.**

**Live demo (read-only status API, synthetic data):** https://oosama7.pythonanywhere.com

Run the status service locally:

```bash
python3 deploy/demo/make-demo-db.py deploy/demo/phone-shop.db
HSTORE_DB=deploy/demo/phone-shop.db python3 deploy/server.py
```

![Status page](docs/status-page.png)

![Home screen](docs/v110-home-1366.png)

## What it does

- **Used-phone inventory** — each device tracked individually: model (iPhone 7 → 18 Pro Max picker), storage, battery health %, tax paid/not paid, purchase price, days in stock, IMEI history.
- **Sales with haggling** — final agreed price per line, live profit, mixed payments (cash / Vodafone Cash / InstaPay / customer credit), partial payment automatically becomes debt.
- **Purchases & suppliers** — full or partial payment, supplier balances, supplier returns.
- **Accessories** — quantity stock with weighted-average cost and low-stock alerts.
- **Repairs** — intake with multiple faults, deposits, external repair-shop and spare-parts-shop monthly settlement, profit recognized on delivery.
- **Customer debts** — per-sale debt tracking, partial payments, customer credit from returns.
- **Returns, cancellations & exchanges** — documented reversing entries; original operations are never silently edited or deleted. Exchange returns refund only the difference.
- **Treasury & day closing** — balance per payment method, physical cash count vs. books, variance recorded with a reason.
- **Reports** — period sales, returns, sales/repair profit, expenses, collections by method, debts, supplier dues, stock value, top models.
- **Remove from stock** — take a device/accessory out of available stock with a required reason (entry error / taken / damaged / other), no sale, treasury, or profit effect; history is preserved and removal can be undone.
- **Optional PIN lock** — 4–6 digit PIN asked on open (real data only; demo bypasses), stored only as a salted scrypt hash.
- **Backup & restore** — consistent SQLite backup, validated full-replace restore with pre-restore safety copy; corrupt files are rejected without touching current data.

## Engineering highlights

- Money stored as integer piasters — no floating-point rounding in accounts.
- Every multi-step operation runs in a single database transaction: all of it succeeds or none of it is saved.
- Frozen cost at sale time, so later purchases never change past profit.
- Duplicate-submit, oversell, overpayment, and duplicate-IMEI-in-stock guards.
- Arabic-Indic numerals (٢٢٠٠٠) accepted in money fields.
- Local-time timestamps throughout; day closing follows the shop's real day.
- Numbered, idempotent database migrations.
- Electron security: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.

## Tech stack

Electron · Node.js · SQLite (`node:sqlite`, no native rebuild) · Vanilla HTML/CSS/JS (Arabic RTL) · electron-builder (NSIS Windows installer)

## Tests

150 automated tests covering sales, debts, returns, exchanges, repairs, treasury reconciliation, backup/restore, and UI flows:

```bash
npm test
```

The accounting logic was externally reviewed, and its operations were reconciled in testing with zero difference. CI runs the non-Electron test subset on every push; the full 150-test suite runs locally with `npm test`.

## Run locally

Requires Node.js LTS:

```bash
npm install
npm test
npm start
```

## Build the Windows installer

On Windows, double-click `BUILD-WINDOWS.bat` — it installs dependencies, runs the tests, builds the NSIS installer into `dist/`, and opens that folder. Or manually:

```bash
npm install
npm run dist
```

Shop data lives in the user's app-data folder, not the install folder, so updates and reinstalls never erase shop data.

---

Built by **Osama Shaheen** — [github.com/osama-shaheen7](https://github.com/osama-shaheen7)
