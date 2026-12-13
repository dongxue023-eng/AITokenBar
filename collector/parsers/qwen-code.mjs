// Qwen Code（阿里）
// 两个数据源，都按「逐请求」记录：
//   A) ~/.qwen/usage/token-usage-YYYY-MM.jsonl —— 每请求一行（timestamp / sessionId / model / token 计数）
//   B) ~/.qwen/projects/<项目>/chats/*.jsonl —— assistant 行带 usageMetadata（Gemini 风格 camelCase）
// 两者记录的是同一批请求，同时读会翻倍，所以 A 存在时只读 A。
// 口径：promptTokenCount / inputTokens 已含缓存命中 → inputIncludesCache。
//       thoughts 是否已含在输出里取决于上游协议：OpenAI 兼容路径的 completion 已含 reasoning，
//       Gemini 原生路径的 candidatesTokenCount 不含。用声明的 totalTokenCount 判定，判定不了再看模型名。
// 缓存写入：Qwen 不暴露 cache creation，恒为 0。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'qwen-code',
  label: 'Qwen Code',
  vendor: 'Alibaba',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://github.com/QwenLM/qwen-code',
};

/** thoughts 是否独立于 candidates/completion 之外。 */
function thoughtsOutside({ total, input, output, thoughts, model }) {
  if (thoughts <= 0) return false;
  if (Number.isFinite(total) && total > 0) return total >= input + output + thoughts;
  return /^gemini/i.test(String(model || ''));
}

export function create(env = process.env) {
  const base = env.QWEN_HOME || path.join(HOME, '.qwen');

  const usageFiles = () => walk(path.join(base, 'usage'), (p) => p.endsWith('.jsonl'));
  const chatFiles = () => walk(path.join(base, 'projects'), (p) => p.endsWith('.jsonl') && p.includes(`${path.sep}chats${path.sep}`));

  function fromUsageLog(rows) {
    for (const f of usageFiles()) {
      for (const d of readJsonLines(f)) {
        const ts = parseTs(d.timestamp ?? d.time);
        if (!Number.isFinite(ts)) continue;
        const input = pickNum(d.inputTokens, d.input_tokens, d.promptTokens, d.promptTokenCount);
        const output = pickNum(d.outputTokens, d.output_tokens, d.completionTokens, d.candidatesTokenCount);
        const cacheRead = pickNum(d.cachedTokens, d.cached_tokens, d.cachedContentTokenCount);
        const thoughts = pickNum(d.thoughtsTokens, d.thoughts_tokens, d.thoughtsTokenCount);
        if (input + output + cacheRead === 0) continue;
        const model = pickStr(d.model, d.modelId);
        rows.push(
          row(meta.id, ts, model, {
            input,
            output: output + (thoughtsOutside({ total: NaN, input, output, thoughts, model }) ? thoughts : 0),
            cacheRead,
            cacheWrite: 0,
            reasoning: thoughts,
            dedup: `qw:${d.sessionId || ''}:${d.requestId || d.id || `${f}:${d.timestamp}`}`,
          }),
        );
      }
    }
  }

  function fromChats(rows) {
    for (const f of chatFiles()) {
      for (const d of readJsonLines(f)) {
        if (d.type !== 'assistant') continue;
        const u = d.usageMetadata || (d.message && d.message.usageMetadata);
        if (!u || typeof u !== 'object') continue;
        const ts = parseTs(d.timestamp);
        if (!Number.isFinite(ts)) continue;

        const input = toInt(u.promptTokenCount);
        const output = toInt(u.candidatesTokenCount);
        const cacheRead = toInt(u.cachedContentTokenCount);
        const thoughts = toInt(u.thoughtsTokenCount);
        const total = Number(u.totalTokenCount);
        if (input + output + cacheRead === 0) continue;

        const model = pickStr(d.model, d.message && d.message.model);
        rows.push(
          row(meta.id, ts, model, {
            input,
            output: output + (thoughtsOutside({ total, input, output, thoughts, model }) ? thoughts : 0),
            cacheRead,
            cacheWrite: 0,
            reasoning: thoughts,
            dedup: `qw:${d.sessionId || ''}:${d.id || d.messageId || `${f}:${d.timestamp}`}`,
          }),
        );
      }
    }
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
    watchPaths() {
      if (!isDir(base)) return [];
      const sub = [path.join(base, 'usage'), path.join(base, 'projects')].filter(isDir);
      return sub.length > 0 ? sub : [base];
    },
    scan() {
      const rows = [];
      const usage = usageFiles();
      if (usage.length) fromUsageLog(rows);
      else fromChats(rows);
      return rows;
    },
  };
}
