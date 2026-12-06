// OpenCode
// 数据目录：$XDG_DATA_HOME/opencode（默认 ~/.local/share/opencode），也可能是
// ~/Library/Application Support/opencode。库文件 opencode.db 或 opencode-<channel>.db。
// 详见 opencode-family.mjs 的口径说明。

import { createFamily, opencodePaths } from './opencode-family.mjs';

export const meta = {
  id: 'opencode',
  label: 'OpenCode',
  vendor: 'OpenCode',
  subscription: false, // 客户端自带 cost 字段，按模型挂牌价自算
  inputIncludesCache: false,
  verified: false,
  docs: 'https://opencode.ai',
};

export function create(env = process.env) {
  return createFamily(meta, opencodePaths, env);
}
