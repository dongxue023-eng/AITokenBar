// OpenCode 家族（OpenCode / MiMo Code）共用的 SQLite 解析器。
// 注意：ZCode（智谱 GLM）虽然也是同源产品线，但它的库用独立的 model_usage 表，
//       字段名与口径都不同，见 parsers/zcode.mjs，不要放进来。
//
// 结构：opencode.db（或 opencode-<channel>.db），表 session / message / part。
//       v2 schema 另有 session_v2 / session_message。message.data 是 JSON blob。
// 用量：只读 message 这一层 —— part.data.tokens 与 session.tokens_* 是同一份数据的另外两个粒度，
//       多读一层就会翻倍。
// 口径：tokens.cache.read / write 是独立字段，不含在 input 里；reasoning 单独计，
//       按输出计价，所以 output 累加 reasoning。
// 子代理：session.parent_id 非空的会话，其 token 已计入父会话，跳过避免重复。
// 旧版：storage/ 下的 JSON 树（message/<id>.json）仍可能存在于跑过导入的机器上。

import fs from 'node:fs';
import path from 'node:path';
import {
  HOME,
  xdgDataHome,
  walk,
  isDir,
  readJson,
  openSqliteReadOnly,
  parseTs,
  toInt,
  pickNum,
  pickStr,
  row,
} from '../lib.mjs';

export function createFamily(meta, resolvePaths, env = process.env) {
  function dbFiles() {
    return resolvePaths(env).filter((p) => {
      try {
        return fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  }

  function storageDirs() {
    return resolvePaths(env)
      .map((p) => path.join(path.dirname(p), 'storage'))
      .filter((p) => {
        try {
          return fs.statSync(p).isDirectory();
        } catch {
          return false;
        }
      });
  }

  return {
    ...meta,
    detect: () => dbFiles().length > 0 || storageDirs().length > 0,
    watchPaths: () =>
      [
        ...new Set([
          ...dbFiles().map((p) => path.dirname(p)),
          ...storageDirs().map((d) => path.join(d, 'message')),
        ]),
      ].filter(isDir),
    scan() {
      const rows = [];

      for (const dbPath of dbFiles()) {
        const db = openSqliteReadOnly(dbPath);
        if (!db) continue;
        try {
          const tables = new Set(
            db
              .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
              .all()
              .map((r) => r.name),
          );

          const childSessions = new Set();
          for (const t of ['session', 'session_v2']) {
            if (!tables.has(t)) continue;
            try {
              for (const r of db.prepare(`SELECT id, parent_id FROM ${t}`).all()) {
                if (r.parent_id) childSessions.add(r.id);
              }
            } catch {
              /* 列缺失则忽略 */
            }
          }

          const msgTable = tables.has('message')
            ? 'message'
            : tables.has('session_message')
              ? 'session_message'
              : null;
          if (!msgTable) continue;

          for (const r of db.prepare(`SELECT id, session_id, data FROM ${msgTable}`).all()) {
            if (r.session_id && childSessions.has(r.session_id)) continue;
            let d;
            try {
              d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
            } catch {
              continue;
            }
            if (!d || typeof d !== 'object') continue;
            const tk = d.tokens;
            if (!tk || typeof tk !== 'object') continue;

            const cache = tk.cache && typeof tk.cache === 'object' ? tk.cache : {};
            const input = toInt(tk.input);
            const output = toInt(tk.output);
            const reasoning = toInt(tk.reasoning);
            const cacheRead = toInt(cache.read);
            const cacheWrite = toInt(cache.write);
            if (input + output + reasoning + cacheRead + cacheWrite === 0) continue;

            const ts = parseTs(
              (d.time && (d.time.completed || d.time.created)) || d.time_created || d.timeCreated,
            );
            if (!Number.isFinite(ts)) continue;

            const model = pickStr(d.modelID, d.model_id, d.model && d.model.id, d.model);
            rows.push(
              row(meta.id, ts, model, {
                input,
                output: output + reasoning,
                cacheRead,
                cacheWrite,
                reasoning,
                dedup: `${meta.id}:${path.basename(dbPath)}:${r.id}`,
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

      // 旧版 JSON 树
      for (const dir of storageDirs()) {
        const msgDir = path.join(dir, 'message');
        for (const f of walk(msgDir, (p) => p.endsWith('.json'))) {
          const d = readJson(f);
          if (!d || typeof d !== 'object') continue;
          const tk = d.tokens;
          if (!tk || typeof tk !== 'object') continue;
          const cache = tk.cache && typeof tk.cache === 'object' ? tk.cache : {};
          const input = toInt(tk.input);
          const output = toInt(tk.output);
          const reasoning = toInt(tk.reasoning);
          const cacheRead = toInt(cache.read);
          const cacheWrite = toInt(cache.write);
          if (input + output + reasoning + cacheRead + cacheWrite === 0) continue;
          const ts = parseTs((d.time && (d.time.completed || d.time.created)) || d.time_created);
          if (!Number.isFinite(ts)) continue;
          rows.push(
            row(meta.id, ts, pickStr(d.modelID, d.model && d.model.id, d.model), {
              input,
              output: output + reasoning,
              cacheRead,
              cacheWrite,
              reasoning,
              dedup: `${meta.id}:storage:${path.basename(f, '.json')}`,
            }),
          );
        }
      }

      return rows;
    },
  };
}

export function opencodePaths(env = process.env) {
  const out = [];
  const dataHome = xdgDataHome(env);
  const bases = [
    path.join(dataHome, 'opencode'),
    path.join(HOME, 'Library', 'Application Support', 'opencode'),
  ];
  if (env.OPENCODE_DB) out.push(env.OPENCODE_DB);
  for (const b of bases) {
    for (const f of walk(b, (p) => /^opencode.*\.db$/.test(path.basename(p)), [])) out.push(f);
    const direct = path.join(b, 'opencode.db');
    if (!out.includes(direct) && fs.existsSync(direct)) out.push(direct);
  }
  return [...new Set(out)];
}

export function zcodePaths(env = process.env) {
  // 已废弃：ZCode 用独立的 model_usage 表，不走 OpenCode 同族 schema。
  // 见 parsers/zcode.mjs。保留导出仅为避免外部引用断裂。
  const base = env.ZCODE_DATA_DIR || path.join(HOME, '.zcode', 'cli');
  const direct = path.join(base, 'db', 'db.sqlite');
  return fs.existsSync(direct) ? [direct] : [];
}

export { pickNum };
