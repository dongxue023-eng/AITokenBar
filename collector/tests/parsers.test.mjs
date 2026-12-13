// 解析器单元测试：每个 parser 用自造的 fixture 验证字段映射、去重与计费口径。
// 运行：node --test collector/tests/
//
// 说明：除 antigravity / dsh / workbuddy 三个已在真机验证外，其余 parser 依据公开的
// 实测格式文档实现，fixture 按该格式构造 —— 它们标记 verified: false，等社区真机反馈。

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { create as antigravity } from '../parsers/antigravity.mjs';
import { create as dsh } from '../parsers/dsh.mjs';
import { create as workbuddy } from '../parsers/workbuddy.mjs';
import { create as claudeCode } from '../parsers/claude-code.mjs';
import { create as codex } from '../parsers/codex.mjs';
import { create as geminiCli } from '../parsers/gemini-cli.mjs';
import { create as opencode } from '../parsers/opencode.mjs';
import { create as zcode } from '../parsers/zcode.mjs';
import { create as mimocode } from '../parsers/mimocode.mjs';
import { create as stepCode } from '../parsers/step-code.mjs';
import { create as cline } from '../parsers/cline.mjs';
import { create as clineVscode, ALL_EXTENSIONS } from '../parsers/cline-vscode.mjs';
import { create as kimi } from '../parsers/kimi.mjs';
import { create as copilotCli } from '../parsers/copilot-cli.mjs';
import { create as muse } from '../parsers/muse.mjs';
import { create as minimaxCode } from '../parsers/minimax-code.mjs';
import { create as pi } from '../parsers/pi.mjs';
import { create as codebuddy } from '../parsers/codebuddy.mjs';
import { create as qwenCode } from '../parsers/qwen-code.mjs';
import { create as amp } from '../parsers/amp.mjs';
import { create as grok } from '../parsers/grok.mjs';
import { create as qoderCli } from '../parsers/qoder-cli.mjs';
import {
  create as trae,
  decryptDb as traeDecryptDb,
  turnsToRows as traeTurnsToRows,
} from '../parsers/trae.mjs';
import { create as goose } from '../parsers/goose.mjs';
import { create as zed } from '../parsers/zed.mjs';
import { create as droid } from '../parsers/droid.mjs';
import { createParsers, UNSUPPORTED } from '../parsers/index.mjs';
import { summarizeRows, buildCsvRows, formatCsv } from '../report.mjs';
import { costOf } from '../pricing.mjs';
import { setWalkMinMtime, walk, readJsonLinesIncremental } from '../lib.mjs';
import { SpeedTracker, normalizeToRoot } from '../live-speed.mjs';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aitokenbar-test-'));
}

function writeLines(file, objs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, objs.map((o) => JSON.stringify(o)).join('\n') + '\n');
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj));
}

function sum(rows, key) {
  return rows.reduce((a, r) => a + r[key], 0);
}

// ---------- Antigravity ----------

test('antigravity: 只取 source=MODEL 的行，cache_read 与 input 分开', () => {
  const root = tmp();
  const f = path.join(root, 'antigravity', 'brain', 'u1', '.system_generated', 'logs', 'transcript.jsonl');
  writeLines(f, [
    { source: 'MODEL', created_at: '2026-12-01T10:00:00Z', model: 'gemini-4-hydrogen', input_tokens: 100, output_tokens: 20, cache_read_tokens: 900, step_index: 1 },
    { source: 'USER', created_at: '2026-12-01T10:00:01Z', model: 'x', input_tokens: 5 },
    { source: 'MODEL', created_at: '2026-12-01T10:00:02Z', model: 'gemini-4-neon', input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, step_index: 2 },
  ]);
  const p = antigravity({ GEMINI_DIR: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  // 全零 token 的 MODEL 行也会被记录（与 v1 行为一致），但 USER 行被跳过
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].output, 20);
  assert.equal(rows[0].cacheRead, 900);
  assert.equal(rows[0].cacheWrite, 0);
  assert.equal(p.inputIncludesCache, false);
});

test('antigravity: scanFiles 只读新增行，忽略根目录外与非 transcript 路径', () => {
  const root = tmp();
  const f = path.join(root, 'antigravity', 'brain', 'u1', '.system_generated', 'logs', 'transcript.jsonl');
  writeLines(f, [
    { source: 'MODEL', created_at: '2026-12-01T10:00:00Z', model: 'g', input_tokens: 1, output_tokens: 10, step_index: 1 },
  ]);
  const p = antigravity({ GEMINI_DIR: root });

  // 首次：整份
  let rows = p.scanFiles([f]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, 10);

  // 无新增
  assert.equal(p.scanFiles([f]).length, 0);

  // 追加一行
  fs.appendFileSync(f, JSON.stringify({ source: 'MODEL', created_at: '2026-12-01T10:00:05Z', model: 'g', input_tokens: 1, output_tokens: 20, step_index: 2 }) + '\n');
  rows = p.scanFiles([f]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, 20);
  assert.equal(rows[0].dedup, `ag:${f}:2`);

  // 末尾半行：不产生行，偏移不动
  fs.appendFileSync(f, '{"source":"MODEL","created_at":"2026-12-01T10:00:09Z","model":"g","input_tokens":1,"output_tokens":30,"step_index":3');
  assert.equal(p.scanFiles([f]).length, 0);
  fs.appendFileSync(f, '}\n');
  rows = p.scanFiles([f]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, 30);

  // 忽略根目录外的路径
  const outside = path.join(tmp(), 'transcript.jsonl');
  writeLines(outside, [{ source: 'MODEL', created_at: '2026-12-01T10:00:00Z', model: 'g', input_tokens: 1, output_tokens: 99, step_index: 1 }]);
  assert.equal(p.scanFiles([outside]).length, 0);

  // 忽略非 transcript.jsonl
  const other = path.join(root, 'antigravity', 'brain', 'u1', '.system_generated', 'logs', 'other.jsonl');
  writeLines(other, [{ source: 'MODEL', created_at: '2026-12-01T10:00:00Z', model: 'g', input_tokens: 1, output_tokens: 99, step_index: 1 }]);
  assert.equal(p.scanFiles([other]).length, 0);

  // 截断重写：偏移归零，整份重读
  writeLines(f, [{ source: 'MODEL', created_at: '2026-12-01T11:00:00Z', model: 'g', input_tokens: 1, output_tokens: 7, step_index: 9 }]);
  rows = p.scanFiles([f]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, 7);

  // scan() 不受偏移影响，仍读全量
  assert.equal(p.scan().length, 1);
});

test('lib: readJsonLinesIncremental 只返回新增完整行，截断与 mtime 倒退时归零', () => {
  const dir = tmp();
  const f = path.join(dir, 'a.jsonl');
  fs.writeFileSync(f, '{"n":1}\n');
  const state = {};

  assert.deepEqual(readJsonLinesIncremental(f, state).map((o) => o.n), [1]);
  assert.deepEqual(readJsonLinesIncremental(f, state), []);

  // 第二行是半行：只返回第一行
  fs.appendFileSync(f, '{"n":2}\n{"n":3');
  assert.deepEqual(readJsonLinesIncremental(f, state).map((o) => o.n), [2]);
  fs.appendFileSync(f, '}\n');
  assert.deepEqual(readJsonLinesIncremental(f, state).map((o) => o.n), [3]);

  // 文件被截断
  fs.writeFileSync(f, '{"n":9}\n');
  assert.deepEqual(readJsonLinesIncremental(f, state).map((o) => o.n), [9]);

  // mtime 倒退：同路径被旧内容覆盖
  const past = new Date(Date.now() - 60_000);
  fs.writeFileSync(f, '{"n":10}\n');
  fs.utimesSync(f, past, past);
  assert.deepEqual(readJsonLinesIncremental(f, state).map((o) => o.n), [10]);

  // 不存在的文件
  assert.deepEqual(readJsonLinesIncremental(path.join(dir, 'missing.jsonl'), {}), []);
});

test('live-speed: normalizeToRoot 把 realpath 事件路径还原成 walk 形式', () => {
  const dir = tmp();
  const real = fs.realpathSync(dir);
  const pairs = [
    { variant: dir, original: dir },
    { variant: real, original: dir },
  ];
  // FSEvents 回报 realpath，必须还原成 walk 用的原始根目录形式
  assert.equal(
    normalizeToRoot(path.join(real, 'a', 'transcript.jsonl'), pairs),
    path.join(dir, 'a', 'transcript.jsonl'),
  );
  // 已经是原始形式或不在根目录下：原样返回
  assert.equal(normalizeToRoot(path.join(dir, 'b.jsonl'), pairs), path.join(dir, 'b.jsonl'));
  assert.equal(normalizeToRoot('/elsewhere/c.jsonl', pairs), '/elsewhere/c.jsonl');
});

