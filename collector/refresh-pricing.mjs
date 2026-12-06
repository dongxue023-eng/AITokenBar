#!/usr/bin/env node
// 可选：从 LiteLLM 聚合定价表拉取各家模型的公开挂牌价，写成本地缓存。
// 只在内置官方表查不到的模型上兜底使用 —— 内置表永远优先，联网不会覆盖它。
// 断网、不运行本脚本、或 AITOKENBAR_OFFLINE=1（兼容旧名 LUMEN_OFFLINE），AITokenBar 照常工作（用内置官方价）。
//
// 网络边界：全程只有一个只读 GET，目标仅 raw.githubusercontent.com 的公开 JSON。
//           不带任何用量数据、不读凭据、不上传任何东西。
//
// 用法：
//   node collector/refresh-pricing.mjs             缓存超过 12 小时才发请求
//   node collector/refresh-pricing.mjs --force     忽略过期时间，走 ETag 条件检查（App 启动调用）
//   node collector/refresh-pricing.mjs --if-stale  只在过期时刷新，否则静默退出（常驻定时调用）
// 环境：AITOKENBAR_OFFLINE=1（兼容旧名 LUMEN_OFFLINE）时直接退出，不发任何请求。

import fs from 'node:fs';
import path from 'node:path';
import { normalizeModelName, LITELLM_CACHE_PATH } from './pricing.mjs';

const SOURCE =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

/** 缓存有效期（12 小时）：超过才在 --if-stale 模式下发请求。 */
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** 放宽后的后台超时：不阻塞前端 UI，慢网络下尽量等完。 */
const TIMEOUT_MS = Number(process.env.AITOKENBAR_PRICING_TIMEOUT_MS ?? process.env.LUMEN_PRICING_TIMEOUT_MS) || 30_000;

function readCache() {
  try {
    return JSON.parse(fs.readFileSync(LITELLM_CACHE_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function isFresh(cache) {
  if (!cache || !cache.fetchedAt) return false;
  const t = Date.parse(cache.fetchedAt);
  if (!Number.isFinite(t)) return false;
  return Date.now() - t < MAX_AGE_MS;
}

function out(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function writeCache(doc) {
  const dir = path.dirname(LITELLM_CACHE_PATH);
  fs.mkdirSync(dir, { recursive: true });
  // 先写临时文件再改名，避免读到写了一半的缓存。
  const tmp = `${LITELLM_CACHE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(doc) + '\n');
  fs.renameSync(tmp, LITELLM_CACHE_PATH);
}

async function main() {
  if ((process.env.AITOKENBAR_OFFLINE ?? process.env.LUMEN_OFFLINE) === '1') {
    out({ ok: false, skipped: 'AITOKENBAR_OFFLINE=1' });
    return;
  }

  const force = process.argv.includes('--force');
  const ifStale = process.argv.includes('--if-stale');
  const cache = readCache();

  if (!force && isFresh(cache)) {
    // 缓存还新鲜：不发任何请求。App 启动走这条路径，几乎零开销。
    if (!ifStale) out({ ok: true, skipped: 'fresh', fetchedAt: cache.fetchedAt });
    return;
  }

  const started = Date.now();
  const headers = { accept: 'application/json' };
  // ETag 条件请求：价格表没变就返回 304，不重下 800 KB。这是「几秒完成」的关键。
  if (cache && cache.etag) headers['if-none-match'] = cache.etag;

  let res;
  try {
    res = await fetch(SOURCE, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    // 超时或断网：保留旧缓存不动，下次启动再试。
    out({ ok: false, error: String(e && e.message ? e.message : e), keptCache: Boolean(cache) });
    process.exitCode = 1;
    return;
  }

  if (res.status === 304) {
    // 内容没变：只更新 fetchedAt，让 12 小时窗口重新计时。
    const next = {
      ...cache,
      etag: res.headers.get('etag') || cache.etag || null,
      fetchedAt: new Date().toISOString(),
    };
    writeCache(next);
    out({ ok: true, unchanged: true, ms: Date.now() - started, fetchedAt: next.fetchedAt });
    return;
  }

  if (!res.ok) {
    out({ ok: false, error: `HTTP ${res.status}`, keptCache: Boolean(cache) });
    process.exitCode = 1;
    return;
  }

  let raw;
  try {
    raw = await res.json();
  } catch (e) {
    out({ ok: false, error: `bad JSON: ${String(e && e.message)}`, keptCache: Boolean(cache) });
    process.exitCode = 1;
    return;
  }

  const models = {};
  let kept = 0;
  for (const [name, v] of Object.entries(raw)) {
    if (!v || typeof v !== 'object') continue;
    const inP = v.input_cost_per_token;
    const outP = v.output_cost_per_token;
    if (typeof inP !== 'number' && typeof outP !== 'number') continue;

    const key = normalizeModelName(name);
    if (!key || key === 'sample_spec') continue;
    // 同名冲突时保留先出现的（LiteLLM 里靠前的通常是官方直营条目）
    if (models[key]) continue;

    models[key] = {
      label: name,
      vendor: typeof v.litellm_provider === 'string' ? v.litellm_provider : '',
      input: typeof inP === 'number' ? inP * 1e6 : 0,
      output: typeof outP === 'number' ? outP * 1e6 : 0,
      cacheRead:
        typeof v.cache_read_input_token_cost === 'number'
          ? v.cache_read_input_token_cost * 1e6
          : null,
      cacheWrite:
        typeof v.cache_creation_input_token_cost === 'number'
          ? v.cache_creation_input_token_cost * 1e6
          : null,
    };
    kept++;
  }

  writeCache({
    fetchedAt: new Date().toISOString(),
    source: SOURCE,
    etag: res.headers.get('etag') || null,
    models,
  });

  out({ ok: true, models: kept, ms: Date.now() - started, path: LITELLM_CACHE_PATH });
}

main().catch((e) => {
  out({ ok: false, error: String(e && e.message ? e.message : e) });
  process.exitCode = 1;
});
