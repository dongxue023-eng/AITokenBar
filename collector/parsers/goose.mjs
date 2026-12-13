// Goose（Block）
// 结构：SQLite 单库，sessions 表一行一个会话（1.35.0 起 CLI 与 Desktop 共用）。
//   macOS / Linux：~/.local/share/goose/sessions/sessions.db
//   macOS 也可能落在 ~/Library/Application Support/{Block/,}goose/sessions/sessions.db
//   $GOOSE_PATH_ROOT/data/sessions/sessions.db 优先。
// 用量：sessions 表的整会话累计值 —— 厂商自己记的真值，不是重建。
//   优先 accumulated_input_tokens / accumulated_output_tokens / accumulated_total_tokens，
//   缺失时回退 input_tokens / output_tokens / total_tokens。schema 随迁移演进，先探 PRAGMA table_info。
// 口径：库内没有缓存读写列 → cache 恒为 0；total 减去 input+output 的正余量记为 reasoning。
// 粒度：只有会话级汇总，所以整段用量归到 created_at 所在那天，长会话的跨天分布是近似的。
// 去重键：会话 id —— 每次扫描整份覆盖，会话增长时数值随之上升。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, xdgDataHome, isDir, openSqliteReadOnly, parseTs, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'goose',
  label: 'Goose',
  vendor: 'Block',
  subscription: false,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://github.com/block/goose',
};

export function create(env = process.env) {
  function dbFiles() {
    const out = [];
    if (env.GOOSE_PATH_ROOT) out.push(path.join(env.GOOSE_PATH_ROOT, 'data', 'sessions', 'sessions.db'));
    if (env.GOOSE_DB) out.push(env.GOOSE_DB);
    out.push(path.join(xdgDataHome(env), 'goose', 'sessions', 'sessions.db'));
    out.push(path.join(HOME, 'Library', 'Application Support', 'Block', 'goose', 'sessions', 'sessions.db'));
    out.push(path.join(HOME, 'Library', 'Application Support', 'goose', 'sessions', 'sessions.db'));
    out.push(path.join(HOME, '.local', 'share', 'Block', 'goose', 'sessions', 'sessions.db'));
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
          const cols = new Set(db.prepare(`PRAGMA table_info(sessions)`).all().map((r) => r.name));
          if (!cols.has('id')) continue;

          const pick = (...names) => names.find((n) => cols.has(n));
          const cIn = pick('accumulated_input_tokens', 'input_tokens');
          const cOut = pick('accumulated_output_tokens', 'output_tokens');
          const cTotal = pick('accumulated_total_tokens', 'total_tokens');
          const cModel = pick('model_config_json');
          const cCreated = pick('created_at');
          const cProvider = pick('provider_name');
          if (!cIn && !cOut) continue;

          const select = ['id', cIn, cOut, cTotal, cModel, cCreated, cProvider]
            .filter(Boolean)
            .map((c) => `"${c}"`)
            .join(', ');

          for (const r of db.prepare(`SELECT ${select} FROM sessions`).all()) {
            const input = cIn ? Number(r[cIn]) || 0 : 0;
            const output = cOut ? Number(r[cOut]) || 0 : 0;
            const total = cTotal ? Number(r[cTotal]) || 0 : 0;
            if (input + output <= 0) continue;

            const ts = parseTs(cCreated ? r[cCreated] : null);
            if (!Number.isFinite(ts)) continue;

            let model = '';
            if (cModel && typeof r[cModel] === 'string') {
              try {
                const cfg = JSON.parse(r[cModel]);
                model = pickStr(cfg && cfg.model_name, cfg && cfg.model, cfg && cfg.name);
              } catch {
                /* 配置不是 JSON 就留空 */
              }
            }
            if (!model) model = cProvider ? pickStr(r[cProvider]) : '';

            rows.push(
              row(meta.id, ts, model || 'unknown', {
                input,
                output,
                cacheRead: 0,
                cacheWrite: 0,
                reasoning: Math.max(0, total - input - output),
                dedup: `goose:${path.basename(path.dirname(path.dirname(dbPath)))}:${r.id}`,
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
