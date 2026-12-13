#!/usr/bin/env node
// AITokenBar 采集器 —— 只读本地日志，提取 token 计数。
// 隐私边界：只读取 token 数字、时间戳、模型名。绝不读取或存储 prompt、回复、推理内容、工具参数。
// 网络边界：本脚本不发起任何请求。绝不读取登录凭据。
//
// 来源由 parsers/ 下的插件提供；本机没装的 Agent（detect() === false）会被跳过，
// 也不会出现在 summary.json 里。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createParsers, UNSUPPORTED } from './parsers/index.mjs';

const HOME = os.homedir();
const DATA_DIR = path.join(HOME, 'Library', 'Application Support', 'AITokenBar');
const DB_PATH = path.join(DATA_DIR, 'aitokenbar.db');
const STATE_PATH = path.join(DATA_DIR, 'scan-state.json');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** 本地时区的 YYYY-MM-DD */
function localDay(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ---------- 存储 ----------

function openDb() {
  ensureDir(DATA_DIR);
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS usage (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      source        TEXT    NOT NULL,
      ts            INTEGER NOT NULL,
      day           TEXT    NOT NULL,
      model         TEXT    NOT NULL,
      input_tokens  INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      cache_read    INTEGER NOT NULL DEFAULT 0,
      cache_write   INTEGER NOT NULL DEFAULT 0,
      reasoning     INTEGER NOT NULL DEFAULT 0,
      dedup         TEXT    NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS idx_usage_day    ON usage(day);
    CREATE INDEX IF NOT EXISTS idx_usage_source ON usage(source);
    CREATE INDEX IF NOT EXISTS idx_usage_ts     ON usage(ts);
  `);
  return db;
}

function writeRows(db, rows) {
  const stmt = db.prepare(`
    INSERT INTO usage (source, ts, day, model, input_tokens, output_tokens,
                       cache_read, cache_write, reasoning, dedup)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(dedup) DO UPDATE SET
      ts            = excluded.ts,
      day           = excluded.day,
      model         = excluded.model,
      input_tokens  = excluded.input_tokens,
      output_tokens = excluded.output_tokens,
      cache_read    = excluded.cache_read,
      cache_write   = excluded.cache_write,
      reasoning     = excluded.reasoning
  `);
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      stmt.run(
        r.source,
        r.ts,
        localDay(r.ts),
        r.model,
        r.input,
        r.output,
        r.cacheRead,
        r.cacheWrite,
        r.reasoning,
        r.dedup,
      );
      n++;
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return n;
}

// ---------- 主流程 ----------

function main() {
  const t0 = Date.now();
  const db = openDb();
  // qoder-cli 已拆分为 qoder 与 qoder-cn，清理旧来源残留以免升级后重复计数。
  db.exec(`DELETE FROM usage WHERE source = 'qoder-cli'`);
  const parsers = createParsers();

  const report = {};
  const detected = [];
  const supported = [];

  for (const p of parsers) {
    supported.push({
      id: p.id,
      label: p.label,
      vendor: p.vendor,
      subscription: p.subscription,
      verified: p.verified,
      docs: p.docs,
    });

    let isDetected = false;
    try {
      isDetected = p.detect();
    } catch (e) {
      report[p.id] = { error: `detect: ${e && e.message ? e.message : e}` };
      continue;
    }
    if (!isDetected) continue;
    detected.push(p.id);

    try {
      const rows = p.scan();
      const written = writeRows(db, rows);
      report[p.id] = { rows: rows.length, written };
    } catch (e) {
      report[p.id] = { error: String(e && e.message ? e.message : e) };
    }
  }

  const totals = db
    .prepare(
      `SELECT COUNT(*) AS rows,
              COUNT(DISTINCT day) AS days,
              MIN(day) AS firstDay,
              MAX(day) AS lastDay,
              SUM(input_tokens + output_tokens + cache_read + cache_write) AS tokens
         FROM usage`,
    )
    .get();

  db.close();

  ensureDir(DATA_DIR);
  fs.writeFileSync(
    STATE_PATH,
    JSON.stringify(
      {
        lastScanAt: new Date().toISOString(),
        report,
        detected,
        supported,
        unsupported: UNSUPPORTED,
        totals,
      },
      null,
      2,
    ),
  );

  const ms = Date.now() - t0;
  process.stdout.write(
    JSON.stringify({ ok: true, elapsedMs: ms, detected, report, totals }, null, 2) + '\n',
  );
}

main();
