// MiMo Code（小米 XiaomiMiMo/MiMo-Code）
//
// MiMo Code 是 OpenCode 的分叉，本地历史库 schema 与 OpenCode 同构：
//   ${MIMOCODE_HOME:-${XDG_DATA_HOME:-~/.local/share}/mimocode}/mimocode.db
//   表 session / message / part（或 v2 的 session_v2 / session_message）。
//   唯一差异：session 表没有 model 列，消息级模型在 message.data.modelID
//   —— 同族解析器本来就是从 message.data 取模型，所以直接复用。
//
// 路径覆盖（按优先级）：
//   MIMOCODE_DB                      直接指定库文件或路径
//   MIMOCODE_HOME/data/mimocode.db   官方文档：$MIMOCODE_HOME/data/ 存会话库
//   MIMOCODE_HOME/mimocode.db        社区实测：MIMOCODE_HOME 直接取代数据根
//   $XDG_DATA_HOME/mimocode/mimocode.db
//   ~/.local/share/mimocode/mimocode.db
//   ~/Library/Application Support/mimocode/mimocode.db（macOS）
//
// 口径与 OpenCode 一致：tokens.cache.read / write 是独立字段，不含在 input 里；
//   reasoning 单独计、按输出计价，所以 output 累加 reasoning。
// 库只读打开，绝不写入。
//
// 未过滤 MiMo 的后台任务会话（checkpoint-writer / AutoDream / AutoDistill）：
// 它们的 token 是真实消耗，统计进来是对的；若后续发现与父会话重复再加过滤。

import fs from 'node:fs';
import path from 'node:path';
import { HOME, xdgDataHome } from '../lib.mjs';
import { createFamily } from './opencode-family.mjs';

export const meta = {
  id: 'mimocode',
  label: 'MiMo Code',
  vendor: 'Xiaomi',
  subscription: true,
  inputIncludesCache: false,
  verified: false,
  docs: 'https://mimo.xiaomi.com/mimocode',
};

export function mimocodePaths(env = process.env) {
  const out = [];
  if (env.MIMOCODE_DB) out.push(env.MIMOCODE_DB);
  if (env.MIMOCODE_HOME) {
    out.push(path.join(env.MIMOCODE_HOME, 'data', 'mimocode.db'));
    out.push(path.join(env.MIMOCODE_HOME, 'mimocode.db'));
  }
  out.push(path.join(xdgDataHome(env), 'mimocode', 'mimocode.db'));
  out.push(path.join(HOME, '.local', 'share', 'mimocode', 'mimocode.db'));
  out.push(path.join(HOME, 'Library', 'Application Support', 'mimocode', 'mimocode.db'));

  const seen = new Set();
  return out.filter((p) => {
    if (seen.has(p)) return false;
    seen.add(p);
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

export function create(env = process.env) {
  return createFamily(meta, mimocodePaths, env);
}
