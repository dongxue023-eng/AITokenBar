// Droid（Factory）
// 结构：$FACTORY_DIR/sessions/<项目目录>/<会话>.settings.json（默认 ~/.factory/sessions），
//       同名 <会话>.jsonl 是完整事件日志。
// 用量：只在 .settings.json 的 tokenUsage 里，是整会话累计 ——
//       { inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, thinkingTokens }
//       逐请求明细不存在，所以整段用量归到 providerLockTimestamp（缺失则用文件 mtime）所在那天。
// 模型：settings.model 优先；为空时扫同名 .jsonl 的前 500 行找 Model: 标记。
// 口径：input 与 cacheRead / cacheWrite 分列，total 不含 reasoning → inputIncludesCache: false。
// 去重键：会话 id —— 每次扫描整份覆盖，会话增长时数值随之上升。
// 不读 ~/.factory 根目录，那里是凭据。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, walk, isDir, readJson, readJsonLines, parseTs, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'droid',
  label: 'Droid',
  vendor: 'Factory',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://factory.ai',
};

/**
 * custom:Claude-Opus-4.5-Thinking-[Anthropic]-0 → Claude-Opus-4.5-Thinking-0
 * 只去掉厂商前缀与方括号注解。大小写和点号一律保留 —— 定价表按真实模型 id 匹配，
 * 把点换成连字符或转小写会让 gpt-5.6 这类 id 直接失配。
 */
function normModel(raw) {
  const s = pickStr(raw);
  if (!s) return '';
  return s
    .replace(/^custom:/i, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function modelFromTranscript(jsonlPath) {
  if (!fs.existsSync(jsonlPath)) return '';
  const lines = readJsonLines(jsonlPath);
  for (let i = 0; i < Math.min(lines.length, 500); i++) {
    const d = lines[i];
    if (!d || typeof d !== 'object') continue;
    const direct = pickStr(d.model, d.modelId, d.model_id);
    if (direct) return direct;
    const blob = typeof d.content === 'string' ? d.content : '';
    const m = blob.match(/Model:\s*([^\s,]+)/);
    if (m) return m[1];
  }
  return '';
}

export function create(env = process.env) {
  const sessionsDir = path.join(env.FACTORY_DIR || path.join(HOME, '.factory'), 'sessions');

  return {
    ...meta,
    detect() {
      try {
        return fs.statSync(sessionsDir).isDirectory();
      } catch {
        return false;
      }
    },
    watchPaths: () => (isDir(sessionsDir) ? [sessionsDir] : []),
    scan() {
      const rows = [];
      for (const f of walk(sessionsDir, (p) => p.endsWith('.settings.json'))) {
        const s = readJson(f);
        if (!s || typeof s !== 'object') continue;
        const u = s.tokenUsage;
        if (!u || typeof u !== 'object') continue;

        const input = pickNum(u.inputTokens, u.input_tokens);
        const output = pickNum(u.outputTokens, u.output_tokens);
        const cacheRead = pickNum(u.cacheReadTokens, u.cache_read_tokens);
        const cacheWrite = pickNum(u.cacheCreationTokens, u.cache_creation_tokens);
        const reasoning = pickNum(u.thinkingTokens, u.thinking_tokens);
        if (input + output + cacheRead + cacheWrite === 0) continue;

        let ts = parseTs(s.providerLockTimestamp);
        if (!Number.isFinite(ts)) {
          try {
            ts = fs.statSync(f).mtimeMs;
          } catch {
            continue;
          }
        }

        const sessionId = path.basename(f, '.settings.json');
        const model = normModel(s.model) || normModel(modelFromTranscript(f.replace(/\.settings\.json$/, '.jsonl')));

        rows.push(
          row(meta.id, ts, model || 'droid-unknown', {
            input,
            output,
            cacheRead,
            cacheWrite,
            reasoning,
            dedup: `droid:${sessionId}`,
          }),
        );
      }
      return rows;
    },
  };
}
