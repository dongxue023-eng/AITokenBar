// DSH / DeepSeek Harness
// 结构：$DSH_HOME/sessions/**/session.vN.jsonl.zstd（多帧 zstd）
// 有效行：type === "assistant/message"，取 data.usage 汇总。
// 注意：data.stream[].chunk.usage 是流式分片，不可累加。
// 去重键：会话 id + seq。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readMultiFrameZstd, isDir, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'dsh',
  label: 'DSH',
  vendor: 'DeepSeek',
  subscription: false, // 走 DeepSeek API，按量计费
  inputIncludesCache: false,
  verified: true,
  docs: 'https://api-docs.deepseek.com',
};

export function create(env = process.env) {
  const base = path.join(env.DSH_HOME || path.join(HOME, '.dsh'), 'sessions');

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
      const files = walk(base, (p) => p.endsWith('.jsonl.zstd') || p.endsWith('.jsonl.zst'));
      const rows = [];
      for (const f of files) {
        const text = readMultiFrameZstd(f);
        const sessionId = path.basename(path.dirname(f));
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          let d;
          try {
            d = JSON.parse(line);
          } catch {
            continue;
          }
          if (d.type !== 'assistant/message') continue;
          const u = d.data && d.data.usage;
          if (!u) continue;
          const ts = toInt(d.time);
          if (!ts) continue;
          const model =
            (d.data.message && d.data.message.source && d.data.message.source.model) || 'unknown';
          rows.push(
            row(meta.id, ts, model, {
              input: toInt(u.inputTokens),
              output: toInt(u.outputTokens),
              cacheRead: toInt(u.cacheReadTokens),
              cacheWrite: toInt(u.cacheWriteTokens),
              reasoning: 0,
              dedup: `dsh:${sessionId}:${d.seq}`,
            }),
          );
        }
      }
      return rows;
    },
  };
}
