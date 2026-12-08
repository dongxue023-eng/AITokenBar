# AITokenBar v0.2.0

## English

### What's New in v0.2.0

- **Live Menu Bar Output Speed (`tok/s`)**: Real-time lightweight monitoring ([collector/live-speed.mjs](collector/live-speed.mjs)) detects newly generated `output` tokens and smoothly crossfades the menu bar readout to an animated 3-bar waveform + monospaced `tok/s` indicator while an agent is generating, then gently fades back to your total tokens & cost when idle.
- **Click Source to Filter Top Models**: Click any agent row under **Sources** in the popover to dim other sources and filter the **Models** section (`Models · <Source>`) to that tool's top models; click again to restore all models.
- **Export All CSV…**: Added **Export All CSV…** to the status bar right-click menu (keeping the popover clean), exporting a UTF-8 BOM CSV aggregated by date, source, and model (`date, source, source_label, billing_mode, model, requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, total_tokens, cost_usd`).
- **Cache Hit Rate Breakdown**: Added prompt cache hit rate tracking across buckets, sources, and models.
- **AI-Agent-Friendly Install & Modular Swift Architecture**:
  - Split `AITokenBar.swift` into modular files under `Sources/` (`L10n.swift`, `Models.swift`, `DataStore.swift`, `LiveSpeed.swift`, `PopoverVC.swift`, `StatusBar.swift`, `main.swift`).
  - Added `AGENTS.md` and pinned `macOS 13+` / `Node.js >= 22` / one-line install instructions at the top of `README.md` & `README.en.md`.
  - `install.sh` now scans across PATH, Homebrew `node@22`, `nvm`, `fnm`, `mise`, `asdf`, and `volta` until it finds Node >= 22 (failing clearly if none is found) and persists `nodePath` in `~/Library/Application Support/AITokenBar/config.json`.

### Asset

| Asset | Platform | Notes |
| :--- | :--- | :--- |
| `AITokenBar-0.2.0-macos-arm64.zip` | macOS 13.0+, Apple Silicon | Ad-hoc signed; requires Node.js 22+ |

---

## 中文

### v0.2.0 更新内容

- **菜单栏实时输出速率（`tok/s`）与动效**：新增轻量实时探测进程 `collector/live-speed.mjs`，在 AI 工具输出新 token 时原位平滑交叉淡入 3 根跳动波形柱与等宽 `tok/s` 速率，停止生成静置后自动淡出切回 `tokens · cost`（空闲时停用动画定时器，零额外 CPU 占用）。
- **点工具筛模型**：点击面板 **Sources** 中任意工具行，其余行降透明，下方 **Models** 标题切为 `模型 · 工具名` 并仅展示该工具的 Top 模型；再次点击恢复全部。
- **右键菜单「导出全部 CSV…」**：状态栏右键菜单新增「导出全部 CSV…」（主面板保持极简零新增按钮），导出带 UTF-8 BOM 的汇总 CSV（Excel 直接打开不乱码），按日期、来源、模型聚合。
- **缓存命中率**：在面板与汇总中展示提示词缓存命中率。
- **AI Agent 友好安装与 Swift 模块化拆分**：
  - 将单文件拆分为 `Sources/` 下的 `L10n.swift`、`Models.swift`、`DataStore.swift`、`LiveSpeed.swift`、`PopoverVC.swift`、`StatusBar.swift`、`main.swift`。
  - 新增根目录 `AGENTS.md`，并在 `README.md` / `README.en.md` 前 20 行置顶系统要求与一键安装命令。
  - `install.sh` 自动跳过低于 22 的旧 Node 继续查找 Homebrew `node@22`、`nvm`、`fnm`、`mise`、`asdf`、`volta` 中的 Node 22+，并将可用绝对路径写入 `~/Library/Application Support/AITokenBar/config.json`。
