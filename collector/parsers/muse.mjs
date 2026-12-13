// Muse Code（Meta）
// 结构：$XDG_DATA_HOME/muse/sessions/YYYY/MM/DD/<session-id>/session.jsonl
//       子代理在同目录 subagent/<id>/session.jsonl。以点开头的目录（如 .msp-view-v1）是派生视图，跳过。
// 记录：事件溯源 JSONL，一行一个信封：
//   {schema_version, id, stream:{kind,id}, sequence, recorded_at(微秒), payload_type, payload}
// 用量：payload_type === "runtime.session" 且 payload.kind === "run"、
//       payload.event.kind === "model_completed"，其中带 model 与 usage。
// 口径：input_tokens 已含缓存命中 —— 由 inputIncludesCache 标记，定价时扣除。
//       reasoning_tokens 按输出计价，累加进 output。
// 去重：部分版本同一步会写两条记录 —— 同一 run 内出现完全相同的 usage 签名时只计一次。
// 跳过：stream.kind !== "session" 的记录（父文件里镜像了子代理的 task 流）。

import fs from 'node:fs';
import path from 'node:path';
import { xdgDataHome, walk, isDir, readJsonLines, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'muse',
  label: 'Muse Code',
  vendor: 'Meta',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://muse.dev',
};

export function create(env = process.env) {
  const base = path.join(xdgDataHome(env), 'muse', 'sessions');

  function files() {
    return walk(base, (p) => path.basename(p) === 'session.jsonl').filter(
      (p) => !path.relative(base, p).split(path.sep).some((seg) => seg.startsWith('.')),
    );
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
    watchPaths: () => (isDir(base) ? [base] : []),
    scan() {
      const rows = [];

      for (const f of files()) {
        const rel = path.relative(base, f);
        const seen = new Set();

        for (const d of readJsonLines(f)) {
          if (!d || typeof d !== 'object') continue;
          if (d.payload_type !== 'runtime.session') continue;
          const stream = d.stream;
          if (!stream || stream.kind !== 'session') continue;
          const payload = d.payload;
          if (!payload || payload.kind !== 'run') continue;
          const ev = payload.event;
          if (!ev || ev.kind !== 'model_completed') continue;

          const u = ev.usage;
          if (!u || typeof u !== 'object') continue;

          const input = toInt(u.input_tokens ?? u.inputTokens);
          const output = toInt(u.output_tokens ?? u.outputTokens);
          const reasoning = toInt(u.reasoning_tokens ?? u.reasoningTokens);
          const cacheRead = toInt(u.cache_read_tokens ?? u.cacheReadTokens);
          const cacheWrite = toInt(u.cache_write_tokens ?? u.cacheWriteTokens);
          if (input + output + reasoning + cacheRead + cacheWrite === 0) continue;

          const ts = parseTs(d.recorded_at);
          if (!Number.isFinite(ts)) continue;

          const runId = pickStr(payload.run_id, payload.runId, ev.run_id, stream.id);
          const sig = `${runId}|${ev.model}|${input}|${output}|${reasoning}|${cacheRead}|${cacheWrite}`;
          if (seen.has(sig)) continue;
          seen.add(sig);

          rows.push(
            row(meta.id, ts, pickStr(ev.model, payload.model), {
              input,
              output: output + reasoning,
              cacheRead,
              cacheWrite,
              reasoning,
              dedup: `mu:${rel}:${d.sequence ?? sig}`,
            }),
          );
        }
      }

      return rows;
    },
  };
}