test('antigravity: scan 与 scanFiles 对同一文件给出相同去重键', () => {
  const root = tmp();
  const f = path.join(root, 'antigravity', 'brain', 'u1', '.system_generated', 'logs', 'transcript.jsonl');
  writeLines(f, [
    { source: 'MODEL', created_at: '2026-12-01T10:00:00Z', model: 'g', input_tokens: 1, output_tokens: 10, step_index: 1 },
    { source: 'MODEL', created_at: '2026-12-01T10:00:05Z', model: 'g', input_tokens: 1, output_tokens: 20, step_index: 2 },
  ]);
  const p = antigravity({ GEMINI_DIR: root });
  // 两条路径必须产出同一套 dedup，否则基线扫描与增量扫描会把同一行算两次
  assert.deepEqual(p.scan().map((r) => r.dedup), p.scanFiles([f]).map((r) => r.dedup));
});

// ---------- DSH ----------

test('dsh: 多帧 zstd 逐帧解压，只取 assistant/message 的汇总 usage', () => {
  const root = tmp();
  const dir = path.join(root, 'sessions', 'slug', 'sess-1');
  fs.mkdirSync(dir, { recursive: true });
  const frames = [
    { type: 'assistant/message', time: 1764000000000, seq: 1, data: { usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 1 }, message: { source: { model: 'deepseek-flash' } } } },
    { type: 'assistant/message', time: 1764000001000, seq: 2, data: { usage: { inputTokens: 20, outputTokens: 6, cacheReadTokens: 200, cacheWriteTokens: 0 }, stream: [{ chunk: { usage: { inputTokens: 999 } } }], message: { source: { model: 'deepseek-flash' } } } },
  ].map((o) => Buffer.from(JSON.stringify(o) + '\n'));
  const buf = Buffer.concat(frames.map((b) => zlib.zstdCompressSync(b)));
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), buf);

  const p = dsh({ DSH_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(sum(rows, 'input'), 30);
  assert.equal(sum(rows, 'cacheRead'), 300);
  assert.equal(rows[0].model, 'deepseek-flash');
});

// ---------- WorkBuddy ----------

test('workbuddy: input 已含 cached，标记 inputIncludesCache', () => {
  const root = tmp();
  writeLines(path.join(root, 'projects', 'p1', 'a.jsonl'), [
    { timestamp: 1764000000000, providerData: { messageId: 'm1', model: 'minimax-m4', usage: { inputTokens: 1000, outputTokens: 50, inputTokensDetails: [{ cached_tokens: 800 }], outputTokensDetails: [{ reasoning_tokens: 10 }] } } },
  ]);
  const p = workbuddy({ WORKBUDDY_HOME: root });
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(rows[0].reasoning, 10);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- Claude Code ----------

test('claude-code: 按 message.id 去重取最大行，跳过 model=="" 与非 assistant', () => {
  const root = tmp();
  const dir = path.join(root, 'projects', '-Users-me-proj');
  writeLines(path.join(dir, 's1.jsonl'), [
    { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 } } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:02Z', message: { id: 'msg_2', model: '', usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'user', timestamp: '2026-12-01T10:00:03Z', message: { id: 'msg_3', model: 'claude-opus-5-5', usage: { input_tokens: 7, output_tokens: 7 } } },
  ]);
  // 子代理文件重复同一个 message.id，不应重复计数
  writeLines(path.join(dir, 'subagents', 'agent-1.jsonl'), [
    { type: 'assistant', timestamp: '2026-12-01T10:00:01Z', isSidechain: true, message: { id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 200, cache_read_input_tokens: 5000, cache_creation_input_tokens: 300 } } },
  ]);

  const p = claudeCode({ CLAUDE_CONFIG_DIR: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].output, 200);
  assert.equal(rows[0].cacheRead, 5000);
  assert.equal(rows[0].cacheWrite, 300);
  assert.equal(p.inputIncludesCache, false);
});

// ---------- Codex ----------

test('codex: 优先 token_usage_record 并按 response_id 去重', () => {
  const root = tmp();
  const f = path.join(root, 'sessions', '2026', '12', '01', 'rollout-2026-12-01T10-00-00-abc.jsonl');
  writeLines(f, [
    { timestamp: '2026-12-01T10:00:00Z', type: 'session_meta', payload: { id: 'abc', model_provider: 'openai' } },
    { timestamp: '2026-12-01T10:00:01Z', type: 'turn_context', payload: { model: 'gpt-5.6' } },
    { timestamp: '2026-12-01T10:00:02Z', type: 'token_usage_record', payload: { response_id: 'r1', usage: { input_tokens: 1000, cached_input_tokens: 900, output_tokens: 50, reasoning_output_tokens: 20 } } },
    { timestamp: '2026-12-01T10:00:03Z', type: 'token_usage_record', payload: { response_id: 'r1', usage: { input_tokens: 1000, cached_input_tokens: 900, output_tokens: 50, reasoning_output_tokens: 20 } } },
    { timestamp: '2026-12-01T10:00:04Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 9999, output_tokens: 999 } } } },
  ]);
  const p = codex({ CODEX_HOME: root });
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'gpt-5.6');
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 900);
  assert.equal(rows[0].reasoning, 20);
  assert.equal(p.inputIncludesCache, true);
});

test('codex: 无 record 时用累计快照差值，回退则重设基线', () => {
  const root = tmp();
  const f = path.join(root, 'sessions', '2026', '12', '01', 'rollout-x.jsonl');
  writeLines(f, [
    { timestamp: '2026-12-01T10:00:00Z', type: 'session_meta', payload: { id: 'x' } },
    { timestamp: '2026-12-01T10:00:01Z', type: 'turn_context', payload: { model: 'gpt-5.6' } },
    { timestamp: '2026-12-01T10:00:02Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 50, output_tokens: 10 } } } },
    { timestamp: '2026-12-01T10:00:03Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 300, cached_input_tokens: 150, output_tokens: 40 } } } },
    { timestamp: '2026-12-01T10:00:04Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 50, output_tokens: 10 } } } },
    { timestamp: '2026-12-01T10:00:05Z', type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 400, cached_input_tokens: 200, output_tokens: 60 } } } },
  ]);
  const rows = codex({ CODEX_HOME: root }).scan();
  // 第一条是基线；第二次 +200/+30 记账；第三次回退不记账；第四次 +300/+50 记账
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 200);
  assert.equal(rows[0].output, 30);
  assert.equal(rows[1].input, 300);
  assert.equal(rows[1].output, 50);
});

// ---------- Gemini CLI ----------

