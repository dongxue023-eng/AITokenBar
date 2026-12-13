// Qoder（阿里）桌面端 / CLI
// 两个版本各写各的目录，账号与模型池都不同，必须分开扫描、不能互相去重：
//   国际版 ~/.qoder（QODER_CONFIG_DIR）  国内版 ~/.qoder-cn（QODERCN_CONFIG_DIR）
// 两个数据源：
//   A) <root>/projects/**/*.jsonl —— Claude Code 形状。一次 assistant 回复被写成多行共享 message.id，
//      只有最后一行带 message.usage；按 message.id 归并后再按 message.usage.request_id 记账。
//   B) <root>/logs/sessions/**/segments/*.jsonl —— 事件流，只有 type === "model.response.completed"
//      是逐请求记录，同样以 request_id 为键；--print --no-session-persistence 的请求只在这里有。
//      turn.finished 是汇总，忽略。
//
// 口径：
//   CLI 落真实 token（input 是整个 prompt，cache_read 是它的子集 → inputIncludesCache）。
//   桌面端只落 credits：message.usage 的 token 字段恒为 0，credits 也不进面板。
//   这里把 credits 结算成 token 再按官方价算美元：
//     1. context_usage_ratio × 该会话 runtime-config.contextWindow —— 计费口径的输入重发量；
//     2. 拿不到窗口时，用同模型实测的 tokens/credit 比例换算；
//     3. 两者都没有就跳过，不写 0、不猜。
//   真实模型名在 hook 事件的 hook_input.model 里（message.model 只写 "mmodel_latest"）。
//   派生 token 不含输出与缓存拆分，统一按未命中缓存的输入计价 → 金额是上界。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, isDir, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

/** 国际版与国内版各注册一个 parser，id 与目录都不同。 */
export const EDITIONS = ['intl', 'cn'];

const EDITION_META = {
  intl: { id: 'qoder', label: 'Qoder', envKey: 'QODER_CONFIG_DIR', dir: '.qoder' },
  cn: { id: 'qoder-cn', label: 'Qoder CN', envKey: 'QODERCN_CONFIG_DIR', dir: '.qoder-cn' },
};

function normModel(raw) {
  const m = pickStr(raw);
  return m && m.toLowerCase() !== 'auto' ? m : '';
}

function usageOf(d) {
  const u = d.usage || (d.response && d.response.usage) || (d.payload && d.payload.usage);
  return u && typeof u === 'object' ? u : null;
}

function entry(key, ts, model, u, sessionId) {
  const input = pickNum(u.input_tokens, u.inputTokens, u.prompt_tokens, u.promptTokens);
  const output = pickNum(u.output_tokens, u.outputTokens, u.completion_tokens, u.completionTokens);
  const cacheRead = pickNum(u.cache_read_input_tokens, u.cacheReadInputTokens, u.cached_tokens, u.cachedTokens);
  const cacheWrite = pickNum(u.cache_creation_input_tokens, u.cacheCreationInputTokens);
  const credits = Number(u.credits ?? u.original_credits);
  const ratio = Number(u.context_usage_ratio);
  return {
    key,
    ts,
    model,
    sessionId,
    input,
    output,
    cacheRead,
    cacheWrite,
    credits: Number.isFinite(credits) && credits > 0 ? credits : 0,
    ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 0,
  };
}

