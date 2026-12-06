// 解析器注册表。
// 每个 parser 是一个工厂：create(env) → {id, label, vendor, subscription,
// inputIncludesCache, verified, docs, detect(), scan()}。
// detect() 为 false 的来源不会出现在任何输出里 —— 本机没装的 Agent 自动隐藏。
//
// 新增一个 Agent 只需要：写一个 parsers/<id>.mjs，在下面登记一行。

import { create as antigravity } from './antigravity.mjs';
import { create as dsh } from './dsh.mjs';
import { create as workbuddy } from './workbuddy.mjs';
import { create as claudeCode } from './claude-code.mjs';
import { create as codex } from './codex.mjs';
import { create as geminiCli } from './gemini-cli.mjs';
import { create as opencode } from './opencode.mjs';
import { create as zcode } from './zcode.mjs';
import { create as mimocode } from './mimocode.mjs';
import { create as stepCode } from './step-code.mjs';
import { create as cline } from './cline.mjs';
import { create as clineVscode, ALL_EXTENSIONS } from './cline-vscode.mjs';
import { create as kimi } from './kimi.mjs';
import { create as copilotCli } from './copilot-cli.mjs';
import { create as muse } from './muse.mjs';
import { create as minimaxCode } from './minimax-code.mjs';
import { create as pi } from './pi.mjs';
import { create as codebuddy } from './codebuddy.mjs';
import { create as qwenCode } from './qwen-code.mjs';
import { create as amp } from './amp.mjs';
import { create as grok } from './grok.mjs';
import { create as qoderCli } from './qoder-cli.mjs';
import { create as goose } from './goose.mjs';
import { create as zed } from './zed.mjs';
import { create as droid } from './droid.mjs';

const FACTORIES = [
  antigravity,
  dsh,
  workbuddy,
  codebuddy,
  claudeCode,
  codex,
  geminiCli,
  opencode,
  zcode,
  cline,
  ...ALL_EXTENSIONS.map((ext) => (env) => clineVscode(env, ext)),
  kimi,
  copilotCli,
  muse,
  minimaxCode,
  mimocode,
  stepCode,
  qwenCode,
  amp,
  grok,
  qoderCli,
  goose,
  zed,
  droid,
  (env) => pi(env, 'pi'),
  (env) => pi(env, 'omp'),
];

/** 明确不支持的 Agent 与原因（写进 README / summary.json，供开源用户参考）。 */
export const UNSUPPORTED = [
  { id: 'trae', label: 'Trae', reason: '用量库是 SQLCipher 加密，需逆向密钥，不做' },
  { id: 'cursor', label: 'Cursor', reason: '本地库无逐请求完整 token 明细，第三方估算与官方仪表盘可差两个数量级' },
  { id: 'windsurf', label: 'Windsurf', reason: '无公开 schema，只能启发式解析，不可靠' },
  { id: 'aider', label: 'Aider', reason: '只写 Markdown 聊天记录，不含 token 字段' },
  { id: 'kiro', label: 'Kiro / Amazon Q', reason: '用量在 AWS 服务端计量，本地只有上下文百分比可估算，不做估算' },
  { id: 'qoder-ide', label: 'Qoder IDE', reason: '只记 credits，无法换算 token（Qoder CLI 已支持）' },
  { id: 'copilot-ide', label: 'Copilot IDE', reason: '只有配额计数，本地无逐请求 token（Copilot CLI 已支持）' },
  { id: 'iflow', label: 'iFlow CLI', reason: '会话在 ~/.iflow/projects，但用量字段名未获实测确认，暂不猜' },
  {
    id: 'codegeex',
    label: 'CodeGeeX（智谱 IDE 插件）',
    reason: '仅在开启 CODEGEEX_DEV_MODE 调试时写 ~/.codegeex/logs/，日志无 token 字段；用量只在智谱控制台',
  },
];

export function createParsers(env = process.env) {
  return FACTORIES.map((f) => f(env));
}

/** 供汇总器使用：id → 元信息（不触发扫描）。 */
export function parserMeta(env = process.env) {
  const map = new Map();
  for (const p of createParsers(env)) {
    map.set(p.id, {
      id: p.id,
      label: p.label,
      vendor: p.vendor,
      subscription: p.subscription,
      inputIncludesCache: p.inputIncludesCache,
      verified: p.verified,
      docs: p.docs,
    });
  }
  return map;
}
