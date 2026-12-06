# AITokenBar v0.1.0 — First Public Release / 首个公开版本

<!-- 发布说明草稿：粘贴到 GitHub Release v0.1.0 正文，附件上传 AITokenBar-0.1.0-macos-arm64.zip。本注释为 HTML 注释，粘贴后不会显示。
     Draft release notes for GitHub Release v0.1.0; attach AITokenBar-0.1.0-macos-arm64.zip. This comment is invisible when pasted. -->

---

<!-- 发布时在此处插入截图：把 assets/preview.png 拖入 GitHub Release 编辑框（会自动上传并生成链接），或替换为推仓后的绝对地址 https://raw.githubusercontent.com/<用户名>/AITokenBar/main/assets/preview.png —— Release 正文不解析相对路径，直接贴 assets/preview.png 会裂图。 -->

## English

**AITokenBar** is a native macOS menu bar tracker for AI coding agent token usage and cost. Pure Swift + AppKit (zero third-party Swift dependencies) with a Node.js collector — it reads the token logs your agents already wrote to disk and shows the totals as plain text in your menu bar.

Why it exists: plenty of similar tools can read local logs, but they usually pile on extra features — like signing into accounts to check subscription quotas and limits — which means complicated setups and account risk. These agents already write usage logs to disk, so reading those files is enough. AITokenBar has no main window and no Dock icon; it lives only in your menu bar.

### Highlights

- **Menu bar first**: plain-text token & cost readout (no capsule, no border, no background); one click opens a native frosted-glass popover with Today / 7 Days / 30 Days / All ranges and input / output / cache breakdowns, per-agent shares, and top models.
- **28 sources**: 26 parsers covering 28 agent sources — **3 verified on real machines** (Antigravity, DSH, WorkBuddy) and **25 implemented from documented public formats** (Claude Code, Codex, Gemini CLI, OpenCode, Cline, Roo Code, Copilot CLI, Qwen Code, Goose, Zed, and more). Agents not installed on your machine are hidden automatically.
- **Privacy by design**: no account sign-in, no credential access, no traffic sniffing, and it never reads prompts, replies, code, or reasoning — only token counts, timestamps, and model names from local logs.
- **Offline-ready**: built-in official API list prices are the source of truth; `AITOKENBAR_OFFLINE=1` disables all networking. Online, the only request is a background read-only GET of LiteLLM's public pricing JSON (ETag check on launch, then every 12 hours), which never blocks the UI.
- **Honest numbers**: pay-as-you-go cost is separated from subscription-equivalent API cost; models without known pricing are flagged, never silently counted as $0. Tools that can't be measured reliably (Cursor, Trae, Windsurf, …) are listed as explicitly unsupported, with reasons — no guesswork estimates.
- **Multilingual UI**: panel text in 8 languages (Simplified Chinese, Traditional Chinese, English, Japanese, Korean, French, German, Spanish), matched automatically to your system language; language packs are plain JSON files in `locales/`.

### Supported in v0.1.0 (28 sources / 26 parsers)

**Verified on real machines (3)**: Antigravity, DSH, WorkBuddy

**Implemented from documented public formats (25)**: Claude Code, Codex, Gemini CLI, OpenCode, ZCode, MiMo Code, Step Code, CodeBuddy, Cline, Cline (VS Code), Roo Code, Kilo Code, Kimi Code, Copilot CLI, Muse Code, MiniMax Code, Qwen Code, Amp, Grok Build, Qoder CLI, Goose, Zed, Droid, Pi, Oh My Pi

### Explicitly unsupported (9)

| Agent | Why not |
| :--- | :--- |
| Trae | Usage database is SQLCipher-encrypted; would require reverse-engineering the key |
| Cursor | No complete per-request token detail locally; third-party estimates can differ from the official dashboard by orders of magnitude |
| Windsurf | No public schema; heuristic parsing only, unreliable |
| Aider | Markdown chat logs only, no token fields |
| Kiro / Amazon Q | Metered server-side by AWS; locally only context percentages — we don't estimate |
| Qoder IDE | Records credits only, not convertible to tokens (Qoder CLI is supported) |
| Copilot IDE | Quota counters only, no per-request tokens (Copilot CLI is supported) |
| iFlow CLI | Usage field names not yet confirmed on a real machine — we don't guess |
| CodeGeeX (Zhipu IDE plugin) | Debug-mode logs contain no token fields; usage exists only in Zhipu's console |

