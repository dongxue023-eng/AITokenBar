import AppKit
import Foundation
import ServiceManagement

// MARK: - 本地化（加载 locales/*.json，按系统首选语言自动匹配，支持 AITOKENBAR_LANG 覆盖）

enum L10n {
    private static let fallbackEn: [String: String] = [
        "range_today": "Today", "range_week": "7D", "range_month": "30D", "range_all": "All",
        "heading_today": "Today", "heading_week": "7 Days", "heading_month": "30 Days", "heading_all": "All Time",
        "token_unit": "tokens",
        "cost_req_one": "API-equivalent · {n} req",
        "cost_req_many": "API-equivalent · {n} reqs",
        "in": "In", "out": "Out", "cache": "Cache",
        "sources": "Sources", "sub": "Sub", "paygo": "Pay-go", "models": "Models",
        "metered": "Pay-as-you-go", "equivalent": "API-equivalent",
        "disclaimer": "Subscription tools are estimated at official API list prices.",
        "unpriced_one": "⚠︎ {n} unpriced model", "unpriced_many": "⚠︎ {n} unpriced models",
        "unpriced_more": "{head} +{m} more",
        "unpriced_note": "Excluded from cost until pricing refreshes.",
        "list_sep": ", ",
        "pricing_at": "Pricing {d}", "updated_at": "Updated {t}",
        "no_data": "No data yet", "no_range": "No data in range",
        "menu_refresh": "Refresh", "menu_login": "Launch at Login", "menu_quit": "Quit AITokenBar",
        "err_no_node": "Node.js not found", "err_missing": "Missing {s}",
        "err_launch": "Failed to launch node", "err_exit": "Exit code {c}",
    ]

    private static let localesDir: URL? = {
        let fm = FileManager.default
        if let env = ProcessInfo.processInfo.environment["AITOKENBAR_LOCALES_DIR"], !env.isEmpty {
            return URL(fileURLWithPath: env)
        }
        let home = fm.homeDirectoryForCurrentUser
        let candidates: [URL?] = [
            Bundle.main.resourceURL?.appendingPathComponent("locales"),
            home.appendingPathComponent("AITokenBar/locales"),
            home.appendingPathComponent("Library/Application Support/AITokenBar/locales"),
        ]
        for case let dir? in candidates {
            if fm.fileExists(atPath: dir.appendingPathComponent("en.json").path) { return dir }
        }
        return nil
    }()

    private static func loadFile(_ code: String) -> [String: String]? {
        guard let dir = localesDir else { return nil }
        let url = dir.appendingPathComponent("\(code).json")
        guard let data = try? Data(contentsOf: url),
              let dict = try? JSONDecoder().decode([String: String].self, from: data) else { return nil }
        return dict
    }

    private static func resolveCode() -> String {
        let available = ["en", "zh-Hans", "zh-Hant", "ja", "ko", "es", "fr", "de"]
        let availableSet = Set(available)
        var prefs = Locale.preferredLanguages
        if let env = ProcessInfo.processInfo.environment["AITOKENBAR_LANG"], !env.isEmpty {
            prefs.insert(env, at: 0)
        }
        for raw in prefs {
            let tag = raw.replacingOccurrences(of: "_", with: "-").lowercased()
            if tag == "zh-hant" || tag.hasPrefix("zh-hant-") || tag == "zh-tw" || tag == "zh-hk" || tag == "zh-mo" {
                return "zh-Hant"
            }
            if tag == "zh" || tag == "zh-hans" || tag.hasPrefix("zh-hans-") || tag == "zh-cn" || tag == "zh-sg" {
                return "zh-Hans"
            }
            if let hit = available.first(where: { $0.lowercased() == tag }) { return hit }
            if let base = tag.split(separator: "-").first.map(String.init), availableSet.contains(base) {
                return base
            }
        }
        return "en"
    }

    private static let table: [String: String] = {
        var merged = fallbackEn
        if let enFile = loadFile("en") { merged.merge(enFile) { _, new in new } }
        let code = resolveCode()
        if code != "en", let langFile = loadFile(code) {
            merged.merge(langFile) { _, new in new }
        }
        return merged
    }()

    static func s(_ key: String, _ vars: [String: String] = [:]) -> String {
        var out = table[key] ?? fallbackEn[key] ?? key
        for (k, v) in vars { out = out.replacingOccurrences(of: k, with: v) }
        return out
    }

