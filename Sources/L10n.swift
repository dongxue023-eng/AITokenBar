import Foundation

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
        "menu_refresh": "Refresh", "menu_export_csv": "Export All CSV…",
        "menu_login": "Launch at Login", "menu_quit": "Quit AITokenBar",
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
