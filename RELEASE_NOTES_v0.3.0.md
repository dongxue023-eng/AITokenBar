# AITokenBar v0.3.0

## English

### What's New in v0.3.0

- **Event-Driven Architecture (Zero Idle Polling)**: Replaced the 1.5s polling loop and 90s collection timer with kernel `FSEvents` (`Sources/FSEventWatcher.swift`), an on-demand `SpeedSession` (`live-speed.mjs --stream` spawning only during activity, tail-reading incremental bytes, decaying back to idle after 12s, and exiting after 60s of inactivity), activity-based summary refreshes (`Sources/SummaryScheduler.swift`, capped at most once every 5 minutes), sleep/wake stream recovery (`Sources/SleepWakeObserver.swift`), and a parent-PID watchdog + startup orphan cleanup.
- **Trae Support**: Added [collector/parsers/trae.mjs](collector/parsers/trae.mjs) to decrypt Trae's local SQLCipher usage database (including WAL with header `salt1/salt2` verification) per page using the community-documented key (`Oh-My-Trae/trae-db-decrypt`). Reads only token counts, timestamps, and model names — never message bodies or `encrypted_model_params` — and safely skips the file if HMAC verification fails.
- **Qoder International & China Editions**: Split Qoder into `qoder` (`~/.qoder`) and `qoder-cn` (`~/.qoder-cn`) in [collector/parsers/qoder-cli.mjs](collector/parsers/qoder-cli.mjs) with directory-matched env overrides, desktop `context_usage_ratio × contextWindow` token derivation (falling back to measured tokens/credit per model), hook-event model resolution, `cacheStats: false` opt-out from cache-hit-rate denominators, and legacy `qoder-cli` row cleanup in [collector/collect.mjs](collector/collect.mjs).
- **Pricing & Palette Updates**: Added `minimax-m2.7` and tiered `doubao-seed-code` (plus `seed-code` alias) in [collector/pricing.mjs](collector/pricing.mjs); updated [Sources/Models.swift](Sources/Models.swift) and [Sources/PopoverVC.swift](Sources/PopoverVC.swift) with app-icon colors and appearance-aware dynamic bar rendering for Light/Dark Mode.
- **Full `watchPaths()` Coverage**: Implemented `watchPaths()` across all 30 supported sources so every agent works with FSEvents live speed and activity-triggered refreshes.

### Asset

| Asset | Platform | Notes |
| :--- | :--- | :--- |
| `AITokenBar-0.3.0-macos-arm64.zip` | macOS 13.0+, Apple Silicon | Ad-hoc signed; requires Node.js 22+ |

---

## 中文

### v0.3.0 更新内容

- **全面改为 FSEvents 事件驱动（空闲零轮询）**：
  - 彻底移除 1.5 秒常驻轮询与 90 秒全量定时器，改为内核 `FSEvents`（[Sources/FSEventWatcher.swift](Sources/FSEventWatcher.swift)）按路径触发；
  - 新增按需会话管理器 [Sources/SpeedSession.swift](Sources/SpeedSession.swift)：空闲时零常驻子进程，有文件写入才拉起 `live-speed.mjs --stream` 做尾部增量读取，输出结束后 12 秒自动衰减回落，空闲 60 秒自动退出；
  - 新增活动驱动调度 [Sources/SummaryScheduler.swift](Sources/SummaryScheduler.swift)（活跃时最多每 5 分钟刷新一次汇总）与睡眠/唤醒监听 [Sources/SleepWakeObserver.swift](Sources/SleepWakeObserver.swift)，并加入父进程看门狗与启动孤儿清理。
- **新增 Trae 解析器**：[collector/parsers/trae.mjs](collector/parsers/trae.mjs) 使用社区公开密钥逐页校验解密 Trae 本地 SQLCipher 库（含 WAL 与 header `salt1/salt2` 校验），仅提取 `token_usage`、时间戳与模型名，不读消息正文和 `encrypted_model_params`；HMAC 校验不通过时整份跳过。
- **Qoder 拆分为国际版与国内版**：[collector/parsers/qoder-cli.mjs](collector/parsers/qoder-cli.mjs) 拆成 `qoder`（`~/.qoder`）与 `qoder-cn`（`~/.qoder-cn`），环境变量按目录名匹配防串台；桌面端支持按 `context_usage_ratio × contextWindow`（缺失时按同模型实测 tokens/credit）折算输入 token，通过 hook 事件提取真实模型名，标记 `cacheStats: false` 不拉低缓存命中率分母；[collector/collect.mjs](collector/collect.mjs) 自动清理旧版 `qoder-cli` 残留行。
- **定价补齐与图标配色**：[collector/pricing.mjs](collector/pricing.mjs) 补齐 `minimax-m2.7` 与按输入长度分档计价的 `doubao-seed-code`（含 `seed-code` 别名）；[Sources/Models.swift](Sources/Models.swift) 按各家 App 图标主色重做调色板，[Sources/PopoverVC.swift](Sources/PopoverVC.swift) 修复深浅色外观切换下动态进度条颜色渲染。
- **全部 30 个来源接入 `watchPaths()`**：所有已支持的解析器均实现 `watchPaths()`，开源用户使用任意支持的工具都能获得事件驱动的实时探测与刷新。
