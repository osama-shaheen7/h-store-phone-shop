#!/usr/bin/env python3
"""Build the demo database used by the public deployment.

The public URL is open to the internet, and the shop's real database holds
customer names, phone numbers and IMEIs. The public service therefore never
sees the real database: this script builds a throwaway database with the same
shape as the app's, filled with plausible numbers dated today.

It creates only the tables and columns the service reads (a subset of the
app's real schema), which is enough for /ready and /api/summary.

Usage:
    python3 deploy/demo/make-demo-db.py [output-path]
"""

import os
import sqlite3
import sys
from datetime import datetime, timedelta

DEFAULT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "phone-shop.db")

SCHEMA = """
CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
);

CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    model TEXT NOT NULL,
    imei1 TEXT NOT NULL UNIQUE
);

CREATE TABLE device_stock_entries (
    id TEXT PRIMARY KEY,
    device_id TEXT NOT NULL REFERENCES devices(id),
    purchase_cost_piasters INTEGER NOT NULL CHECK (purchase_cost_piasters >= 0),
    sale_price_piasters INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'in_stock',
    acquired_at TEXT NOT NULL,
    sold_at TEXT
);

CREATE TABLE sales (
    id TEXT PRIMARY KEY,
    total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
    initial_collected_piasters INTEGER NOT NULL DEFAULT 0,
    initial_debt_piasters INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'completed',
    sold_at TEXT NOT NULL
);

CREATE TABLE accessory_items (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    low_stock_threshold INTEGER NOT NULL DEFAULT 2
);
"""

# Devices on the shelf: (model, purchase piasters, asking piasters)
DEVICES = [
    ("iPhone 13 128GB", 1550000, 1850000),
    ("iPhone 15 Pro 256GB", 4200000, 4750000),
    ("Samsung A54 128GB", 950000, 1150000),
    ("Redmi Note 13", 620000, 780000),
    ("iPhone 11 64GB", 780000, 950000),
    ("Oppo Reno 11", 1100000, 1290000),
]

# Accessories: (name, quantity, low-stock threshold)
ACCESSORIES = [
    ("غطاء سيليكون", 24, 5),
    ("شاشة حماية", 3, 5),      # below threshold
    ("كابل شاحن Type-C", 1, 4),  # below threshold
    ("سماعة بلوتوث", 9, 3),
    ("شاحن 20 واط", 12, 4),
]

# Today's completed sales, in piasters.
TODAY_SALES = [1850000, 1150000, 78000, 240000]
# A cancelled sale and a couple of yesterday's sales: they must not be counted.
OTHER_SALES = [(4200000, "cancelled", 0), (950000, "completed", 1), (620000, "completed", 1)]


def build(path):
    if os.path.exists(path):
        os.remove(path)
    db = sqlite3.connect(path)
    try:
        db.executescript(SCHEMA)

        db.execute(
            "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
            (11, "011_exchange_reversal", datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
        )

        now = datetime.now()
        today = now.strftime("%Y-%m-%d %H:%M:%S")

        for i, (model, cost, ask) in enumerate(DEVICES, start=1):
            device_id = "demo-device-%02d" % i
            db.execute(
                "INSERT INTO devices (id, model, imei1) VALUES (?, ?, ?)",
                (device_id, model, "DEMO%013d" % i),
            )
            db.execute(
                "INSERT INTO device_stock_entries "
                "(id, device_id, purchase_cost_piasters, sale_price_piasters, status, acquired_at) "
                "VALUES (?, ?, ?, ?, 'in_stock', ?)",
                ("demo-stock-%02d" % i, device_id, cost, ask, today),
            )

        for i, (name, quantity, threshold) in enumerate(ACCESSORIES, start=1):
            db.execute(
                "INSERT INTO accessory_items (id, name, quantity, low_stock_threshold) VALUES (?, ?, ?, ?)",
                ("demo-accessory-%02d" % i, name, quantity, threshold),
            )

        for i, total in enumerate(TODAY_SALES, start=1):
            sold_at = now.replace(hour=10 + i, minute=15 * i % 60, second=0).strftime("%Y-%m-%d %H:%M:%S")
            db.execute(
                "INSERT INTO sales (id, total_piasters, initial_collected_piasters, "
                "initial_debt_piasters, status, sold_at) VALUES (?, ?, ?, 0, 'completed', ?)",
                ("demo-sale-today-%02d" % i, total, total, sold_at),
            )

        for i, (total, status, days_ago) in enumerate(OTHER_SALES, start=1):
            when = (now - timedelta(days=days_ago)).strftime("%Y-%m-%d %H:%M:%S")
            db.execute(
                "INSERT INTO sales (id, total_piasters, initial_collected_piasters, "
                "initial_debt_piasters, status, sold_at) VALUES (?, ?, ?, 0, ?, ?)",
                ("demo-sale-other-%02d" % i, total, total, status, when),
            )

        db.commit()
        count = db.execute("SELECT COUNT(*) FROM sales WHERE status='completed'").fetchone()[0]
    finally:
        db.close()

    print("demo database: %s" % path)
    print("  devices in stock: %d" % len(DEVICES))
    print("  accessories: %d (%d below threshold)" % (len(ACCESSORIES), 2))
    print("  completed sales total: %d" % count)


if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else DEFAULT_PATH)