export function create(env = process.env, edition = 'intl') {
  const ed = EDITION_META[edition];
  const meta = {
    id: ed.id,
    label: ed.label,
    vendor: 'Alibaba',
    subscription: true,
    inputIncludesCache: true,
    // 派生 token 没有缓存拆分：照常按未命中缓存的输入计价，但不进缓存命中率的分母。
    cacheStats: false,
    verified: false,
    docs: 'https://docs.qoder.com/cli/sessions',
  };

  function roots() {
    // 环境变量只在目录名与版本对得上时才生效：Qoder CN 运行时会把 QODER_CONFIG_DIR
    // 也指向 ~/.qoder-cn，照单全收会让国际版重复计入国内版数据。
    const override = env[ed.envKey];
    const useOverride = override && path.basename(override) === ed.dir;
    const out = [useOverride ? override : path.join(HOME, ed.dir)];
    return out.filter((p) => {
      try {
        return fs.statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  }

  function segmentFiles(root) {
    const logs = path.join(root, 'logs', 'sessions');
    return walk(logs, (p) => p.endsWith('.jsonl') && p.includes(`${path.sep}segments${path.sep}`));
  }

  return {
    ...meta,
    detect: () => roots().length > 0,
    // 只监听真正会被 scan() 读的两棵子树：projects/ 与 logs/sessions/。
    // 整个 <root> 下还有 cache/、plugins/、logs/*.log 等高频写入，与用量无关。
    watchPaths: () =>
      roots()
        .flatMap((root) => [path.join(root, 'projects'), path.join(root, 'logs', 'sessions')])
        .filter(isDir),
    scan() {
      const rows = [];

      for (const root of roots()) {
        const transcripts = walk(path.join(root, 'projects'), (p) => p.endsWith('.jsonl')).map(
          (f) => ({ f, lines: readJsonLines(f) }),
        );

        // 会话 → 上下文窗口 / 真实模型名
        const sessionWindow = new Map();
        for (const { lines } of transcripts) {
          for (const d of lines) {
            if (d.type !== 'runtime-config') continue;
            const sid = pickStr(d.sessionId);
            const win = toInt(d.contextWindow);
            if (sid && win > 0) sessionWindow.set(sid, win);
          }
        }
        const sessionModel = new Map();
        const segments = segmentFiles(root);
        for (const f of segments) {
          for (const d of readJsonLines(f)) {
            if (d.type !== 'hook.started') continue;
            const hi = d.data && d.data.hook_input;
            const sid = pickStr(hi && hi.session_id);
            const model = normModel(hi && hi.model);
            if (sid && model) sessionModel.set(sid, model);
          }
        }

        const entries = [];

        // A) 会话转录
        for (const { lines } of transcripts) {
          const byMessage = new Map();
          let lastBusinessModel = '';
          for (const d of lines) {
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
            const score = toInt(u.input_tokens) + toInt(u.output_tokens);
            const hasCredit = Number(u.context_usage_ratio) > 0 || Number(u.credits ?? u.original_credits) > 0 ? 1 : 0;
            if (prev && (prev.__total > score || (prev.__total === score && prev.__hasCredit > hasCredit))) continue;
            const sid = pickStr(d.sessionId);
            const e = entry(pickStr(u.request_id, u.requestId, id), ts, '', u, sid);
            e.model = sessionModel.get(sid) || normModel(msg.model) || lastBusinessModel;
            e.__total = score;
            e.__hasCredit = hasCredit;
            byMessage.set(id, e);
          }
          entries.push(...byMessage.values());
        }

        // B) segment 事件流
        for (const f of segments) {
          for (const d of readJsonLines(f)) {
            if (d.type !== 'model.response.completed') continue;
            const u = usageOf(d);
            if (!u) continue;
            const ts = parseTs(d.timestamp ?? d.time ?? (d.payload && d.payload.timestamp));
            if (!Number.isFinite(ts)) continue;
            const key = pickStr(d.request_id, d.requestId, d.response && d.response.request_id);
            if (!key) continue;
            const e = entry(key, ts, '', u, '');
            e.model =
              normModel(d.model) ||
              normModel(d.response && d.response.model) ||
              normModel(d.payload && d.payload.model);
            entries.push(e);
          }
        }

        // 同模型实测 tokens/credit，用于窗口缺失时的换算
        const ratio = new Map();
        for (const e of entries) {
          const win = sessionWindow.get(e.sessionId) || 0;
          const derived = e.ratio > 0 && win > 0 ? Math.round(e.ratio * win) : 0;
          if (derived > 0 && e.credits > 0) {
            const acc = ratio.get(e.model) || { tokens: 0, credits: 0 };
            acc.tokens += derived;
            acc.credits += e.credits;
            ratio.set(e.model, acc);
          }
        }

        const seen = new Set();
        for (const e of entries) {
          if (!e.key || seen.has(e.key)) continue;
          const measured = e.input + e.output + e.cacheRead + e.cacheWrite;
          let tokens;
          if (measured > 0) {
            tokens = { input: e.input, output: e.output, cacheRead: e.cacheRead, cacheWrite: e.cacheWrite };
          } else {
            const win = sessionWindow.get(e.sessionId) || 0;
            const derived = e.ratio > 0 && win > 0 ? Math.round(e.ratio * win) : 0;
            const acc = ratio.get(e.model);
            const converted =
              derived > 0
                ? derived
                : acc && e.credits > 0
                  ? Math.round((e.credits * acc.tokens) / acc.credits)
                  : 0;
            if (converted <= 0) continue;
            tokens = { input: converted, output: 0, cacheRead: 0, cacheWrite: 0 };
          }
          seen.add(e.key);
          rows.push(
            row(meta.id, e.ts, e.model || 'unknown', {
              ...tokens,
              reasoning: 0,
              dedup: `qd:${edition}:${e.key}`,
            }),
          );
        }
      }

      return rows;
    },
  };
}