    static var rangeShort: [String] {
        [s("range_today"), s("range_week"), s("range_month"), s("range_all")]
    }

    static func rangeHeading(_ key: String) -> String {
        let k = "heading_\(key)"
        return table[k] ?? key
    }

    static func requestsLine(_ n: Int) -> String {
        s(n == 1 ? "cost_req_one" : "cost_req_many", ["{n}": "\(n)"])
    }

    static func unpricedTitle(_ count: Int) -> String {
        s(count == 1 ? "unpriced_one" : "unpriced_many", ["{n}": "\(count)"])
    }

    static func unpricedNames(_ models: [String]) -> String {
        let head = models.prefix(3).joined(separator: s("list_sep"))
        guard models.count > 3 else { return head }
        return s("unpriced_more", [
            "{head}": head,
            "{n}": "\(models.count)",
            "{m}": "\(models.count - 3)",
        ])
    }
}

// MARK: - 数据模型

struct Bucket: Decodable {
    var input: Int
    var output: Int
    var cacheRead: Int
    var cacheWrite: Int
    var reasoning: Int
    var total: Int
    var cost: Double
    var requests: Int
    var unpricedTokens: Int
}

struct SourceItem: Decodable {
    var name: String
    var label: String?
    var subscription: Bool
    var total: Int
    var cost: Double
    var requests: Int

    /// 优先用采集器给的 label（新增 Agent 无需改 Swift），缺失时回退到本地映射。
    var displayName: String { label ?? Fmt.sourceName(name) }
}

struct ModelItem: Decodable {
    var key: String
    var label: String
    var vendor: String?
    var priced: Bool
    var total: Int
    var cost: Double
}

struct RangeData: Decodable {
    var key: String
    var label: String
    var rangeLabel: String
    var from: String
    var to: String
    var bucket: Bucket
    var costSplit: CostSplit
    var sources: [SourceItem]
    var models: [ModelItem]
}

struct CostSplit: Decodable {
    var metered: Double
    var equivalent: Double
}

struct Summary: Decodable {
    var ok: Bool
    var generatedAt: String
    var day: String
    var pricingAsOf: String
    var today: Bucket
    var total: Bucket
    var costSplit: CostSplit
    var sources: [SourceItem]
    var models: [ModelItem]
    var ranges: [RangeData]?
    var unpricedModels: [String]
    var recordCount: Int

    /// 当前选中范围的数据；ranges 缺失时回退到 today。
    func range(_ key: String) -> RangeData? {
        if let rs = ranges, let hit = rs.first(where: { $0.key == key }) { return hit }
        if key == "today" {
            return RangeData(key: "today", label: L10n.rangeHeading("today"), rangeLabel: day,
                             from: day, to: day, bucket: today, costSplit: costSplit,
                             sources: sources, models: models)
        }
        if key == "all" {
            return RangeData(key: "all", label: L10n.rangeHeading("all"), rangeLabel: day,
                             from: day, to: day, bucket: total, costSplit: costSplit,
                             sources: sources, models: models)
        }
        return nil
    }
}

// MARK: - 格式化

enum Fmt {
    /// 12.3M / 1.23B / 456K
    static func tokens(_ n: Int) -> String {
        let v = Double(n)
        switch v {
        case 1_000_000_000...: return String(format: "%.2fB", v / 1_000_000_000)
        case 1_000_000...: return String(format: "%.1fM", v / 1_000_000)
        case 1_000...: return String(format: "%.0fK", v / 1_000)
        default: return "\(n)"
        }
    }

    static func money(_ v: Double) -> String {
        if v >= 1000 { return String(format: "$%.0f", v) }
        if v >= 100 { return String(format: "$%.1f", v) }
        if v >= 0.01 { return String(format: "$%.2f", v) }
        if v > 0 { return String(format: "$%.4f", v) }
        return "$0.00"
    }

    static func sourceName(_ raw: String) -> String {
        switch raw {
        case "antigravity": return "Antigravity"
        case "dsh": return "DSH"
        case "workbuddy": return "WorkBuddy"
        case "trae": return "Trae"
        case "muse": return "Muse"
        default: return raw.capitalized
        }
    }

    static func shortTime(_ iso: String) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
        let o = DateFormatter()
        o.dateFormat = "HH:mm"
        return o.string(from: d)
    }
}

// MARK: - 配色（清亮取向）

