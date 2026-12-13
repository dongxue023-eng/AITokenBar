#!/usr/bin/env node
// AITokenBar 实时输出速率探测器 —— 输出 NDJSON 速率流。
// App 以 --stream 启动：变更路径由 FSEvents 从 stdin 喂进来，只读新增内容，不轮询、不遍历目录。
// 不带参数时退回 1.5 秒轮询（仅供手动调试）；--once 输出一次快照后退出。
// 汇总数据由 collect.mjs / report.mjs 负责，触发时机由 App 的活动信号决定，与本脚本解耦。
// 隐私边界：仅读取 token 数量、时间戳与来源标签，不读取任何对话内容。

import fs from 'node:fs';
import path from 'node:path';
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

let pollTimer = null;
let watchdogTimer = null;

function shutdown() {
  if (pollTimer) clearInterval(pollTimer);
  if (watchdogTimer) clearInterval(watchdogTimer);
  pollTimer = null;
  watchdogTimer = null;
  process.exit(0);
}

function underAny(file, roots) {
  return roots.some((r) => file === r || file.startsWith(r + path.sep));
}

/** 只有这些扩展名可能是用量数据；.lock / .tmp / .log 等高频写入直接忽略。 */
const DATA_EXTENSIONS = new Set([
  '.jsonl',
  '.json',
  '.zst',
  '.zstd',
  '.db',
  '.db-wal',
  '.sqlite',
  '.sqlite-wal',
]);

function isDataPath(file) {
  return DATA_EXTENSIONS.has(path.extname(file).toLowerCase());
}

/**
 * 把事件路径还原成 walk() 会产生的形式。
 * FSEvents 回报 realpath，walk 用的是配置里的原始根目录；两者拼出的去重键不同，
 * 不归一化会让同一行在基线扫描和增量扫描里各算一次。
 */
export function normalizeToRoot(file, pairs) {
  for (const { variant, original } of pairs) {
    if (file === variant) return original;
    if (file.startsWith(variant + path.sep)) return original + file.slice(variant.length);
  }
  return file;
}

/** 根目录同时保留原路径与 realpath：FSEvents 回报的是真实路径。 */
function resolveRootPairs(paths) {
  const pairs = [];
  const seen = new Set();
  for (const original of Array.isArray(paths) ? paths : []) {
    if (typeof original !== 'string' || !original || seen.has(original)) continue;
    seen.add(original);
    pairs.push({ variant: original, original });
    try {
      const real = fs.realpathSync(original);
      if (real !== original && !seen.has(real)) {
        seen.add(real);
        pairs.push({ variant: real, original });
      }
    } catch {
      /* 目录暂时不存在时只用原路径 */
    }
  }
  return pairs;
}

/**
 * 事件驱动模式：不再轮询，由 App 把 FSEvents 的变更路径从 stdin 喂进来。
 * 协议（NDJSON）：
 *   {"paths":["/abs/a.jsonl", ...]}  只处理这些路径
 *   {"rescan":true}                   重新 detect 并对全部来源做一次完整扫描（自愈用）
 * 有 scanFiles() 的来源只读新增行；其余来源退回到带 mtime 过滤的 scan()（实测均 ≤10ms）。
 */
function streamMain() {
  const parsers = createParsers();
  const labelMap = new Map(parsers.map((p) => [p.id, p.label]));
  let activeParsers = [];
  let watchRoots = new Map();

  const refreshDetected = () => {
    activeParsers = parsers.filter((p) => {
      try {
        return p.detect();
      } catch {
        return false;
      }
    });
    watchRoots = new Map();
    for (const p of activeParsers) {
      let paths = [];
      try {
        paths = typeof p.watchPaths === 'function' ? p.watchPaths() : [];
      } catch {
        paths = [];
      }
      watchRoots.set(p.id, resolveRootPairs(paths));
    }
  };

  const tracker = new SpeedTracker();
  let lastKey = '';
  const emitIfChanged = (snap) => {
    const key = `${snap.tokPerSec}|${snap.active}|${snap.windowTokens}|${snap.source || ''}`;
    if (key === lastKey) return;
    lastKey = key;
    process.stdout.write(JSON.stringify(snap) + '\n');
  };

  const handle = (cmd) => {
    if (!cmd || typeof cmd !== 'object') return;
    const now = Date.now();
    const rows = [];

    if (cmd.rescan === true) {
      refreshDetected();
      for (const r of collectRecentRows(activeParsers, now)) rows.push(r);
    } else if (Array.isArray(cmd.paths)) {
      for (const p of activeParsers) {
        const pairs = watchRoots.get(p.id) || [];
        const originals = pairs.map((x) => x.original);
        const mine = [];
        for (const f of cmd.paths) {
          if (typeof f !== 'string' || !isDataPath(f)) continue;
          const normalized = normalizeToRoot(f, pairs);
          if (underAny(normalized, originals)) mine.push(normalized);
        }
        if (mine.length === 0) continue;

        let got = [];
        if (typeof p.scanFiles === 'function') {
          try {
            got = p.scanFiles(mine);
          } catch {
            got = [];
          }
        } else {
          setWalkMinMtime(now - DEFAULT_MTIME_LOOKBACK_MS);
          try {
            got = p.scan();
          } catch {
            got = [];
          } finally {
            setWalkMinMtime(0);
          }
        }
        if (Array.isArray(got)) for (const r of got) rows.push(r);
      }
    } else {
      return;
    }

    emitIfChanged(tracker.ingest(rows, now, labelMap));
  };

  refreshDetected();
  const t0 = Date.now();
  emitIfChanged(tracker.ingest(collectRecentRows(activeParsers, t0), t0, labelMap));

  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let cmd;
      try {
        cmd = JSON.parse(line);
      } catch {
        continue;
      }
      handle(cmd);
    }
  });
  process.stdin.on('end', shutdown);
  process.stdout.on('error', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  // 父进程看门狗：App 被强杀时子进程会变成孤儿并永久驻留，ppid 变 1 就自杀。
  // 用 --parent-pid 传参而不是环境变量：App 侧不需要覆盖子进程环境。
  const pidArg = process.argv.indexOf('--parent-pid');
  const parentPid = pidArg === -1 ? NaN : Number(process.argv[pidArg + 1]);
  if (Number.isInteger(parentPid) && parentPid > 1) {
    watchdogTimer = setInterval(() => {
      if (process.ppid !== parentPid) shutdown();
    }, 1000);
  }
}

function main() {
  const once = process.argv.includes('--once');
  if (process.argv.includes('--stream')) {
    streamMain();
    return;
  }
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

  pollTimer = setInterval(() => {
    ticks++;
    if (ticks % 40 === 0) refreshDetected(); // 每约 60 秒重新 detect 一次，兼容新安装工具
    const now = Date.now();
    const rows = collectRecentRows(activeParsers, now);
    const snap = tracker.ingest(rows, now, labelMap);
    emitIfChanged(snap);
  }, DEFAULT_POLL_MS);

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