### Download & requirements

| Asset | Platform | Size |
| :--- | :--- | :--- |
| `AITokenBar-0.1.0-macos-arm64.zip` | macOS 13.0+, Apple Silicon | ~187 KB |

- Unzip and move `AITokenBar.app` into Applications. The app is ad-hoc signed and not notarized — on first launch, right-click → Open if macOS blocks it.
- **Node.js 22+ must be installed** (the collector uses `node:sqlite`). To build from source you also need `swiftc` (Xcode Command Line Tools).
- Runtime data lives in `~/Library/Application Support/AITokenBar/` and is never deleted by reinstalling.

### Feedback & support requests

All kinds of feedback are welcome — bug reports, feature requests, and requests to support more agents — please open an Issue. AITokenBar holds three safety boundaries: it never signs into any account, never reads conversation content, and never does anything that could trigger platform risk controls or account bans.

- If an agent you use is not yet supported, tell us — we'll look at its local log format and work on adding it.
- If a tool currently listed as unsupported has a safe way to be supported within those boundaries (for example, an official local export, or a publicly documented local data format), please share pointers or sample data — once the approach is confirmed safe and feasible, we will add support for it.

### Notes

- **Launch at login & right-click menu**: AITokenBar enables launch at login automatically on first launch (`SMAppService`). Left-click the menu bar readout to open the popover; **right-click** to **Refresh**, toggle **Launch at Login**, or **Quit AITokenBar**. After quitting, reopen it via Spotlight (`Command + Space` → `AITokenBar`), Applications, or `open -a AITokenBar`.
- UI language follows your macOS language automatically (8 languages, no in-app switch). To change it for this app only: System Settings → General → Language & Region → per-app language; `AITOKENBAR_LANG` also works for previews. Restart the app after changing.

- The 25 "implemented from public formats" parsers ship with fixture unit tests (34 tests, all passing) but have not all been verified on real machines — issue reports with real-world logs are very welcome.

---

## 中文

**AITokenBar** 是一个原生 macOS 菜单栏工具，统计你用的各个 AI 编程 Agent 烧了多少 Token、折合多少钱。纯 Swift + AppKit（零第三方 Swift 依赖）+ Node.js 采集器：只读各 Agent 已经写在本机磁盘上的用量日志，把总量以纯文字形式直接显示在菜单栏上。

做它的原因很简单：GitHub 上能读日志的同类项目不少，但大多还塞了登录账号查订阅额度、限额之类的功能——配置复杂，还有账号风控和封号的顾虑，哪怕能关掉，整体也又多又杂。这些 Agent 本来就把用量日志写在了磁盘上，读出来算一算就够了。AITokenBar 没有主窗口、没有 Dock 图标，只住在菜单栏里。

### 亮点

- **菜单栏优先**：纯文字展示 Token 与金额（无胶囊、无边框、无底色）；点击展开原生毛玻璃面板，支持今日 / 7 天 / 30 天 / 全部切换，以及输入 / 输出 / 缓存拆分、按 Agent 占比、按模型 Top 排行。
- **覆盖 28 个来源**：26 个解析器展开 28 个来源 —— **3 个真机验证**（Antigravity、DSH、WorkBuddy），**25 个按公开格式实现**（Claude Code、Codex、Gemini CLI、OpenCode、Cline、Roo Code、Copilot CLI、Qwen Code、Goose、Zed 等）。未在本机检测到的 Agent 自动隐藏。
- **隐私优先**：不登录任何账号、不读凭据、不抓包，不读取任何对话 prompt / 回复 / 代码 / 推理内容，只读本地日志里的 token 计数、时间戳和模型名。
- **离线可用**：内置官方 API 挂牌价为唯一真源，`AITOKENBAR_OFFLINE=1` 完全离线；联网时仅后台单次只读 GET LiteLLM 公开定价 JSON（启动 ETag 校验 + 每 12 小时自动检查），绝不阻塞 UI。
- **数字诚实**：按量计费与订阅制等价 API 成本严格分开；未收录定价的模型单独警告，绝不静默算 $0；无法可靠测量的工具（Cursor、Trae、Windsurf 等）明确列为不支持并写明原因，不做估算。
- **多语言界面**：面板文案支持 8 种语言（简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español），按系统首选语言自动匹配；语言包是 `locales/` 里的普通 JSON 文件，欢迎增译。

