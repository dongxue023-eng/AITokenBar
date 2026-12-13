// GitHub Copilot CLI
// 结构：$COPILOT_HOME/session-state/<sessionId>/events.jsonl，每行 {type, timestamp, id, data, parentId}。
// 用量：session.shutdown 事件的 data.modelMetrics.<model>.usage ——
//       {inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens} + requests.count。
// 关键：这是「累计值」，resume 会再追加一个 shutdown，所以必须按模型做相邻快照差值；
//       累计回退时重设基线、不记账。未正常退出（崩溃）就没有这条记录 —— 缺失不等于 0。
// 口径：inputTokens 已含 cacheReadTokens；outputTokens 已含 reasoningTokens。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, listDirs, isDir, readJsonLines, parseTs, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'copilot-cli',
  label: 'Copilot CLI',
  vendor: 'GitHub',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://docs.github.com/copilot/concepts/agents/about-copilot-cli',
};

export function create(env = process.env) {
  const base = path.join(env.COPILOT_HOME || path.join(HOME, '.copilot'), 'session-state');

  function sessionDirs() {
    return listDirs(base);
  }

  return {
    ...meta,
    detect: () => sessionDirs().length > 0,
    watchPaths: () => (isDir(base) ? [base] : []),
    scan() {
      const rows = [];

      for (const dir of sessionDirs()) {
        const f = path.join(dir, 'events.jsonl');
        let lines;
        try {
          lines = readJsonLines(f);
        } catch {
          continue;
        }
        const sessionId = path.basename(dir);
        const prev = new Map(); // model -> 上一次累计快照
        let shutdownIndex = 0;

        for (const d of lines) {
          if (!d || typeof d !== 'object') continue;
          if (d.type !== 'session.shutdown') continue;
          const metrics = d.data && d.data.modelMetrics;
          if (!metrics || typeof metrics !== 'object') continue;

          const ts = parseTs(d.timestamp);
          const idx = shutdownIndex++;

          for (const [model, m] of Object.entries(metrics)) {
            const u = m && m.usage;
            if (!u || typeof u !== 'object') continue;

            const cur = {
              input: toInt(u.inputTokens),
              output: toInt(u.outputTokens),
              cacheRead: toInt(u.cacheReadTokens),
              cacheWrite: toInt(u.cacheWriteTokens),
              reasoning: toInt(u.reasoningTokens),
            };
            const last = prev.get(model);
            prev.set(model, cur);
            if (!last) continue; // 第一次快照是基线，不记账

            const regress = cur.input < last.input || cur.output < last.output;
            if (regress) continue;

            const delta = {
              input: cur.input - last.input,
              output: cur.output - last.output,
              cacheRead: Math.max(0, cur.cacheRead - last.cacheRead),
              cacheWrite: Math.max(0, cur.cacheWrite - last.cacheWrite),
              reasoning: Math.max(0, cur.reasoning - last.reasoning),
            };
            if (delta.input + delta.output + delta.cacheRead + delta.cacheWrite === 0) continue;
            if (!Number.isFinite(ts)) continue;

            rows.push(
              row(meta.id, ts, model, {
                ...delta,
                dedup: `cp:${sessionId}:${model}:${idx}`,
              }),
            );
          }
        }
      }

      return rows;
    },
  };
}
