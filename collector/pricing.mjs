// AITokenBar 定价表 —— 官方 API 挂牌价（USD / 1M tokens）。
//
// 两层数据源：
//   1. OFFICIAL_PRICING：手工核对过的官方挂牌价，每条带来源 URL 与核对日期。这是唯一真源。
//   2. LiteLLM 聚合表缓存（pricing-litellm.json）：由 refresh-pricing.mjs 可选拉取，
//      只在内置表查不到时兜底。断网时没有这个文件也能正常工作。
//
// 重要语义：订阅制产品（Antigravity、WorkBuddy、Claude Code、Codex 等）不是按 token 计费。
// 这里算出的是「等价 API 成本」——即同样用量若走官方 API 需要多少钱，不代表实际账单。
// UI 上必须区分这两者。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PRICING_AS_OF = '2026-12-06';

const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'AITokenBar');
export const LITELLM_CACHE_PATH = path.join(DATA_DIR, 'pricing-litellm.json');

/** USD per 1M tokens */
export const OFFICIAL_PRICING = {
  // ---- DeepSeek（api-docs.deepseek.com/quick_start/pricing）----
  // deepseek-flash 即 DeepSeek-V4.1-Flash-1017。旧名 deepseek-v4-flash 已退役，
  // 请求由 V4.1-Flash-1017 服务并按 Flash 价计费。
  // 有峰谷分时：peak 为 01:00–04:00 与 06:00–10:00 UTC（周一至周五，剔除中国法定节假日），
  // 其余为 off-peak，off-peak 为 peak 的一半。
  'deepseek-flash': {
    vendor: 'DeepSeek',
    label: 'DeepSeek V4.1 Flash',
    input: 0.3,
    output: 1.2,
    cacheRead: 0.006,
    cacheWrite: null,
    peakInput: 0.3,
    peakOutput: 1.2,
    peakCacheRead: 0.006,
    offPeakInput: 0.15,
    offPeakOutput: 0.6,
    offPeakCacheRead: 0.003,
    timeOfUse: true,
    source: 'https://api-docs.deepseek.com/quick_start/pricing',
  },
  'deepseek-v4-pro': {
    vendor: 'DeepSeek',
    label: 'DeepSeek V4 Pro',
    input: 1.32,
    output: 3.96,
    cacheRead: 0.044,
    cacheWrite: null,
    peakInput: 1.32,
    peakOutput: 3.96,
    peakCacheRead: 0.044,
    offPeakInput: 0.66,
    offPeakOutput: 1.98,
    offPeakCacheRead: 0.022,
    timeOfUse: true,
    source: 'https://api-docs.deepseek.com/quick_start/pricing',
  },

  // ---- Google（Gemini API 挂牌价，经 LiteLLM 交叉核对）----
  'gemini-4-hydrogen': {
    vendor: 'Google',
    label: 'Gemini 4 Hydrogen',
    input: 1.5,
    output: 7.5,
    cacheRead: 0.075,
    cacheWrite: null,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
  },
  'gemini-4-neon': {
    vendor: 'Google',
    label: 'Gemini 4 Neon',
    input: 3.0,
    output: 15.0,
    cacheRead: 0.15,
    cacheWrite: null,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
  },

  // ---- Anthropic（经 LiteLLM 交叉核对）----
  'claude-opus-5-5': {
    vendor: 'Anthropic',
    label: 'Claude Opus 5.5',
    input: 4.0,
    output: 20.0,
    cacheRead: 0.2,
    cacheWrite: 5.0,
    source: 'https://www.anthropic.com/pricing',
  },

  // ---- MiniMax（platform.minimax.io/docs/pricing/overview，海外价）----
  'minimax-m4': {
    vendor: 'MiniMax',
    label: 'MiniMax M4',
    input: 0.8,
    output: 3.1,
    cacheRead: 0.05,
    cacheWrite: null,
    source: 'https://platform.minimax.io/docs/pricing/overview',
  },
  // M2.7 已从 MiniMax 现价页下架（现价页只剩 M4 / M3.1-Flash），
  // 此为下架前的官方挂牌价，与 LiteLLM 里官方转发条目（novita / together_ai）一致。
  'minimax-m2.7': {
    vendor: 'MiniMax',
    label: 'MiniMax M2.7',
    input: 0.3,
    output: 1.2,
    cacheRead: 0.06,
    cacheWrite: null,
    source: 'https://platform.minimax.io/docs/pricing/overview',
  },

  // ---- Z.ai / 智谱 GLM（docs.z.ai/guides/overview/pricing）----
  // 缓存写入官方标注为「限时免费」，按 0 计（cacheWrite: null）。
  'glm-5.4': {
    vendor: 'Z.ai',
    label: 'GLM 5.4',
    input: 1.4,
    output: 4.4,
    cacheRead: 0.26,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5.3': {
    vendor: 'Z.ai',
    label: 'GLM 5.3',
    input: 1.4,
    output: 4.4,
    cacheRead: 0.26,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5.2': {
    vendor: 'Z.ai',
    label: 'GLM 5.2',
    input: 1.4,
    output: 4.4,
    cacheRead: 0.26,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5.1': {
    vendor: 'Z.ai',
    label: 'GLM 5.1',
    input: 1.4,
    output: 4.4,
    cacheRead: 0.26,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5': {
    vendor: 'Z.ai',
    label: 'GLM 5',
    input: 1,
    output: 3.2,
    cacheRead: 0.2,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5.3-flash': {
    vendor: 'Z.ai',
    label: 'GLM 5.3 Flash',
    input: 0.15,
    output: 0.5,
    cacheRead: 0.03,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-5.3-flashx': {
    vendor: 'Z.ai',
    label: 'GLM 5.3 FlashX',
    input: 0.37,
    output: 1.25,
    cacheRead: 0.075,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-4.7': {
    vendor: 'Z.ai',
    label: 'GLM 4.7',
    input: 0.6,
    output: 2.2,
    cacheRead: 0.11,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-4.6': {
    vendor: 'Z.ai',
    label: 'GLM 4.6',
    input: 0.6,
    output: 2.2,
    cacheRead: 0.11,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },
  'glm-4.7-flashx': {
    vendor: 'Z.ai',
    label: 'GLM 4.7 FlashX',
    input: 0.07,
    output: 0.4,
    cacheRead: 0.01,
    cacheWrite: null,
    source: 'https://docs.z.ai/guides/overview/pricing',
  },

  // ---- 小米 MiMo（mimo.mi.com/docs/price，海外美元价）----
  // 国内价为 ¥3.00 / ¥0.025 / ¥6.00（pro 实时推理），此处统一用海外价。
  'mimo-v2.6-pro': {
    vendor: 'Xiaomi',
    label: 'MiMo V2.6 Pro',
    input: 0.435,
    output: 0.87,
    cacheRead: 0.0036,
    cacheWrite: null,
    source: 'https://mimo.mi.com/docs/price',
  },
  'mimo-v2.6-flash': {
    vendor: 'Xiaomi',
    label: 'MiMo V2.6 Flash',
    input: 0.14,
    output: 0.28,
    cacheRead: 0.0028,
    cacheWrite: null,
    source: 'https://mimo.mi.com/docs/price',
  },
  'mimo-v2.6-pro-ultraspeed': {
    vendor: 'Xiaomi',
    label: 'MiMo V2.6 Pro Ultraspeed',
    input: 4.35,
    output: 8.7,
    cacheRead: 0.036,
    cacheWrite: null,
    source: 'https://mimo.mi.com/docs/price',
  },

  // ---- 字节跳动 豆包 Seed-Code（火山方舟 / TRAE 企业版计费文档）----
  // 官方按输入长度分档（元/百万 tokens），整笔请求统一用该档单价，未公布缓存价：
  //   ≤32k 1.2 / 8；(32k,128k] 1.4 / 12；(128k,256k] 2.8 / 16。
  // 美元价按 1 USD ≈ 7.1 CNY 折算。
  'doubao-seed-code': {
    vendor: 'ByteDance',
    label: 'Doubao Seed Code',
    input: 0.169,
    output: 1.127,
    cacheRead: null,
    cacheWrite: null,
    tiers: [
      { maxInput: 32_000, input: 0.169, output: 1.127 },
      { maxInput: 128_000, input: 0.1972, output: 1.6901 },
      { maxInput: Infinity, input: 0.3944, output: 2.2535 },
    ],
    source: 'https://docs.volcengine.com/docs/86677/2387327',
  },

  // ---- 阶跃星辰 StepFun（platform.stepfun.com/docs/zh/guides/pricing/details）----
  // 官方以人民币计价：输入 ¥7 / 缓存命中 ¥0.70 / 输出 ¥20（每百万 tokens）。
  // 此处按 OpenRouter 同模型美元挂牌价 $1.00 / $0.10 / $2.70 记，避免引入汇率假设。
  'step-5': {
    vendor: 'StepFun',
    label: 'Step 5',
    input: 1,
    output: 2.7,
    cacheRead: 0.1,
    cacheWrite: null,
    source: 'https://platform.stepfun.com/docs/zh/guides/pricing/details',
  },
  'step-5-preview': {
    vendor: 'StepFun',
    label: 'Step 5 Preview',
    input: 1,
    output: 2.7,
    cacheRead: 0.1,
    cacheWrite: null,
    source: 'https://platform.stepfun.com/docs/zh/guides/pricing/details',
  },
};

