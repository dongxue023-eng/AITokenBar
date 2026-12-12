// AITokenBar 采集器共享工具。
// 隐私边界：只读取 token 数字、时间戳、模型名。绝不读取或存储 prompt、回复、推理内容、工具参数。
// 网络边界：采集器本身不发起任何请求。绝不读取登录凭据。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

export const HOME = os.homedir();

/** 单个日志文件读取上限。超过则跳过并在报告里标记，避免把内存吃满。 */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

export function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/**
 * 统一时间戳 → 毫秒。
 * 支持：毫秒、秒、微秒、ISO 字符串、数字字符串。无法解析返回 NaN。
 */
export function parseTs(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'number') return normalizeEpoch(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return NaN;
    if (/^-?\d+(\.\d+)?$/.test(s)) return normalizeEpoch(Number(s));
    return Date.parse(s);
  }
  return NaN;
}

function normalizeEpoch(n) {
  if (!Number.isFinite(n) || n <= 0) return NaN;
  if (n > 1e17) return Math.round(n / 1e6); // 纳秒
  if (n > 1e14) return Math.round(n / 1e3); // 微秒
  if (n < 1e11) return Math.round(n * 1e3); // 秒
  return Math.round(n); // 毫秒
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

let walkMinMtimeMs = 0;

/** 可选：限制 walk() 只收集 mtimeMs >= minMs 的文件（0 表示不限制）。用于实时速率探测跳过历史日志。 */
export function setWalkMinMtime(minMs) {
  walkMinMtimeMs = Number.isFinite(minMs) && minMs > 0 ? minMs : 0;
}

/** 递归遍历目录，收集满足 predicate 的文件路径。任何读取失败都静默跳过。 */
export function walk(dir, predicate, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p, predicate, acc);
    } else if (e.isFile() && predicate(p)) {
      if (walkMinMtimeMs > 0) {
        try {
          if (fs.statSync(p).mtimeMs < walkMinMtimeMs) continue;
        } catch {
          continue;
        }
      }
      acc.push(p);
    }
  }
  return acc;
}

/** 遍历目录，只收集子目录（不递归）。 */
export function listDirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

/** 读 JSONL。损坏行跳过；文件过大跳过。 */
export function readJsonLines(filePath) {
  const out = [];
  let text;
  try {
    const st = fs.statSync(filePath);
    if (st.size > MAX_FILE_BYTES) return out;
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* 跳过损坏行 */
    }
  }
  return out;
}

/**
 * 增量读取 JSONL：只返回上次偏移之后新增的完整行。
 * state 由调用方按文件保存（{ offset, size, mtimeMs }），会被就地更新。
 * 文件被截断或 mtime 倒退时自动归零整份重读；末尾不完整的半行留给下一次读取。
 */
export function readJsonLinesIncremental(filePath, state) {
  let st;
  try {
    st = fs.statSync(filePath);
  } catch {
    return [];
  }
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return [];

  let offset = Number.isFinite(state.offset) ? state.offset : 0;
  if (offset > st.size || (Number.isFinite(state.mtimeMs) && st.mtimeMs < state.mtimeMs)) {
    offset = 0;
  }
  state.size = st.size;
  state.mtimeMs = st.mtimeMs;

  if (offset === st.size) {
    state.offset = offset;
    return [];
  }

  let buf;
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const len = st.size - offset;
      buf = Buffer.alloc(len);
      const read = fs.readSync(fd, buf, 0, len, offset);
      buf = buf.subarray(0, read);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }

  const lastNewline = buf.lastIndexOf(0x0a);
  if (lastNewline === -1) {
    state.offset = offset; // 还没有完整行，偏移不动
    return [];
  }

  const consumed = lastNewline + 1;
  state.offset = offset + consumed;

  const out = [];
  for (const line of buf.subarray(0, consumed).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* 跳过损坏行 */
    }
  }
  return out;
}

/** 读整个 JSON 文件。失败返回 null。 */
export function readJson(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (st.size > MAX_FILE_BYTES) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * DSH / Codex 的 zstd 文件可能是「多帧 zstd」：一个文件里顺序拼接了多个独立帧。
 * zlib.zstdDecompressSync 只解第一帧，所以必须按 magic number 切帧后逐帧解压。
 * 单帧文件同样适用（只会切出一帧）。
 */
export function readMultiFrameZstd(filePath) {
  let buf;
  try {
    const st = fs.statSync(filePath);
    if (st.size > MAX_FILE_BYTES) return '';
    buf = fs.readFileSync(filePath);
  } catch {
    return '';
  }
  const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const cuts = [];
  let i = 0;
  while ((i = buf.indexOf(MAGIC, i)) !== -1) {
    cuts.push(i);
    i += 4;
  }
  if (cuts.length === 0) return '';
  cuts.push(buf.length);

  const chunks = [];
  for (let k = 0; k < cuts.length - 1; k++) {
    try {
      chunks.push(zlib.zstdDecompressSync(buf.subarray(cuts[k], cuts[k + 1])));
    } catch {
      /* 单帧损坏不影响其余帧 */
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** 按 zstd 或明文自动选择读取方式，返回行数组。 */
export function readLinesAuto(filePath) {
  const text = filePath.endsWith('.zst') || filePath.endsWith('.zstd')
    ? readMultiFrameZstd(filePath)
    : (() => {
        try {
          return fs.readFileSync(filePath, 'utf8');
        } catch {
          return '';
        }
      })();
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* 跳过损坏行 */
    }
  }
  return out;
}

/** 只读打开 SQLite。失败返回 null，绝不抛异常。 */
export function openSqliteReadOnly(filePath) {
  try {
    return new DatabaseSync(filePath, { readOnly: true });
  } catch {
    return null;
  }
}

/** 从若干候选值里取第一个存在的数字。 */
export function pickNum(...vals) {
  for (const v of vals) {
    if (v === null || v === undefined) continue;
    const n = Number(v);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return 0;
}

/** 从若干候选值里取第一个非空字符串。 */
export function pickStr(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** XDG 数据目录（macOS / Linux 通用）。 */
export function xdgDataHome(env = process.env) {
  return env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');
}

/** VS Code 系用户目录候选（跨平台）。可用 VSCODE_USER_DIRS（路径列表）覆盖。 */
export function vscodeUserDirs(env = process.env) {
  if (env.VSCODE_USER_DIRS) {
    return env.VSCODE_USER_DIRS.split(path.delimiter).map((s) => s.trim()).filter(Boolean).filter(isDir);
  }
  const out = [];
  if (process.platform === 'darwin') {
    const base = path.join(HOME, 'Library', 'Application Support');
    for (const n of ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Trae', 'Trae CN', 'Windsurf']) {
      out.push(path.join(base, n, 'User'));
    }
  } else if (process.platform === 'win32') {
    const appData = env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
    for (const n of ['Code', 'Code - Insiders', 'VSCodium']) {
      out.push(path.join(appData, n, 'User'));
    }
  } else {
    const base = env.XDG_CONFIG_HOME || path.join(HOME, '.config');
    for (const n of ['Code', 'Code - Insiders', 'VSCodium']) {
      out.push(path.join(base, n, 'User'));
    }
  }
  return out.filter(isDir);
}

/** 构造一条标准用量记录。 */
export function row(source, ts, model, o) {
  return {
    source,
    ts,
    model: String(model || 'unknown'),
    input: toInt(o.input),
    output: toInt(o.output),
    cacheRead: toInt(o.cacheRead),
    cacheWrite: toInt(o.cacheWrite),
    reasoning: toInt(o.reasoning),
    dedup: o.dedup,
  };
}
