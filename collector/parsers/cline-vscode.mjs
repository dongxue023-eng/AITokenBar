// Cline 系 VS Code 扩展（旧版 Cline / Roo Code / Kilo Code）
// 结构：<VS Code User>/globalStorage/<扩展 id>/tasks/<taskId>/ui_messages.json
//       扩展 id：saoudrizwan.claude-dev、rooveterinaryinc.roo-cline、kilocode.kilo-code
// 用量：ui_messages.json 是事件流数组，type === "say" 且 say === "api_req_started" 的条目，
//       其 text 字段是一段 JSON 字符串，里面是本次请求的 token 计数与模型名。
// 口径：tokensIn 不含缓存读取，缓存单独给 cacheReads / cacheWrites。

import path from 'node:path';
import { vscodeUserDirs, listDirs, isDir, readJson, parseTs, toInt, pickNum, pickStr, row } from '../lib.mjs';

const EXTENSIONS = [
  { id: 'saoudrizwan.claude-dev', label: 'Cline' },
  { id: 'rooveterinaryinc.roo-cline', label: 'Roo Code' },
  { id: 'kilocode.kilo-code', label: 'Kilo Code' },
];

function makeMeta(ext) {
  return {
    id: ext.id === 'saoudrizwan.claude-dev' ? 'cline-vscode' : ext.id === 'rooveterinaryinc.roo-cline' ? 'roo-code' : 'kilo-code',
    label: ext.label,
    vendor: ext.label,
    subscription: false,
    inputIncludesCache: false,
    verified: false,
    docs: 'https://docs.cline.bot',
  };
}

export function create(env = process.env, ext = EXTENSIONS[0]) {
  const meta = makeMeta(ext);

  function taskDirs() {
    const out = [];
    for (const userDir of vscodeUserDirs(env)) {
      const tasksRoot = path.join(userDir, 'globalStorage', ext.id, 'tasks');
      for (const d of listDirs(tasksRoot)) out.push(d);
    }
    return out;
  }

  return {
    ...meta,
    detect: () => taskDirs().length > 0,
    watchPaths: () =>
      vscodeUserDirs(env)
        .map((userDir) => path.join(userDir, 'globalStorage', ext.id, 'tasks'))
        .filter(isDir),
    scan() {
      const rows = [];
      for (const dir of taskDirs()) {
        const doc = readJson(path.join(dir, 'ui_messages.json'));
        if (!Array.isArray(doc)) continue;
        const taskId = path.basename(dir);

        doc.forEach((e, i) => {
          if (!e || typeof e !== 'object') return;
          if (e.type !== 'say' || e.say !== 'api_req_started') return;
          let t;
          try {
            t = typeof e.text === 'string' ? JSON.parse(e.text) : e.text;
          } catch {
            return;
          }
          if (!t || typeof t !== 'object') return;

          const input = pickNum(t.tokensIn, t.inputTokens, t.input_tokens);
          const output = pickNum(t.tokensOut, t.outputTokens, t.output_tokens);
          const cacheRead = pickNum(t.cacheReads, t.cacheReadTokens, t.cache_read_input_tokens);
          const cacheWrite = pickNum(t.cacheWrites, t.cacheWriteTokens, t.cache_creation_input_tokens);
          if (input + output + cacheRead + cacheWrite === 0) return;

          const ts = parseTs(e.ts ?? e.timestamp ?? t.ts);
          if (!Number.isFinite(ts)) return;

          rows.push(
            row(meta.id, ts, pickStr(t.model, t.modelId, t.model_id), {
              input,
              output,
              cacheRead,
              cacheWrite,
              reasoning: 0,
              dedup: `${meta.id}:${taskId}:${i}`,
            }),
          );
        });
      }
      return rows;
    },
  };
}

export const ALL_EXTENSIONS = EXTENSIONS;