enum Palette {
    /// 文字一律用系统 label / 灰阶；颜色只出现在来源进度条上。
    /// 已知来源用固定色；社区新增的来源按 id 稳定散列到备用色板，
    /// 这样新 parser 不需要改 Swift 也能拿到自己的颜色。
    static func source(_ raw: String) -> NSColor {
        if let c = known[raw] { return c }
        let fallback: [NSColor] = [
            NSColor(calibratedRed: 0.357, green: 0.553, blue: 0.937, alpha: 1), // 蓝 #5B8DEF
            NSColor(calibratedRed: 0.898, green: 0.498, blue: 0.651, alpha: 1), // 粉 #E57FA6
            NSColor(calibratedRed: 0.941, green: 0.569, blue: 0.294, alpha: 1), // 橙 #F0914B
            NSColor(calibratedRed: 0.780, green: 0.396, blue: 0.788, alpha: 1), // 洋红 #C765C9
            NSColor(calibratedRed: 0.431, green: 0.482, blue: 0.910, alpha: 1), // 靛 #6E7BE8
            NSColor(calibratedRed: 0.310, green: 0.659, blue: 0.910, alpha: 1), // 天蓝 #4FA8E8
            NSColor(calibratedRed: 0.851, green: 0.388, blue: 0.561, alpha: 1), // 玫红 #D9638F
            NSColor(calibratedRed: 0.604, green: 0.561, blue: 0.722, alpha: 1), // 灰紫 #9A8FB8
        ]
        var h: UInt64 = 5381
        for b in raw.utf8 { h = (h &* 33) &+ UInt64(b) }
        return fallback[Int(h % UInt64(fallback.count))]
    }

    private static let known: [String: NSColor] = [
        "antigravity": NSColor(calibratedRed: 0.165, green: 0.639, blue: 0.722, alpha: 1), // 青 #2AA3B8
        "workbuddy":   NSColor(calibratedRed: 0.545, green: 0.498, blue: 0.910, alpha: 1), // 紫 #8B7FE8
        "dsh":         NSColor(calibratedRed: 0.910, green: 0.514, blue: 0.420, alpha: 1), // 珊瑚 #E8836B
        "codebuddy":   NSColor(calibratedRed: 0.357, green: 0.553, blue: 0.937, alpha: 1), // 蓝 #5B8DEF
        "qwen-code":   NSColor(calibratedRed: 0.941, green: 0.569, blue: 0.294, alpha: 1), // 橙 #F0914B
        "amp":         NSColor(calibratedRed: 0.780, green: 0.396, blue: 0.788, alpha: 1), // 洋红 #C765C9
        "grok":        NSColor(calibratedRed: 0.431, green: 0.482, blue: 0.910, alpha: 1), // 靛 #6E7BE8
        "qoder-cli":   NSColor(calibratedRed: 0.898, green: 0.498, blue: 0.651, alpha: 1), // 粉 #E57FA6
        "goose":       NSColor(calibratedRed: 0.310, green: 0.659, blue: 0.910, alpha: 1), // 天蓝 #4FA8E8
        "zed":         NSColor(calibratedRed: 0.851, green: 0.388, blue: 0.561, alpha: 1), // 玫红 #D9638F
        "droid":       NSColor(calibratedRed: 0.604, green: 0.561, blue: 0.722, alpha: 1), // 灰紫 #9A8FB8
    ]

    static let hairline = NSColor.separatorColor.withAlphaComponent(0.55)
}

// MARK: - 数据加载

final class DataStore {
    static let shared = DataStore()
    /// 运行数据目录（数据库、summary.json、定价缓存）—— 采集器内部同样硬编码这里。
    private let dir = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/AITokenBar")
    /// 采集器脚本目录：环境变量 > ~/AITokenBar/collector > App Resources > Application Support。
    private let collectorDir: URL = {
        let fm = FileManager.default
        if let env = ProcessInfo.processInfo.environment["AITOKENBAR_COLLECTOR_DIR"]
            ?? ProcessInfo.processInfo.environment["LUMEN_COLLECTOR_DIR"],
           !env.isEmpty { return URL(fileURLWithPath: env) }
        let home = fm.homeDirectoryForCurrentUser
        let candidates: [URL?] = [
            home.appendingPathComponent("AITokenBar/collector"),
            Bundle.main.resourceURL?.appendingPathComponent("collector"),
            home.appendingPathComponent("Library/Application Support/AITokenBar/collector"),
            // 兼容旧版 Lumen 路径
            home.appendingPathComponent("Lumen/collector"),
            home.appendingPathComponent("Library/Application Support/Lumen/collector"),
        ]
        for case let dir? in candidates {
            if fm.fileExists(atPath: dir.appendingPathComponent("collect.mjs").path) {
                return dir
            }
        }
        return home.appendingPathComponent("AITokenBar/collector")
    }()
    private let queue = DispatchQueue(label: "aitokenbar.refresh", qos: .utility)
    private let pricingQueue = DispatchQueue(label: "aitokenbar.pricing", qos: .utility)
    private var isRefreshingPricing = false
    private(set) var lastPricingCheck = Date.distantPast
    private(set) var summary: Summary?
    private(set) var lastError: String?
    private(set) var isRefreshing = false

