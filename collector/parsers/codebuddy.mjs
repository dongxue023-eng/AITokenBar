// CodeBuddy Code（腾讯）
// 结构：~/.codebuddy/projects/<项目>/<会话>.jsonl，子代理在 <会话>/subagents/*.jsonl
// 有效行：带 providerData.rawUsage（v2.163+ 实测字段名）。
// 口径：inputTokens 已含缓存读取 —— 第三方统计里 inputTokens = cacheReadTokens + cacheMissTokens，
//       所以标记 inputIncludesCache，定价时扣除，避免缓存按全价重复计费。
// 去重键：providerData.messageId。
// 注意：字段名按公开实测实现并做了别名兼容，本机未安装，verified: false。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'codebuddy',
  label: 'CodeBuddy',
  vendor: 'Tencent',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://www.codebuddy.cn/docs/cli/codebuddy-dir',
};

function firstDetail(v) {
  return Array.isArray(v) && v.length ? v[0] : null;
}

export function create(env = process.env) {
  function roots() {
    const out = [];
    if (env.CODEBUDDY_HOME) out.push(path.join(env.CODEBUDDY_HOME, 'projects'));
    out.push(path.join(HOME, '.codebuddy', 'projects'));
    return out.filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  }

  return {
    ...meta,
    detect: () => roots().length > 0,
    watchPaths: () => roots(),
    scan() {
      const rows = [];
      for (const f of roots().flatMap((r) => walk(r, (p) => p.endsWith('.jsonl')))) {
        for (const d of readJsonLines(f)) {
          const pd = d.providerData;
          if (!pd || typeof pd !== 'object') continue;
          const u = pd.rawUsage || pd.usage;
          if (!u || typeof u !== 'object') continue;

          const ts = parseTs(d.timestamp ?? pd.timestamp);
          if (!Number.isFinite(ts)) continue;

          const inDet = firstDetail(u.inputTokensDetails) || firstDetail(u.input_tokens_details);
          const outDet = firstDetail(u.outputTokensDetails) || firstDetail(u.output_tokens_details);

          const input = pickNum(u.inputTokens, u.input_tokens, u.promptTokens, u.prompt_tokens);
          const output = pickNum(u.outputTokens, u.output_tokens, u.completionTokens, u.completion_tokens);
          const cacheRead = pickNum(
            u.cacheReadTokens,
            u.cache_read_tokens,
            u.cacheReadInputTokens,
            u.cache_read_input_tokens,
            u.cachedTokens,
            u.cached_tokens,
            inDet && inDet.cached_tokens,
            inDet && inDet.cachedTokens,
          );
          const cacheWrite = pickNum(
            u.cacheWriteTokens,
            u.cache_write_tokens,
            u.cacheCreationTokens,
            u.cache_creation_input_tokens,
          );
          const reasoning = pickNum(
            u.thinkingTokens,
            u.thinking_tokens,
            u.reasoningTokens,
            u.reasoning_tokens,
            outDet && outDet.reasoning_tokens,
            outDet && outDet.reasoningTokens,
          );

          if (input + output + cacheRead + cacheWrite === 0) continue;

          rows.push(
            row(meta.id, ts, pickStr(pd.model, d.model), {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning,
              dedup: `cb:${pd.messageId || d.id || `${f}:${d.timestamp}`}`,
            }),
          );
        }
      }
      return rows;
    },
  };
}
