// Amp（Sourcegraph）
// 结构：$AMP_DATA_DIR/threads/**/*.json（默认 ~/.local/share/amp/threads），一个线程一个 JSON。
// 优先读 usageLedger.events[]：每个事件是一次模型调用，
//   { id, timestamp, model, tokens: { input, output, total }, toMessageId, credits }
//   缓存 token 不在事件上，通过 toMessageId 关联到 messages[].usage.{cacheCreation,cacheRead}InputTokens。
// 回退：没有 ledger 的线程按 assistant 消息的 usage 块逐条计。
// 口径：input 与两类 cache 独立 → inputIncludesCache: false。
//       tokens.total 减去 input/output/两类 cache 后的正余量并入 output（total-only 记录因此按输出计价）。
// credits 是 Amp 自己的计费单位，不换算成美元 —— 成本一律按官方挂牌价自估。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, xdgDataHome, walk, readJson, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'amp',
  label: 'Amp',
  vendor: 'Sourcegraph',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://ampcode.com',
};

function usageOf(m) {
  const u = m && m.usage;
  if (!u || typeof u !== 'object') return null;
  return {
    input: pickNum(u.inputTokens, u.input_tokens, u.input),
    output: pickNum(u.outputTokens, u.output_tokens, u.output),
    cacheRead: pickNum(u.cacheReadInputTokens, u.cache_read_input_tokens, u.cacheRead),
    cacheWrite: pickNum(u.cacheCreationInputTokens, u.cache_creation_input_tokens, u.cacheCreation),
    total: pickNum(u.totalTokens, u.total_tokens, u.total),
  };
}

export function create(env = process.env) {
  function threadDirs() {
    const out = [];
    if (env.AMP_DATA_DIR) {
      for (const d of env.AMP_DATA_DIR.split(path.delimiter).map((s) => s.trim()).filter(Boolean)) {
        out.push(path.join(d, 'threads'));
      }
    }
    out.push(path.join(xdgDataHome(env), 'amp', 'threads'));
    out.push(path.join(HOME, 'Library', 'Application Support', 'amp', 'threads'));
    out.push(path.join(HOME, '.local', 'share', 'amp', 'threads'));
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
    detect: () => threadDirs().length > 0,
    watchPaths: () => threadDirs(),
    scan() {
      const rows = [];
      for (const dir of threadDirs()) {
        for (const f of walk(dir, (p) => p.endsWith('.json'))) {
          const t = readJson(f);
          if (!t || typeof t !== 'object') continue;
          const threadId = pickStr(t.id, path.basename(f, '.json'));
          const messages = Array.isArray(t.messages) ? t.messages : [];

          const byMessageId = new Map();
          for (const m of messages) {
            const id = pickStr(m && m.messageId, m && m.message_id, m && m.id);
            if (id) byMessageId.set(id, m);
          }

          const events = t.usageLedger && Array.isArray(t.usageLedger.events) ? t.usageLedger.events : [];

          if (events.length) {
            const seen = new Set();
            for (const ev of events) {
              if (!ev || typeof ev !== 'object') continue;
              const tk = ev.tokens && typeof ev.tokens === 'object' ? ev.tokens : {};
              const joined = usageOf(byMessageId.get(pickStr(ev.toMessageId, ev.to_message_id)));
              const input = pickNum(tk.input, tk.inputTokens, tk.input_tokens);
              const output = pickNum(tk.output, tk.outputTokens, tk.output_tokens);
              const cacheRead = joined ? joined.cacheRead : 0;
              const cacheWrite = joined ? joined.cacheWrite : 0;
              const total = pickNum(tk.total, tk.totalTokens, tk.total_tokens);

              let out = output;
              const remainder = total - input - output - cacheRead - cacheWrite;
              if (remainder > 0) out += remainder;
              if (input + out + cacheRead + cacheWrite === 0) continue;

              const ts = parseTs(ev.timestamp ?? (joined && joined.timestamp));
              if (!Number.isFinite(ts)) continue;

              const key = pickStr(ev.id, ev.toMessageId, ev.to_message_id, `${f}:${ev.timestamp}`);
              if (seen.has(key)) continue;
              seen.add(key);

              rows.push(
                row(meta.id, ts, pickStr(ev.model, joined && joined.model), {
                  input,
                  output: out,
                  cacheRead,
                  cacheWrite,
                  reasoning: 0,
                  dedup: `amp:${threadId}:${key}`,
                }),
              );
            }
            continue;
          }

          // 回退：无 ledger 的线程按 assistant 消息逐条计
          for (const m of messages) {
            if (!m || m.role !== 'assistant') continue;
            const u = usageOf(m);
            if (!u) continue;
            if (u.input + u.output + u.cacheRead + u.cacheWrite === 0) continue;
            const ts = parseTs(m.timestamp ?? m.created_at ?? m.createdAt ?? t.created_at ?? t.createdAt);
            if (!Number.isFinite(ts)) continue;
            rows.push(
              row(meta.id, ts, pickStr(m.model, u.model), {
                input: u.input,
                output: u.output,
                cacheRead: u.cacheRead,
                cacheWrite: u.cacheWrite,
                reasoning: 0,
                dedup: `amp:${threadId}:msg:${pickStr(m.messageId, m.message_id, m.id, `${f}:${m.timestamp}`)}`,
              }),
            );
          }
        }
      }
      return rows;
    },
  };
}
