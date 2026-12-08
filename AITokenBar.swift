import AppKit
import Foundation
import QuartzCore
import ServiceManagement
import UniformTypeIdentifiers

// MARK: - 本地化（加载 locales/*.json，按系统首选语言自动匹配，支持 AITOKENBAR_LANG 覆盖）

enum L10n {
    private static let fallbackEn: [String: String] = [
        "range_today": "Today", "range_week": "7D", "range_month": "30D", "range_all": "All",
        "heading_today": "Today", "heading_week": "7 Days", "heading_month": "30 Days", "heading_all": "All Time",
        "token_unit": "tokens",
        "cost_req_one": "API-equivalent · {n} req",
        "cost_req_many": "API-equivalent · {n} reqs",
        "in": "In", "out": "Out", "cache": "Cache", "cache_hit": "Cache hit",
        "sources": "Sources", "sub": "Sub", "paygo": "Pay-go", "models": "Models",
        "metered": "Pay-as-you-go", "equivalent": "API-equivalent",
        "disclaimer": "Subscription tools are estimated at official API list prices.",
        "unpriced_one": "⚠︎ {n} unpriced model", "unpriced_many": "⚠︎ {n} unpriced models",
        "unpriced_more": "{head} +{m} more",
        "unpriced_note": "Excluded from cost until pricing refreshes.",
        "list_sep": ", ",
        "pricing_at": "Pricing {d}", "updated_at": "Updated {t}",
        "no_data": "No data yet", "no_range": "No data in range",
        "menu_refresh": "Refresh", "menu_export_csv": "Export CSV…", "menu_login": "Launch at Login", "menu_quit": "Quit AITokenBar",
        "export_csv_title": "Export Usage CSV", "export_csv_failed": "CSV Export Failed",
        "err_no_node": "Node.js not found", "err_missing": "Missing {s}",
        "err_launch": "Failed to launch node", "err_exit": "Exit code {c}",
        "speed_tooltip": "Output speed: {rate} · {src} · {n} tok / 12s",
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
    var cacheHitRate: Double?
}

struct SourceItem: Decodable {
    var name: String
    var label: String?
    var subscription: Bool
    var total: Int
    var cost: Double
    var requests: Int
    var cacheHitRate: Double?
    var models: [ModelItem]?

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
    var cacheHitRate: Double?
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

