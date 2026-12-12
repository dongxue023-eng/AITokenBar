import Foundation
import ServiceManagement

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
            "/opt/homebrew/opt/node@22/bin/node",
            "/usr/local/opt/node@22/bin/node",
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

    /// 读取已安装来源的监听根目录（watch-roots.mjs），供 FSEvents 建流。失败返回空数组。
    func loadWatchRoots(_ done: @escaping ([String]) -> Void) {
        queue.async { [weak self] in
            guard let self = self else { return }
            var paths: [String] = []
            if let node = self.findNode() {
                let script = self.collectorDir.appendingPathComponent("watch-roots.mjs").path
                if FileManager.default.fileExists(atPath: script) {
                    let p = Process()
                    p.executableURL = URL(fileURLWithPath: node)
                    p.arguments = ["--no-warnings", script]
                    let outPipe = Pipe()
                    p.standardOutput = outPipe
                    p.standardError = FileHandle.nullDevice
                    do {
                        try p.run()
                        let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                        p.waitUntilExit()
                        if p.terminationStatus == 0,
                           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                           let list = obj["paths"] as? [String] {
                            paths = list.filter { !$0.isEmpty }
                        }
                    } catch {
                        /* 拿不到根目录就没有事件源，由调用方兜底 */
                    }
                }
            }
            DispatchQueue.main.async { done(paths) }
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
                let text = msg.isEmpty ? L10n.s("err_exit", ["{c}": "\(p.terminationStatus)"]) : String(msg.prefix(400))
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
