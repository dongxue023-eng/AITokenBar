// ZCode（Z.ai / 智谱 GLM 的官方 CLI）
//
// 主数据源：$ZCODE_DATA_DIR/db/db.sqlite（默认 ~/.zcode/cli/db/db.sqlite）的 model_usage 表。
//   CREATE TABLE model_usage (
//     id TEXT PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT,
//     model_id TEXT NOT NULL,
//     input_tokens INTEGER NOT NULL DEFAULT 0,
//     output_tokens INTEGER NOT NULL DEFAULT 0,
//     reasoning_tokens INTEGER NOT NULL DEFAULT 0,
//     cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0,
//     cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
//     started_at INTEGER NOT NULL, completed_at INTEGER, ... );
//
// 口径（关键）：input_tokens 是「完整 prompt 大小」，**已包含**缓存读与缓存写
//   （OpenAI 风格，provider_total = input_tokens + output_tokens）。
//   必须减掉 cache_read + cache_creation 才是新鲜输入，否则成本虚高数倍。
//   已对照 provider_metadata_json 里嵌套的 Anthropic usage 确认（例如 input=100 = 36 新鲜 + 64 缓存）。
// reasoning_tokens 单独计、按输出计价，所以累加进 output。
// 时间：completed_at 优先，否则 started_at，epoch 毫秒。
// 成本：库里不存任何 cost（GLM 走 z.ai coding plan 订阅），一律按挂牌价自算。
// 去重：model_usage.id 是行主键，每次请求唯一，直接用。
// 子代理：每个 model_usage 行都是一次独立请求，父会话不会重复汇总子会话的用量，
//   所以不像 OpenCode 那样按 parent_id 跳过。
//
// 兜底数据源（仅当库里没有 model_usage 表时启用）：$ZCODE_DATA_DIR/rollout/model-io-*.jsonl
//   每行一次模型请求，response.usage 完整且未脱敏：
//   {type:"model_io", startedAt, model:{modelId,providerId,variant}, sessionId, turnId,
//    response:{usage:{inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens}}}
//   口径同样是 inputTokens 含缓存。注意 $ZCODE_DATA_DIR/log/*.jsonl 的 usage 一律 [Redacted]，
//   不可用；v2/sessions/*/*.json 只有字符数没有 token，也不可用。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, openSqliteReadOnly, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'zcode',
  label: 'ZCode',
  vendor: 'Z.ai',
  subscription: true,
  inputIncludesCache: false, // parser 内部已扣除缓存，交给定价层的是新鲜输入
  verified: false,
  docs: 'https://z.ai',
};

export function create(env = process.env) {
  const base = env.ZCODE_DATA_DIR || path.join(HOME, '.zcode', 'cli');
  const dbPath = path.join(base, 'db', 'db.sqlite');
  const rolloutDir = path.join(base, 'rollout');

  const hasDb = () => {
    try {
      return fs.statSync(dbPath).isFile();
    } catch {
      return false;
    }
  };

  function scanDb() {
    const db = openSqliteReadOnly(dbPath);
    if (!db) return null;
    try {
      const tables = new Set(
        db
          .prepare(`SELECT name FROM sqlite_master WHERE type='table'`)
          .all()
          .map((r) => r.name),
      );
      if (!tables.has('model_usage')) return null; // 交给兜底路径

      const rows = [];
      const stmt = db.prepare(
        `SELECT id, model_id, input_tokens, output_tokens, reasoning_tokens,
                cache_creation_input_tokens, cache_read_input_tokens,
                started_at, completed_at
           FROM model_usage`,
      );
      for (const r of stmt.all()) {
        const rawInput = toInt(r.input_tokens);
        const output = toInt(r.output_tokens);
        const reasoning = toInt(r.reasoning_tokens);
        const cacheRead = toInt(r.cache_read_input_tokens);
        const cacheWrite = toInt(r.cache_creation_input_tokens);
        if (rawInput + output + reasoning + cacheRead + cacheWrite === 0) continue;

        // input_tokens 含缓存读写，扣掉才是新鲜输入
        const input = Math.max(0, rawInput - cacheRead - cacheWrite);

        const ts = parseTs(r.completed_at ?? r.started_at);
        if (!Number.isFinite(ts)) continue;

        rows.push(
          row(meta.id, ts, pickStr(r.model_id), {
            input,
            output: output + reasoning,
            cacheRead,
            cacheWrite,
            reasoning,
            dedup: `zcode:${r.id}`,
          }),
        );
      }
      return rows;
    } catch {
      return null;
    } finally {
      try {
        db.close();
      } catch {
        /* ignore */
      }
    }
  }

  function scanRollout() {
    const rows = [];
    for (const f of walk(rolloutDir, (p) => p.endsWith('.jsonl'))) {
      const rel = path.relative(rolloutDir, f);
      readJsonLines(f).forEach((d, i) => {
        if (!d || d.type !== 'model_io') return;
        const u = d.response && d.response.usage;
        if (!u || typeof u !== 'object') return;

        const rawInput = toInt(u.inputTokens ?? u.input_tokens);
        const output = toInt(u.outputTokens ?? u.output_tokens);
        const cacheRead = toInt(u.cacheReadTokens ?? u.cache_read_tokens);
        const cacheWrite = toInt(u.cacheWriteTokens ?? u.cache_write_tokens);
        if (rawInput + output + cacheRead + cacheWrite === 0) return;

        const ts = parseTs(d.startedAt ?? d.started_at);
        if (!Number.isFinite(ts)) return;

        const model = pickStr(d.model && d.model.modelId, d.model && d.model.model_id, d.model);
        const id = pickStr(d.turnId, d.turn_id, d.sessionId) || `${rel}:${i}`;
        rows.push(
          row(meta.id, ts, model, {
            input: Math.max(0, rawInput - cacheRead - cacheWrite),
            output,
            cacheRead,
            cacheWrite,
            reasoning: 0,
            dedup: `zcode:rollout:${id}:${i}`,
          }),
        );
      });
    }
    return rows;
  }

  return {
    ...meta,
    detect() {
      if (hasDb()) return true;
      try {
        return fs.statSync(rolloutDir).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () =>
      [hasDb() ? path.dirname(dbPath) : null, isDir(rolloutDir) ? rolloutDir : null].filter(Boolean),
    scan() {
      if (hasDb()) {
        const fromDb = scanDb();
        if (fromDb) return fromDb;
      }
      return scanRollout();
    },
  };
}
