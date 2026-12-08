# AGENTS.md

Instructions for AI coding agents installing, verifying, or modifying **AITokenBar**.

## 1. Prerequisites Check

AITokenBar requires **macOS 13+**, **Node.js >= 22** (`node:sqlite` + `zlib.zstdDecompressSync`), and Xcode Command Line Tools (`swiftc`).

```bash
uname -s          # Must be Darwin
node -v           # Must be v22.x or newer (major >= 22)
swiftc --version  # Required to compile Sources/*.swift
```

If `node` is `< 22` or not on `PATH`, locate a Node 22+ binary (e.g. Homebrew `/opt/homebrew/bin/node`, `nvm`, `fnm`, `mise`) and export `AITOKENBAR_NODE=/path/to/node`, or install via `brew install node@22`.

## 2. Standard Install & Build

Run from the repository root:

```bash
./install.sh
```

What `install.sh` does:
1. Hard-checks `node -v >= 22` (exits non-zero with an English error if missing/too old).
2. Compiles `Sources/*.swift` into `/Applications/AITokenBar.app/Contents/MacOS/AITokenBar`.
3. Copies `collector/` and `locales/` into `/Applications/AITokenBar.app/Contents/Resources/`.
4. Ad-hoc signs `/Applications/AITokenBar.app` and writes the verified Node 22+ executable path (`nodePath`) to `~/Library/Application Support/AITokenBar/config.json`.
5. Launches `AITokenBar.app` (pass `--no-launch` to build without launching).

## 3. Verification Checklist

Run these commands after installation or code changes:

```bash
# 1. Unit tests
node --test collector/tests/parsers.test.mjs

# 2. Collector & report smoke checks (writes ~/Library/Application Support/AITokenBar/)
node collector/collect.mjs
node collector/report.mjs >/dev/null
node collector/report.mjs --csv | head -n 5
node collector/live-speed.mjs --once

# 3. Verify persisted runtime config and running app
cat "$HOME/Library/Application Support/AITokenBar/config.json"
pgrep -x AITokenBar
```

## 4. Architecture & Guardrails

- **UI**: Modular Swift + AppKit menu bar app in `Sources/` (`L10n.swift`, `Models.swift`, `DataStore.swift`, `LiveSpeed.swift`, `PopoverVC.swift`, `StatusBar.swift`, `main.swift`) with zero external Swift dependencies.
- **Collectors**: Pure Node.js (`collector/collect.mjs`, `collector/report.mjs`, `collector/live-speed.mjs`, `collector/parsers/*.mjs`).
- **Privacy & Network Boundary**: Collectors read **only** token counts, timestamps, and model names from local disk logs — never prompts, replies, code, or credentials, and collectors never make network requests. (Only `collector/refresh-pricing.mjs` fetches public LiteLLM pricing JSON in the background.)
