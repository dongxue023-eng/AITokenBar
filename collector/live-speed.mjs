#!/usr/bin/env node
// AITokenBar 实时输出速率探测器 —— 轻量增量扫描近期活跃日志，输出 NDJSON 速率流。
// 隐私边界：仅读取 token 数量、时间戳与来源标签，不读取任何对话内容。
// 与 90 秒全量采集（collect.mjs / report.mjs）完全解耦，互不干扰。

import { pathToFileURL } from 'node:url';
import { setWalkMinMtime, toInt } from './lib.mjs';
import { createParsers } from './parsers/index.mjs';

const DEFAULT_WINDOW_MS = 12_000;
const DEFAULT_POLL_MS = 1500;
const DEFAULT_MTIME_LOOKBACK_MS = 120_000;
const MAX_SEEN_ENTRIES = 8000;

export class SpeedTracker {
  constructor({
    windowMs = DEFAULT_WINDOW_MS,
    minSpanSec = 2.0,
    pollSec = 1.5,
    maxEventAgeMs = DEFAULT_MTIME_LOOKBACK_MS,
  } = {}) {
    this.windowMs = windowMs;
    this.minSpanSec = minSpanSec;
    this.pollSec = pollSec;
    this.maxEventAgeMs = maxEventAgeMs;
    this.initialized = false;
    this.seen = new Map();
    this.events = [];
    this.lastSource = null;
    this.lastModel = null;
  }

  ingest(rows, nowMs = Date.now(), labelMap = null) {
    if (!this.initialized) {
      for (const r of rows) {
        if (!r || !r.dedup) continue;
        const out = Math.max(0, toInt(r.output) > 0 ? toInt(r.output) : toInt(r.reasoning));
        const prev = this.seen.get(r.dedup) ?? 0;
        if (out > prev || prev === 0) this.seen.set(r.dedup, Math.max(prev, out));
      }
      this.initialized = true;
      return this.snapshot(nowMs);
    }

    for (const r of rows) {
      if (!r || !r.dedup) continue;
      const out = Math.max(0, toInt(r.output) > 0 ? toInt(r.output) : toInt(r.reasoning));
      const prev = this.seen.get(r.dedup);
      let delta = 0;

      if (prev === undefined) {
        const tsOk = !Number.isFinite(r.ts) || nowMs - r.ts <= this.maxEventAgeMs;
        if (tsOk && out > 0) delta = out;
        this.seen.set(r.dedup, out);
      } else if (out > prev) {
        delta = out - prev;
        this.seen.set(r.dedup, out);
      }

      if (delta > 0) {
        const srcLabel = (labelMap && labelMap.get(r.source)) || r.source || '';
        this.events.push({ at: nowMs, tokens: delta, source: srcLabel, model: r.model || '' });
        if (srcLabel) this.lastSource = srcLabel;
        if (r.model) this.lastModel = r.model;
      }
    }

    if (this.seen.size > MAX_SEEN_ENTRIES) {
      const dropCount = this.seen.size - Math.floor(MAX_SEEN_ENTRIES * 0.75);
      let i = 0;
      for (const k of this.seen.keys()) {
        this.seen.delete(k);
        if (++i >= dropCount) break;
      }
    }

    return this.snapshot(nowMs);
  }

  snapshot(nowMs = Date.now()) {
    const cutoff = nowMs - this.windowMs;
    while (this.events.length > 0 && this.events[0].at < cutoff) {
      this.events.shift();
    }

    if (this.events.length === 0) {
      return {
        tokPerSec: 0,
        active: false,
        windowTokens: 0,
        source: this.lastSource,
        model: this.lastModel,
      };
    }

    let windowTokens = 0;
    for (const ev of this.events) windowTokens += ev.tokens;

    const ageSec = Math.max(0, (nowMs - this.events[0].at) / 1000);
    const windowSec = this.windowMs / 1000;
    const spanSec = Math.min(windowSec, Math.max(this.minSpanSec, ageSec + this.pollSec));
    const tokPerSec = Math.round((windowTokens / spanSec) * 10) / 10;
    const latest = this.events[this.events.length - 1];

    return {
      tokPerSec,
      active: tokPerSec >= 0.1,
      windowTokens,
      source: latest.source || this.lastSource,
      model: latest.model || this.lastModel,
    };
  }
}

function collectRecentRows(activeParsers, nowMs) {
  setWalkMinMtime(nowMs - DEFAULT_MTIME_LOOKBACK_MS);
  const allRows = [];
  try {
    for (const p of activeParsers) {
      try {
        const rows = p.scan();
        if (Array.isArray(rows) && rows.length > 0) {
          for (const r of rows) allRows.push(r);
        }
      } catch {
        // 单个日志读取或解析抖动时忽略，等待下一次 tick
      }
    }
  } finally {
    setWalkMinMtime(0);
  }
  return allRows;
}

function main() {
  const once = process.argv.includes('--once');
  const parsers = createParsers();
  const labelMap = new Map(parsers.map((p) => [p.id, p.label]));
  let activeParsers = [];

  const refreshDetected = () => {
    activeParsers = parsers.filter((p) => {
      try {
        return p.detect();
      } catch {
        return false;
      }
    });
  };
  refreshDetected();

  const tracker = new SpeedTracker();
  const t0 = Date.now();
  const initialSnap = tracker.ingest(collectRecentRows(activeParsers, t0), t0, labelMap);

  if (once) {
    process.stdout.write(JSON.stringify({ ok: true, ...initialSnap }) + '\n');
    return;
  }

  let lastKey = '';
  let ticks = 0;

  const emitIfChanged = (snap) => {
    const key = `${snap.tokPerSec}|${snap.active}|${snap.windowTokens}|${snap.source || ''}`;
    if (key === lastKey) return;
    lastKey = key;
    process.stdout.write(JSON.stringify(snap) + '\n');
  };

  emitIfChanged(initialSnap);

  const timer = setInterval(() => {
    ticks++;
    if (ticks % 40 === 0) refreshDetected(); // 每约 60 秒重新 detect 一次，兼容新安装工具
    const now = Date.now();
    const rows = collectRecentRows(activeParsers, now);
    const snap = tracker.ingest(rows, now, labelMap);
    emitIfChanged(snap);
  }, DEFAULT_POLL_MS);

  const shutdown = () => {
    clearInterval(timer);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
