#!/usr/bin/env node
// AITokenBar 汇总器 —— 读 SQLite + 定价表，生成给菜单栏 App 用的 summary.json。
// 只输出聚合数字，不含任何对话内容。
// 本机没装的 Agent 不会出现在 sources 里（采集阶段就没写入）。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  PRICING_AS_OF,
  SUBSCRIPTION_SOURCES,
  costOf,
  getPricing,
  litellmFetchedAt,
  resolveModel,
  uncachedInputOf,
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
    uncachedInput: 0,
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
  return p ? { inputIncludesCache: p.inputIncludesCache, cacheStats: p.cacheStats !== false } : {};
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
  const opts = optsFor(row.source);
  const { cost, priced } = costOf(row, opts);
  b.input += row.input_tokens;
  if (opts.cacheStats !== false) b.uncachedInput += uncachedInputOf(row, opts);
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
  const { uncachedInput, ...rest } = b;
  const promptInput = uncachedInput + b.cacheRead + b.cacheWrite;
  for (const k of Object.keys(rest)) {
    rest[k] = k === 'cost' ? Math.round(rest[k] * 1e6) / 1e6 : Math.round(rest[k]);
  }
  rest.cacheHitRate =
    promptInput > 0 ? Math.round((b.cacheRead / promptInput) * 10000) / 10000 : null;
  return rest;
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
  const bySourceModel = {};

  for (const r of rows) {
    if (r.day < from || r.day > to) continue;
    addRow(bucket, r);
    (bySource[r.source] ??= emptyBucket());
    addRow(bySource[r.source], r);
    const mk = resolveModel(r.model) ?? `未定价:${r.model}`;
    (byModel[mk] ??= emptyBucket());
    addRow(byModel[mk], r);
    (bySourceModel[r.source] ??= {});
    (bySourceModel[r.source][mk] ??= emptyBucket());
    addRow(bySourceModel[r.source][mk], r);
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
      models: Object.entries(bySourceModel[name] || {})
        .map(([mk, mb]) => modelEntry(mk, mb))
        .sort((a, b) => b.total - a.total),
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

export function summarizeRows(rows, today = localDay(Date.now())) {
  const todayB = emptyBucket();
  const allB = emptyBucket();
  const bySource = {};
  const byModel = {};
  const bySourceModel = {};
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
    (bySourceModel[r.source] ??= {});
    (bySourceModel[r.source][key] ??= emptyBucket());
    addRow(bySourceModel[r.source][key], r);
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
      models: Object.entries(bySourceModel[name] || {})
        .map(([mk, mb]) => modelEntry(mk, mb))
        .sort((a, b) => b.total - a.total),
    }))
    .sort((a, b) => b.total - a.total);

  const models = Object.entries(byModel)
    .map(([key, b]) => modelEntry(key, b))
    .sort((a, b) => b.total - a.total);

  return {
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
    unpricedModels: [...unpricedModels].sort(),
  };
}

export function buildCsvRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    const mk = resolveModel(r.model) ?? `未定价:${r.model}`;
    const p = !mk.startsWith('未定价:') ? getPricing(mk) : null;
    const modelLabel = p ? p.label : r.model;
    const key = `${r.day}\0${r.source}\0${mk}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        date: r.day,
        source: r.source,
        sourceLabel: labelOf(r.source),
        billingMode: isSubscription(r.source) ? 'subscription' : 'metered',
        model: modelLabel,
        bucket: emptyBucket(),
      };
      groups.set(key, g);
    }
    addRow(g.bucket, r);
  }

  return [...groups.values()]
    .map((g) => {
      const b = round(g.bucket);
      return {
        date: g.date,
        source: g.source,
        sourceLabel: g.sourceLabel,
        billingMode: g.billingMode,
        model: g.model,
        requests: b.requests,
        input: b.input,
        output: b.output,
        cacheRead: b.cacheRead,
        cacheWrite: b.cacheWrite,
        reasoning: b.reasoning,
        total: b.total,
        cost: b.cost,
      };
    })
    .sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : b.total - a.total));
}

function csvCell(v) {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function formatCsv(csvRows) {
  const header = [
    'date',
    'source',
    'source_label',
    'billing_mode',
    'model',
    'requests',
    'input_tokens',
    'output_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'reasoning_tokens',
    'total_tokens',
    'cost_usd',
  ];
  const lines = [header.join(',')];
  for (const r of csvRows) {
    lines.push(
      [
        r.date,
        r.source,
        r.sourceLabel,
        r.billingMode,
        r.model,
        r.requests,
        r.input,
        r.output,
        r.cacheRead,
        r.cacheWrite,
        r.reasoning,
        r.total,
        r.cost.toFixed(6),
      ]
        .map(csvCell)
        .join(','),
    );
  }
  return '\uFEFF' + lines.join('\n') + '\n';
}

function main() {
  const csvMode = process.argv.includes('--csv');
  if (!fs.existsSync(DB_PATH)) {
    if (csvMode) {
      process.stderr.write('db not found\n');
    } else {
      process.stdout.write(JSON.stringify({ ok: false, error: 'db not found' }) + '\n');
    }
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

  if (csvMode) {
    process.stdout.write(formatCsv(buildCsvRows(rows)));
    return;
  }

  const today = localDay(Date.now());
  const summary = summarizeRows(rows, today);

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
    ...summary,
    supported,
    detected,
    unsupported: UNSUPPORTED,
    recordCount: rows.length,
  };

  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(out, null, 2) + '\n');
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