test('gemini-cli: cached 含在 input 内，按消息 id 去重，thoughts 计入输出', () => {
  const root = tmp();
  const f = path.join(root, 'tmp', 'proj', 'chats', 'session-a.jsonl');
  writeLines(f, [
    { sessionId: 'a', projectHash: 'h', startTime: '2026-12-01T10:00:00Z' },
    { id: 'g1', type: 'gemini', timestamp: '2026-12-01T10:00:01Z', model: 'gemini-4-hydrogen', tokens: { input: 1000, output: 100, cached: 800, thoughts: 50, tool: 0, total: 1150 } },
    { id: 'g1', type: 'gemini', timestamp: '2026-12-01T10:00:02Z', model: 'gemini-4-hydrogen', tokens: { input: 1000, output: 100, cached: 800, thoughts: 50, tool: 0, total: 1150 } },
    { $set: { lastUpdated: '2026-12-01T10:00:03Z' } },
    { id: 'u1', type: 'user', content: 'hi' },
  ]);
  const p = geminiCli({ GEMINI_DIR: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(rows[0].output, 150);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- OpenCode / ZCode ----------

function makeOpencodeDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, data TEXT);
  `);
  db.prepare('INSERT INTO session VALUES (?, ?)').run('s1', null);
  db.prepare('INSERT INTO session VALUES (?, ?)').run('s2', 's1');
  const ins = db.prepare('INSERT INTO message VALUES (?, ?, ?)');
  ins.run('m1', 's1', JSON.stringify({ role: 'assistant', modelID: 'claude-opus-5-5', time: { completed: 1764000000000 }, tokens: { input: 100, output: 50, reasoning: 20, cache: { read: 900, write: 30 } } }));
  ins.run('m2', 's1', JSON.stringify({ role: 'assistant', modelID: 'claude-opus-5-5', time: { completed: 1764000001000 }, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } }));
  ins.run('m3', 's2', JSON.stringify({ role: 'assistant', modelID: 'claude-opus-5-5', time: { completed: 1764000002000 }, tokens: { input: 999, output: 999, cache: { read: 0, write: 0 } } }));
  db.close();
}

test('opencode: 只读 message 层，跳过子会话，reasoning 计入输出', () => {
  const root = tmp();
  const dbFile = path.join(root, 'opencode', 'opencode.db');
  makeOpencodeDb(dbFile);
  const p = opencode({ XDG_DATA_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].output, 70);
  assert.equal(rows[0].cacheRead, 900);
  assert.equal(rows[0].cacheWrite, 30);
});

test('zcode: 读 model_usage 表，input 扣除缓存读写，reasoning 计入输出', () => {
  const root = tmp();
  const dbFile = path.join(root, 'cli', 'db', 'db.sqlite');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE model_usage (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, turn_id TEXT, model_id TEXT NOT NULL,
    input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
    reasoning_tokens INTEGER NOT NULL DEFAULT 0,
    cache_creation_input_tokens INTEGER NOT NULL DEFAULT 0,
    cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL, completed_at INTEGER)`);
  const ins = db.prepare(
    `INSERT INTO model_usage VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  );
  // input_tokens=100 已含 cacheRead 64 + cacheWrite 0 → 新鲜输入 36
  ins.run('u1', 's1', 't1', 'GLM-5.2', 100, 20, 5, 0, 64, 1764000000000, 1764000001000);
  // 全零行应跳过
  ins.run('u2', 's1', 't1', 'GLM-5.2', 0, 0, 0, 0, 0, 1764000002000, 1764000003000);
  // completed_at 为空时回退 started_at
  ins.run('u3', 's1', 't2', 'GLM-5.2', 500, 10, 0, 200, 250, 1764000004000, null);
  db.close();

  const p = zcode({ ZCODE_DATA_DIR: path.join(root, 'cli') });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);

  assert.equal(rows[0].model, 'GLM-5.2');
  assert.equal(rows[0].input, 36, 'input 必须扣除缓存读写');
  assert.equal(rows[0].output, 25, 'reasoning 按输出计价');
  assert.equal(rows[0].cacheRead, 64);
  assert.equal(rows[0].cacheWrite, 0);
  assert.equal(rows[0].ts, 1764000001000, '优先 completed_at');

  // 500 - 250 - 200 = 50
  assert.equal(rows[1].input, 50);
  assert.equal(rows[1].cacheRead, 250);
  assert.equal(rows[1].cacheWrite, 200);
  assert.equal(rows[1].ts, 1764000004000, 'completed_at 为空回退 started_at');
});

test('zcode: 无 model_usage 表时回退 rollout/model-io-*.jsonl', () => {
  const root = tmp();
  const dir = path.join(root, 'cli', 'rollout');
  writeLines(path.join(dir, 'model-io-1.jsonl'), [
    {
      type: 'model_io',
      startedAt: '2026-12-01T10:00:00.000Z',
      model: { modelId: 'GLM-5.3', providerId: 'builtin:bigmodel-coding-plan' },
      sessionId: 'sess_1',
      turnId: 'turn_1',
      response: { usage: { inputTokens: 116213, outputTokens: 232, totalTokens: 116445, cacheReadTokens: 115072, cacheWriteTokens: 0 } },
    },
    { type: 'model_io', startedAt: '2026-12-01T10:01:00.000Z', response: {} },
  ]);
  const p = zcode({ ZCODE_DATA_DIR: path.join(root, 'cli') });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'GLM-5.3');
  assert.equal(rows[0].input, 116213 - 115072, 'inputTokens 含缓存，需扣除');
  assert.equal(rows[0].cacheRead, 115072);
  assert.equal(rows[0].output, 232);
});

// ---------- MiMo Code ----------

test('mimocode: OpenCode 分叉，复用同族解析', () => {
  const root = tmp();
  makeOpencodeDb(path.join(root, 'mimocode', 'mimocode.db'));
  const p = mimocode({ XDG_DATA_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].output, 70);
  assert.equal(rows[0].cacheRead, 900);
  assert.equal(rows[0].cacheWrite, 30);
});

test('mimocode: MIMOCODE_DB 可直接指定库文件', () => {
  const root = tmp();
  const dbFile = path.join(root, 'anywhere', 'custom.db');
  makeOpencodeDb(dbFile);
  const p = mimocode({ MIMOCODE_DB: dbFile });
  assert.equal(p.detect(), true);
  assert.equal(p.scan().length, 1);
});

// ---------- Step Code ----------

test('step-code: 只计 assistant / compaction / branch_summary，跳过 toolResult 与 custom', () => {
  const root = tmp();
  const dir = path.join(root, 'agent', 'sessions', '--home-me-proj--');
  const f = path.join(dir, 'abc12345_my-task.jsonl');
  writeLines(f, [
    { type: 'session', version: 3, id: 'uuid-1', timestamp: '2026-12-01T10:00:00.000Z', cwd: '/home/me/proj' },
    { type: 'message', id: 'a1', parentId: null, timestamp: '2026-12-01T10:00:01.000Z', message: { role: 'user', content: 'hi' } },
    {
      type: 'message', id: 'b2', parentId: 'a1', timestamp: '2026-12-01T10:00:02.000Z',
      message: {
        role: 'assistant', provider: 'stepfun', model: 'step-5-preview',
        usage: { input: 100, output: 20, cacheRead: 5000, cacheWrite: 300, totalTokens: 5420 },
      },
    },
    // toolResult 上的 usage 是从 assistant 复制来的展示数据，计了会翻倍
    {
      type: 'message', id: 'c3', parentId: 'b2', timestamp: '2026-12-01T10:00:03.000Z',
      message: { role: 'toolResult', toolCallId: 'call_1', toolName: 'bash', isError: false, usage: { input: 100, output: 20, cacheRead: 5000, cacheWrite: 300 } },
    },
    // compaction 自身不带模型名，沿用此前最近一次请求的模型
    { type: 'compaction', id: 'd4', parentId: 'c3', timestamp: '2026-12-01T10:00:04.000Z', summary: 's', tokensBefore: 50000, usage: { input: 40, output: 8, cacheRead: 900, cacheWrite: 0 } },
    { type: 'branch_summary', id: 'e5', parentId: 'a1', timestamp: '2026-12-01T10:00:05.000Z', fromId: 'd4', summary: 'b', usage: { input: 7, output: 3, cacheRead: 0, cacheWrite: 0 } },
    // 产品自己的会话聚合，计了会重复
    { type: 'custom', id: 'f6', parentId: 'e5', timestamp: '2026-12-01T10:00:06.000Z', customType: 'step-auto-clm-usage', data: { input: 9999, output: 9999 } },
    { type: 'custom', id: 'g7', parentId: 'f6', timestamp: '2026-12-01T10:00:07.000Z', customType: 'other-ext', data: {} },
    { type: 'model_change', id: 'h8', parentId: 'g7', timestamp: '2026-12-01T10:00:08.000Z', provider: 'stepfun', modelId: 'step-5' },
    { type: 'session_info', id: 'i9', parentId: 'h8', timestamp: '2026-12-01T10:00:09.000Z', name: 'renamed' },
  ]);

  const p = stepCode({ STEP_CODING_AGENT_SESSION_DIR: path.join(root, 'agent', 'sessions') });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 3, 'assistant + compaction + branch_summary');

  assert.equal(rows[0].model, 'step-5-preview');
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].output, 20);
  assert.equal(rows[0].cacheRead, 5000);
  assert.equal(rows[0].cacheWrite, 300);

  assert.equal(rows[1].model, 'step-5-preview', 'compaction 沿用此前模型');
  assert.equal(rows[1].input, 40);
  assert.equal(rows[2].input, 7);
});

test('step-code: 首行非会话头或版本过新的文件整份跳过', () => {
  const root = tmp();
  const base = path.join(root, 'agent', 'sessions', '--proj--');
  // 不是会话头
  writeLines(path.join(base, 'bad.jsonl'), [
    { type: 'message', id: 'a1', parentId: null, timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'assistant', model: 'step-5', usage: { input: 1, output: 1 } } },
  ]);
  // 版本高于 3：格式变了，不猜
  writeLines(path.join(base, 'future.jsonl'), [
    { type: 'session', version: 4, id: 'u', timestamp: '2026-12-01T10:00:00.000Z', cwd: '/p' },
    { type: 'message', id: 'a1', parentId: null, timestamp: '2026-12-01T10:00:01.000Z', message: { role: 'assistant', model: 'step-5', usage: { input: 1, output: 1 } } },
  ]);
  const p = stepCode({ STEP_CODING_AGENT_SESSION_DIR: path.join(root, 'agent', 'sessions') });
  assert.equal(p.detect(), false);
  assert.deepEqual(p.scan(), []);
});

// ---------- Cline ----------

test('cline: 读 messages.json 的 metrics', () => {
  const root = tmp();
  const dir = path.join(root, 'data', 'sessions', '20261201-abc');
  writeJson(path.join(dir, 'abc.messages.json'), {
    messages: [
      { ts: 1764000000000, modelInfo: { id: 'claude-opus-5-5', provider: 'anthropic' }, metrics: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 500, cacheWriteTokens: 10 } },
      { ts: 1764000001000, role: 'user', content: 'hi' },
      { ts: 1764000002000, modelInfo: { id: 'claude-opus-5-5' }, metrics: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    ],
  });
  const p = cline({ CLINE_DATA_DIR: root });
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'claude-opus-5-5');
  assert.equal(rows[0].cacheRead, 500);
});

test('cline-vscode: 从 ui_messages.json 的 api_req_started 里取 token', () => {
  const root = tmp();
  const taskDir = path.join(root, 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'tasks', 't1');
  writeJson(path.join(taskDir, 'ui_messages.json'), [
    { type: 'say', say: 'api_req_started', ts: 1764000000000, text: JSON.stringify({ tokensIn: 100, tokensOut: 20, cacheReads: 500, cacheWrites: 10, model: 'claude-opus-5-5' }) },
    { type: 'say', say: 'text', ts: 1764000001000, text: 'hello' },
  ]);
  const p = clineVscode({ VSCODE_USER_DIRS: path.join(root, 'User') }, ALL_EXTENSIONS[0]);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].cacheRead, 500);
  assert.equal(rows[0].model, 'claude-opus-5-5');
});

// ---------- Kimi ----------

test('kimi: 两种布局与两种命名都能解析', () => {
  const root = tmp();
  writeLines(path.join(root, 'kimi', 'sessions', 'wd1', 's1', 'wire.jsonl'), [
    { message: { type: 'StatusUpdate', token_usage: { input_other: 100, output: 20, input_cache_read: 500, input_cache_creation: 5 } }, time: 1764000000000, model: 'kimi-k3' },
  ]);
  writeLines(path.join(root, 'kimi-code', 'sessions', 'wd1', 's2', 'agents', 'main', 'wire.jsonl'), [
    { type: 'usage.record', usage: { inputOther: 200, output: 40, inputCacheRead: 900, inputCacheCreation: 0 }, time: 1764000001000 },
  ]);
  const p = kimi({ KIMI_SHARE_DIR: path.join(root, 'kimi'), KIMI_CODE_HOME: path.join(root, 'kimi-code') });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(sum(rows, 'input'), 300);
  assert.equal(sum(rows, 'cacheRead'), 1400);
  assert.equal(rows[0].model, 'kimi-k3');
  assert.equal(rows[1].model, 'kimi-for-coding');
});

// ---------- Copilot CLI ----------

test('copilot-cli: shutdown 是累计值，取相邻快照差值', () => {
  const root = tmp();
  const dir = path.join(root, 'session-state', 'sess1');
  writeLines(path.join(dir, 'events.jsonl'), [
    { type: 'session.shutdown', timestamp: '2026-12-01T10:00:00Z', data: { modelMetrics: { 'gpt-5.6': { usage: { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 800, cacheWriteTokens: 0, reasoningTokens: 30 }, requests: { count: 1 } } } } },
    { type: 'session.shutdown', timestamp: '2026-12-01T11:00:00Z', data: { modelMetrics: { 'gpt-5.6': { usage: { inputTokens: 3000, outputTokens: 400, cacheReadTokens: 2500, cacheWriteTokens: 0, reasoningTokens: 90 }, requests: { count: 3 } } } } },
  ]);
  const p = copilotCli({ COPILOT_HOME: root });
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 2000);
  assert.equal(rows[0].output, 300);
  assert.equal(rows[0].cacheRead, 1700);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- Muse ----------

test('muse: model_completed 取用量，重复记录只计一次，跳过 task 流', () => {
  const root = tmp();
  const f = path.join(root, 'muse', 'sessions', '2026', '12', '01', 'sess1', 'session.jsonl');
  const ev = (seq, streamKind) => {
    const event = {
      kind: 'model_completed',
      model: 'muse-spark-1.3',
      usage: { input_tokens: 1000, output_tokens: 100, reasoning_tokens: 20, cache_read_tokens: 800, cache_write_tokens: 0 },
    };
    return {
      schema_version: 1,
      id: `r${seq}`,
      stream: { kind: streamKind, id: 'sess1' },
      sequence: seq,
      recorded_at: 1764000000000000 + seq,
      payload_type: 'runtime.session',
      payload: { kind: 'run', run_id: 'run1', event },
    };
  };
  writeLines(f, [
    { payload_type: 'runtime.session.metadata', stream: { kind: 'session', id: 'sess1' }, payload: { record: { model_id: 'muse-spark-1.3' } } },
    ev(1, 'session'),
    ev(2, 'session'), // 同一步重复写
    ev(3, 'task'), // 子代理镜像流，跳过
  ]);
  const p = muse({ XDG_DATA_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(rows[0].output, 120);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- MiniMax Code ----------

test('minimax-code: 跨 messages 与 snapshots 按 message_id 去重', () => {
  const root = tmp();
  const dir = path.join(root, 'v2', 'sessions', '2026', '12', '01', '02-57-27-session_x');
  const msg = (id, ts, u) => ({ message_id: id, message: { role: 'assistant', timestamp: ts, model: 'minimax-m4', usage: u } });
  writeLines(path.join(dir, 'messages.jsonl'), [
    msg('m1', 1764000000000, { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500, cache_creation_input_tokens: 10 }),
  ]);
  writeLines(path.join(dir, 'snapshots', 'old.jsonl'), [
    msg('m1', 1764000000000, { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500, cache_creation_input_tokens: 10 }),
    msg('m2', 1763999000000, { input_tokens: 50, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }),
  ]);
  const p = minimaxCode({ MINIMAX_DATA_DIR: root });
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(sum(rows, 'input'), 150);
});

// ---------- Pi / OMP ----------

test('pi: 助手消息的 usage 四项独立', () => {
  const root = tmp();
  writeLines(path.join(root, 'proj', 'a.jsonl'), [
    { type: 'session', version: 3, id: 's', cwd: '/x' },
    { type: 'message', id: 'e1', timestamp: '2026-12-01T10:00:00Z', message: { role: 'assistant', model: 'gpt-5.6', responseId: 'resp-1', usage: { input: 100, output: 20, cacheRead: 500, cacheWrite: 10, totalTokens: 630 } } },
    { type: 'message', id: 'e2', timestamp: '2026-12-01T10:00:01Z', message: { role: 'user', content: 'hi' } },
  ]);
  const rows = pi({ PI_CODING_AGENT_SESSION_DIR: root }, 'pi').scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].cacheRead, 500);
  assert.equal(rows[0].cacheWrite, 10);
});

// ---------- CodeBuddy ----------

test('codebuddy: rawUsage 字段别名兼容，input 已含缓存', () => {
  const root = tmp();
  writeLines(path.join(root, 'projects', 'p1', 'a.jsonl'), [
    { timestamp: 1764000000000, providerData: { messageId: 'm1', model: 'minimax-m4', rawUsage: { inputTokens: 1000, outputTokens: 50, cacheReadTokens: 800, cacheMissTokens: 200, thinkingTokens: 10 } } },
    { timestamp: 1764000001000, providerData: { messageId: 'm2', model: 'minimax-m4', rawUsage: { input_tokens: 100, output_tokens: 5, cache_read_input_tokens: 90 } } },
    { timestamp: 1764000002000, providerData: { messageId: 'm3', model: 'x', rawUsage: { inputTokens: 0, outputTokens: 0 } } },
    { timestamp: 1764000003000, providerData: { messageId: 'm4', model: 'x' } },
  ]);
  const p = codebuddy({ CODEBUDDY_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(rows[0].reasoning, 10);
  assert.equal(rows[1].input, 100);
  assert.equal(rows[1].cacheRead, 90);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- Qwen Code ----------

test('qwen-code: usage 日志优先于 chats，thoughts 口径按 total 判定', () => {
  const root = tmp();
  // A) 逐请求用量日志
  writeLines(path.join(root, 'usage', 'token-usage-2026-12.jsonl'), [
    { timestamp: '2026-12-01T10:00:00Z', sessionId: 's1', model: 'qwen3-coder', inputTokens: 1000, outputTokens: 100, cachedTokens: 800, thoughtsTokens: 0 },
  ]);
  // B) chats 里有同一批请求，不应再计一次
  writeLines(path.join(root, 'projects', 'p1', 'chats', 'session-a.jsonl'), [
    { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', model: 'qwen3-coder', usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, cachedContentTokenCount: 800, thoughtsTokenCount: 0 } },
  ]);
  const p = qwenCode({ QWEN_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(p.inputIncludesCache, true);
});

test('qwen-code: 无 usage 日志时读 chats，Gemini 原生 thoughts 计入输出', () => {
  const root = tmp();
  writeLines(path.join(root, 'projects', 'p1', 'chats', 'session-a.jsonl'), [
    // total 声明 thoughts 在 candidates 之外 → 加进 output
    { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', model: 'gemini-4-hydrogen', usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, cachedContentTokenCount: 5, thoughtsTokenCount: 10, totalTokenCount: 165 } },
    // total 表明 thoughts 已含在 candidates 内 → 不重复加
    { type: 'assistant', timestamp: '2026-12-01T10:00:01Z', model: 'qwen3-coder', usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, cachedContentTokenCount: 5, thoughtsTokenCount: 10, totalTokenCount: 155 } },
    { type: 'user', timestamp: '2026-12-01T10:00:02Z' },
  ]);
  const rows = qwenCode({ QWEN_HOME: root }).scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].output, 60);
  assert.equal(rows[0].reasoning, 10);
  assert.equal(rows[1].output, 50);
});

// ---------- Amp ----------

test('amp: ledger 优先，缓存经 toMessageId 关联，total 余量并入输出', () => {
  const root = tmp();
  writeJson(path.join(root, 'threads', 't1.json'), {
    id: 't1',
    messages: [
      { role: 'assistant', messageId: 'm1', usage: { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 300, cacheReadInputTokens: 5000 } },
    ],
    usageLedger: {
      events: [
        { id: 'e1', timestamp: '2026-12-01T10:00:00Z', model: 'claude-opus-5-5', tokens: { input: 100, output: 20, total: 5420 }, toMessageId: 'm1' },
        { id: 'e1', timestamp: '2026-12-01T10:00:00Z', model: 'claude-opus-5-5', tokens: { input: 100, output: 20, total: 5420 }, toMessageId: 'm1' },
        { id: 'e2', timestamp: '2026-12-01T10:00:01Z', model: 'claude-opus-5-5', tokens: { total: 700 }, toMessageId: 'nope' },
      ],
    },
  });
  const p = amp({ AMP_DATA_DIR: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].output, 20);
  assert.equal(rows[0].cacheRead, 5000);
  assert.equal(rows[0].cacheWrite, 300);
  // total-only 记录：700 全额按输出计价
  assert.equal(rows[1].output, 700);
  assert.equal(rows[1].cacheRead, 0);
});

test('amp: 无 ledger 时回退到 assistant 消息的 usage 块', () => {
  const root = tmp();
  writeJson(path.join(root, 'threads', 't2.json'), {
    id: 't2',
    created_at: '2026-12-01T10:00:00Z',
    messages: [
      { role: 'assistant', messageId: 'm1', timestamp: '2026-12-01T10:00:00Z', model: 'gpt-5.6', usage: { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 500, cacheCreationInputTokens: 10 } },
      { role: 'user', messageId: 'm2', content: 'hi' },
      { role: 'assistant', messageId: 'm3', timestamp: '2026-12-01T10:00:01Z', model: 'gpt-5.6', usage: { inputTokens: 0, outputTokens: 0 } },
    ],
  });
  const rows = amp({ AMP_DATA_DIR: root }).scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 100);
  assert.equal(rows[0].cacheRead, 500);
});

// ---------- Grok ----------

test('grok: 只取 turn_completed，cached 嵌在 input 内，reasoning 不重复加', () => {
  const root = tmp();
  const dir = path.join(root, 'sessions', 's1', 'sub');
  writeJson(path.join(dir, 'summary.json'), { id: 's1', current_model_id: 'grok-4.6-build' });
  writeLines(path.join(dir, 'updates.jsonl'), [
    { jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk' }, _meta: { totalTokens: 12345 } } },
    { jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'turn_completed', prompt_id: 'p1', timestamp: '2026-12-01T10:00:00Z', usage: { inputTokens: 429343, outputTokens: 5113, totalTokens: 434456, cachedReadTokens: 384512, reasoningTokens: 1268 } } } },
    { jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'turn_completed', prompt_id: 'p1', timestamp: '2026-12-01T10:00:00Z', usage: { inputTokens: 429343, outputTokens: 5113, totalTokens: 434456, cachedReadTokens: 384512, reasoningTokens: 1268 } } } },
    { jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'turn_completed', prompt_id: 'p2', timestamp: '2026-12-01T10:00:01Z', usage: { inputTokens: 0, outputTokens: 0 } } } },
  ]);
  const p = grok({ GROK_HOME: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model, 'grok-4.6-build');
  assert.equal(rows[0].input, 429343);
  assert.equal(rows[0].cacheRead, 384512);
  assert.equal(rows[0].output, 5113);
  assert.equal(rows[0].reasoning, 1268);
  assert.equal(p.inputIncludesCache, true);
});

// ---------- Qoder ----------

test('qoder: 按 message.id 归并取带 usage 的行，跨源按 request_id 去重', () => {
  const root = path.join(tmp(), '.qoder');
  writeLines(path.join(root, 'projects', '-Users-me-proj', 's1.jsonl'), [
    { type: 'user', timestamp: '2026-12-01T10:00:00Z', businessModelKey: 'claude-opus-5-5' },
    { type: 'assistant', timestamp: '2026-12-01T10:00:01Z', message: { id: 'msg_1', model: 'auto' } },
    { type: 'assistant', timestamp: '2026-12-01T10:00:02Z', message: { id: 'msg_1', model: 'auto', usage: { request_id: 'r1', input_tokens: 28067, output_tokens: 500, cache_read_input_tokens: 20000, cache_creation_input_tokens: 100 } } },
  ]);
  // segment 流里同一 request_id 重复出现，不应再计
  writeLines(path.join(root, 'logs', 'sessions', 's1', 'segments', 'a.jsonl'), [
    { type: 'model.response.completed', timestamp: '2026-12-01T10:00:02Z', request_id: 'r1', usage: { input_tokens: 28067, output_tokens: 500, cache_read_input_tokens: 20000 } },
    { type: 'model.response.completed', timestamp: '2026-12-01T10:00:03Z', request_id: 'r2', model: 'claude-opus-5-5', usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50 } },
    { type: 'turn.finished', timestamp: '2026-12-01T10:00:04Z', usage: { input_tokens: 99999, output_tokens: 9999 } },
  ]);
  const p = qoderCli({ QODER_CONFIG_DIR: root }, 'intl');
  assert.equal(p.detect(), true);
  assert.equal(p.id, 'qoder');
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 28067);
  assert.equal(rows[0].cacheRead, 20000);
  assert.equal(rows[0].model, 'claude-opus-5-5');
  assert.equal(rows[1].input, 100);
  assert.equal(p.inputIncludesCache, true);
});

test('qoder: 国际版与国内版是两个独立来源', () => {
  const intl = path.join(tmp(), '.qoder');
  const cn = path.join(tmp(), '.qoder-cn');
  const line = { type: 'assistant', timestamp: '2026-12-01T10:00:00Z', message: { id: 'msg_1', model: 'qoder-coder', usage: { request_id: 'r1', input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 50 } } };
  writeLines(path.join(intl, 'projects', 'p', 's.jsonl'), [line]);
  writeLines(path.join(cn, 'projects', 'p', 's.jsonl'), [line]);
  const intlRows = qoderCli({ QODER_CONFIG_DIR: intl }, 'intl').scan();
  const cnRows = qoderCli({ QODERCN_CONFIG_DIR: cn }, 'cn').scan();
  assert.equal(intlRows.length, 1);
  assert.equal(cnRows.length, 1);
  assert.equal(intlRows[0].source, 'qoder');
  assert.equal(cnRows[0].source, 'qoder-cn');
  assert.notEqual(intlRows[0].dedup, cnRows[0].dedup);
});

test('qoder: 桌面端 token 恒为 0 时按 ratio × 窗口结算成 token，模型名取 hook 事件', () => {
  const root = path.join(tmp(), '.qoder-cn');
  writeLines(path.join(root, 'projects', 'p', 's.jsonl'), [
    { type: 'runtime-config', sessionId: 'sess1', contextWindow: 1000000, model: 'mmodel_latest' },
    { type: 'assistant', sessionId: 'sess1', timestamp: '2026-12-01T10:00:00Z', message: { id: 'm1', model: 'mmodel_latest', usage: { request_id: 'r1', input_tokens: 0, output_tokens: 0, credits: 4.5, context_usage_ratio: 0.02 } } },
    { type: 'assistant', sessionId: 'sess1', timestamp: '2026-12-01T10:00:01Z', message: { id: 'm2', model: 'mmodel_latest', usage: { request_id: 'r2', input_tokens: 0, output_tokens: 0, credits: 0, context_usage_ratio: 0 } } },
  ]);
  writeLines(path.join(root, 'logs', 'sessions', 's', 'segments', 'a.jsonl'), [
    { type: 'hook.started', data: { hook_input: { session_id: 'sess1', model: 'MiniMax-M4' } } },
  ]);
  const rows = qoderCli({ QODERCN_CONFIG_DIR: root }, 'cn').scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 20000);
  assert.equal(rows[0].output, 0);
  assert.equal(rows[0].model, 'MiniMax-M4');
});

test('qoder: 窗口缺失时用同模型实测 tokens/credit 换算，换算不了就跳过', () => {
  const root = path.join(tmp(), '.qoder');
  writeLines(path.join(root, 'projects', 'p', 's.jsonl'), [
    { type: 'runtime-config', sessionId: 'sess1', contextWindow: 1000000 },
    { type: 'assistant', sessionId: 'sess1', timestamp: '2026-12-01T10:00:00Z', message: { id: 'm1', model: 'mmodel_latest', usage: { request_id: 'r1', input_tokens: 0, output_tokens: 0, credits: 4, context_usage_ratio: 0.02 } } },
    { type: 'assistant', sessionId: 'sess2', timestamp: '2026-12-01T10:00:01Z', message: { id: 'm2', model: 'mmodel_latest', usage: { request_id: 'r2', input_tokens: 0, output_tokens: 0, credits: 2, context_usage_ratio: 0.01 } } },
    { type: 'assistant', sessionId: 'sess3', timestamp: '2026-12-01T10:00:02Z', message: { id: 'm3', model: 'other-model', usage: { request_id: 'r3', input_tokens: 0, output_tokens: 0, credits: 2, context_usage_ratio: 0.01 } } },
  ]);
  const rows = qoderCli({ QODER_CONFIG_DIR: root }, 'intl').scan();
  // sess1: 0.02 × 1M = 20000；sess2 无窗口 → 2 credits × 5000 tokens/credit = 10000；
  // sess3 的模型没有实测比例，换算不了 → 不写 0、不猜。
  assert.deepEqual(rows.map((r) => [r.dedup, r.input]), [
    ['qd:intl:r1', 20000],
    ['qd:intl:r2', 10000],
  ]);
});

// ---------- Trae ----------

function encryptPages(plain, key) {
  const PAGE = 4096;
  const RESERVE = 80;
  const IV_OFF = PAGE - RESERVE;
  const HMAC_OFF = PAGE - 64;
  const salt = crypto.randomBytes(16);
  const macKey = crypto.pbkdf2Sync(key, Buffer.from(salt.map((b) => b ^ 0x3a)), 2, 32, 'sha512');
  const out = Buffer.alloc(plain.length);
  for (let i = 0; i < plain.length / PAGE; i++) {
    const pageNo = i + 1;
    const start = pageNo === 1 ? 16 : 0;
    const data = plain.subarray(i * PAGE + start, i * PAGE + IV_OFF);
    const iv = crypto.randomBytes(16);
    const c = crypto.createCipheriv('aes-256-cbc', key, iv);
    c.setAutoPadding(false);
    const enc = Buffer.concat([c.update(data), c.final()]);
    const le = Buffer.alloc(4);
    le.writeUInt32LE(pageNo);
    const mac = crypto.createHmac('sha512', macKey).update(enc).update(iv).update(le).digest();
    if (pageNo === 1) salt.copy(out, i * PAGE);
    enc.copy(out, i * PAGE + start);
    iv.copy(out, i * PAGE + IV_OFF);
    mac.copy(out, i * PAGE + HMAC_OFF);
  }
  return out;
}

test('trae: 逐页解密往返一致，密钥不符时整份放弃', () => {
  const key = Buffer.from('3605f6691095a993f03d5009c918352ef5be31ae31e8f000212b81ff058da773', 'hex');
  const plain = crypto.randomBytes(4096 * 3);
  const enc = encryptPages(plain, key);
  const dec = traeDecryptDb(enc, null);
  assert.ok(dec, '密钥正确时应能解出');
  assert.equal(dec.length, plain.length);
  // 第 1 页前 16 字节是明文 salt，解密后补回 SQLite 魔数
  assert.equal(dec.subarray(0, 16).toString('latin1'), 'SQLite format 3\0');
  assert.ok(dec.subarray(16, 4016).equals(plain.subarray(16, 4016)));
  assert.ok(dec.subarray(4096, 8192 - 80).equals(plain.subarray(4096, 8192 - 80)));
  // 换一把密钥：HMAC 校验不过 → 不猜
  assert.equal(traeDecryptDb(encryptPages(plain, crypto.randomBytes(32)), null), null);
});

test('trae: token_usage 映射口径与去重键', () => {
  const rows = traeTurnsToRows([
    {
      turn_id: 't1',
      created_at: 1773410943,
      context: JSON.stringify({
        token_usage: { prompt_tokens: 16401, completion_tokens: 582, reasoning_tokens: 74, cache_read_input_tokens: 14845, cache_creation_input_tokens: 0 },
        persist_user_message_context: { model_info: { model_name: 'minimax-m4__dev', display_model_name: 'MiniMax-M4' } },
      }),
    },
    { turn_id: 't2', created_at: 1773410944, context: JSON.stringify({ token_usage: null }) },
    { turn_id: 't3', created_at: 1773410945, context: JSON.stringify({ token_usage: { prompt_tokens: 0, completion_tokens: 0 } }) },
    { turn_id: 't4', created_at: 'bad', context: JSON.stringify({ token_usage: { prompt_tokens: 5 } }) },
    { turn_id: 't5', created_at: 1773410946, context: '{ not json' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'trae');
  assert.equal(rows[0].model, 'MiniMax-M4');
  assert.equal(rows[0].input, 16401);
  assert.equal(rows[0].output, 582);
  assert.equal(rows[0].cacheRead, 14845);
  assert.equal(rows[0].reasoning, 74);
  assert.equal(rows[0].dedup, 'trae:t1');
  assert.equal(trae({ TRAE_AGENT_DB: path.join(tmp(), 'none.db') }).detect(), false);
  assert.deepEqual(trae({ TRAE_AGENT_DB: path.join(tmp(), 'none.db') }).scan(), []);
});

// ---------- Goose ----------

test('goose: 优先 accumulated 列，整会话快照按 id 覆盖', () => {
  const root = tmp();
  const dbFile = path.join(root, 'data', 'sessions', 'sessions.db');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, model_config_json TEXT, created_at TEXT, provider_name TEXT, accumulated_input_tokens INTEGER, accumulated_output_tokens INTEGER, accumulated_total_tokens INTEGER, input_tokens INTEGER, output_tokens INTEGER)`);
  const ins = db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('s1', JSON.stringify({ model_name: 'claude-opus-5-5' }), '2026-12-01T10:00:00Z', 'anthropic', 1000, 200, 1300, 1, 1);
  ins.run('s2', JSON.stringify({ model_name: 'gpt-5.6' }), '2026-12-01T11:00:00Z', 'openai', 0, 0, 0, 0, 0);
  ins.run('s3', null, '2026-12-01T12:00:00Z', 'openai', 500, 100, 600, 0, 0);
  db.close();

  const p = goose({ GOOSE_PATH_ROOT: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].output, 200);
  assert.equal(rows[0].reasoning, 100);
  assert.equal(rows[0].cacheRead, 0);
  assert.equal(rows[0].model, 'claude-opus-5-5');
  assert.equal(rows[1].model, 'openai');
  // 同一会话再次扫描是同一 dedup 键，采集器会覆盖而不是叠加
  assert.equal(new Set(rows.map((r) => r.dedup)).size, 2);
});

