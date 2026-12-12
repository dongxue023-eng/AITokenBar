// WorkBuddy
// 结构：~/.workbuddy/projects/**/*.jsonl
// 有效行：带 providerData.usage。
// 口径：OpenAI 口径，inputTokens 已含 cached_tokens —— 由 inputIncludesCache 标记，
//       定价时扣除，避免重复计费。
// 去重键：messageId。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, isDir, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'workbuddy',
  label: 'WorkBuddy',
  vendor: 'Tencent',
  subscription: true,
  inputIncludesCache: true,
  verified: true,
  docs: 'https://www.workbuddy.cn',
};

export function create(env = process.env) {
  const base = path.join(env.WORKBUDDY_HOME || path.join(HOME, '.workbuddy'), 'projects');

  return {
    ...meta,
    detect() {
      try {
        return fs.statSync(base).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths() {
      return isDir(base) ? [base] : [];
    },
    scan() {
      const files = walk(base, (p) => p.endsWith('.jsonl'));
      const rows = [];
      for (const f of files) {
        for (const d of readJsonLines(f)) {
          const pd = d.providerData;
          if (!pd || typeof pd !== 'object') continue;
          const u = pd.usage;
          if (!u) continue;
          const ts = toInt(d.timestamp);
          if (!ts) continue;

          const inDet = Array.isArray(u.inputTokensDetails) ? u.inputTokensDetails[0] : null;
          const outDet = Array.isArray(u.outputTokensDetails) ? u.outputTokensDetails[0] : null;

          rows.push(
            row(meta.id, ts, pd.model, {
              input: toInt(u.inputTokens),
              output: toInt(u.outputTokens),
              cacheRead: inDet ? toInt(inDet.cached_tokens) : 0,
              cacheWrite: 0,
              reasoning: outDet ? toInt(outDet.reasoning_tokens) : 0,
              dedup: `wb:${pd.messageId || d.id || `${f}:${d.timestamp}`}`,
            }),
          );
        }
      }
      return rows;
    },
  };
}
