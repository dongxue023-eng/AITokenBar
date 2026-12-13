[English](README.en.md) | 中文

# AITokenBar

**Track AI coding agent tokens & costs, right in your macOS menu bar.**
**住在 macOS 菜单栏里的 AI 编程 Agent 用量与成本统计工具。**

`License: MIT` · `macOS 13+` · `Swift + AppKit` · `Node.js 22+`

> **环境要求**：macOS 13+ · Node.js >= 22 · Xcode Command Line Tools (`swiftc`)
> **一键安装**：`git clone https://github.com/dongxue023-eng/AITokenBar.git AITokenBar && cd AITokenBar && ./install.sh`

<p align="center">
  <img src="assets/preview.png" width="380" alt="AITokenBar macOS 菜单栏与毛玻璃统计面板实拍" />
</p>
<p align="center"><sub>真实截图：菜单栏纯文字显示今日 Token 与金额，点开即原生毛玻璃面板（数据为作者本机实测）</sub></p>

你每天同时用好几个 AI 编程 Agent：Claude Code、Codex、Gemini CLI、各种 IDE 插件……到底谁烧了多少 Token、折合多少钱？**AITokenBar 把答案直接写在菜单栏上** —— 纯文字显示 Token 总量与金额，点开是原生毛玻璃面板，按今日 / 7 天 / 30 天 / 全部切换，输入 / 输出 / 缓存拆分一目了然。

## 为什么用 AITokenBar

- **极简原生**：纯 Swift + AppKit，零第三方 Swift 依赖。菜单栏纯文字展示（无胶囊、无边框、无底色），点击展开原生毛玻璃弹窗，不抢注意力；基于内核 FSEvents 事件驱动探测与刷新，空闲时零常驻子进程、零后台轮询。
- **覆盖 30 个来源**：内置 27 个解析器，展开 **30 个 Agent 来源** —— 其中 **4 个真机验证**、**26 个按公开格式实现**（见下方清单，区分写得明明白白）。未在本机检测到的 Agent 自动隐藏，不给你看空壳。
- **零侵入、隐私优先**：不登录你的任何账号、不读登录凭据、不抓包、**不读取任何对话 prompt / 回复 / 代码 / 推理内容**，只读本机磁盘已有日志里的 token 计数、时间戳和模型名。
- **离线可用**：内置官方 API 挂牌价为唯一真源，`AITOKENBAR_OFFLINE=1` 可完全离线运行。联网时仅在后台对 LiteLLM 公开 JSON 做单次只读 GET（启动时 ETag 条件检查、常驻每 12 小时自动检查），独立队列运行，绝不阻塞采集与 UI。
- **成本语义严谨**：明确区分「按量计费」与「订阅制等价 API 成本」（订阅制按官方挂牌价折算，不代表实际账单）；未收录定价的模型单独列示警告，绝不静默算作 $0。
- **多语言界面**：面板文案支持 **8 种语言**——简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español，按系统首选语言自动匹配（可用 `AITOKENBAR_LANG` 指定）；语言包就是 `locales/*.json`，欢迎增译与纠错。

---

## 为什么做 AITokenBar

那天下午，我想找个工具，统计一下自己每天用 AI 编程 Agent 到底烧了多少 Token。在 GitHub 上找了一圈，能读本地日志的项目其实不少，但它们往往还塞了别的功能——比如登录账号去查 Antigravity 或订阅制的额度、限额。这类功能要登录，就有账号风控甚至封号的顾虑；哪怕可以选择不开，摆在那里也让整个工具变得又多又复杂。

我想要的其实很简单：**一个只读本地日志的小工具**。这些 Agent 本来就把用量记录写在了本机磁盘上，把日志读出来、把 Token 和钱算清楚，就够了——不登录任何账号，不碰额度查询，不存在封号风险。

另外，我也不想要一个需要专门打开的 App。AITokenBar 没有主窗口、没有 Dock 图标，只在菜单栏里安安静静地显示一行字，点开才看明细——纯轻量，不打扰。

---

## 界面语言

面板支持 8 种语言：简体中文、繁體中文、English、日本語、한국어、Français、Deutsch、Español。**全自动切换，面板里没有语言按钮**（刻意保持极简）；语言在 App 启动时加载一次，按以下优先级生效：

