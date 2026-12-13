English | [中文](README.md)

# AITokenBar

**Track AI coding agent tokens & costs, right in your macOS menu bar.**

`License: MIT` · `macOS 13+` · `Swift + AppKit` · `Node.js 22+`

> **Requirements**: macOS 13+ · Node.js >= 22 · Xcode Command Line Tools (`swiftc`)
> **One-Line Install**: `git clone https://github.com/dongxue023-eng/AITokenBar.git AITokenBar && cd AITokenBar && ./install.sh`

<p align="center">
  <img src="assets/preview.png" width="380" alt="AITokenBar in the macOS menu bar with its frosted-glass stats popover" />
</p>
<p align="center"><sub>Real screenshot: plain-text token & cost readout in the menu bar, native frosted-glass popover on click (the author's own machine, today)</sub></p>

You run several AI coding agents every day — Claude Code, Codex, Gemini CLI, a pile of IDE extensions. Which one burned how many tokens, and what does that add up to in dollars? **AITokenBar puts the answer in your menu bar**: a plain-text readout of total tokens and cost, with a native frosted-glass popover one click away — switch between Today / 7 Days / 30 Days / All, with input / output / cache split out.

## Why AITokenBar

- **Native & minimal**: Pure Swift + AppKit, zero third-party Swift dependencies. The menu bar shows plain text only (no capsule, no border, no background), and the popover is a native macOS frosted-glass panel that stays out of your way. Driven by kernel FSEvents with zero idle child processes and zero background polling.
- **30 sources covered**: 27 built-in parsers expanding to **30 agent sources** — **4 verified on real machines** and **26 implemented from documented public formats**, clearly labelled as such below. Agents not detected on your machine are hidden automatically — no empty shells.
- **Zero-intrusion & privacy-first**: It never signs into any of your accounts, never reads credentials, never sniffs traffic, and **never reads your prompts, replies, code, or reasoning traces**. It only reads token counts, timestamps, and model names from log files those tools already wrote to your disk.
- **Offline-ready**: Built-in official API list prices are the single source of truth, and `AITOKENBAR_OFFLINE=1` makes it fully offline. When online, its only network activity is a single read-only GET of LiteLLM's public pricing JSON in the background (an ETag conditional check on launch, then every 12 hours while running) on a separate queue — it never blocks collection or the UI.
- **Honest cost semantics**: Pay-as-you-go cost is kept strictly separate from **subscription-equivalent API cost** (subscription tools converted at official list prices — not your actual bill). Models with no known pricing are listed with a warning, never silently counted as $0.
- **Multilingual UI**: Panel text in **8 languages** — 简体中文， 繁體中文， English, 日本語， 한국어, Français, Deutsch, Español — matched automatically to your system language (override with `AITOKENBAR_LANG`). Language packs are plain `locales/*.json` files; new translations and corrections are welcome.

---

## Why I Built AITokenBar

One afternoon I wanted a tool to tell me how many tokens my AI coding agents actually burn each day. Searching GitHub, I found plenty of projects that can read local logs — but they usually pile on extra features, like signing into your accounts to check Antigravity or subscription quotas and limits. Anything that needs a sign-in carries account risk-control concerns, or even ban risk; and even when those features can be switched off, their presence makes the whole tool heavy and complicated.

What I wanted was much simpler: **a small tool that only reads local logs**. These agents already write their usage records to disk; reading those files and doing the math on tokens and cost is enough — no sign-in, no quota lookups, no ban risk.

I also didn't want another app I have to open. AITokenBar has no main window and no Dock icon — it quietly shows one line of text in your menu bar, and you click it only when you want the details. Pure lightweight, zero distraction.

---

## UI Language

The panel speaks 8 languages: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, German, and Spanish. **Switching is fully automatic — there is no language button in the panel** (kept minimal on purpose). The language is loaded once at launch and resolved in this order:

1. **Follow the system (default, zero setup)**: matched against your macOS preferred languages — Traditional Chinese for `zh-TW` / `zh-HK` / `zh-MO`, Simplified Chinese for `zh-CN` / `zh-SG`, Japanese / Korean / Spanish / French / German by language prefix, and English for `en-GB` / `en-US` and any language not yet covered. Missing entries always fall back to English, never to blank text.
2. **Per-app language in macOS (easiest manual switch)**: open **System Settings → General → Language & Region**, click `+` under the per-app language list, choose AITokenBar and a language, then restart AITokenBar. Other apps are unaffected.
3. **Environment override (for debugging / previews, highest priority)**: launch with `AITOKENBAR_LANG` to force a language, e.g. previewing the Japanese UI on a Chinese system:

   ```bash
   pkill -x AITokenBar; AITOKENBAR_LANG=ja /Applications/AITokenBar.app/Contents/MacOS/AITokenBar &
   ```

After changing the system language or any of the above, restart AITokenBar for the new language to take effect.

---

## Requirements

- macOS 13.0+ (Apple Silicon / Intel; `swiftc` from the Xcode Command Line Tools is needed to build from source)
- Node.js **22+** (the collector uses the built-in `node:sqlite` and `zlib.zstdDecompressSync`)

---

## Download & Install

### Option 1: Release build (v0.3.0)

Download `AITokenBar-0.3.0-macos-arm64.zip` (Apple Silicon), unzip it, and move `AITokenBar.app` into Applications. The app is ad-hoc signed and not notarized, so on first launch macOS may block it — right-click the app and choose "Open". Node.js 22+ must be installed for the collector to run. There is no prebuilt package for Intel Macs yet — please use the build-from-source option below.

### Option 2: Build from source

```bash
git clone https://github.com/dongxue023-eng/AITokenBar.git AITokenBar
cd AITokenBar
./install.sh
```

`install.sh` will:
1. Compile `Sources/*.swift` with `swiftc` into `/Applications/AITokenBar.app/Contents/MacOS/AITokenBar`
2. Bundle `collector/` and `locales/` into `/Applications/AITokenBar.app/Contents/Resources/`
3. Strip extended attributes and apply ad-hoc signing (`codesign --force --deep --sign -`)
4. Launch `AITokenBar.app` (use `./install.sh --no-launch` to install without launching)

### Usage: Launch at Login, Right-Click Menu & Reopening

- **Launch at login by default**: automatically registers on first launch via native macOS `SMAppService`; toggle anytime from the **right-click menu** or **System Settings → General → Login Items & Extensions**.
- **Left / right click**: left-click the menu bar readout to open the stats popover; **right-click** for the quick menu (**Refresh**, **Launch at Login** toggle, and **Quit AITokenBar**).
- **Reopening after quitting**: press `Command + Space` and search `AITokenBar` in Spotlight, double-click `AITokenBar.app` in Applications, or run `open -a AITokenBar`.

### Useful manual commands

```bash
# Run a local collection pass (writes ~/Library/Application Support/AITokenBar/aitokenbar.db)
node collector/collect.mjs

# Regenerate summary.json
node collector/report.mjs

# Refresh the LiteLLM fallback pricing table (only requests if the cache is over 12h old)
node collector/refresh-pricing.mjs

# Force an ETag conditional check (returns 304 when unchanged)
node collector/refresh-pricing.mjs --force

# Run all parser unit tests
node --test collector/tests/parsers.test.mjs
```

---

## Supported Agents (30 sources / 27 parsers)

### Verified on real machines (4)

| Agent | Vendor | Billing | Notes |
| :--- | :--- | :--- | :--- |
| **Antigravity** | Google | Subscription | Counts `MODEL` rows only; `cache_read` kept separate from `input` |
| **DSH** | DeepSeek | Pay-as-you-go | Multi-frame zstd decompression; built-in peak/off-peak pricing |
| **WorkBuddy** | Tencent | Subscription | `input` already includes `cached_tokens`; deducted automatically to avoid double counting |
| **Trae** | ByteDance | Subscription | Decrypts the local SQLCipher database (including WAL) per page using the community-documented key (`Oh-My-Trae/trae-db-decrypt`); reads only `token_usage`, timestamps, and model names (never message bodies or `encrypted_model_params`), and skips the entire file if HMAC verification fails |

### Implemented from documented public formats (26 — fixture unit tests only; real-machine reports welcome)

| Agent | Vendor | Billing | Data source / notes |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Anthropic | Subscription | Dedupes by `message.id` keeping the largest row; supports sub-agent directories |
| **Codex** | OpenAI | Subscription | Prefers `token_usage_record`; falls back to deltas of cumulative snapshots |
| **Gemini CLI** | Google | Subscription | `cached` is included in `input`; `thoughts` counted as output |
| **OpenCode** | OpenCode | Pay-as-you-go | Reads the `message` layer only; skips sub-session rollups |
| **ZCode** | Z.ai | Subscription | Reads the `model_usage` table (cache deducted); falls back to rollout files |
| **MiMo Code** | Xiaomi | Subscription | OpenCode-family schema (`mimocode.db`) |
| **Step Code** | StepFun | Subscription | Pi-derived JSONL; counts `assistant`/`compaction`/`branch_summary` only |
| **CodeBuddy** | Tencent | Subscription | Handles `rawUsage` field aliases; `input` already includes cache |
| **Cline** | Cline | Pay-as-you-go | Standalone CLI `messages.json` |
| **Cline (VS Code)** | Cline | Pay-as-you-go | VS Code `globalStorage/saoudrizwan.claude-dev` |
| **Roo Code** | Roo Code | Pay-as-you-go | VS Code `globalStorage/rooveterinaryinc.roo-cline` |
| **Kilo Code** | Kilo Code | Pay-as-you-go | VS Code `globalStorage/kilocode.kilo-code` |
| **Kimi Code** | Moonshot | Subscription | Covers both `~/.kimi` and `~/.kimi-code` |
| **Copilot CLI** | GitHub | Subscription | Deltas between adjacent `shutdown` cumulative snapshots |
| **Muse Code** | Meta | Subscription | `model_completed` events deduped per request |
| **MiniMax Code** | MiniMax | Subscription | Dedupes across `messages` and `snapshots` by `message_id` |
| **Qwen Code** | Alibaba | Subscription | Prefers `usage` logs; falls back to `chats` |
| **Amp** | Sourcegraph | Subscription | Prefers `ledger`; dedupes within a single scan |
| **Grok Build** | xAI | Subscription | Uses `turn_completed`; splits cache out of `input` |
| **Qoder** | Alibaba | Subscription | International edition (`~/.qoder`); CLI uses raw tokens, desktop derives input tokens via `context_usage_ratio × contextWindow` (or measured tokens/credit per model) and opts out of cache-hit-rate denominator |
| **Qoder CN** | Alibaba | Subscription | China edition (`~/.qoder-cn`); tracked separately from the international edition |
| **Goose** | Block | Pay-as-you-go | Prefers the `accumulated` column; whole-session snapshots overwrite by id |
| **Zed** | Zed | Subscription | Decompresses zstd blobs in `threads.db`; trusts `cumulative` |
| **Droid** | Factory | Subscription | Reads whole-session totals from `.settings.json`; normalizes model names |
| **Pi** | Pi | Pay-as-you-go | Four independent token fields on assistant messages |
| **Oh My Pi** | Oh My Pi | Pay-as-you-go | Reuses the Pi parser |

---

## Explicitly Unsupported Agents (7)

Unsupported means unsupported — no guesswork estimates:

| Agent | Why not |
| :--- | :--- |
| **Cursor** | No complete per-request token detail in the local database; third-party estimates can differ from the official dashboard by orders of magnitude |
| **Windsurf** | No public schema; only heuristic parsing would be possible, which is unreliable |
| **Aider** | Writes Markdown chat logs only, with no token fields |
| **Kiro / Amazon Q** | Usage is metered server-side by AWS; locally only context percentages exist, and we don't estimate |
| **Copilot IDE** | Quota counters only; no per-request tokens locally (Copilot CLI is supported) |
| **iFlow CLI** | Sessions live in `~/.iflow/projects`, but the usage field names are not confirmed on a real machine yet — we don't guess |
| **CodeGeeX (Zhipu IDE plugin)** | Only writes `~/.codegeex/logs/` with `CODEGEEX_DEV_MODE` on, and those logs have no token fields; usage exists only in Zhipu's console |

---

## Pricing Sources & Network Behaviour

1. **Built-in official list prices first** ([collector/pricing.mjs](collector/pricing.mjs)): hand-checked against each vendor's official pricing page, with source URLs and check dates. **Network data never overrides built-in official prices.**
2. **LiteLLM aggregate table as fallback** ([collector/refresh-pricing.mjs](collector/refresh-pricing.mjs)):
   - The local `pricing-litellm.json` cache is consulted only when a model is missing from the built-in table;
   - The only request ever made is one read-only `GET` to `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`;
   - **Refresh policy**: on every app launch, one background `ETag` conditional request (an unchanged table returns `304 Not Modified`, usually within a second); while running, an automatic check every **12 hours** (`--if-stale`);
   - **Fully asynchronous**: it runs on a separate background queue with a relaxed 30-second timeout and never blocks local collection or the panel; when new pricing arrives, `summary.json` is recomputed silently in the background and the UI refreshes.
3. **Fully offline mode**: set `AITOKENBAR_OFFLINE=1` to disable all network requests; statistics keep working with the built-in official price table.

---

## Layout & Environment Variables

AITokenBar keeps **code/script directories** separate from the **runtime data directory**, so you can reinstall or update the source without losing history:

- **Runtime data directory** (fixed at `~/Library/Application Support/AITokenBar/`):
  - `aitokenbar.db` — SQLite store of aggregated records (idempotent `dedup`)
  - `summary.json` — aggregated result refreshed on FSEvents file-activity events (at most once every 5 minutes while active, zero polling when idle)
  - `scan-state.json` — latest scan state and the list of supported sources
  - `pricing-litellm.json` — optional LiteLLM pricing cache (with `etag` and `fetchedAt`)
- **Collector directory** (auto-detected in this order):
  1. The `AITOKENBAR_COLLECTOR_DIR` environment variable
  2. `~/AITokenBar/collector`
  3. `/Applications/AITokenBar.app/Contents/Resources/collector`
  4. `~/Library/Application Support/AITokenBar/collector`

Common environment variables:
- `AITOKENBAR_COLLECTOR_DIR` — explicit collector directory path
- `AITOKENBAR_NODE` — explicit path to a Node 22+ binary (by default it probes `/opt/homebrew/bin/node`, `/usr/local/bin/node`, `volta`, `nvm`, `fnm`, `mise`, `asdf`, `~/.workbuddy`)
- `AITOKENBAR_OFFLINE=1` — disable pricing-table network refresh
- `AITOKENBAR_PRICING_TIMEOUT_MS` — override the pricing fetch timeout in milliseconds (default `30000`)
- `AITOKENBAR_LANG` — force the UI language (e.g. `en`, `ja`, `zh-Hant`); defaults to your system language
- `AITOKENBAR_LOCALES_DIR` — explicit path to the language-pack directory

---

## Contributing a New Parser

1. Implement and export `create(env)` in `collector/parsers/<id>.mjs`. The returned object must include:
   `{ id, label, vendor, subscription, inputIncludesCache, verified, docs, detect(), watchPaths(), scan() }`
   Get `inputIncludesCache` right: if the tool's logged `input` already includes cache-read tokens, set it to `true` (or deduct inside `scan()` and set it to `false`) — otherwise costs will be inflated several-fold; `watchPaths()` returns the log root directories used by FSEvents for live speed tracking and activity-based refresh.
2. Register the factory in `collector/parsers/index.mjs`.
3. Add fixture unit tests in `collector/tests/parsers.test.mjs` and run `node --test collector/tests/parsers.test.mjs`.

---

## Feedback & Support Requests

All kinds of feedback are welcome — **bug reports, feature requests, and requests to support more agents** — please open an Issue.

AITokenBar holds three safety boundaries: **it never signs into any account, never reads conversation content, and never does anything that could trigger platform risk controls or account bans**.

- Found a bug or numbers that don't add up? Please include the agent's name and version plus a redacted log sample so we can reproduce it.
- Want a new feature? Tell us your use case, and we'll get to work on it.
- Using an agent that is not yet supported? Tell us — we'll look at its local log format and work on adding it.
- If a tool currently listed as unsupported has a safe way to be supported within those boundaries (for example, an official local export, or a publicly documented local data format), please share pointers or sample data, and once the approach is confirmed safe and feasible, we will add support for it.

---

## License

[MIT](LICENSE)