    var onChange: (() -> Void)?

    private func latestNode(in dir: URL, suffix: String) -> String? {
        let fm = FileManager.default
        guard let vers = try? fm.contentsOfDirectory(atPath: dir.path) else { return nil }
        for v in vers.sorted(by: { $0.compare($1, options: .numeric) == .orderedDescending }) {
            let p = dir.appendingPathComponent(v).appendingPathComponent(suffix).path
            if fm.isExecutableFile(atPath: p) { return p }
        }
        return nil
    }

    private func findNode() -> String? {
        let fm = FileManager.default
        if let env = ProcessInfo.processInfo.environment["AITOKENBAR_NODE"]
            ?? ProcessInfo.processInfo.environment["LUMEN_NODE"],
           fm.isExecutableFile(atPath: env) { return env }
        let home = fm.homeDirectoryForCurrentUser
        let candidates = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            home.appendingPathComponent(".volta/bin/node").path,
        ]
        for c in candidates where fm.isExecutableFile(atPath: c) { return c }

        let versionDirs: [(URL, String)] = [
            (home.appendingPathComponent(".nvm/versions/node"), "bin/node"),
            (home.appendingPathComponent("Library/Application Support/fnm/node-versions"), "installation/bin/node"),
            (home.appendingPathComponent(".local/share/fnm/node-versions"), "installation/bin/node"),
            (home.appendingPathComponent(".local/share/mise/installs/node"), "bin/node"),
            (home.appendingPathComponent(".asdf/installs/nodejs"), "bin/node"),
            (home.appendingPathComponent(".volta/tools/image/node"), "bin/node"),
            (home.appendingPathComponent(".workbuddy/binaries/node/versions"), "bin/node"),
        ]
        for (dir, suffix) in versionDirs {
            if let p = latestNode(in: dir, suffix: suffix) { return p }
        }
        return nil
    }

    func loadCached() {
        let url = dir.appendingPathComponent("summary.json")
        guard let data = try? Data(contentsOf: url),
              let s = try? JSONDecoder().decode(Summary.self, from: data) else { return }
        summary = s
    }

    func refresh(_ done: (() -> Void)? = nil) {
        guard !isRefreshing else { done?(); return }
        isRefreshing = true
        onChange?()
        queue.async { [weak self] in
            guard let self = self else { return }
            var err: String?
            if let node = self.findNode() {
                let collector = self.collectorDir.appendingPathComponent("collect.mjs").path
                let reporter = self.collectorDir.appendingPathComponent("report.mjs").path
                for script in [collector, reporter] {
                    if let e = self.run(node: node, script: script) { err = e }
                }
            } else {
                err = L10n.s("err_no_node")
            }
            self.loadCached()
            DispatchQueue.main.async {
                self.lastError = err
                self.isRefreshing = false
                self.onChange?()
                done?()
            }
        }
    }

    /// 后台刷新兜底定价表（LiteLLM）。
    /// - force = true：每次启动用 ETag 条件请求检查一次（未变返回 304，几乎零开销）。
    /// - force = false：常驻期间每 12 小时用 --if-stale 检查一次。
    /// 独立串行队列 + 后台宽松超时，绝不阻塞本地采集与前端 UI；若实际拉到新价格，静默重算 summary.json。
    func refreshPricingInBackground(force: Bool = false) {
        pricingQueue.async { [weak self] in
            guard let self = self, !self.isRefreshingPricing else { return }
            self.isRefreshingPricing = true
            defer {
                self.lastPricingCheck = Date()
                self.isRefreshingPricing = false
            }

            guard let node = self.findNode() else { return }
            let script = self.collectorDir.appendingPathComponent("refresh-pricing.mjs").path
            guard FileManager.default.fileExists(atPath: script) else { return }

            let p = Process()
            p.executableURL = URL(fileURLWithPath: node)
            p.arguments = ["--no-warnings", script, force ? "--force" : "--if-stale"]
            let outPipe = Pipe()
            p.standardOutput = outPipe
            p.standardError = FileHandle.nullDevice
            do { try p.run() } catch { return }
            let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            guard p.terminationStatus == 0,
                  let json = try? JSONSerialization.jsonObject(with: outData) as? [String: Any],
                  (json["ok"] as? Bool) == true,
                  json["models"] != nil else { return }

            // 拉到了更新后的定价表：静默重算一次汇总并刷新显示，不打断界面状态。
            self.queue.async { [weak self] in
                guard let self = self else { return }
                let reporter = self.collectorDir.appendingPathComponent("report.mjs").path
                _ = self.run(node: node, script: reporter)
                self.loadCached()
                DispatchQueue.main.async {
                    self.onChange?()
                }
            }
        }
    }

    /// 常驻运行期间由定时器调用：距上次检查满 12 小时时触发后台更新。
    func refreshPricingIfDue() {
        pricingQueue.async { [weak self] in
            guard let self = self else { return }
            guard Date().timeIntervalSince(self.lastPricingCheck) >= 12 * 60 * 60 else { return }
            self.refreshPricingInBackground(force: false)
        }
    }

    private func run(node: String, script: String) -> String? {
        guard FileManager.default.fileExists(atPath: script) else {
            return L10n.s("err_missing", ["{s}": script])
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = ["--no-warnings", script]
        p.standardOutput = FileHandle.nullDevice
        let errPipe = Pipe()
        p.standardError = errPipe
        do { try p.run() } catch { return L10n.s("err_launch") }
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        if p.terminationStatus != 0 {
            let msg = String(data: errData, encoding: .utf8) ?? ""
            return msg.isEmpty ? L10n.s("err_exit", ["{c}": "\(p.terminationStatus)"]) : String(msg.prefix(160))
        }
        return nil
    }
}

