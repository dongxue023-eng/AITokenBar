// Grok Build（xAI）
// 结构：$GROK_HOME/sessions/<会话>/<子目录>/updates.jsonl（默认 ~/.grok），同目录有 summary.json。
// 有效行：ACP 的 session/update 事件里 update.sessionUpdate === "turn_completed"，
//       带 update.usage = { inputTokens, outputTokens, totalTokens, cachedReadTokens,
//                          reasoningTokens, modelCalls, modelUsage }。
//       未完成的回合不会写 turn_completed，中途被杀的会话因此无法统计 —— 这是厂商行为，不是解析缺口。
// 口径：inputTokens 已含 cachedReadTokens（及可能存在的 cacheCreationTokens）→ inputIncludesCache。
//       reasoningTokens 已含在 outputTokens 内，不重复加。
// 旧版没有 turn_completed 的会话只能靠上下文曲线估算，不可靠 —— 这里直接放弃，不猜。
// 不读 logs/unified.jsonl：它没有逐请求模型 id，无法归属模型。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJson, readJsonLines, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'grok',
  label: 'Grok Build',
  vendor: 'xAI',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://x.ai',
};

export function create(env = process.env) {
  const root = env.GROK_HOME || path.join(HOME, '.grok');
  const sessionsDir = path.join(root, 'sessions');

  return {
    ...meta,
    detect() {
      try {
        return fs.statSync(sessionsDir).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () => (isDir(sessionsDir) ? [sessionsDir] : []),
    scan() {
      const rows = [];
      for (const f of walk(sessionsDir, (p) => path.basename(p) === 'updates.jsonl')) {
        const dir = path.dirname(f);
        const summary = readJson(path.join(dir, 'summary.json'));
        const sessionModel = summary && typeof summary === 'object' ? pickStr(summary.current_model_id, summary.model) : '';

        const seen = new Set();
        const lines = readJsonLines(f);
        for (let i = 0; i < lines.length; i++) {
          const params = lines[i] && lines[i].params;
          const upd = params && params.update;
          if (!upd || upd.sessionUpdate !== 'turn_completed') continue;
          const u = upd.usage;
          if (!u || typeof u !== 'object') continue;

          const ts = parseTs(
            upd.timestamp ?? (params._meta && params._meta.timestamp) ?? (summary && summary.updated_at),
          );
          if (!Number.isFinite(ts)) continue;

          const input = toInt(u.inputTokens);
          const output = toInt(u.outputTokens);
          const cacheRead = toInt(u.cachedReadTokens);
          const cacheWrite = toInt(u.cacheCreationTokens);
          const reasoning = toInt(u.reasoningTokens);
          if (input + output + cacheRead + cacheWrite === 0) continue;

          const promptId = pickStr(
            upd.prompt_id,
            upd.promptId,
            params._meta && params._meta.promptId,
            params._meta && params._meta.prompt_id,
          );
          const key = promptId || `line:${i}`;
          if (seen.has(key)) continue;
          seen.add(key);

          let model = sessionModel;
          if (!model && u.modelUsage && typeof u.modelUsage === 'object') {
            model = pickStr(...Object.keys(u.modelUsage));
          }

          rows.push(
            row(meta.id, ts, model || 'grok-build', {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning,
              dedup: `grok:${path.basename(dir)}:${key}`,
            }),
          );
        }
      }
      return rows;
    },
  };
}
