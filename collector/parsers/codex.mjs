// Codex CLI（OpenAI）
// 结构：$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl（闲置 7 天后可能压缩为 .jsonl.zst），
//       归档副本在 archived_sessions/。同一文件可能两处都在，以 sessions/ 为准。
// 用量两种记录并存，不能双算：
//   1. type === "token_usage_record"：payload.response_id + payload.usage —— 优先使用，按 response_id 去重。
//   2. type === "event_msg" && payload.type === "token_count"：info.total_token_usage 是累计值，
//      会重复发出且 resume 后可能回退 —— 用「与上一次快照的差值」，回退时重设基线不记账。
// 口径：input_tokens 已含 cached_input_tokens；output_tokens 已含 reasoning_output_tokens。
// 跳过：fork 会话会在文件开头重放父会话的 token 行（时间戳早于本会话 session_meta）。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readLinesAuto, parseTs, toInt, pickNum, row } from '../lib.mjs';

export const meta = {
  id: 'codex',
  label: 'Codex',
  vendor: 'OpenAI',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://developers.openai.com/codex/cli',
};

export function create(env = process.env) {
  const home = env.CODEX_HOME || path.join(HOME, '.codex');

  function bases() {
    return [path.join(home, 'sessions'), path.join(home, 'archived_sessions')].filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  }

  return {
    ...meta,
    detect: () => bases().length > 0,
    watchPaths: () => bases(),
    scan() {
      const rows = [];
      const seenNames = new Set();

      for (const base of bases()) {
        const files = walk(base, (p) => /rollout-.*\.jsonl(\.zst)?$/.test(path.basename(p)));
        for (const f of files) {
          const name = path.basename(f).replace(/\.zst$/, '');
          if (seenNames.has(name)) continue; // sessions/ 优先于 archived_sessions/
          seenNames.add(name);

          const lines = readLinesAuto(f);
          let sessionTs = NaN;
          let model = 'unknown';
          const records = [];
          const cumulative = [];

          for (const d of lines) {
            if (!d || typeof d !== 'object') continue;
            const ts = parseTs(d.timestamp);

            if (d.type === 'session_meta') {
              if (!Number.isFinite(sessionTs)) sessionTs = ts;
              const m = d.payload && (d.payload.model || d.payload.model_provider);
              if (typeof m === 'string' && m && m !== 'openai') model = m;
              continue;
            }
            if (d.type === 'turn_context') {
              const m = d.payload && d.payload.model;
              if (typeof m === 'string' && m) model = m;
              continue;
            }
            if (d.type === 'token_usage_record') {
              const u = d.payload && d.payload.usage;
              const rid = d.payload && d.payload.response_id;
              if (!u || !rid) continue;
              if (Number.isFinite(sessionTs) && Number.isFinite(ts) && ts < sessionTs) continue;
              records.push({ ts, rid, u });
              continue;
            }
            if (d.type === 'event_msg' && d.payload && d.payload.type === 'token_count') {
              const info = d.payload.info;
              if (!info) continue;
              if (Number.isFinite(sessionTs) && Number.isFinite(ts) && ts < sessionTs) continue;
              const tot = info.total_token_usage;
              if (tot) cumulative.push({ ts, u: tot });
            }
          }

          if (records.length > 0) {
            const seenRid = new Set();
            for (const r of records) {
              if (seenRid.has(r.rid)) continue;
              seenRid.add(r.rid);
              if (!Number.isFinite(r.ts)) continue;
              rows.push(usageRow(r.ts, model, r.u, `cx:${name}:${r.rid}`));
            }
            continue;
          }

          // 回退路径：累计快照差值
          let prev = null;
          cumulative.forEach((snap, i) => {
            const u = snap.u;
            const cur = {
              input: pickNum(u.input_tokens),
              output: pickNum(u.output_tokens),
              cacheRead: pickNum(u.cached_input_tokens, u.cache_read_input_tokens),
              cacheWrite: pickNum(u.cache_write_input_tokens),
              reasoning: pickNum(u.reasoning_output_tokens),
            };
            if (prev) {
              const regress = cur.input < prev.input || cur.output < prev.output;
              if (!regress) {
                const delta = {
                  input: cur.input - prev.input,
                  output: cur.output - prev.output,
                  cacheRead: Math.max(0, cur.cacheRead - prev.cacheRead),
                  cacheWrite: Math.max(0, cur.cacheWrite - prev.cacheWrite),
                  reasoning: Math.max(0, cur.reasoning - prev.reasoning),
                };
                if (delta.input + delta.output + delta.cacheRead > 0 && Number.isFinite(snap.ts)) {
                  rows.push(row(meta.id, snap.ts, model, { ...delta, dedup: `cx:${name}:cum:${i}` }));
                }
              }
            }
            prev = cur;
          });
        }
      }

      return rows;
    },
  };
}

function usageRow(ts, model, u, dedup) {
  return row(meta.id, ts, model, {
    input: pickNum(u.input_tokens),
    output: pickNum(u.output_tokens),
    cacheRead: pickNum(u.cached_input_tokens, u.cache_read_input_tokens),
    cacheWrite: pickNum(u.cache_write_input_tokens),
    reasoning: pickNum(u.reasoning_output_tokens),
    dedup,
  });
}