1. **跟随系统（默认，零操作）**：按 macOS 首选语言自动匹配——繁体地区（`zh-TW` / `zh-HK` / `zh-MO` 等）显示繁體中文，大陆与新加坡（`zh-CN` / `zh-SG`）显示简体中文，日语、韩语、西班牙语、法语、德语按语言前缀匹配，英式 / 美式英语及其他未收录语言自动使用英文；任何词条缺失都以英文兜底，不会显示空白。
2. **给单个 App 指定语言（手动切换最方便）**：打开 macOS **系统设置 → 通用 → 语言与地区**，在下方「应用程序」点 `+`，选择 AITokenBar 并指定语言，重启 AITokenBar 即生效，不影响其他软件。
3. **环境变量覆盖（调试 / 预览用，优先级最高）**：启动时带 `AITOKENBAR_LANG` 可临时指定语言，例如在中文系统上预览日语界面：

   ```bash
   pkill -x AITokenBar; AITOKENBAR_LANG=ja /Applications/AITokenBar.app/Contents/MacOS/AITokenBar &
   ```

修改系统语言或上述设置后，需要重启 AITokenBar 才会刷新显示。

---

## 环境要求

- macOS 13.0+（Apple Silicon / Intel；`swiftc` 仅在从源码构建时需要，来自 Xcode Command Line Tools；直接下载 Release 安装包的用户无需 `swiftc`）
- Node.js **22+**（采集器使用内置 `node:sqlite` 与 `zlib.zstdDecompressSync`）

---

## 下载与安装

### 方式一：下载 Release（v0.2.0）

下载 `AITokenBar-0.2.0-macos-arm64.zip`（Apple Silicon），解压后将 `AITokenBar.app` 移入「应用程序」即可。应用为 ad-hoc 签名、未经 Apple 公证，首次打开如被系统拦截，请右键点击 App 选择「打开」。运行时仍需本机装有 Node.js 22+。Intel Mac 暂无预编译包，请用下方「从源码构建」方式安装。

### 方式二：从源码构建

```bash
git clone https://github.com/dongxue023-eng/AITokenBar.git AITokenBar
cd AITokenBar
./install.sh
```

`install.sh` 会完成以下步骤：
1. 使用 `swiftc` 将 `Sources/*.swift` 编译为 `/Applications/AITokenBar.app/Contents/MacOS/AITokenBar`
2. 将 `collector/` 与 `locales/` 打包至 `/Applications/AITokenBar.app/Contents/Resources/`
3. 清除扩展属性并执行 ad-hoc 签名（`codesign --force --deep --sign -`）
4. 启动 `AITokenBar.app`（支持 `./install.sh --no-launch` 仅安装不启动）

### 使用方式：开机自启、右键刷新与重启

- **默认开机自启**：首次启动会自动注册开机自启（基于 macOS 原生 `SMAppService`），可在状态栏**右键菜单**或 **系统设置 → 通用 → 登录项与扩展** 中随时开关。
- **左键 / 右键交互**：左键点击菜单栏文字打开统计面板；**右键点击**弹出快捷菜单，支持 **立即刷新**、**开机自启** 开关与 **退出 AITokenBar**。
- **退出后重新打开**：按 `Command + 空格` 在聚焦搜索中输入 `AITokenBar` 回车、在「应用程序」双击 `AITokenBar.app`，或在终端执行 `open -a AITokenBar`。

### 常用手动命令

```bash
# 运行本地采集（写入 ~/Library/Application Support/AITokenBar/aitokenbar.db）
node collector/collect.mjs

# 重新生成 summary.json
node collector/report.mjs

# 刷新 LiteLLM 兜底定价表（超过 12 小时才发请求）
node collector/refresh-pricing.mjs

# 强制走 ETag 条件检查（未变返回 304）
node collector/refresh-pricing.mjs --force

# 运行全部 parser 单元测试
node --test collector/tests/parsers.test.mjs
```

---

## 支持的 Agent（30 个来源 / 27 个解析器）

### 真机验证（4 个）

| Agent | 厂商 | 计费方式 | 说明 |
| :--- | :--- | :--- | :--- |
| **Antigravity** | Google | 订阅 | 只计 `MODEL` 行，`cache_read` 与 `input` 分开 |
| **DSH** | DeepSeek | 按量 | 支持多帧 zstd 逐帧解压，内置分时峰谷定价 |
| **WorkBuddy** | Tencent | 订阅 | `input` 已含 `cached_tokens`，自动扣除防重复计费 |
| **Trae** | ByteDance | 订阅 | 使用社区公开密钥逐页校验解密本地 SQLCipher 库（含 WAL），只读 `token_usage` 与模型名，不读正文与加密参数；HMAC 校验不通过时整份跳过 |

### 按公开格式实现（26 个，仅有 fixture 单测，欢迎真机测试反馈）