/** 日志里的内部代号 → 官方定价键。 */
export const MODEL_ALIASES = {
  'seed-code': 'doubao-seed-code',
  'deepseek-v4.1-flash': 'deepseek-flash',
  'deepseek-v4-flash': 'deepseek-flash',
  'gemini-4-hydrogen-high': 'gemini-4-hydrogen',
  'gemini-4-hydrogen-medium': 'gemini-4-hydrogen',
  'gemini-4-hydrogen-tiered-high': 'gemini-4-hydrogen',
  'gemini-4-neon-high': 'gemini-4-neon',
  'gemini-4-neon-medium': 'gemini-4-neon',
  'claude-opus-5-5-high': 'claude-opus-5-5',
  'claude-opus-5-5-medium': 'claude-opus-5-5',
};

/** 订阅制来源：算出的金额是等价 API 成本，不是实际账单。 */
export const SUBSCRIPTION_SOURCES = new Set(['antigravity', 'workbuddy', 'trae']);

const EFFORT_SUFFIX = /-(high|medium|low|tiered-high|tiered-medium|minimal|xhigh)$/;
const DATE_SUFFIX = /-(20\d{2})-?(\d{2})-?(\d{2})$/;
const PROVIDER_PREFIX =
  /^(anthropic|openai|google|gemini|vertex_ai|vertex|bedrock|openrouter|azure|azure_ai|xai|moonshot|deepseek|minimax|zai|zhipu|stepfun|step|xiaomi|mimo|meta|mistral|cohere|qwen|alibaba|github_copilot|copilot)\//;