// MARK: - 开机自启

enum LoginItem {
    private static let initKey = "launchAtLoginInitialized"

    static var isEnabled: Bool {
        let s = SMAppService.mainApp.status
        return s == .enabled || s == .requiresApproval
    }

    /// 首次启动默认开启开机自启；之后尊重用户在右键菜单或系统设置中的开关。
    static func enableByDefaultIfNeeded() {
        let d = UserDefaults.standard
        guard !d.bool(forKey: initKey) else { return }
        d.set(true, forKey: initKey)
        if SMAppService.mainApp.status != .enabled {
            try? SMAppService.mainApp.register()
        }
    }

    static func toggle() {
        UserDefaults.standard.set(true, forKey: initKey)
        if isEnabled {
            try? SMAppService.mainApp.unregister()
        } else {
            try? SMAppService.mainApp.register()
        }
    }
}

// MARK: - 状态栏

final class StatusBar {
    let item: NSStatusItem
    private var popover: NSPopover?
    private var timer: Timer?

    /// 当前选中的时间范围，面板与状态栏共用。
    var currentRange = "today" {
        didSet {
            if currentRange != oldValue { render() }
        }
    }

    init() {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        // macOS Tahoe 下不要设 .terminationOnRemoval：Control Center 隐藏图标时会触发 1->0 变更导致进程被强杀。
        if let b = item.button {
            b.target = self
            b.action = #selector(handleClick)
            b.sendAction(on: [.leftMouseUp, .rightMouseUp])
            b.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
            b.imagePosition = .noImage
        }

        DataStore.shared.onChange = { [weak self] in self?.render() }
        DataStore.shared.loadCached()
        render()
        DataStore.shared.refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 90, repeats: true) { _ in
            DataStore.shared.refresh()
            DataStore.shared.refreshPricingIfDue()
        }
    }

    func render() {
        guard let b = item.button else { return }
        if DataStore.shared.isRefreshing {
            b.title = "  ···  "
            return
        }
        guard let s = DataStore.shared.summary,
              let r = s.range(currentRange) else {
            b.title = "  AITokenBar  "
            return
        }
        let t = r.bucket
        b.title = "  \(Fmt.tokens(t.total))  ·  \(Fmt.money(t.cost))  "
        (popover?.contentViewController as? PopoverVC)?.reload()
    }

    @objc private func handleClick() {
        if NSApp.currentEvent?.type == .rightMouseUp {
            popover?.close()
            let menu = NSMenu()
            menu.addItem(withTitle: L10n.s("menu_refresh"), action: #selector(refreshNow), keyEquivalent: "r")
            let login = NSMenuItem(title: L10n.s("menu_login"), action: #selector(toggleLogin), keyEquivalent: "")
            login.state = LoginItem.isEnabled ? .on : .off
            menu.addItem(login)
            menu.addItem(.separator())
            menu.addItem(withTitle: L10n.s("menu_quit"), action: #selector(quitApp), keyEquivalent: "q")
            menu.items.forEach { $0.target = self }
            item.menu = menu
            item.button?.performClick(nil)
            item.menu = nil
            return
        }
        toggle()
    }

    @objc private func refreshNow() {
        DataStore.shared.refresh()
    }

    @objc private func toggleLogin() {
        LoginItem.toggle()
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }

    @objc private func toggle() {
        if let p = popover, p.isShown { p.close(); return }
        let vc = PopoverVC()
        vc.onRangeChange = { [weak self] key in
            self?.currentRange = key
        }
        vc.currentRange = currentRange
        let p = NSPopover()
        p.contentViewController = vc
        p.behavior = .transient
        p.animates = true
        popover = p
        guard let b = item.button else { return }
        p.show(relativeTo: b.bounds, of: b, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
    }
}

// MARK: - 面板

final class PopoverVC: NSViewController {
    private final class FlippedView: NSView {
        override var isFlipped: Bool { true }
    }

    private let scroll = NSScrollView()
    private let stack = NSStackView()
    private let width: CGFloat = 328
    private let maxHeight: CGFloat = 480

    var currentRange = "today"
    var onRangeChange: ((String) -> Void)?

    private static let rangeKeys = ["today", "week", "month", "all"]
    private static var rangeNames: [String] { L10n.rangeShort }

    override func loadView() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: width, height: maxHeight))
        let effect = NSVisualEffectView(frame: root.bounds)
        effect.autoresizingMask = [.width, .height]
        effect.material = .popover
        effect.state = .active
        effect.blendingMode = .behindWindow
        root.addSubview(effect)

        scroll.frame = root.bounds
        scroll.autoresizingMask = [.width, .height]
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets(top: 16, left: 0, bottom: 12, right: 0)

        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false

        // 使用 top-down 坐标系，避免内容不足一屏时贴底导致顶部出现大块留白。
        let doc = FlippedView()
        doc.translatesAutoresizingMaskIntoConstraints = false
        doc.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: doc.topAnchor),
            stack.leadingAnchor.constraint(equalTo: doc.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: doc.trailingAnchor, constant: -18),
            stack.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
            doc.widthAnchor.constraint(equalToConstant: width),
        ])
        scroll.documentView = doc

        effect.addSubview(scroll)
        view = root
        reload()
    }

    // ---- 构件 ----

    private func label(_ text: String, size: CGFloat, weight: NSFont.Weight = .regular,
                       color: NSColor = .labelColor, mono: Bool = false) -> NSTextField {
        let l = NSTextField(labelWithString: text)
        l.font = mono
            ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
            : NSFont.systemFont(ofSize: size, weight: weight)
        l.textColor = color
        l.lineBreakMode = .byTruncatingTail
        return l
    }

    private func row(_ views: [NSView], spacing: CGFloat = 6) -> NSStackView {
        let r = NSStackView(views: views)
        r.orientation = .horizontal
        r.alignment = .firstBaseline
        r.spacing = spacing
        return r
    }

    private func spacer(_ h: CGFloat) -> NSView {
        let v = NSView()
        v.translatesAutoresizingMaskIntoConstraints = false
        v.heightAnchor.constraint(equalToConstant: h).isActive = true
        return v
    }

    private func hairline() -> NSView {
        let line = NSBox()
        line.boxType = .separator
        line.translatesAutoresizingMaskIntoConstraints = false
        line.heightAnchor.constraint(equalToConstant: 1).isActive = true
        return line
    }

    private func bar(fraction: Double, color: NSColor) -> NSView {
        let track = NSView()
        track.translatesAutoresizingMaskIntoConstraints = false
        track.wantsLayer = true
        track.layer?.backgroundColor = NSColor.quaternaryLabelColor.withAlphaComponent(0.35).cgColor
        track.layer?.cornerRadius = 2
        track.heightAnchor.constraint(equalToConstant: 4).isActive = true

        let fill = NSView()
        fill.translatesAutoresizingMaskIntoConstraints = false
        fill.wantsLayer = true
        fill.layer?.backgroundColor = color.cgColor
        fill.layer?.cornerRadius = 2
        track.addSubview(fill)
        NSLayoutConstraint.activate([
            fill.leadingAnchor.constraint(equalTo: track.leadingAnchor),
            fill.topAnchor.constraint(equalTo: track.topAnchor),
            fill.bottomAnchor.constraint(equalTo: track.bottomAnchor),
            fill.widthAnchor.constraint(equalTo: track.widthAnchor,
                                        multiplier: max(0.02, min(1, fraction))),
        ])
        return track
    }

    /// 时间范围切换：一行小字按钮，当前项加深。挤在标题行右侧，不占额外高度。
    private func rangeSwitcher() -> NSView {
        let r = NSStackView()
        r.orientation = .horizontal
        r.spacing = 8
        r.setHuggingPriority(.defaultHigh, for: .horizontal)
        for (i, key) in Self.rangeKeys.enumerated() {
            let b = NSButton(title: Self.rangeNames[i], target: self, action: #selector(rangeTapped(_:)))
            b.bezelStyle = .inline
            b.isBordered = false
            b.font = NSFont.systemFont(ofSize: 11, weight: key == currentRange ? .medium : .regular)
            b.contentTintColor = key == currentRange ? .labelColor : .tertiaryLabelColor
            b.identifier = NSUserInterfaceItemIdentifier(key)
            r.addArrangedSubview(b)
        }
        return r
    }

    @objc private func rangeTapped(_ sender: NSButton) {
        guard let key = sender.identifier?.rawValue else { return }
        currentRange = key
        onRangeChange?(key)
        reload()
    }

    // ---- 内容 ----

    func reload() {
        guard isViewLoaded else { return }
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        defer { updateLayoutSize() }

        guard let s = DataStore.shared.summary else {
            stack.addArrangedSubview(label(L10n.s("no_data"), size: 13, color: .secondaryLabelColor))
            if let e = DataStore.shared.lastError {
                stack.addArrangedSubview(spacer(6))
                stack.addArrangedSubview(label(e, size: 11, color: .tertiaryLabelColor))
            }
            return
        }

        guard let r = s.range(currentRange) else {
            stack.addArrangedSubview(label(L10n.s("no_range"), size: 13, color: .secondaryLabelColor))
            return
        }

        let t = r.bucket

        // 头部：范围名在左，范围切换挤在同一行右侧
        let fill = NSView()
        fill.setContentHuggingPriority(.defaultLow, for: .horizontal)
        stack.addArrangedSubview(row([
            label(L10n.rangeHeading(r.key), size: 11, weight: .medium, color: .secondaryLabelColor),
            fill,
            rangeSwitcher(),
        ], spacing: 6))
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(Fmt.tokens(t.total), size: 26, weight: .light, mono: true),
            label(L10n.s("token_unit"), size: 11, color: .tertiaryLabelColor),
        ], spacing: 5))
        stack.addArrangedSubview(spacer(2))
        stack.addArrangedSubview(row([
            label(Fmt.money(t.cost), size: 15, weight: .regular, mono: true),
            label(L10n.requestsLine(t.requests), size: 11, color: .tertiaryLabelColor),
        ], spacing: 6))

        // 输入 / 输出 / 缓存 —— 一行小字
        stack.addArrangedSubview(spacer(8))
        stack.addArrangedSubview(row([
            label(L10n.s("in"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.input), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("out"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.output), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("cache"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.cacheRead + t.cacheWrite), size: 11, color: .secondaryLabelColor, mono: true),
        ], spacing: 5))

        stack.addArrangedSubview(spacer(14))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 来源
        stack.addArrangedSubview(label(L10n.s("sources"), size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))

        let maxTotal = Double(r.sources.map(\.total).max() ?? 1)
        for src in r.sources {
            let frac = maxTotal > 0 ? Double(src.total) / maxTotal : 0
            stack.addArrangedSubview(row([
                label(src.displayName, size: 12.5),
                label(src.subscription ? L10n.s("sub") : L10n.s("paygo"),
                      size: 10, color: .tertiaryLabelColor),
                NSView(),
                label(Fmt.tokens(src.total), size: 12, color: .secondaryLabelColor, mono: true),
                label(Fmt.money(src.cost), size: 12, mono: true),
            ], spacing: 6))
            stack.addArrangedSubview(spacer(5))
            stack.addArrangedSubview(bar(fraction: frac, color: Palette.source(src.name)))
            stack.addArrangedSubview(spacer(10))
        }

        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 模型
        stack.addArrangedSubview(label(L10n.s("models"), size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))
        for m in r.models.prefix(8) {
            stack.addArrangedSubview(row([
                label(m.label, size: 12.5),
                label(m.vendor ?? "", size: 10, color: .tertiaryLabelColor),
                NSView(),
                label(Fmt.tokens(m.total), size: 12, color: .secondaryLabelColor, mono: true),
                label(m.priced ? Fmt.money(m.cost) : "—",
                      size: 12, color: m.priced ? .labelColor : .tertiaryLabelColor, mono: true),
            ], spacing: 6))
            stack.addArrangedSubview(spacer(7))
        }

        stack.addArrangedSubview(spacer(6))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(10))

        // 成本性质说明
        stack.addArrangedSubview(row([
            label(L10n.s("metered"), size: 11, color: .secondaryLabelColor),
            NSView(),
            label(Fmt.money(r.costSplit.metered), size: 11, weight: .medium, mono: true),
        ]))
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(L10n.s("equivalent"), size: 11, color: .secondaryLabelColor),
            NSView(),
            label(Fmt.money(r.costSplit.equivalent), size: 11, weight: .medium, mono: true),
        ]))
        stack.addArrangedSubview(spacer(6))
        stack.addArrangedSubview(label(L10n.s("disclaimer"), size: 10, color: .tertiaryLabelColor))

        // 缺价警告：金额只算能定价的部分，缺价模型单列出来，避免「token 数旁边跟一个漏算的金额」。
        if !s.unpricedModels.isEmpty {
            stack.addArrangedSubview(spacer(8))
            stack.addArrangedSubview(row([
                label(L10n.unpricedTitle(s.unpricedModels.count), size: 11, color: .systemOrange),
                NSView(),
                label(L10n.unpricedNames(s.unpricedModels), size: 10, color: .tertiaryLabelColor),
            ]))
            stack.addArrangedSubview(spacer(3))
            stack.addArrangedSubview(label(L10n.s("unpriced_note"), size: 10, color: .tertiaryLabelColor))
        }

        stack.addArrangedSubview(spacer(10))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(8))

        // 底栏
        stack.addArrangedSubview(row([
            label(L10n.s("pricing_at", ["{d}": s.pricingAsOf]), size: 10, color: .tertiaryLabelColor),
            NSView(),
            label(L10n.s("updated_at", ["{t}": Fmt.shortTime(s.generatedAt)]), size: 10, color: .tertiaryLabelColor),
        ]))

        if let e = DataStore.shared.lastError {
            stack.addArrangedSubview(spacer(6))
            stack.addArrangedSubview(label(e, size: 10, color: .systemOrange))
        }

    }

    private func updateLayoutSize() {
        // 让文档视图撑开，并按内容自适应弹窗高度（超过上限时内部滚动）。
        guard let doc = scroll.documentView else { return }
        doc.layoutSubtreeIfNeeded()
        let contentH = ceil(stack.fittingSize.height)
        let totalH = contentH + 28
        doc.frame = NSRect(x: 0, y: 0, width: width, height: contentH)
        preferredContentSize = NSSize(width: width, height: min(max(totalH, 120), maxHeight))
        scroll.contentView.scroll(to: NSPoint(x: 0, y: -scroll.contentInsets.top))
        scroll.reflectScrolledClipView(scroll.contentView)
    }
}

// MARK: - 入口

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var bar: StatusBar?

    func applicationDidFinishLaunching(_ n: Notification) {
        LoginItem.enableByDefaultIfNeeded()
        bar = StatusBar()
        // 每次启动后台做一次 ETag 条件检查（未变返回 304），常驻期间每 12 小时再查。
        DataStore.shared.refreshPricingInBackground(force: true)
    }

    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
