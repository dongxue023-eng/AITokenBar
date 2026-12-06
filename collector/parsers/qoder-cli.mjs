// Qoder CLI（阿里）
// 两个版本各写各的目录，账号与模型池都不同，必须分开扫描、不能互相去重：
//   国际版 ~/.qoder（QODER_CONFIG_DIR）  国内版 ~/.qoder-cn（QODERCN_CONFIG_DIR）
// 两个数据源：
//   A) <root>/projects/**/*.jsonl —— Claude Code 形状。一次 assistant 回复被写成多行共享 message.id，
//      只有最后一行带 message.usage；按 message.id 归并后再按 message.usage.request_id 记账。
//   B) <root>/logs/sessions/**/segments/*.jsonl —— 事件流，只有 type === "model.response.completed"
//      是逐请求记录，同样以 request_id 为键；--print --no-session-persistence 的请求只在这里有。
//      turn.finished 是汇总，忽略。
// 口径：input_tokens 是整个 prompt，cache_read_input_tokens 是它的子集 → inputIncludesCache。
//       1.1.82+ 会把 message.model 写成 "auto"，真实模型在前一条 user 行的 businessModelKey。
// 注意：IDE 侧的 credits 无法换算 token，本解析器只覆盖 CLI。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'qoder-cli',
  label: 'Qoder CLI',
  vendor: 'Alibaba',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://docs.qoder.com/cli/sessions',
};

function normModel(raw) {
  const m = pickStr(raw);
  return m && m.toLowerCase() !== 'auto' ? m : '';
}

export function create(env = process.env) {
  function roots() {
    const out = [];
    if (env.QODER_CONFIG_DIR) out.push(env.QODER_CONFIG_DIR);
    if (env.QODERCN_CONFIG_DIR) out.push(env.QODERCN_CONFIG_DIR);
    out.push(path.join(HOME, '.qoder'));
    out.push(path.join(HOME, '.qoder-cn'));
    return out.filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  }

  function push(rows, seen, edition, key, ts, model, u) {
    if (!key || seen.has(key)) return;
    const input = pickNum(u.input_tokens, u.inputTokens, u.prompt_tokens, u.promptTokens);
    const output = pickNum(u.output_tokens, u.outputTokens, u.completion_tokens, u.completionTokens);
    const cacheRead = pickNum(u.cache_read_input_tokens, u.cacheReadInputTokens, u.cached_tokens, u.cachedTokens);
    const cacheWrite = pickNum(u.cache_creation_input_tokens, u.cacheCreationInputTokens);
    if (input + output + cacheRead + cacheWrite === 0) return;
    seen.add(key);
    rows.push(
      row(meta.id, ts, model || 'unknown', {
        input,
        output,
        cacheRead,
        cacheWrite,
        reasoning: 0,
        dedup: `qd:${edition}:${key}`,
      }),
    );
  }

  return {
    ...meta,
    detect: () => roots().length > 0,
    scan() {
      const rows = [];

      for (const root of roots()) {
        const edition = path.basename(root);
        const seen = new Set();

        // A) 会话转录
        const projects = path.join(root, 'projects');
        for (const f of walk(projects, (p) => p.endsWith('.jsonl'))) {
          const byMessage = new Map();
          let lastBusinessModel = '';
          for (const d of readJsonLines(f)) {
            if (d.type === 'user' && d.businessModelKey) {
              lastBusinessModel = pickStr(d.businessModelKey);
              continue;
            }
            if (d.type !== 'assistant') continue;
            const msg = d.message;
            if (!msg || typeof msg !== 'object') continue;
            const u = msg.usage;
            if (!u || typeof u !== 'object') continue;
            const id = pickStr(msg.id, d.uuid);
            if (!id) continue;
            const ts = parseTs(d.timestamp);
            if (!Number.isFinite(ts)) continue;
            const prev = byMessage.get(id);
            if (prev && prev.__total >= toInt(u.input_tokens) + toInt(u.output_tokens)) continue;
            byMessage.set(id, {
              __total: toInt(u.input_tokens) + toInt(u.output_tokens),
              ts,
              u,
              model: normModel(msg.model) || lastBusinessModel,
              key: pickStr(u.request_id, u.requestId, id),
            });
          }
          for (const m of byMessage.values()) push(rows, seen, edition, m.key, m.ts, m.model, m.u);
        }

        // B) segment 事件流
        const logs = path.join(root, 'logs', 'sessions');
        for (const f of walk(logs, (p) => p.endsWith('.jsonl') && p.includes(`${path.sep}segments${path.sep}`))) {
          for (const d of readJsonLines(f)) {
            if (d.type !== 'model.response.completed') continue;
            const u = d.usage || (d.response && d.response.usage) || (d.payload && d.payload.usage);
            if (!u || typeof u !== 'object') continue;
            const ts = parseTs(d.timestamp ?? d.time ?? (d.payload && d.payload.timestamp));
            if (!Number.isFinite(ts)) continue;
            const key = pickStr(d.request_id, d.requestId, d.response && d.response.request_id);
            if (!key) continue;
            const model = normModel(d.model) || normModel(d.response && d.response.model) || normModel(d.payload && d.payload.model);
            push(rows, seen, edition, key, ts, model, u);
          }
        }
      }

      return rows;
    },
  };
}