/**
 * 归一化模型名，用于查表：
 * 去厂商前缀、去日期后缀、去推理强度档位、去 @latest 之类的标签。
 */
export function normalizeModelName(raw) {
  if (!raw) return '';
  let name = String(raw).trim().toLowerCase();
  name = name.replace(PROVIDER_PREFIX, '');
  name = name.replace(/@[^/]*$/, '');
  name = name.replace(DATE_SUFFIX, '');
  name = name.replace(EFFORT_SUFFIX, '');
  return name;
}

// ---------- LiteLLM 兜底缓存 ----------

let litellmCache; // undefined = 未加载；null = 无缓存

export function loadLiteLLM() {
  if (litellmCache !== undefined) return litellmCache;
  try {
    const doc = JSON.parse(fs.readFileSync(LITELLM_CACHE_PATH, 'utf8'));
    litellmCache = doc && doc.models ? doc : null;
  } catch {
    litellmCache = null;
  }
  return litellmCache;
}

export function litellmFetchedAt() {
  const c = loadLiteLLM();
  return c && c.fetchedAt ? c.fetchedAt : null;
}

/** 归一化后的官方键索引，避免每次线性扫描。 */
let officialIndex;
function getOfficialIndex() {
  if (officialIndex) return officialIndex;
  officialIndex = new Map();
  for (const k of Object.keys(OFFICIAL_PRICING)) {
    officialIndex.set(normalizeModelName(k), k);
  }
  for (const [alias, target] of Object.entries(MODEL_ALIASES)) {
    officialIndex.set(normalizeModelName(alias), target);
  }
  return officialIndex;
}

/**
 * 归一化模型名，返回定价键或 null。
 * 先查内置官方表，再查 LiteLLM 兜底缓存。
 */
