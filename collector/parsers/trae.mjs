// Trae（字节跳动）桌面端
// 用量在 <AppSupport>/Trae CN/ModularData/ai-agent/database.db —— SQLCipher 4 加密的 SQLite，
// 逐轮真值在 chat_turn.context.token_usage：prompt_tokens（含 cache_read）、completion_tokens、
// reasoning_tokens、cache_creation_input_tokens，模型名在 persist_user_message_context.model_info。
//
// 解密参数来自社区逆向（Oh-My-Trae/trae-db-decrypt）：固定 raw key；page 4096、reserve 80
// （IV 16 字节 + HMAC-SHA512 64 字节）；mac_key = PBKDF2-HMAC-SHA512(raw_key, salt ^ 0x3a, 2 轮)。
// 逐页 HMAC 校验通过才解密；App 升级后密钥可能失效 —— 校验不过就整份跳过，不猜、不降级估算。
//
// 隐私边界：只取 token 数字、时间戳、模型名。不读消息正文表，不读 encrypted_model_params。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { HOME, parseTs, pickNum, pickStr, row } from '../lib.mjs';

export const meta = {
  id: 'trae',
  label: 'Trae',
  vendor: 'ByteDance',
  subscription: true,
  inputIncludesCache: true,
  verified: true,
  docs: 'https://www.trae.cn',
};

const PAGE = 4096;
const RESERVE = 80;
const IV_OFF = PAGE - RESERVE;
const HMAC_OFF = PAGE - 64;
const FRAME_HEADER = 24;
const WAL_HEADER = 32;
const RAW_KEY = Buffer.from(
  '3605f6691095a993f03d5009c918352ef5be31ae31e8f000212b81ff058da773',
  'hex',
);

function macKeyFor(salt) {
  return crypto.pbkdf2Sync(RAW_KEY, Buffer.from(salt.map((b) => b ^ 0x3a)), 2, 32, 'sha512');
}

/** 解一页。校验不过返回 null。 */
function decryptPage(page, pageNo, macKey) {
  const start = pageNo === 1 ? 16 : 0; // 第 1 页前 16 字节是明文 salt
  const data = page.subarray(start, IV_OFF);
  const iv = page.subarray(IV_OFF, HMAC_OFF);
  const mac = page.subarray(HMAC_OFF, PAGE);
  const le = Buffer.alloc(4);
  le.writeUInt32LE(pageNo);
  const digest = crypto.createHmac('sha512', macKey).update(data).update(iv).update(le).digest();
  if (!digest.equals(mac)) return null;
  const dec = crypto.createDecipheriv('aes-256-cbc', RAW_KEY, iv);
  dec.setAutoPadding(false);
  return Buffer.concat([dec.update(data), dec.final()]);
}

function writePlain(out, pageNo, plain) {
  const at = (pageNo - 1) * PAGE;
  if (at < 0 || at + PAGE > out.length) return;
  if (pageNo === 1) Buffer.from('SQLite format 3\0', 'latin1').copy(out, 0);
  plain.copy(out, at + (pageNo === 1 ? 16 : 0));
}

function walCommit(wal) {
  if (wal.length < WAL_HEADER) return null;
  const magic = wal.readUInt32BE(0);
  if (magic !== 0x377f0682 && magic !== 0x377f0683) return null;
  if (wal.readUInt32BE(8) !== PAGE) return null;
  const hdrSalt = wal.subarray(16, 24);
  const frameSize = FRAME_HEADER + PAGE;
  const frames = Math.floor((wal.length - WAL_HEADER) / frameSize);
  let lastCommit = -1;
  let dbSize = 0;
  for (let i = 0; i < frames; i++) {
    const off = WAL_HEADER + i * frameSize;
    // SQLite checkpoint 重置 WAL 时不会截断文件，只更新 header salt1/salt2；
    // 遇到 salt 不匹配的帧说明已到上一轮遗留帧，必须立刻停止，否则会把旧页覆写回来。
    if (!wal.subarray(off + 8, off + 16).equals(hdrSalt)) break;
    const size = wal.readUInt32BE(off + 4);
    if (size > 0) {
      lastCommit = i;
      dbSize = size;
    }
  }
  return { frameSize, frames, lastCommit, dbSize };
}

