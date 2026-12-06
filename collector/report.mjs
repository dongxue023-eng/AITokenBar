#!/usr/bin/env node
// AITokenBar 汇总器 —— 读 SQLite + 定价表，生成给菜单栏 App 用的 summary.json。
// 只输出聚合数字，不含任何对话内容。
// 本机没装的 Agent 不会出现在 sources 里（采集阶段就没写入）。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  PRICING_AS_OF,
  SUBSCRIPTION_SOURCES,
  costOf,
  getPricing,
  litellmFetchedAt,
  resolveModel,
} from './pricing.mjs';
import { createParsers, UNSUPPORTED } from './parsers/index.mjs';

const HOME = os.homedir();
const DATA_DIR = path.join(HOME, 'Library', 'Application Support', 'AITokenBar');
const DB_PATH = path.join(DATA_DIR, 'aitokenbar.db');
const SUMMARY_PATH = path.join(DATA_DIR, 'summary.json');

const META = new Map(createParsers().map((p) => [p.id, p]));

function localDay(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

function emptyBucket() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 0,
    cost: 0,
    requests: 0,
    unpricedTokens: 0,
  };
}

function optsFor(source) {
  const p = META.get(source);
  return p ? { inputIncludesCache: p.inputIncludesCache } : {};
}

function isSubscription(source) {
  const p = META.get(source);
  if (p) return p.subscription;
  return SUBSCRIPTION_SOURCES.has(source);
}

function labelOf(source) {
  const p = META.get(source);
  return p ? p.label : source;
}

function addRow(b, row) {
  const { cost, priced } = costOf(row, optsFor(row.source));
  b.input += row.input_tokens;
  b.output += row.output_tokens;
  b.cacheRead += row.cache_read;
  b.cacheWrite += row.cache_write;
  b.reasoning += row.reasoning;
  b.total += row.input_tokens + row.output_tokens + row.cache_read + row.cache_write;
  b.cost += cost;
  b.requests += 1;
  if (!priced) b.unpricedTokens += row.input_tokens + row.output_tokens + row.cache_read;
}

function round(b) {
  for (const k of Object.keys(b)) {
    b[k] = k === 'cost' ? Math.round(b[k] * 1e6) / 1e6 : Math.round(b[k]);
  }
  return b;
}

function dayOffset(baseDay, deltaDays) {
  const [y, m, d] = baseDay.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(
    dt.getDate(),
  ).padStart(2, '0')}`;
}

function shortDate(day) {
  const [, m, d] = day.split('-');
  return `${Number(m)}月${Number(d)}日`;
}

function modelEntry(key, b) {
  const priced = !key.startsWith('未定价:');
  const p = priced ? getPricing(key) : null;
  return {
    key,
    label: p ? p.label : key.replace('未定价:', ''),
    vendor: p ? p.vendor || null : null,
    priced: Boolean(p),
    ...round({ ...b }),
  };
}

function buildRange(rows, key, label, from, to, today) {
  const bucket = emptyBucket();
  const bySource = {};
  const byModel = {};

  for (const r of rows) {
    if (r.day < from || r.day > to) continue;
    addRow(bucket, r);
    (bySource[r.source] ??= emptyBucket());
    addRow(bySource[r.source], r);
    const mk = resolveModel(r.model) ?? `未定价:${r.model}`;
    (byModel[mk] ??= emptyBucket());
    addRow(byModel[mk], r);
  }

  let metered = 0;
  let equivalent = 0;
  for (const [src, b] of Object.entries(bySource)) {
    if (isSubscription(src)) equivalent += b.cost;
    else metered += b.cost;
  }

  const sources = Object.entries(bySource)
    .map(([name, b]) => ({
      name,
      label: labelOf(name),
      subscription: isSubscription(name),
      ...round({ ...b }),
    }))
    .sort((a, b) => b.total - a.total);

  const models = Object.entries(byModel)
    .map(([mk, b]) => modelEntry(mk, b))
    .sort((a, b) => b.total - a.total);

  let rangeLabel;
  if (key === 'today') rangeLabel = shortDate(today);
  else if (key === 'all') rangeLabel = from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`;
  else rangeLabel = `${shortDate(from)} – ${shortDate(to)}`;

  return {
    key,
    label,
    rangeLabel,
    from,
    to,
    bucket: round(bucket),
    costSplit: {
      metered: Math.round(metered * 1e6) / 1e6,
      equivalent: Math.round(equivalent * 1e6) / 1e6,
    },
    sources,
    models,
  };
}

