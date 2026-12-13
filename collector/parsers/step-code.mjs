// Step Code（阶跃星辰 stepfun-ai/Step-Code，MIT）
//
// 结构：~/.stepcode/agent/sessions/<扁平化工作目录>/<会话id>_<名字>.jsonl
//   可用 STEP_CODING_AGENT_SESSION_DIR（会话根）或 STEP_CODING_AGENT_DIR（其下取 sessions/）覆盖。
//   第一行必须是会话头，否则不是会话日志：
//     {"type":"session","version":3,"id":"uuid","timestamp":"ISO","cwd":"/path","parentSession"?:...}
//   之后每行是 {"type":...,"id":"8位hex","parentId":...,"timestamp":"ISO", ...}。
//   version 高于 3 说明格式变了，不猜，整份跳过。
//
// 计数规则（照官方 usage-totals.ts 的口径）：
//   · message 且 message.role === "assistant" 且 usage 非零 → 计一次模型调用。
//   · message.role === "toolResult" 上的 usage 是「工具内部嵌套 LLM 工作」的展示数据，
//     产品是从 assistant 轮次复制过来的，计了会翻倍 → 跳过。
//   · compaction 的 usage（生成摘要那次调用）→ 计一次。
//   · branch_summary 的 usage（生成分支摘要那次调用）→ 计一次。
//   · custom 记录一律不计：customType === "step-auto-clm-usage" 是产品自己的会话聚合，
//     其它未知 customType 同样忽略 —— 见到 usage 就计会重复计数。
//   · compaction 与 branch_summary 自身不带模型名，沿用它们之前最近一次请求的模型与厂商
//     （与产品自身统计的归属一致）；此前没有任何请求时记为 unknown。
//
// 字段：usage = {input, output, cacheRead, cacheWrite, totalTokens, cost:{...}}
//   SessionStats.tokens.input 不含缓存，缓存单独报 → inputIncludesCache: false。
//   日志里的 cost 是产品自算的，我们一律不用，按官方挂牌价重算。
// 时间：条目 timestamp（ISO），回退 message.timestamp（Unix ms）。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, parseTs, toInt, pickStr, row } from '../lib.mjs';

const CURRENT_VERSION = 3;

export const meta = {
  id: 'step-code',
  label: 'Step Code',
  vendor: 'StepFun',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://platform.stepfun.com/docs/zh/step-code',
};

function expandTilde(p) {
  if (typeof p !== 'string' || !p) return '';
  return p.startsWith('~/') ? path.join(HOME, p.slice(2)) : p;
}

export function stepCodeRoots(env = process.env) {
  const out = [];
  if (env.STEP_CODING_AGENT_SESSION_DIR) out.push(expandTilde(env.STEP_CODING_AGENT_SESSION_DIR));
  if (env.STEP_CODING_AGENT_DIR) {
    out.push(path.join(expandTilde(env.STEP_CODING_AGENT_DIR), 'sessions'));
  }
  out.push(path.join(HOME, '.stepcode', 'agent', 'sessions'));
  return [...new Set(out.filter(Boolean))];
}

/** 只有首行是合法会话头、且版本不超过 3 的文件才算会话日志。 */
function isSessionLog(file) {
  let first;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      first = buf.subarray(0, n).toString('utf8').split('\n')[0];
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
  if (!first || !first.trim()) return false;
  let h;
  try {
    h = JSON.parse(first);
  } catch {
    return false;
  }
  if (!h || h.type !== 'session') return false;
  const v = Number(h.version);
  if (!Number.isFinite(v) || v > CURRENT_VERSION) return false;
  return true;
}

export function create(env = process.env) {
  const roots = stepCodeRoots(env);

  function files() {
    const out = [];
    for (const root of roots) {
      for (const f of walk(root, (p) => p.endsWith('.jsonl'))) {
        if (isSessionLog(f)) out.push(f);
      }
    }
    return out;
  }

  return {
    ...meta,
    detect: () => files().length > 0,
    watchPaths: () => roots.filter(isDir),
    scan() {
      const rows = [];

      for (const f of files()) {
        const rel = path.relative(roots.find((r) => f.startsWith(r)) || roots[0], f);
        let lastModel = '';

        for (const d of readJsonLines(f)) {
          if (!d || typeof d !== 'object') continue;
          if (d.type === 'session') continue;

          // 沿用最近一次请求的模型，供 compaction / branch_summary 归属
          if (d.type === 'model_change') {
            const m = pickStr(d.modelId, d.model);
            if (m) lastModel = m;
            continue;
          }

          let u = null;
          let model = '';
          let ts = parseTs(d.timestamp);

          if (d.type === 'message') {
            const msg = d.message;
            if (!msg || typeof msg !== 'object') continue;
            // toolResult 上的 usage 是从 assistant 轮次复制来的展示数据，计了会翻倍
            if (msg.role !== 'assistant') continue;
            u = msg.usage;
            model = pickStr(msg.model, d.model);
            if (!Number.isFinite(ts)) ts = parseTs(msg.timestamp);
          } else if (d.type === 'compaction' || d.type === 'branch_summary') {
            u = d.usage;
            model = lastModel; // 自身不带模型名，沿用此前最近一次请求
          } else {
            // custom / session_info / thinking_level_change / label 等一律不计
            continue;
          }

          if (!u || typeof u !== 'object') continue;

          const input = toInt(u.input);
          const output = toInt(u.output);
          const cacheRead = toInt(u.cacheRead);
          const cacheWrite = toInt(u.cacheWrite);
          if (input + output + cacheRead + cacheWrite === 0) continue;
          if (!Number.isFinite(ts)) continue;

          if (model) lastModel = model;

          rows.push(
            row(meta.id, ts, model || 'unknown', {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning: 0,
              dedup: `step:${rel}:${pickStr(d.id) || ts}`,
            }),
          );
        }
      }

      return rows;
    },
  };
}
