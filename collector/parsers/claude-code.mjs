// Claude Code（Anthropic）
// 结构：$CLAUDE_CONFIG_DIR/projects/<扁平化路径>/*.jsonl，子代理在同级 subagents/**/agent-*.jsonl
// 有效行：type === "assistant"，用量在 message.usage（不是顶层 usage）。
// 口径：input_tokens 不含两类 cache 计数，四类需分别计价。
// 去重：一次 API 响应会被流式写成多行，共享 message.id —— 按 id 只计一次，取 token 总量最大的一行。
//       子代理文件可能重复主文件的 message.id，所以去重跨文件。
// 跳过：message.model === "" 表示本地合成消息。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, parseTs, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'claude-code',
  label: 'Claude Code',
  vendor: 'Anthropic',
  subscription: true,
  inputIncludesCache: false,
  verified: false, // 本机未安装，按公开实测格式实现
  docs: 'https://docs.claude.com/en/docs/claude-code',
};

export function create(env = process.env) {
  function roots() {
    const out = [];
    if (env.CLAUDE_CONFIG_DIR) out.push(path.join(env.CLAUDE_CONFIG_DIR, 'projects'));
    out.push(path.join(HOME, '.claude', 'projects'));
    out.push(path.join(HOME, '.config', 'claude', 'projects'));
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
      const files = roots().flatMap((r) => walk(r, (p) => p.endsWith('.jsonl')));
      const best = new Map(); // message.id -> row

      for (const f of files) {
        for (const d of readJsonLines(f)) {
          if (d.type !== 'assistant') continue;
          const msg = d.message;
          if (!msg || typeof msg !== 'object') continue;
          const u = msg.usage;
          if (!u || typeof u !== 'object') continue;
          if (msg.model === '') continue;

          const ts = parseTs(d.timestamp);
          if (!Number.isFinite(ts)) continue;

          const input = toInt(u.input_tokens);
          const output = toInt(u.output_tokens);
          const cacheRead = toInt(u.cache_read_input_tokens);
          const cacheWrite = toInt(u.cache_creation_input_tokens);
          const total = input + output + cacheRead + cacheWrite;
          if (total === 0) continue;

          const id = msg.id || d.requestId || d.uuid;
          if (!id) continue;

          const prev = best.get(id);
          if (prev && prev.__total >= total) continue;

          best.set(
            id,
            Object.assign(
              row(meta.id, ts, msg.model, {
                input,
                output,
                cacheRead,
                cacheWrite,
                reasoning: toInt(u.output_tokens_details && u.output_tokens_details.thinking_tokens),
                dedup: `cc:${id}`,
              }),
              { __total: total },
            ),
          );
        }
      }

      return [...best.values()].map(({ __total, ...r }) => r);
    },
  };
}