function main() {
  if (!fs.existsSync(DB_PATH)) {
    process.stdout.write(JSON.stringify({ ok: false, error: 'db not found' }) + '\n');
    process.exit(1);
  }
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  const rows = db
    .prepare(
      `SELECT source, ts, day, model, input_tokens, output_tokens, cache_read, cache_write, reasoning
         FROM usage ORDER BY ts ASC`,
    )
    .all();
  db.close();

  const today = localDay(Date.now());
  const todayB = emptyBucket();
  const allB = emptyBucket();
  const bySource = {};
  const byModel = {};
  const byDay = {};
  const unpricedModels = new Set();

  for (const r of rows) {
    addRow(allB, r);
    if (r.day === today) addRow(todayB, r);

    (bySource[r.source] ??= emptyBucket());
    addRow(bySource[r.source], r);

    const key = resolveModel(r.model) ?? `未定价:${r.model}`;
    (byModel[key] ??= emptyBucket());
    addRow(byModel[key], r);
    if (!resolveModel(r.model)) unpricedModels.add(r.model);

    (byDay[r.day] ??= emptyBucket());
    addRow(byDay[r.day], r);
  }

  let meteredCost = 0;
  let equivalentCost = 0;
  for (const [src, b] of Object.entries(bySource)) {
    if (isSubscription(src)) equivalentCost += b.cost;
    else meteredCost += b.cost;
  }

  const days = Object.keys(byDay).sort();
  const earliest = days[0] ?? today;

  const ranges = [
    buildRange(rows, 'today', '今日', today, today, today),
    buildRange(rows, 'week', '7 天', dayOffset(today, -6), today, today),
    buildRange(rows, 'month', '30 天', dayOffset(today, -29), today, today),
    buildRange(rows, 'all', '全部', earliest, today, today),
  ];

  const sources = Object.entries(bySource)
    .map(([name, b]) => ({
      name,
      label: labelOf(name),
      subscription: isSubscription(name),
      ...round({ ...b }),
    }))
    .sort((a, b) => b.total - a.total);

  const models = Object.entries(byModel)
    .map(([key, b]) => modelEntry(key, b))
    .sort((a, b) => b.total - a.total);

  const supported = [];
  const detected = [];
  for (const p of META.values()) {
    supported.push({
      id: p.id,
      label: p.label,
      vendor: p.vendor,
      subscription: p.subscription,
      verified: p.verified,
      docs: p.docs,
    });
    try {
      if (p.detect()) detected.push(p.id);
    } catch {
      /* detect 失败视为未安装 */
    }
  }

  const out = {
    ok: true,
    generatedAt: new Date().toISOString(),
    day: today,
    pricingAsOf: PRICING_AS_OF,
    pricingFallbackAt: litellmFetchedAt(),
    today: round(todayB),
    total: round(allB),
    costSplit: {
      metered: Math.round(meteredCost * 1e6) / 1e6,
      equivalent: Math.round(equivalentCost * 1e6) / 1e6,
    },
    sources,
    models,
    days: days.map((d) => ({ day: d, ...round({ ...byDay[d] }) })),
    ranges,
    supported,
    detected,
    unsupported: UNSUPPORTED,
    unpricedModels: [...unpricedModels].sort(),
    recordCount: rows.length,
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(out, null, 2) + '\n');
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

main();