// ---------- Zed ----------

test('zed: 解 zstd blob，以 cumulative 为准并补齐明细缺口', () => {
  const root = tmp();
  const dbFile = path.join(root, 'threads', 'threads.db');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, updated_at TEXT, data_type TEXT, data BLOB)`);
  const ins = db.prepare('INSERT INTO threads VALUES (?, ?, ?, ?)');
  const thread = {
    model: { provider: 'zed.dev', model: 'claude-opus-5-5' },
    updated_at: '2026-12-01T10:00:00Z',
    request_token_usage: { u1: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 } },
    cumulative_token_usage: { input_tokens: 30, output_tokens: 15, cache_read_input_tokens: 300, cache_creation_input_tokens: 60 },
  };
  ins.run('t1', '2026-12-01T10:00:00Z', 'zstd', zlib.zstdCompressSync(Buffer.from(JSON.stringify(thread))));
  ins.run('t2', '2026-12-01T11:00:00Z', 'json', Buffer.from(JSON.stringify({ model: { model: 'gpt-5.6' }, updated_at: '2026-12-01T11:00:00Z', cumulative_token_usage: { input_tokens: 0, output_tokens: 0 } })));
  db.close();

  const p = zed({ ZED_THREADS_DB: dbFile });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 30);
  assert.equal(rows[0].output, 15);
  assert.equal(rows[0].cacheRead, 300);
  assert.equal(rows[0].cacheWrite, 60);
  assert.equal(rows[0].model, 'claude-opus-5-5');
  assert.equal(p.inputIncludesCache, false);
});

// ---------- Droid ----------

test('droid: 读 settings 的整会话累计，模型名归一化', () => {
  const root = tmp();
  const dir = path.join(root, 'sessions', '-Users-me-proj');
  writeJson(path.join(dir, 'abc.settings.json'), {
    model: 'custom:Claude-Opus-4.5-Thinking-[Anthropic]-0',
    providerLockTimestamp: '2026-12-01T10:00:00Z',
    tokenUsage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 800, cacheCreationTokens: 50, thinkingTokens: 30 },
  });
  writeJson(path.join(dir, 'def.settings.json'), {
    model: '',
    providerLockTimestamp: '2026-12-01T11:00:00Z',
    tokenUsage: { inputTokens: 100, outputTokens: 10 },
  });
  writeLines(path.join(dir, 'def.jsonl'), [{ role: 'assistant', content: 'Model: gpt-5.6' }]);
  writeJson(path.join(dir, 'ghi.settings.json'), { model: 'x', tokenUsage: { inputTokens: 0, outputTokens: 0 } });

  const p = droid({ FACTORY_DIR: root });
  assert.equal(p.detect(), true);
  const rows = p.scan();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].model, 'Claude-Opus-4.5-Thinking-0');
  assert.equal(rows[0].input, 1000);
  assert.equal(rows[0].cacheRead, 800);
  assert.equal(rows[0].cacheWrite, 50);
  assert.equal(rows[0].reasoning, 30);
  assert.equal(rows[1].model, 'gpt-5.6');
  assert.equal(p.inputIncludesCache, false);
});

// ---------- 注册表 ----------

test('注册表: 没装的 Agent detect 为 false，id 唯一', () => {
  const ps = createParsers({});
  const ids = ps.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'id 必须唯一');
  for (const p of ps) {
    assert.equal(typeof p.detect, 'function');
    assert.equal(typeof p.scan, 'function');
    assert.equal(typeof p.label, 'string');
    assert.equal(typeof p.subscription, 'boolean');
    assert.equal(typeof p.inputIncludesCache, 'boolean');
  }
  assert.ok(UNSUPPORTED.length > 0);
  for (const u of UNSUPPORTED) {
    assert.ok(u.id && u.label && u.reason);
    assert.ok(!ids.includes(u.id), `不支持列表不应与已实现 id 重复: ${u.id}`);
  }
});

test('注册表: 全部 parser 在空环境下 scan 不抛异常', () => {
  const empty = tmp();
  const env = {
    GEMINI_DIR: path.join(empty, 'gemini'),
    DSH_HOME: path.join(empty, 'dsh'),
    WORKBUDDY_HOME: path.join(empty, 'wb'),
    CLAUDE_CONFIG_DIR: path.join(empty, 'cc'),
    CODEX_HOME: path.join(empty, 'codex'),
    XDG_DATA_HOME: path.join(empty, 'data'),
    XDG_CONFIG_HOME: path.join(empty, 'config'),
    ZCODE_DATA_DIR: path.join(empty, 'zcode'),
    CLINE_DATA_DIR: path.join(empty, 'cline'),
    KIMI_SHARE_DIR: path.join(empty, 'kimi'),
    KIMI_CODE_HOME: path.join(empty, 'kimi-code'),
    COPILOT_HOME: path.join(empty, 'copilot'),
    MINIMAX_DATA_DIR: path.join(empty, 'minimax'),
    PI_CODING_AGENT_SESSION_DIR: path.join(empty, 'pi'),
    OMP_SESSION_DIR: path.join(empty, 'omp'),
    CODEBUDDY_HOME: path.join(empty, 'codebuddy'),
    QWEN_HOME: path.join(empty, 'qwen'),
    AMP_DATA_DIR: path.join(empty, 'amp'),
    GROK_HOME: path.join(empty, 'grok'),
    QODER_CONFIG_DIR: path.join(empty, '.qoder'),
    QODERCN_CONFIG_DIR: path.join(empty, '.qoder-cn'),
    TRAE_AGENT_DB: path.join(empty, 'trae.db'),
    GOOSE_PATH_ROOT: path.join(empty, 'goose'),
    GOOSE_DB: path.join(empty, 'goose.db'),
    ZED_THREADS_DB: path.join(empty, 'zed.db'),
    FACTORY_DIR: path.join(empty, 'factory'),
    MIMOCODE_DB: path.join(empty, 'mimocode.db'),
    MIMOCODE_HOME: path.join(empty, 'mimocode-home'),
    STEP_CODING_AGENT_SESSION_DIR: path.join(empty, 'stepcode'),
    STEP_CODING_AGENT_DIR: path.join(empty, 'stepcode-agent'),
  };
  for (const p of createParsers(env)) {
    assert.equal(p.detect(), false, `${p.id} 在空环境下应 detect=false`);
    assert.deepEqual(p.scan(), [], `${p.id} 在空环境下应返回空数组`);
  }
});

test('汇总器: 缓存命中率按 inputIncludesCache 正确区分口径', () => {
  const s = summarizeRows(
    [
      // antigravity: inputIncludesCache=false -> promptInput = 200 + 800 = 1000 -> hit = 0.8
      {
        source: 'antigravity',
        ts: 1700000000000,
        day: '2026-12-08',
        model: 'gemini-4-hydrogen',
        input_tokens: 200,
        output_tokens: 50,
        cache_read: 800,
        cache_write: 0,
        reasoning: 0,
      },
      // workbuddy: inputIncludesCache=true -> uncached = 1000 - 900 = 100, promptInput = 1000 -> hit = 0.9
      {
        source: 'workbuddy',
        ts: 1700000001000,
        day: '2026-12-08',
        model: 'glm-5.4',
        input_tokens: 1000,
        output_tokens: 20,
        cache_read: 900,
        cache_write: 0,
        reasoning: 0,
      },
    ],
    '2026-12-08',
  );
  // 合并总计: cacheRead = 1700, promptInput = 1000 + 1000 = 2000 -> 0.85
  assert.equal(s.today.cacheHitRate, 0.85);
  assert.equal(s.sources.find((x) => x.name === 'antigravity')?.cacheHitRate, 0.8);
  assert.equal(s.sources.find((x) => x.name === 'workbuddy')?.cacheHitRate, 0.9);

  const empty = summarizeRows([], '2026-12-08');
  assert.equal(empty.today.cacheHitRate, null);
});

// ---------- 实时速率探测 ----------

test('lib: setWalkMinMtime 只过滤旧文件且结束后可完整恢复', () => {
  const root = tmp();
  const oldFile = path.join(root, 'old.jsonl');
  const newFile = path.join(root, 'new.jsonl');
  fs.writeFileSync(oldFile, '{}\n');
  fs.writeFileSync(newFile, '{}\n');
  const nowSec = Date.now() / 1000;
  fs.utimesSync(oldFile, nowSec - 600, nowSec - 600);
  fs.utimesSync(newFile, nowSec, nowSec);

  setWalkMinMtime(Date.now() - 60_000);
  try {
    const recent = walk(root, (p) => p.endsWith('.jsonl'));
    assert.deepEqual(recent, [newFile]);
  } finally {
    setWalkMinMtime(0);
  }
  const all = walk(root, (p) => p.endsWith('.jsonl')).sort();
  assert.deepEqual(all, [newFile, oldFile].sort());
});

test('live-speed: SpeedTracker 基线建立、流式增量累加与滑动窗口衰减归零', () => {
  const tracker = new SpeedTracker({ windowMs: 12_000, minSpanSec: 2.0, pollSec: 1.5, maxEventAgeMs: 120_000 });
  const labels = new Map([['antigravity', 'Antigravity']]);
  const t0 = 1_700_000_000_000;

  // 首轮建立基线，历史行不计入实时速度
  const s0 = tracker.ingest(
    [{ source: 'antigravity', ts: t0 - 1000, model: 'gemini', output: 500, reasoning: 0, dedup: 'd0' }],
    t0,
    labels,
  );
  assert.equal(s0.tokPerSec, 0);
  assert.equal(s0.active, false);

  // 新消息到达（100 output tokens），首拍按 minSpanSec=2.0s -> 50 tok/s
  const s1 = tracker.ingest(
    [
      { source: 'antigravity', ts: t0 - 1000, model: 'gemini', output: 500, reasoning: 0, dedup: 'd0' },
      { source: 'antigravity', ts: t0 + 1500, model: 'gemini', output: 100, reasoning: 0, dedup: 'd1' },
    ],
    t0 + 1500,
    labels,
  );
  assert.equal(s1.tokPerSec, 50);
  assert.equal(s1.active, true);
  assert.equal(s1.source, 'Antigravity');
  assert.equal(s1.windowTokens, 100);

  // 同一 dedup 流式增长到 240（增量 +140，窗口累计 240，age=1.5s, span=3.0s -> 80 tok/s）
  const s2 = tracker.ingest(
    [{ source: 'antigravity', ts: t0 + 3000, model: 'gemini', output: 240, reasoning: 0, dedup: 'd1' }],
    t0 + 3000,
    labels,
  );
  assert.equal(s2.windowTokens, 240);
  assert.equal(s2.tokPerSec, 80);

  // 超过 12s 窗口后所有事件过期，自动归零
  const s3 = tracker.ingest([], t0 + 16_000, labels);
  assert.equal(s3.tokPerSec, 0);
  assert.equal(s3.active, false);
  assert.equal(s3.windowTokens, 0);
});

// ---------- 点工具筛模型 & CSV 导出 ----------

test('汇总器: 每个来源保留各自的模型明细并按 total 降序', () => {
  const s = summarizeRows(
    [
      { source: 'antigravity', ts: 1700000000000, day: '2026-12-08', model: 'gemini-4-hydrogen', input_tokens: 100, output_tokens: 50, cache_read: 0, cache_write: 0, reasoning: 0 },
      { source: 'antigravity', ts: 1700000001000, day: '2026-12-08', model: 'claude-opus-5-5', input_tokens: 500, output_tokens: 200, cache_read: 0, cache_write: 0, reasoning: 0 },
      { source: 'dsh', ts: 1700000002000, day: '2026-12-08', model: 'deepseek-chat', input_tokens: 300, output_tokens: 100, cache_read: 0, cache_write: 0, reasoning: 0 },
    ],
    '2026-12-08',
  );
  const todayRange = s.ranges.find((r) => r.key === 'today');
  const ag = todayRange.sources.find((x) => x.name === 'antigravity');
  const dsh = todayRange.sources.find((x) => x.name === 'dsh');
  assert.equal(ag.models.length, 2);
  assert.ok(ag.models[0].total >= ag.models[1].total);
  assert.equal(dsh.models.length, 1);
  assert.ok(dsh.models.every((m) => m.key !== 'gemini-4-hydrogen'));
});

test('汇总器: buildCsvRows 与 formatCsv 按日/来源/模型汇总并正确转义', () => {
  const csvRows = buildCsvRows([
    { source: 'dsh', ts: 1700000000000, day: '2026-12-07', model: 'deepseek-chat', input_tokens: 1000, output_tokens: 200, cache_read: 500, cache_write: 0, reasoning: 0 },
    { source: 'dsh', ts: 1700000001000, day: '2026-12-07', model: 'deepseek-chat', input_tokens: 2000, output_tokens: 300, cache_read: 100, cache_write: 0, reasoning: 0 },
    { source: 'antigravity', ts: 1700000002000, day: '2026-12-08', model: 'custom,"model"', input_tokens: 100, output_tokens: 50, cache_read: 0, cache_write: 0, reasoning: 10 },
  ]);
  assert.equal(csvRows.length, 2);
  assert.equal(csvRows[0].date, '2026-12-08');
  assert.equal(csvRows[0].billingMode, 'subscription');
  assert.equal(csvRows[1].requests, 2);
  assert.equal(csvRows[1].input, 3000);
  assert.equal(csvRows[1].output, 500);
  assert.equal(csvRows[1].cacheRead, 600);
  assert.equal(csvRows[1].billingMode, 'metered');

  const csv = formatCsv(csvRows);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV 应包含 UTF-8 BOM');
  const lines = csv.slice(1).trim().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'date,source,source_label,billing_mode,model,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,reasoning_tokens,total_tokens,cost_usd');
  assert.ok(lines[1].includes('"custom,""model"""'));
});

test('汇总器: cacheStats=false 的来源不进缓存命中率分母，但照常计价', () => {
  const s = summarizeRows([
    { source: 'qoder', ts: 1700000000000, day: '2026-12-08', model: 'minimax-m4', input_tokens: 1000, output_tokens: 0, cache_read: 0, cache_write: 0, reasoning: 0 },
    { source: 'antigravity', ts: 1700000001000, day: '2026-12-08', model: 'gemini-4-hydrogen', input_tokens: 100, output_tokens: 0, cache_read: 900, cache_write: 0, reasoning: 0 },
  ]);
  // qoder 的 1000 不进分母 → 命中率只看 antigravity：900 / (100 + 900)
  assert.equal(s.total.cacheHitRate, 0.9);
  // 计价照旧：qoder 的输入按未命中缓存计价
  assert.ok(s.total.cost > 0);
  assert.equal(s.total.input, 1100);
});

test('定价: doubao-seed-code 按输入长度分档，整笔请求用同一档单价', () => {
  const row = (input, output) => ({
    source: 'trae',
    ts: 1700000000000,
    model: 'doubao-seed-code',
    input_tokens: input,
    output_tokens: output,
    cache_read: 0,
    cache_write: 0,
    reasoning: 0,
  });
  const opts = { inputIncludesCache: true };
  const near = (a, b) => Math.abs(a - b) < 1e-9;

  // ≤32k：¥1.2 / ¥8
  assert.ok(near(costOf(row(1000, 1000), opts).cost, (1000 * 0.169 + 1000 * 1.127) / 1e6));
  // 恰好 32k 仍归第一档
  assert.ok(near(costOf(row(32000, 0), opts).cost, (32000 * 0.169) / 1e6));
  // (32k,128k]：¥1.4 / ¥12
  assert.ok(near(costOf(row(40000, 1000), opts).cost, (40000 * 0.1972 + 1000 * 1.6901) / 1e6));
  // (128k,256k]：¥2.8 / ¥16
  assert.ok(near(costOf(row(200000, 1000), opts).cost, (200000 * 0.3944 + 1000 * 2.2535) / 1e6));
  // input 不含缓存时，档位按完整输入长度（1000 + 200000）判定
  assert.ok(
    near(
      costOf({ ...row(1000, 0), cache_read: 200000 }, { inputIncludesCache: false }).cost,
      (1000 * 0.3944) / 1e6,
    ),
  );
});

test('trae: WAL salt 失配时停止回放，不把上一轮旧帧覆写到新页上', () => {
  const key = Buffer.from('3605f6691095a993f03d5009c918352ef5be31ae31e8f000212b81ff058da773', 'hex');
  const PAGE = 4096;
  const RESERVE = 80;
  const IV_OFF = PAGE - RESERVE;
  const HMAC_OFF = PAGE - 64;
  const FRAME_HDR = 24;
  const WAL_HDR = 32;

  const basePlain = Buffer.alloc(PAGE * 2, 0x11);
  const encDb = encryptPages(basePlain, key);
  const salt = encDb.subarray(0, 16);
  const macKey = crypto.pbkdf2Sync(key, Buffer.from(salt.map((b) => b ^ 0x3a)), 2, 32, 'sha512');

  const encPage = (pageNo, contentBuf) => {
    const start = pageNo === 1 ? 16 : 0;
    const data = contentBuf.subarray(start, IV_OFF);
    const iv = crypto.randomBytes(16);
    const c = crypto.createCipheriv('aes-256-cbc', key, iv);
    c.setAutoPadding(false);
    const enc = Buffer.concat([c.update(data), c.final()]);
    const le = Buffer.alloc(4);
    le.writeUInt32LE(pageNo);
    const mac = crypto.createHmac('sha512', macKey).update(enc).update(iv).update(le).digest();
    const out = Buffer.alloc(PAGE);
    if (pageNo === 1) salt.copy(out, 0);
    enc.copy(out, start);
    iv.copy(out, IV_OFF);
    mac.copy(out, HMAC_OFF);
    return out;
  };

  // WAL 头：magic=0x377f0682, pageSize=4096, 当前 salt=0xaaaa...
  const wal = Buffer.alloc(WAL_HDR + 2 * (FRAME_HDR + PAGE));
  wal.writeUInt32BE(0x377f0682, 0);
  wal.writeUInt32BE(3007000, 4);
  wal.writeUInt32BE(PAGE, 8);
  const curSalt = Buffer.from('aaaaaaaa11111111', 'hex');
  const staleSalt = Buffer.from('bbbbbbbb22222222', 'hex');
  curSalt.copy(wal, 16);

  // 帧 0（当前轮有效提交）：把第 2 页写成 0x22
  const f0 = WAL_HDR;
  wal.writeUInt32BE(2, f0);
  wal.writeUInt32BE(2, f0 + 4);
  curSalt.copy(wal, f0 + 8);
  encPage(2, Buffer.alloc(PAGE, 0x22)).copy(wal, f0 + FRAME_HDR);

  // 帧 1（上一轮残留旧提交，salt 不匹配但 HMAC 合法）：试图把第 2 页覆写成 0x99
  const f1 = WAL_HDR + FRAME_HDR + PAGE;
  wal.writeUInt32BE(2, f1);
  wal.writeUInt32BE(2, f1 + 4);
  staleSalt.copy(wal, f1 + 8);
  encPage(2, Buffer.alloc(PAGE, 0x99)).copy(wal, f1 + FRAME_HDR);

  const dec = traeDecryptDb(encDb, wal);
  assert.ok(dec);
  assert.equal(dec[PAGE + 10], 0x22);
});

test('qoder: 桌面端同一 message.id 先 0 credits 后正 credits 时保留后者', () => {
  const root = path.join(tmp(), '.qoder');
  writeLines(path.join(root, 'projects', 'p', 's.jsonl'), [
    { type: 'runtime-config', sessionId: 'sess1', contextWindow: 1000000 },
    { type: 'assistant', sessionId: 'sess1', timestamp: '2026-12-01T10:00:00Z', message: { id: 'm1', model: 'mmodel_latest', usage: { request_id: 'r1', input_tokens: 0, output_tokens: 0, credits: 0, context_usage_ratio: 0 } } },
    { type: 'assistant', sessionId: 'sess1', timestamp: '2026-12-01T10:00:01Z', message: { id: 'm1', model: 'mmodel_latest', usage: { request_id: 'r1', input_tokens: 0, output_tokens: 0, credits: 3, context_usage_ratio: 0.03 } } },
  ]);
  const rows = qoderCli({ QODER_CONFIG_DIR: root }, 'intl').scan();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].input, 30000);
});

test('注册表: 全部 parser 均实现 watchPaths 且空环境不抛异常', () => {
  const emptyEnv = { HOME: tmp(), XDG_DATA_HOME: tmp(), VSCODE_USER_DIRS: tmp() };
  for (const p of createParsers(emptyEnv)) {
    assert.equal(typeof p.watchPaths, 'function', `${p.id} 缺少 watchPaths`);
    assert.ok(Array.isArray(p.watchPaths()), `${p.id}.watchPaths() 应返回数组`);
  }
});
