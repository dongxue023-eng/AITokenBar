// Zed Agent
// 结构：SQLite 单库 threads 表，一行一个 agent 线程。
//   macOS：~/Library/Application Support/Zed/threads/threads.db
//   Linux：~/.local/share/zed/threads/threads.db
// data 列是 BLOB：data_type === "zstd" 时解压（Node ≥ 22.15 的 zlib 支持），"json" 或空则直接读。
// 用量：线程 JSON 里有两份 ——
//   request_token_usage    按用户消息 id 索引的逐请求明细（无时间戳）
//   cumulative_token_usage 整线程累计
//   明细不覆盖线程的全部请求（实测累计约为明细之和的 3 倍），所以以 cumulative 为准，
//   两者取较大值，避免低估。
// 口径：与 Anthropic 一致，input 与 cache_creation / cache_read 各自独立 → inputIncludesCache: false。
// 粒度：只有线程级时间戳，整段用量归到 updated_at 所在那天。
// 去重键：线程 id —— 每次扫描整份覆盖。

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { HOME, xdgDataHome, isDir, openSqliteReadOnly, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'zed',
  label: 'Zed',
  vendor: 'Zed',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://zed.dev/docs/ai/agent-panel',
};

const MAX_BLOB = 32 * 1024 * 1024;

function buckets(u) {
  return {
    input: toInt(u.input_tokens),
    output: toInt(u.output_tokens),
    cacheRead: toInt(u.cache_read_input_tokens),
    cacheWrite: toInt(u.cache_creation_input_tokens),
    reasoning: toInt(u.reasoning_tokens),
  };
}

function add(a, b) {
  for (const k of Object.keys(a)) a[k] += b[k];
  return a;
}

function decode(data, dataType) {
  if (!data) return null;
  let text;
  try {
    if (dataType === 'zstd') {
      const out = zlib.zstdDecompressSync(Buffer.from(data), { maxOutputLength: MAX_BLOB });
      text = out.toString('utf8');
    } else if (dataType === 'json' || !dataType) {
      text = Buffer.from(data).toString('utf8');
    } else {
      return null;
    }
  } catch {
    return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function create(env = process.env) {
  function dbFiles() {
    const out = [];
    if (env.ZED_THREADS_DB) out.push(env.ZED_THREADS_DB);
    out.push(path.join(HOME, 'Library', 'Application Support', 'Zed', 'threads', 'threads.db'));
    out.push(path.join(xdgDataHome(env), 'zed', 'threads', 'threads.db'));
    return [...new Set(out)].filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  }

  return {
    ...meta,
    detect: () => dbFiles().length > 0,
    watchPaths: () => [...new Set(dbFiles().map((p) => path.dirname(p)))].filter(isDir),
    scan() {
      const rows = [];

      for (const dbPath of dbFiles()) {
        const db = openSqliteReadOnly(dbPath);
        if (!db) continue;
        try {
          const cols = new Set(db.prepare(`PRAGMA table_info(threads)`).all().map((r) => r.name));
          if (!cols.has('data') || !cols.has('data_type')) continue;

          const has = (c) => cols.has(c);
          const select = ['id', 'data', 'data_type', has('updated_at') ? 'updated_at' : null, has('created_at') ? 'created_at' : null]
            .filter(Boolean)
            .map((c) => `"${c}"`)
            .join(', ');

          for (const r of db.prepare(`SELECT ${select} FROM threads`).all()) {
            const t = decode(r.data, r.data_type);
            if (!t || typeof t !== 'object') continue;

            let total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
            let have = false;

            if (t.cumulative_token_usage && typeof t.cumulative_token_usage === 'object') {
              total = buckets(t.cumulative_token_usage);
              have = true;
            }

            if (t.request_token_usage && typeof t.request_token_usage === 'object') {
              const per = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
              const entries = Array.isArray(t.request_token_usage)
                ? t.request_token_usage
                : Object.values(t.request_token_usage);
              for (const e of entries) {
                const u = e && typeof e === 'object' ? (e.token_usage || e) : null;
                if (u && typeof u === 'object') add(per, buckets(u));
              }
              // 明细之和超过累计时以明细为准，避免低估
              const perSum = per.input + per.output + per.cacheRead + per.cacheWrite;
              const totalSum = total.input + total.output + total.cacheRead + total.cacheWrite;
              if (!have || perSum > totalSum) total = per;
            }

            if (total.input + total.output + total.cacheRead + total.cacheWrite === 0) continue;

            const ts = parseTs(t.updated_at ?? t.created_at ?? r.updated_at ?? r.created_at);
            if (!Number.isFinite(ts)) continue;

            const m = t.model && typeof t.model === 'object' ? t.model : {};
            rows.push(
              row(meta.id, ts, pickStr(m.model, m.name, m.id) || 'unknown', {
                ...total,
                dedup: `zed:${r.id}`,
              }),
            );
          }
        } catch {
          /* 库结构不符就跳过这个文件 */
        } finally {
          try {
            db.close();
          } catch {
            /* ignore */
          }
        }
      }

      return rows;
    },
  };
}
