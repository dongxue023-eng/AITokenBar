// Cline（CLI 3.x / 扩展 4.x，基于 @cline/core）
// 结构：$CLINE_DATA_DIR/sessions/<目录>/<id>.json（清单）+ <id>.messages.json（消息）。
//       子代理是 agent_*.messages.json。
// 消息：助手轮带 modelInfo{id, provider} 与 metrics{inputTokens, outputTokens,
//       cacheReadTokens, cacheWriteTokens}，ts 为 epoch 毫秒。
// 口径：四个计数相互独立，input 不含缓存。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJson, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'cline',
  label: 'Cline',
  vendor: 'Cline',
  subscription: false,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://docs.cline.bot',
};

export function create(env = process.env) {
  const base = path.join(env.CLINE_DATA_DIR || env.CLINE_DIR || path.join(HOME, '.cline'), 'data', 'sessions');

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
      const rows = [];
      const files = walk(base, (p) => p.endsWith('.messages.json'));
      for (const f of files) {
        const doc = readJson(f);
        const messages = Array.isArray(doc) ? doc : doc && Array.isArray(doc.messages) ? doc.messages : null;
        if (!messages) continue;

        messages.forEach((m, i) => {
          if (!m || typeof m !== 'object') return;
          const mt = m.metrics;
          if (!mt || typeof mt !== 'object') return;
          const input = toInt(mt.inputTokens);
          const output = toInt(mt.outputTokens);
          const cacheRead = toInt(mt.cacheReadTokens);
          const cacheWrite = toInt(mt.cacheWriteTokens);
          if (input + output + cacheRead + cacheWrite === 0) return;

          const ts = parseTs(m.ts ?? m.timestamp ?? m.time);
          if (!Number.isFinite(ts)) return;

          const model = pickStr(m.modelInfo && m.modelInfo.id, m.model, m.modelId);
          rows.push(
            row(meta.id, ts, model, {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning: 0,
              dedup: `cl:${path.basename(f)}:${i}`,
            }),
          );
        });
      }
      return rows;
    },
  };
}