### v0.1.0 支持清单（28 个来源 / 26 个解析器）

**真机验证（3 个）**：Antigravity、DSH、WorkBuddy

**按公开格式实现（25 个）**：Claude Code、Codex、Gemini CLI、OpenCode、ZCode、MiMo Code、Step Code、CodeBuddy、Cline、Cline (VS Code)、Roo Code、Kilo Code、Kimi Code、Copilot CLI、Muse Code、MiniMax Code、Qwen Code、Amp、Grok Build、Qoder CLI、Goose、Zed、Droid、Pi、Oh My Pi

### 明确不支持（9 个）

| Agent | 不支持原因 |
| :--- | :--- |
| Trae | 用量库使用 SQLCipher 加密，需逆向密钥，不做 |
| Cursor | 本地库无逐请求完整 token 明细，第三方估算与官方仪表盘可差两个数量级 |
| Windsurf | 无公开 schema，只能启发式解析，不可靠 |
| Aider | 只写 Markdown 聊天记录，不含 token 字段 |
| Kiro / Amazon Q | 用量在 AWS 服务端计量，本地只有上下文百分比，不做估算 |
| Qoder IDE | 只记 credits，无法换算 token（Qoder CLI 已支持） |
| Copilot IDE | 只有配额计数，本地无逐请求 token（Copilot CLI 已支持） |
| iFlow CLI | 用量字段名未获实测确认，暂不猜 |
| CodeGeeX（智谱 IDE 插件） | 调试日志无 token 字段；用量只在智谱控制台 |

### 下载与环境要求

| 附件 | 平台 | 大小 |
| :--- | :--- | :--- |
| `AITokenBar-0.1.0-macos-arm64.zip` | macOS 13.0+，Apple Silicon | 约 187 KB |

- 解压后将 `AITokenBar.app` 移入「应用程序」。应用为 ad-hoc 签名、未经 Apple 公证，首次打开如被拦截请右键 →「打开」。
- **需预先安装 Node.js 22+**（采集器使用 `node:sqlite`）；从源码构建还需 `swiftc`（Xcode Command Line Tools）。
- 运行数据位于 `~/Library/Application Support/AITokenBar/`，重装不会删除。

### 反馈与支持需求

欢迎各种形式的反馈——**Bug 报告、功能建议、更多 Agent 的支持需求**，都请通过 Issue 告诉我们。AITokenBar 坚持三条安全边界：**不登录任何账号、不读取对话内容、不做任何可能触发平台风控或封号的操作**。

- 如果你使用的 Agent 还不在支持列表里，欢迎提出，我们看过它的本地日志格式后会着手添加；
- 如果某个目前列为「不支持」的工具，存在符合上述边界的安全支持方式（例如官方提供的本地导出、公开文档化的本地数据格式），也欢迎提供线索或数据样本——确认安全、可行后，我们会将其加入支持列表。

### 说明

- **默认开机自启与右键菜单**：首次启动会自动开启开机自启（原生 `SMAppService`）。左键点击菜单栏文字打开统计面板，**右键点击**可 **立即刷新**、开关 **开机自启** 或 **退出 AITokenBar**。退出后可通过聚焦搜索（`Command + 空格` 输入 `AITokenBar`）、在「应用程序」双击 `AITokenBar.app` 或终端执行 `open -a AITokenBar` 重新打开。
- 界面语言跟随 macOS 系统语言自动切换（8 种语言，面板内没有切换按钮）。想单独给本 App 换语言：系统设置 → 通用 → 语言与地区 → 在「应用程序」里点 + 添加 AITokenBar 并指定语言；调试预览可用 `AITOKENBAR_LANG`。修改后需重启 App 生效。

- 25 个「按公开格式实现」的解析器带有 fixture 单元测试（34 项全过），但尚未逐一真机验证 —— 非常欢迎带真实日志的 Issue 反馈。
