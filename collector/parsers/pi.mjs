// Pi Coding Agent / Oh My Pi (OMP)
// 结构：~/.pi/agent/sessions/<扁平化工作目录>/*.jsonl（可用 PI_CODING_AGENT_SESSION_DIR 覆盖）
//       ~/.omp/agent/sessions/<encoded-cwd>/*.jsonl
// 记录：type === "message"，message.role === "assistant"，
//       message.usage = {input, output, cacheRead, cacheWrite, totalTokens, cost:{...}}
//       模型在 message.model，时间在条目 timestamp（ISO）或 message.timestamp（毫秒）。
// 口径：cacheRead / cacheWrite 是独立字段，不含在 input 里。
// 去重：优先用 message.responseId，其次条目 id。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, parseTs, toInt, pickStr, row } from '../lib.mjs';

function makeMeta(id, label, docs) {
  return {
    id,
    label,
    vendor: label,
    subscription: false,
    inputIncludesCache: false,
    verified: false,
    docs,
  };
}

export const meta = makeMeta('pi', 'Pi', 'https://pi.dev');

export function create(env = process.env, variant = 'pi') {
  const m =
    variant === 'omp'
      ? makeMeta('omp', 'Oh My Pi', 'https://github.com/oh-my-pi')
      : meta;

  const base =
    variant === 'omp'
      ? env.OMP_SESSION_DIR || path.join(HOME, '.omp', 'agent', 'sessions')
      : env.PI_CODING_AGENT_SESSION_DIR || path.join(HOME, '.pi', 'agent', 'sessions');

  return {
    ...m,
    detect() {
      try {
        return fs.statSync(base).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () => (isDir(base) ? [base] : []),
    scan() {
      const rows = [];
      const files = walk(base, (p) => p.endsWith('.jsonl'));

      for (const f of files) {
        const rel = path.relative(base, f);
        for (const d of readJsonLines(f)) {
          if (!d || d.type !== 'message') continue;
          const msg = d.message;
          if (!msg || typeof msg !== 'object') continue;
          if (msg.role !== 'assistant') continue;
          const u = msg.usage;
          if (!u || typeof u !== 'object') continue;

          const input = toInt(u.input);
          const output = toInt(u.output);
          const cacheRead = toInt(u.cacheRead);
          const cacheWrite = toInt(u.cacheWrite);
          if (input + output + cacheRead + cacheWrite === 0) continue;

          const ts = parseTs(d.timestamp ?? msg.timestamp);
          if (!Number.isFinite(ts)) continue;

          const id = pickStr(msg.responseId, d.id) || `${rel}:${ts}`;
          rows.push(
            row(m.id, ts, pickStr(msg.model, d.modelId), {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning: 0,
              dedup: `${m.id}:${id}`,
            }),
          );
        }
      }

      return rows;
    },
  };
}
