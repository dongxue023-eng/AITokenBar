// Gemini CLI（Google）
// 结构：$GEMINI_DIR/tmp/<项目标识>/chats/session-*.jsonl（v0.61+），
//       旧版是整份 .json（{sessionId, messages:[...]}）。子代理在 chats/<父会话 uuid>/<id>.jsonl。
// 记录：{"id","timestamp","type":"gemini","model","tokens":{input,output,cached,thoughts,tool,total}}
// 口径：tokens.input 已含 cached —— 由 inputIncludesCache 标记，定价时扣除。
//       thoughts 计入输出。同一 id 会写 2–5 次且 tokens 完全相同，必须按 id 去重。
// 跳过：{"$set":{...}} 补丁行（无 tokens）、type 为 user / info 的行。
// 注意：只扫 tmp/ 下的 chats/，不会碰到 Antigravity 的 ~/.gemini/antigravity*。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, listDirs, isDir, readJsonLines, readJson, parseTs, toInt, row } from '../lib.mjs';

export const meta = {
  id: 'gemini-cli',
  label: 'Gemini CLI',
  vendor: 'Google',
  subscription: true,
  inputIncludesCache: true,
  verified: false,
  docs: 'https://github.com/google-gemini/gemini-cli',
};

export function create(env = process.env) {
  const root = path.join(env.GEMINI_DIR || path.join(HOME, '.gemini'), 'tmp');

  function chatFiles() {
    const out = [];
    const jsonl = new Set();
    for (const proj of listDirs(root)) {
      const chats = path.join(proj, 'chats');
      for (const f of walk(chats, (p) => /session-.*\.jsonl$/.test(path.basename(p)))) {
        out.push(f);
        jsonl.add(f.replace(/\.jsonl$/, ''));
      }
    }
    // 旧版 .json：若同名 .jsonl 已存在则跳过，避免重复计数
    for (const proj of listDirs(root)) {
      const chats = path.join(proj, 'chats');
      for (const f of walk(chats, (p) => /session-.*\.json$/.test(path.basename(p)))) {
        if (!jsonl.has(f.replace(/\.json$/, ''))) out.push(f);
      }
    }
    return out;
  }

  return {
    ...meta,
    detect() {
      try {
        return fs.statSync(root).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () => (isDir(root) ? [root] : []),
    scan() {
      const rows = [];
      const seen = new Map(); // 消息 id -> row（后写覆盖，tokens 相同所以等价）

      for (const f of chatFiles()) {
        let records;
        if (f.endsWith('.jsonl')) {
          records = readJsonLines(f);
        } else {
          const doc = readJson(f);
          records = doc && Array.isArray(doc.messages) ? doc.messages : [];
        }

        for (const d of records) {
          if (!d || typeof d !== 'object') continue;
          if (d.$set || d.$rewindTo) continue;
          const t = d.tokens;
          if (!t || typeof t !== 'object') continue;

          const ts = parseTs(d.timestamp);
          if (!Number.isFinite(ts)) continue;

          const input = toInt(t.input);
          const cached = toInt(t.cached);
          const output = toInt(t.output) + toInt(t.thoughts);
          if (input + output + cached === 0) continue;

          const id = d.id || `${f}:${d.timestamp}`;
          seen.set(
            id,
            row(meta.id, ts, d.model, {
              input,
              output,
              cacheRead: cached,
              cacheWrite: 0,
              reasoning: toInt(t.thoughts),
              dedup: `gc:${id}`,
            }),
          );
        }
      }

      return [...seen.values()];
    },
  };
}
