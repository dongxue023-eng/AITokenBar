// Kimi Code CLI / Kimi CLI（Moonshot）
// 两种布局：
//   Kimi CLI：      ~/.kimi/sessions/<workdir-hash>/<session-uuid>/wire.jsonl
//                   记录带 message.type === "StatusUpdate" 与 snake_case 的 token_usage。
//   Kimi Code CLI： ~/.kimi-code/sessions/<wd>/<sid>/agents/<agent>/wire.jsonl
//                   记录带 type === "usage.record" 与 camelCase 字段、epoch 毫秒时间。
// 字段映射（两种命名都认）：
//   总输入（不含缓存）← input_other / inputOther
//   总输出           ← output
//   缓存读           ← input_cache_read / inputCacheRead
//   缓存写           ← input_cache_creation / inputCacheCreation
// 模型：记录自带 → 同目录 config.json → 回退 kimi-for-coding。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJsonLines, readJson, parseTs, toInt, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'kimi',
  label: 'Kimi Code',
  vendor: 'Moonshot',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://www.kimi.com/code',
};

export function create(env = process.env) {
  const homes = [
    env.KIMI_SHARE_DIR || path.join(HOME, '.kimi'),
    env.KIMI_CODE_HOME || path.join(HOME, '.kimi-code'),
  ].filter((p) => {
    try {
      return fs.statSync(path.join(p, 'sessions')).isDirectory();
    } catch {
      return false;
    }
  });

  return {
    ...meta,
    detect: () => homes.length > 0,
    watchPaths: () => homes.map((h) => path.join(h, 'sessions')).filter(isDir),
    scan() {
      const rows = [];

      for (const home of homes) {
        const sessionsRoot = path.join(home, 'sessions');
        const files = walk(sessionsRoot, (p) => path.basename(p) === 'wire.jsonl');
        const configModel = (() => {
          const cfg = readJson(path.join(home, 'config.json'));
          if (!cfg) return '';
          return pickStr(cfg.model, cfg.defaultModel, cfg.modelId);
        })();

        for (const f of files) {
          const rel = path.relative(sessionsRoot, f);
          readJsonLines(f).forEach((d, i) => {
            if (!d || typeof d !== 'object') return;

            const isStatus = d.message && d.message.type === 'StatusUpdate';
            const isUsageRecord = d.type === 'usage.record';
            if (!isStatus && !isUsageRecord) return;

            const u = isStatus
              ? (d.message.token_usage || d.message.tokenUsage || d.message.usage)
              : (d.usage || d.token_usage || d);
            if (!u || typeof u !== 'object') return;

            const input = toInt(u.input_other ?? u.inputOther);
            const output = toInt(u.output);
            const cacheRead = toInt(u.input_cache_read ?? u.inputCacheRead);
            const cacheWrite = toInt(u.input_cache_creation ?? u.inputCacheCreation);
            if (input + output + cacheRead + cacheWrite === 0) return;

            const ts = parseTs(d.time ?? d.timestamp ?? d.ts ?? (d.message && d.message.time));
            if (!Number.isFinite(ts)) return;

            rows.push(
              row(meta.id, ts, pickStr(d.model, u.model, configModel) || 'kimi-for-coding', {
                input,
                output,
                cacheRead,
                cacheWrite,
                reasoning: 0,
                dedup: `km:${rel}:${i}`,
              }),
            );
          });
        }
      }

      return rows;
    },
  };
}