| Agent | 厂商 | 计费方式 | 数据来源 / 备注 |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Anthropic | 订阅 | 按 `message.id` 去重取最大行，兼容子代理目录 |
| **Codex** | OpenAI | 订阅 | 优先 `token_usage_record`，回退累计快照差值 |
| **Gemini CLI** | Google | 订阅 | `cached` 含在 `input` 内，`thoughts` 计入输出 |
| **OpenCode** | OpenCode | 按量 | 只读 `message` 层并跳过子会话汇总 |
| **ZCode** | Z.ai | 订阅 | 读 `model_usage` 表（自动扣减缓存），无表时回退 rollout |
| **MiMo Code** | Xiaomi | 订阅 | OpenCode 同族 schema（`mimocode.db`） |
| **Step Code** | StepFun | 订阅 | Pi 派生 JSONL，仅计 `assistant`/`compaction`/`branch_summary` |
| **CodeBuddy** | Tencent | 订阅 | 兼容 `rawUsage` 字段别名，`input` 已含缓存 |
| **Cline** | Cline | 按量 | 独立 CLI `messages.json` |
| **Cline (VS Code)** | Cline | 按量 | VS Code 系 `globalStorage/saoudrizwan.claude-dev` |
| **Roo Code** | Roo Code | 按量 | VS Code 系 `globalStorage/rooveterinaryinc.roo-cline` |
| **Kilo Code** | Kilo Code | 按量 | VS Code 系 `globalStorage/kilocode.kilo-code` |
| **Kimi Code** | Moonshot | 订阅 | 覆盖 `~/.kimi` 与 `~/.kimi-code` |
| **Copilot CLI** | GitHub | 订阅 | 从 `shutdown` 累计快照取相邻差值 |
| **Muse Code** | Meta | 订阅 | `model_completed` 事件按请求去重 |
| **MiniMax Code** | MiniMax | 订阅 | 跨 `messages` 与 `snapshots` 按 `message_id` 去重 |
| **Qwen Code** | Alibaba | 订阅 | `usage` 日志优先，回退 `chats` |
| **Amp** | Sourcegraph | 订阅 | `ledger` 优先并在单次扫描内去重 |
| **Grok Build** | xAI | 订阅 | 取 `turn_completed`，拆出嵌在 `input` 内的缓存 |
| **Qoder** | Alibaba | 订阅 | 国际版（`~/.qoder`）；CLI 取真实 token，桌面端按 `context_usage_ratio × contextWindow`（缺失时按同模型实测比例）折算，不计入缓存命中率分母 |
| **Qoder CN** | Alibaba | 订阅 | 国内版（`~/.qoder-cn`）；与国际版分开独立统计，口径同上 |
| **Goose** | Block | 按量 | 优先 `accumulated` 列，整会话快照按 id 覆盖 |
| **Zed** | Zed | 订阅 | 解压 `threads.db` 内 zstd blob，以 `cumulative` 为准 |
| **Droid** | Factory | 订阅 | 读 `.settings.json` 整会话累计并归一化模型名 |
| **Pi** | Pi | 按量 | 助手消息四项 token 独立 |
| **Oh My Pi** | Oh My Pi | 按量 | 复用 Pi 解析器 |

---

## 明确不支持的 Agent（7 个）

不支持就直说，不做拍脑袋估算：

| Agent | 不支持原因 |
| :--- | :--- |
| **Cursor** | 本地库无逐请求完整 token 明细，第三方估算与官方仪表盘可差两个数量级 |
| **Windsurf** | 无公开 schema，只能启发式解析，不可靠 |
| **Aider** | 只写 Markdown 聊天记录，不含 token 字段 |
| **Kiro / Amazon Q** | 用量在 AWS 服务端计量，本地只有上下文百分比可估算，不做估算 |
| **Copilot IDE** | 只有配额计数，本地无逐请求 token（Copilot CLI 已支持） |
| **iFlow CLI** | 会话在 `~/.iflow/projects`，但用量字段名未获实测确认，暂不猜 |
| **CodeGeeX（智谱 IDE 插件）** | 仅在开启 `CODEGEEX_DEV_MODE` 调试时写 `~/.codegeex/logs/`，日志无 token 字段；用量只在智谱控制台 |

---

## 定价来源与联网机制