export function resolveModel(rawName) {
  const name = normalizeModelName(rawName);
  if (!name) return null;

  const official = getOfficialIndex().get(name);
  if (official) return official;

  const cache = loadLiteLLM();
  if (cache && cache.models && cache.models[name]) return `litellm:${name}`;
  return null;
}

/** 取定价条目。key 可以是官方键，也可以是 `litellm:<归一化名>`。 */
export function getPricing(key) {
  if (!key) return null;
  if (OFFICIAL_PRICING[key]) return OFFICIAL_PRICING[key];
  if (key.startsWith('litellm:')) {
    const cache = loadLiteLLM();
    const e = cache && cache.models && cache.models[key.slice(8)];
    if (!e) return null;
    return {
      vendor: e.vendor || '',
      label: e.label || key.slice(8),
      input: e.input,
      output: e.output,
      cacheRead: e.cacheRead,
      cacheWrite: e.cacheWrite,
      source: 'https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json',
    };
  }
  return null;
}

/**
 * DeepSeek 峰谷判定。peak = 01:00–04:00 与 06:00–10:00 UTC，
 * 周一至周五，剔除中国法定节假日。此处不含节假日表，节假日按 off-peak 处理（偏保守，
 * 会低估成本而非高估）。
 */
export function isPeak(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay(); // 0=周日
  if (day === 0 || day === 6) return false;
  const h = d.getUTCHours();
  return (h >= 1 && h < 4) || (h >= 6 && h < 10);
}

/**
 * 计算单条记录实际未命中缓存的输入 token 数（用于计费和缓存命中率分母）。
 */
export function uncachedInputOf(row, opts = {}) {
  const input = Number(row.input_tokens) || 0;
  const cacheRead = Number(row.cache_read) || 0;
  const includesCache =
    opts.inputIncludesCache !== undefined
      ? opts.inputIncludesCache
      : row.source === 'workbuddy';
  return includesCache ? Math.max(0, input - cacheRead) : input;
}

/**
 * 计算单条记录的成本（USD）。row 为数据库行，字段名与 usage 表一致。
 * @param {object} row
 * @param {{inputIncludesCache?: boolean}} [opts] 该来源的 input 是否已含缓存读取。
 *        不传时回退到按 source 名判断（兼容旧调用）。
 * @returns {{cost:number, priced:boolean, key:string|null}}
 */
export function costOf(row, opts = {}) {
  const key = resolveModel(row.model);
  if (!key) return { cost: 0, priced: false, key: null };
  const p = getPricing(key);
  if (!p) return { cost: 0, priced: false, key: null };

  const output = Number(row.output_tokens) || 0;
  const cacheRead = Number(row.cache_read) || 0;
  const cacheWrite = Number(row.cache_write) || 0;
  const billableInput = uncachedInputOf(row, opts);

  let inP = p.input;
  let outP = p.output;
  let crP = p.cacheRead ?? 0;

  // 按输入长度分档：整笔请求（输入 + 输出）统一用该档单价。档位按请求的完整输入长度判定。
  if (p.tiers) {
    const inputTotal = billableInput + cacheRead;
    const tier = p.tiers.find((t) => inputTotal <= t.maxInput) || p.tiers[p.tiers.length - 1];
    inP = tier.input;
    outP = tier.output;
  }

  if (p.timeOfUse) {
    if (isPeak(row.ts)) {
      inP = p.peakInput;
      outP = p.peakOutput;
      crP = p.peakCacheRead ?? crP;
    } else {
      inP = p.offPeakInput;
      outP = p.offPeakOutput;
      crP = p.offPeakCacheRead ?? crP;
    }
  }

  // input 是否已含缓存读取，各来源口径不同（由 parser 的 inputIncludesCache 标记）：
  //   Antigravity / DSH / Claude Code / OpenCode：input 不含 cacheRead，分开计。
  //   WorkBuddy / Codex / Gemini CLI / Copilot：input 已含 cached，需扣除避免重复计费。
  const M = 1_000_000;
  const cost =
    (billableInput / M) * inP +
    (output / M) * outP +
    (cacheRead / M) * crP +
    (cacheWrite / M) * (p.cacheWrite ?? 0);

  return { cost, priced: true, key };
}
