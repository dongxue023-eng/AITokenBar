// MiniMax Code（mcode）
// 结构：$MINIMAX_DATA_DIR/v2/sessions/YYYY/MM/DD/<session 目录>/messages.jsonl
//       压缩后被移走的轮次在同目录 snapshots/*.jsonl。
// 记录：每行一条消息 {"message_id","turn_id","message":{role, content[], timestamp(ms)}}，
//       助手消息带 Anthropic 风格的 usage（input / output / cacheRead / cacheWrite）。
// 去重：按 message_id 跨 messages.jsonl 与 snapshots 合并去重。
// 注意：日志里的 cost 字段恒为 0，成本一律由 token 数自算。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'minimax-code',
  label: 'MiniMax Code',
  vendor: 'MiniMax',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://agent.minimax.io',
};

export function create(env = process.env) {
  const base = path.join(env.MINIMAX_DATA_DIR || path.join(HOME, '.minimax'), 'v2', 'sessions');

  function files() {
    return walk(base, (p) => {
      const b = path.basename(p);
      return b === 'messages.jsonl' || (b.endsWith('.jsonl') && path.basename(path.dirname(p)) === 'snapshots');
    });
  }

  return {
    ...meta,
    detect() {
      try {
        return fs.statSync(base).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () => (isDir(base) ? [base] : []),
    scan() {
      const seen = new Map(); // message_id -> row

      for (const f of files()) {
        for (const d of readJsonLines(f)) {
          const msg = d && d.message;
          if (!msg || typeof msg !== 'object') continue;
          if (msg.role && msg.role !== 'assistant') continue;
          const u = msg.usage || d.usage;
          if (!u || typeof u !== 'object') continue;

          const input = pickNum(u.input_tokens, u.inputTokens);
          const output = pickNum(u.output_tokens, u.outputTokens);
          const cacheRead = pickNum(u.cache_read_input_tokens, u.cacheReadInputTokens, u.cacheRead);
          const cacheWrite = pickNum(
            u.cache_creation_input_tokens,
            u.cacheCreationInputTokens,
            u.cacheWrite,
          );
          if (input + output + cacheRead + cacheWrite === 0) continue;

          const ts = parseTs(msg.timestamp ?? d.timestamp);
          if (!Number.isFinite(ts)) continue;

          const id = pickStr(d.message_id, d.messageId, msg.id) || `${f}:${ts}`;
          seen.set(
            id,
            row(meta.id, ts, pickStr(msg.model, d.model, msg.modelId), {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning: 0,
              dedup: `mc:${id}`,
            }),
          );
        }
      }

      return [...seen.values()];
    },
  };
}
