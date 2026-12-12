// Antigravity（Google）
// 结构：~/.gemini/antigravity*/brain/<uuid>/.system_generated/logs/transcript.jsonl
// 有效行：source === "MODEL" 且带 token 字段。
// 口径：input 不含 cache_read，两者分开上报（实测 cache_read 可达 input 的 10 倍）。
// 去重键：文件路径 + step_index。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, readJsonLines, readJsonLinesIncremental, parseTs, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'antigravity',
  label: 'Antigravity',
  vendor: 'Google',
  subscription: true,
  inputIncludesCache: false,
  verified: true,
  docs: 'https://antigravity.google',
};

export function create(env = process.env) {
  const geminiRoot = env.GEMINI_DIR || path.join(HOME, '.gemini');

  function roots() {
    return ['antigravity', 'antigravity-ide', 'antigravity-cli', 'antigravity-insiders']
      .map((n) => path.join(geminiRoot, n, 'brain'))
      .filter((p) => {
        try {
          return fs.statSync(p).isDirectory();
        } catch {
          return false;
        }
      });
  }

  function rowsFrom(f, docs) {
    const rows = [];
    for (const d of docs) {
      if (d.source !== 'MODEL') continue;
      if (d.input_tokens === undefined && d.output_tokens === undefined) continue;
      const ts = parseTs(d.created_at);
      if (!Number.isFinite(ts)) continue;
      rows.push(
        row(meta.id, ts, d.model, {
          input: toInt(d.input_tokens),
          output: toInt(d.output_tokens),
          cacheRead: toInt(d.cache_read_tokens),
          cacheWrite: 0,
          reasoning: 0,
          dedup: `ag:${f}:${d.step_index ?? d.created_at}`,
        }),
      );
    }
    return rows;
  }

  function underRoots(f) {
    return roots().some((r) => f === r || f.startsWith(r + path.sep));
  }

  /** scanFiles 的每文件读取偏移，实例内存活期间保持。 */
  const offsets = new Map();

  return {
    ...meta,
    detect() {
      return roots().length > 0;
    },
    watchPaths() {
      return roots();
    },
    scan() {
      const files = roots().flatMap((r) => walk(r, (p) => path.basename(p) === 'transcript.jsonl'));
      const rows = [];
      for (const f of files) {
        rows.push(...rowsFrom(f, readJsonLines(f)));
      }
      return rows;
    },
    /** 只读指定文件的新增行，供事件驱动模式使用；不在根目录内或不是 transcript.jsonl 的路径忽略。 */
    scanFiles(paths) {
      const rows = [];
      for (const f of paths) {
        if (typeof f !== 'string') continue;
        if (path.basename(f) !== 'transcript.jsonl' || !underRoots(f)) continue;
        let state = offsets.get(f);
        if (!state) {
          state = {};
          offsets.set(f, state);
        }
        rows.push(...rowsFrom(f, readJsonLinesIncremental(f, state)));
      }
      return rows;
    },
  };
}