    static func percent(_ v: Double?) -> String {
        guard let v = v, v.isFinite else { return "—" }
        return String(format: "%.1f%%", max(0, min(1, v)) * 100)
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

    static func speed(_ tokPerSec: Double) -> String {
        let v = max(0, tokPerSec)
        if v < 0.05 { return "0.0 tok/s" }
        if v < 100 { return String(format: "%.1f tok/s", v) }
        if v < 1000 { return String(format: "%.0f tok/s", v) }
        return String(format: "%.1fK tok/s", v / 1000)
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
    let collectorDir: URL = {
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

    private func configuredNodePath() -> String? {
        let url = dir.appendingPathComponent("config.json")
        guard let data = try? Data(contentsOf: url),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let path = obj["nodePath"] as? String, !path.isEmpty else { return nil }
        return path
    }

    func findNode() -> String? {
        let fm = FileManager.default
        if let env = ProcessInfo.processInfo.environment["AITOKENBAR_NODE"]
            ?? ProcessInfo.processInfo.environment["LUMEN_NODE"],
           fm.isExecutableFile(atPath: env) { return env }
        if let cfg = configuredNodePath(), fm.isExecutableFile(atPath: cfg) { return cfg }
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

    func exportCsv(_ done: @escaping (Result<Data, Error>) -> Void) {
        queue.async { [weak self] in
            guard let self = self else { return }
            guard let node = self.findNode() else {
                DispatchQueue.main.async {
                    done(.failure(NSError(domain: "AITokenBar", code: 1, userInfo: [NSLocalizedDescriptionKey: L10n.s("err_no_node")])))
                }
                return
            }
            let script = self.collectorDir.appendingPathComponent("report.mjs").path
            guard FileManager.default.fileExists(atPath: script) else {
                DispatchQueue.main.async {
                    done(.failure(NSError(domain: "AITokenBar", code: 2, userInfo: [NSLocalizedDescriptionKey: L10n.s("err_missing", ["{s}": script])])))
                }
                return
            }
            let p = Process()
            p.executableURL = URL(fileURLWithPath: node)
            p.arguments = ["--no-warnings", script, "--csv"]
            let outPipe = Pipe()
            let errPipe = Pipe()
            p.standardOutput = outPipe
            p.standardError = errPipe
            do { try p.run() } catch {
                DispatchQueue.main.async {
                    done(.failure(NSError(domain: "AITokenBar", code: 3, userInfo: [NSLocalizedDescriptionKey: L10n.s("err_launch")])))
                }
                return
            }
            let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
            let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            if p.terminationStatus != 0 {
                let msg = String(data: errData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let text = msg.isEmpty ? L10n.s("err_exit", ["{c}": "\(p.terminationStatus)"]) : String(msg.prefix(160))
                DispatchQueue.main.async {
                    done(.failure(NSError(domain: "AITokenBar", code: Int(p.terminationStatus), userInfo: [NSLocalizedDescriptionKey: text])))
                }
                return
            }
            DispatchQueue.main.async { done(.success(outData)) }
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

// MARK: - 实时速率探测与动效

struct LiveSpeedSnapshot: Decodable {
    var tokPerSec: Double
    var active: Bool
    var windowTokens: Int
    var source: String?
    var model: String?
}

final class LiveSpeedMonitor {
    private let queue = DispatchQueue(label: "aitokenbar.livespeed", qos: .utility)
    private var process: Process?
    private var outHandle: FileHandle?
    private var buffer = Data()
    private var isStopped = false
    private var restartDelay: TimeInterval = 2

    var onUpdate: ((LiveSpeedSnapshot) -> Void)?

    func start() {
        queue.async { [weak self] in
            guard let self = self, !self.isStopped, self.process == nil else { return }
            self.launch()
        }
    }

    func stop() {
        queue.sync {
            isStopped = true
            outHandle?.readabilityHandler = nil
            outHandle = nil
            if let p = process, p.isRunning { p.terminate() }
            process = nil
        }
    }

    private func launch() {
        guard !isStopped else { return }
        guard let node = DataStore.shared.findNode() else {
            scheduleRestart()
            return
        }
        let script = DataStore.shared.collectorDir.appendingPathComponent("live-speed.mjs").path
        guard FileManager.default.fileExists(atPath: script) else { return }

        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = ["--no-warnings", script]
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = FileHandle.nullDevice

        let handle = pipe.fileHandleForReading
        buffer.removeAll(keepingCapacity: true)
        handle.readabilityHandler = { [weak self] fh in
            let chunk = fh.availableData
            guard let self = self else { return }
            if chunk.isEmpty {
                fh.readabilityHandler = nil
                return
            }
            self.queue.async {
                self.consume(chunk)
            }
        }

        p.terminationHandler = { [weak self] _ in
            guard let self = self else { return }
            self.queue.async {
                self.outHandle?.readabilityHandler = nil
                self.outHandle = nil
                self.process = nil
                if !self.isStopped {
                    self.scheduleRestart()
                }
            }
        }

        do {
            try p.run()
            process = p
            outHandle = handle
            restartDelay = 2
        } catch {
            handle.readabilityHandler = nil
            scheduleRestart()
        }
    }

    private func consume(_ chunk: Data) {
        buffer.append(chunk)
        let newline = Data([0x0A])
        while let range = buffer.range(of: newline) {
            let lineData = buffer.subdata(in: buffer.startIndex..<range.lowerBound)
            buffer.removeSubrange(buffer.startIndex..<range.upperBound)
            guard !lineData.isEmpty,
                  let snap = try? JSONDecoder().decode(LiveSpeedSnapshot.self, from: lineData) else { continue }
            DispatchQueue.main.async { [weak self] in
                self?.onUpdate?(snap)
            }
        }
    }

    private func scheduleRestart() {
        guard !isStopped else { return }
        let delay = restartDelay
        restartDelay = min(30, restartDelay * 2)
        queue.asyncAfter(deadline: .now() + delay) { [weak self] in
            guard let self = self, !self.isStopped, self.process == nil else { return }
            self.launch()
        }
    }
}

private final class WaveformIndicatorView: NSView {
    private let bars: [CALayer] = (0..<3).map { _ in CALayer() }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
        for bar in bars {
            bar.cornerRadius = 1.0
            layer?.addSublayer(bar)
        }
        updateBarColors()
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var intrinsicContentSize: NSSize { NSSize(width: 10, height: 12) }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        updateBarColors()
    }

    private func updateBarColors() {
        effectiveAppearance.performAsCurrentDrawingAppearance {
            let color = NSColor.labelColor.cgColor
            for bar in bars { bar.backgroundColor = color }
        }
    }

    func update(phase: Double, amplitude: Double, tintAlpha: CGFloat) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let clampedAmp = max(0, min(1, amplitude))
        let totalH: CGFloat = bounds.height > 0 ? bounds.height : 12
        for (i, bar) in bars.enumerated() {
            let wave = 0.5 + 0.5 * sin(phase + Double(i) * 1.35)
            let h = CGFloat(2.5 + 8.5 * clampedAmp * (0.25 + 0.75 * wave))
            let roundedH = (h * 2).rounded() / 2
            let y = ((totalH - roundedH) / 2.0 * 2).rounded() / 2
            bar.frame = CGRect(x: CGFloat(i) * 4.0, y: y, width: 2.0, height: roundedH)
            bar.opacity = Float(max(0, min(1, tintAlpha)))
        }
        CATransaction.commit()
    }
}

private final class StatusBarContentView: NSView {
    private enum OverlayState {
        case idle
        case active
        case holdingZero
    }

    private let summaryLabel: NSTextField
    private let speedContainer = NSView()
    private let waveform = WaveformIndicatorView()
    private let speedLabel: NSTextField
    private let sidePadding: CGFloat = 10

    private var state: OverlayState = .idle
    private var targetSpeed: Double = 0
    private var displayedSpeed: Double = 0
    private var phase: Double = 0
    private var summaryAlpha: CGFloat = 1
    private var speedAlpha: CGFloat = 0
    private var zeroHoldRemaining: Double = 0
    private var currentWidth: CGFloat = 80
    private var animTimer: Timer?

    var onWidthChange: ((CGFloat) -> Void)?

    override init(frame frameRect: NSRect) {
        summaryLabel = NSTextField(labelWithString: "AITokenBar")
        summaryLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .regular)
        summaryLabel.textColor = .labelColor
        summaryLabel.alignment = .center

        speedLabel = NSTextField(labelWithString: "0.0 tok/s")
        speedLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        speedLabel.textColor = .labelColor
        speedLabel.alignment = .left

        super.init(frame: frameRect)
        wantsLayer = true
        autoresizingMask = [.width, .height]

        speedContainer.wantsLayer = true
        speedContainer.alphaValue = 0
        speedContainer.addSubview(waveform)
        speedContainer.addSubview(speedLabel)

        addSubview(summaryLabel)
        addSubview(speedContainer)

        currentWidth = desiredWidth()
        waveform.update(phase: 0, amplitude: 0, tintAlpha: 0)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        animTimer?.invalidate()
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func layout() {
        super.layout()
        let b = bounds
        let sumSize = summaryLabel.fittingSize
        summaryLabel.frame = NSRect(
            x: ((b.width - sumSize.width) / 2).rounded(),
            y: ((b.height - sumSize.height) / 2).rounded(),
            width: sumSize.width,
            height: sumSize.height
        )

        let wfSize = waveform.intrinsicContentSize
        let spSize = speedLabel.fittingSize
        let gap: CGFloat = 5
        let totalW = wfSize.width + gap + spSize.width
        let totalH = max(wfSize.height, spSize.height)
        speedContainer.frame = NSRect(
            x: ((b.width - totalW) / 2).rounded(),
            y: ((b.height - totalH) / 2).rounded(),
            width: totalW,
            height: totalH
        )
        waveform.frame = NSRect(
            x: 0,
            y: ((totalH - wfSize.height) / 2).rounded(),
            width: wfSize.width,
            height: wfSize.height
        )
        speedLabel.frame = NSRect(
            x: wfSize.width + gap,
            y: ((totalH - spSize.height) / 2).rounded(),
            width: spSize.width,
            height: spSize.height
        )
    }

    func updateSummaryText(_ text: String) {
        summaryLabel.stringValue = text
        needsLayout = true
        if state == .idle && animTimer == nil {
            let w = desiredWidth()
            currentWidth = w
            onWidthChange?(ceil(w))
        }
    }

    func applyLiveSnapshot(_ snap: LiveSpeedSnapshot) {
        targetSpeed = max(0, snap.tokPerSec)
        if snap.active && targetSpeed >= 0.1 {
            state = .active
            zeroHoldRemaining = 0
            ensureTimerRunning()
        } else if state == .active {
            ensureTimerRunning()
        }
    }

    func preferredWidth() -> CGFloat {
        ceil(currentWidth)
    }

    private func desiredWidth() -> CGFloat {
        let sumW = summaryLabel.fittingSize.width + sidePadding * 2
        if state == .idle { return sumW }
        let spW = waveform.intrinsicContentSize.width + 5 + speedLabel.fittingSize.width + sidePadding * 2
        return spW
    }

    private func ensureTimerRunning() {
        guard animTimer == nil else { return }
        let t = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(t, forMode: .common)
        animTimer = t
    }

    private func tick() {
        let dt = 0.05
        displayedSpeed += (targetSpeed - displayedSpeed) * 0.25
        if targetSpeed < 0.1 && displayedSpeed < 0.15 {
            displayedSpeed = 0
        }

        if state == .active && targetSpeed < 0.1 && displayedSpeed == 0 {
            state = .holdingZero
            zeroHoldRemaining = 4.0
        } else if state == .holdingZero {
            zeroHoldRemaining -= dt
            if zeroHoldRemaining <= 0 {
                state = .idle
            }
        }

        let normAmp = state == .holdingZero ? 0.08 : min(1.0, max(0.0, log10(1.0 + displayedSpeed) / 2.2))
        phase += dt * (4.5 + normAmp * 6.5)

        let targetSummaryAlpha: CGFloat = (state == .idle) ? 1.0 : 0.0
        let targetSpeedAlpha: CGFloat
        switch state {
        case .active: targetSpeedAlpha = 1.0
        case .holdingZero: targetSpeedAlpha = 0.55
        case .idle: targetSpeedAlpha = 0.0
        }

        summaryAlpha += (targetSummaryAlpha - summaryAlpha) * 0.22
        speedAlpha += (targetSpeedAlpha - speedAlpha) * 0.22
        if abs(targetSummaryAlpha - summaryAlpha) < 0.01 { summaryAlpha = targetSummaryAlpha }
        if abs(targetSpeedAlpha - speedAlpha) < 0.01 { speedAlpha = targetSpeedAlpha }

        speedLabel.stringValue = Fmt.speed(displayedSpeed)
        summaryLabel.alphaValue = summaryAlpha
        speedContainer.alphaValue = speedAlpha
        waveform.update(phase: phase, amplitude: normAmp, tintAlpha: speedAlpha)
        needsLayout = true

        let targetW = desiredWidth()
        currentWidth += (targetW - currentWidth) * 0.25
        if abs(targetW - currentWidth) < 0.5 { currentWidth = targetW }
        onWidthChange?(ceil(currentWidth))

        if state == .idle && summaryAlpha >= 0.99 && speedAlpha <= 0.01 && abs(targetW - currentWidth) < 0.5 {
            summaryAlpha = 1
            speedAlpha = 0
            summaryLabel.alphaValue = 1
            speedContainer.alphaValue = 0
            currentWidth = targetW
            onWidthChange?(ceil(currentWidth))
            animTimer?.invalidate()
            animTimer = nil
        }
    }
}

// MARK: - 状态栏

final class StatusBar {
    let item: NSStatusItem
    private var popover: NSPopover?
    private var timer: Timer?
    private let contentView = StatusBarContentView()
    private let speedMonitor = LiveSpeedMonitor()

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
            b.title = ""
            b.imagePosition = .noImage
            contentView.frame = b.bounds
            b.addSubview(contentView)
            contentView.onWidthChange = { [weak self] width in
                guard let self = self else { return }
                if abs(self.item.length - width) >= 0.5 {
                    self.item.length = width
                }
            }
            item.length = contentView.preferredWidth()
        }

        speedMonitor.onUpdate = { [weak self] snap in
            self?.handleLiveSpeed(snap)
        }
        speedMonitor.start()

        DataStore.shared.onChange = { [weak self] in self?.render() }
        DataStore.shared.loadCached()
        render()
        DataStore.shared.refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 90, repeats: true) { _ in
            DataStore.shared.refresh()
            DataStore.shared.refreshPricingIfDue()
        }
    }

    func shutdown() {
        timer?.invalidate()
        timer = nil
        speedMonitor.stop()
    }

    private func handleLiveSpeed(_ snap: LiveSpeedSnapshot) {
        contentView.applyLiveSnapshot(snap)
        if snap.active && snap.windowTokens > 0 {
            let src = snap.source ?? "AI"
            item.button?.toolTip = L10n.s("speed_tooltip", [
                "{rate}": Fmt.speed(snap.tokPerSec),
                "{src}": src,
                "{n}": "\(snap.windowTokens)",
            ])
        } else {
            item.button?.toolTip = nil
        }
    }

    func render() {
        if DataStore.shared.isRefreshing {
            contentView.updateSummaryText("···")
            return
        }
        guard let s = DataStore.shared.summary,
              let r = s.range(currentRange) else {
            contentView.updateSummaryText("AITokenBar")
            return
        }
        let t = r.bucket
        contentView.updateSummaryText("\(Fmt.tokens(t.total))  ·  \(Fmt.money(t.cost))")
        (popover?.contentViewController as? PopoverVC)?.reload()
    }

    @objc private func handleClick() {
        if NSApp.currentEvent?.type == .rightMouseUp {
            popover?.close()
            let menu = NSMenu()
            menu.addItem(withTitle: L10n.s("menu_refresh"), action: #selector(refreshNow), keyEquivalent: "r")
            menu.addItem(withTitle: L10n.s("menu_export_csv"), action: #selector(exportCsv), keyEquivalent: "")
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

    @objc private func exportCsv() {
        NSApp.activate(ignoringOtherApps: true)
        let panel = NSSavePanel()
        panel.title = L10n.s("export_csv_title")
        panel.allowedContentTypes = [.commaSeparatedText]
        panel.canCreateDirectories = true
        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd"
        panel.nameFieldStringValue = "aitokenbar-usage-\(df.string(from: Date())).csv"
        guard panel.runModal() == .OK, let dest = panel.url else { return }

        DataStore.shared.exportCsv { result in
            switch result {
            case .success(let data):
                do {
                    try data.write(to: dest, options: .atomic)
                } catch {
                    let alert = NSAlert()
                    alert.messageText = L10n.s("export_csv_failed")
                    alert.informativeText = error.localizedDescription
                    alert.runModal()
                }
            case .failure(let error):
                let alert = NSAlert()
                alert.messageText = L10n.s("export_csv_failed")
                alert.informativeText = error.localizedDescription
                alert.runModal()
            }
        }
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

    private final class ClickableSourceView: NSView {
        var onTap: (() -> Void)?

        override func resetCursorRects() {
            addCursorRect(bounds, cursor: .pointingHand)
        }

        override func mouseUp(with event: NSEvent) {
            let pt = convert(event.locationInWindow, from: nil)
            if bounds.contains(pt) {
                onTap?()
            } else {
                super.mouseUp(with: event)
            }
        }
    }

    private let scroll = NSScrollView()
    private let stack = NSStackView()
    private let width: CGFloat = 328
    private let maxHeight: CGFloat = 480

    var currentRange = "today"
    var onRangeChange: ((String) -> Void)?
    private var selectedSource: String?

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

    private func toggleSource(_ name: String) {
        selectedSource = (selectedSource == name) ? nil : name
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

        // 输入 / 输出 / 缓存 + 缓存命中率
        stack.addArrangedSubview(spacer(8))
        stack.addArrangedSubview(row([
            label(L10n.s("in"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.input), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("out"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.output), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("cache"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.cacheRead + t.cacheWrite), size: 11, color: .secondaryLabelColor, mono: true),
        ], spacing: 5))
        let hitRate = t.cacheHitRate ?? {
            let denom = t.input + t.cacheRead + t.cacheWrite
            return denom > 0 ? Double(t.cacheRead) / Double(denom) : nil
        }()
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(L10n.s("cache_hit"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.percent(hitRate), size: 11, color: .secondaryLabelColor, mono: true),
        ], spacing: 5))

        stack.addArrangedSubview(spacer(14))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 来源
        stack.addArrangedSubview(label(L10n.s("sources"), size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))

        let activeSource = selectedSource.flatMap { sel in r.sources.first(where: { $0.name == sel }) }
        if selectedSource != nil && activeSource == nil { selectedSource = nil }

        let maxTotal = Double(r.sources.map(\.total).max() ?? 1)
        for src in r.sources {
            let frac = maxTotal > 0 ? Double(src.total) / maxTotal : 0
            let box = ClickableSourceView()
            box.translatesAutoresizingMaskIntoConstraints = false
            box.wantsLayer = true
            box.alphaValue = (activeSource == nil || activeSource?.name == src.name) ? 1.0 : 0.35
            box.onTap = { [weak self] in self?.toggleSource(src.name) }

            let inner = NSStackView()
            inner.orientation = .vertical
            inner.alignment = .leading
            inner.spacing = 0
            inner.translatesAutoresizingMaskIntoConstraints = false
            inner.addArrangedSubview(row([
                label(src.displayName, size: 12.5),
                label(src.subscription ? L10n.s("sub") : L10n.s("paygo"),
                      size: 10, color: .tertiaryLabelColor),
                NSView(),
                label(Fmt.tokens(src.total), size: 12, color: .secondaryLabelColor, mono: true),
                label(Fmt.money(src.cost), size: 12, mono: true),
            ], spacing: 6))
            inner.addArrangedSubview(spacer(5))
            inner.addArrangedSubview(bar(fraction: frac, color: Palette.source(src.name)))
            inner.addArrangedSubview(spacer(10))

            box.addSubview(inner)
            NSLayoutConstraint.activate([
                inner.topAnchor.constraint(equalTo: box.topAnchor),
                inner.leadingAnchor.constraint(equalTo: box.leadingAnchor),
                inner.trailingAnchor.constraint(equalTo: box.trailingAnchor),
                inner.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            ])
            stack.addArrangedSubview(box)
            box.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 模型
        stack.addArrangedSubview(label(L10n.s("models"), size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))
        let displayModels = activeSource?.models ?? r.models
        for m in displayModels.prefix(8) {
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

    func applicationWillTerminate(_ n: Notification) {
        bar?.shutdown()
    }

    func applicationSupportsSecureRestorableState(_ a: NSApplication) -> Bool { true }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