1. **内置官方挂牌价优先**（[collector/pricing.mjs](collector/pricing.mjs)）：手工核对各厂商官方定价页面，带来源 URL 与核对日期，**联网数据永远不会覆盖内置官方价格**。
2. **LiteLLM 聚合表兜底**（[collector/refresh-pricing.mjs](collector/refresh-pricing.mjs)）：
   - 仅当内置表查不到某个模型时，才会查阅本地缓存 `pricing-litellm.json`；
   - 全程只发一个只读 `GET` 到 `https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json`；
   - **刷新策略**：App 每次启动后台执行一次 `ETag` 条件请求（价格未变返回 `304 Not Modified`，通常 1 秒内完成）；常驻运行期间每 **12 小时**后台自动检查一次（`--if-stale`）；
   - **完全异步不阻塞**：后台独立队列运行，放宽至 30 秒超时，绝不阻塞本地采集与前端面板展示；若拉到新定价，后台静默重算 `summary.json` 后自动刷新界面。
3. **纯离线运行**：设置环境变量 `AITOKENBAR_OFFLINE=1` 可完全关闭任何网络请求，断网环境下仍使用内置官方价格表正常统计。

---

## 目录布局与环境变量

AITokenBar 将**代码/脚本目录**与**运行数据目录**分离，便于重装或更新源码而不丢失历史记录：

- **运行数据目录**（固定为 `~/Library/Application Support/AITokenBar/`）：
  - `aitokenbar.db`：SQLite 原始聚合记录（按 `dedup` 幂等去重）
  - `summary.json`：由 FSEvents 文件活动事件驱动刷新的聚合结果（活跃时最多每 5 分钟一次，空闲零轮询）
  - `scan-state.json`：最近一次扫描状态与支持的来源清单
  - `pricing-litellm.json`：可选的 LiteLLM 定价缓存（含 `etag` 与 `fetchedAt`）
- **采集器目录**（按优先级自动探测）：
  1. 环境变量 `AITOKENBAR_COLLECTOR_DIR`
  2. `~/AITokenBar/collector`
  3. `/Applications/AITokenBar.app/Contents/Resources/collector`
  4. `~/Library/Application Support/AITokenBar/collector`

常用环境变量：
- `AITOKENBAR_COLLECTOR_DIR`：指定采集器目录路径
- `AITOKENBAR_NODE`：显式指定 Node 22+ 可执行文件路径（默认依次探测 `/opt/homebrew/bin/node`、`/usr/local/bin/node`、`volta`、`nvm`、`fnm`、`mise`、`asdf`、`~/.workbuddy`）
- `AITOKENBAR_OFFLINE=1`：禁用定价表联网刷新
- `AITOKENBAR_PRICING_TIMEOUT_MS`：覆盖定价拉取超时时间（毫秒，默认 `30000`）
- `AITOKENBAR_LANG`：指定界面语言（如 `en`、`ja`、`zh-Hant`），不设则跟随系统首选语言
- `AITOKENBAR_LOCALES_DIR`：指定语言包目录路径

---

## 新增 Parser 贡献指南

1. 在 `collector/parsers/<id>.mjs` 实现并导出 `create(env)`，返回对象需包含：
   `{ id, label, vendor, subscription, inputIncludesCache, verified, docs, detect(), watchPaths(), scan() }`
   其中 `inputIncludesCache` 务必核对清楚——若日志里的 `input` 已包含缓存读取 token，须设为 `true`（或在 `scan()` 内扣减后设为 `false`），否则成本会虚高数倍；`watchPaths()` 返回该来源需要监听的日志根目录列表，供 FSEvents 事件驱动实时速率探测与按需刷新使用。
2. 在 `collector/parsers/index.mjs` 注册工厂函数。
3. 在 `collector/tests/parsers.test.mjs` 补充 fixture 单元测试，并运行 `node --test collector/tests/parsers.test.mjs`。

---

## 反馈与支持需求

欢迎各种形式的反馈——**Bug 报告、功能建议、更多 Agent 的支持需求**，都请通过 Issue 告诉我们。

AITokenBar 坚持三条安全边界：**不登录任何账号、不读取对话内容、不做任何可能触发平台风控或封号的操作**。

- 遇到 Bug 或数据对不上：请附上出问题的 Agent 名称、版本与脱敏后的日志片段，方便复现定位；
- 希望增加新功能：请说出你的使用场景，我们会着手制作；
- 如果你使用的 Agent 还不在支持列表里：欢迎提出，我们看过它的本地日志格式后会着手添加；
- 如果某个目前列为「不支持」的工具，存在符合上述边界的安全支持方式（例如官方提供的本地导出、公开文档化的本地数据格式），也欢迎提供线索或数据样本——确认安全、可行后，我们会将其加入支持列表。

---

## License

[MIT](LICENSE)