/** 解出明文库。任一页校验失败返回 null。 */
export function decryptDb(dbBuf, walBuf) {
  if (dbBuf.length < PAGE) return null;
  const macKey = macKeyFor(dbBuf.subarray(0, 16));
  const dbPages = Math.floor(dbBuf.length / PAGE);
  const wal = walBuf && walBuf.length > WAL_HEADER ? walCommit(walBuf) : null;
  const total = Math.max(dbPages, wal ? wal.dbSize : 0);
  const out = Buffer.alloc(total * PAGE);

  for (let i = 0; i < dbPages; i++) {
    const plain = decryptPage(dbBuf.subarray(i * PAGE, (i + 1) * PAGE), i + 1, macKey);
    if (!plain) return null;
    writePlain(out, i + 1, plain);
  }

  // WAL 里是尚未 checkpoint 的新页：只应用到最后一次有效 commit，页号大的覆盖旧的。
  if (wal && wal.lastCommit >= 0) {
    for (let i = 0; i <= wal.lastCommit; i++) {
      const off = WAL_HEADER + i * wal.frameSize;
      const pageNo = walBuf.readUInt32BE(off);
      if (!pageNo) continue;
      const plain = decryptPage(
        walBuf.subarray(off + FRAME_HEADER, off + FRAME_HEADER + PAGE),
        pageNo,
        macKey,
      );
      if (!plain) return null;
      writePlain(out, pageNo, plain);
    }
  }

  return out;
}

/** chat_turn 行 → 用量记录。只取 token 数字、时间戳、模型名。 */
export function turnsToRows(turns) {
  const rows = [];
  for (const t of turns) {
    let ctx;
    try {
      ctx = JSON.parse(t.context);
    } catch {
      continue;
    }
    const u = ctx.token_usage;
    if (!u || typeof u !== 'object') continue;
    const input = pickNum(u.prompt_tokens);
    const output = pickNum(u.completion_tokens);
    const cacheRead = pickNum(u.cache_read_input_tokens);
    const cacheWrite = pickNum(u.cache_creation_input_tokens);
    if (input + output + cacheRead + cacheWrite === 0) continue;
    const ts = parseTs(t.created_at);
    if (!Number.isFinite(ts)) continue;
    const mi = ctx.persist_user_message_context && ctx.persist_user_message_context.model_info;
    rows.push(
      row(meta.id, ts, pickStr(mi && mi.display_model_name, mi && mi.model_name) || 'unknown', {
        input,
        output,
        cacheRead,
        cacheWrite,
        reasoning: pickNum(u.reasoning_tokens),
        dedup: `trae:${t.turn_id}`,
      }),
    );
  }
  return rows;
}

export function create(env = process.env) {
  function dbFile() {
    if (env.TRAE_AGENT_DB) return env.TRAE_AGENT_DB;
    const base = path.join(HOME, 'Library', 'Application Support');
    for (const app of ['Trae CN', 'Trae']) {
      const p = path.join(base, app, 'ModularData', 'ai-agent', 'database.db');
      if (fs.existsSync(p)) return p;
    }
    return path.join(base, 'Trae CN', 'ModularData', 'ai-agent', 'database.db');
  }

  let cacheKey = '';
  let cacheRows = [];

  function readRows() {
    const file = dbFile();
    let st;
    let walSt = null;
    try {
      st = fs.statSync(file);
      walSt = fs.statSync(`${file}-wal`);
    } catch {
      /* 没有 WAL 也正常 */
    }
    if (!st || !st.isFile()) return [];

    const key = [st.size, st.mtimeMs, walSt ? walSt.size : 0, walSt ? walSt.mtimeMs : 0].join(':');
    if (key === cacheKey) return cacheRows;

    let rows = [];
    const tmpFile = path.join(os.tmpdir(), `aitokenbar-trae-${process.pid}.db`);
    let db = null;
    try {
      const plain = decryptDb(
        fs.readFileSync(file),
        walSt ? fs.readFileSync(`${file}-wal`) : null,
      );
      if (plain) {
        fs.writeFileSync(tmpFile, plain, { mode: 0o600 });
        db = new DatabaseSync(tmpFile, { readOnly: true });
        rows = turnsToRows(
          db
            .prepare(
              `SELECT turn_id, created_at, context FROM chat_turn
                WHERE context IS NOT NULL AND (deleted_at IS NULL OR deleted_at = 0)`,
            )
            .all(),
        );
      }
    } catch {
      rows = [];
    } finally {
      try {
        if (db) db.close();
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(tmpFile);
      } catch {
        /* ignore */
      }
    }

    cacheKey = key;
    cacheRows = rows;
    return rows;
  }

  return {
    ...meta,
    detect: () => {
      try {
        return fs.statSync(dbFile()).isFile();
      } catch {
        return false;
      }
    },
    watchPaths: () => {
      const dir = path.dirname(dbFile());
      try {
        return fs.statSync(dir).isDirectory() ? [dir] : [];
      } catch {
        return [];
      }
    },
    scan: readRows,
  };
}
