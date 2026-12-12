import AppKit
import Foundation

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
        // 取各家 App 图标的主色
        "antigravity": NSColor(calibratedRed: 0.275, green: 0.627, blue: 0.792, alpha: 1), // 青蓝 #46A0CA
        "workbuddy":   NSColor(calibratedRed: 0.114, green: 0.749, blue: 0.255, alpha: 1), // 绿 #1DBF41
        "dsh":         NSColor(calibratedRed: 0.302, green: 0.420, blue: 0.996, alpha: 1), // 蓝 #4D6BFE
        "claude-code": NSColor(calibratedRed: 0.851, green: 0.467, blue: 0.341, alpha: 1), // 陶土橙 #D97757
        // 图标是纯黑白：跟随系统深浅色
        "qoder":       NSColor.labelColor,
        "qoder-cn":    NSColor.labelColor,
        "trae":        NSColor(calibratedRed: 0.557, green: 0.557, blue: 0.576, alpha: 1), // 中性灰 #8E8E93
        "codebuddy":   NSColor(calibratedRed: 0.357, green: 0.553, blue: 0.937, alpha: 1), // 蓝 #5B8DEF
        "qwen-code":   NSColor(calibratedRed: 0.941, green: 0.569, blue: 0.294, alpha: 1), // 橙 #F0914B
        "amp":         NSColor(calibratedRed: 0.780, green: 0.396, blue: 0.788, alpha: 1), // 洋红 #C765C9
        "grok":        NSColor(calibratedRed: 0.431, green: 0.482, blue: 0.910, alpha: 1), // 靛 #6E7BE8
        "goose":       NSColor(calibratedRed: 0.310, green: 0.659, blue: 0.910, alpha: 1), // 天蓝 #4FA8E8
        "zed":         NSColor(calibratedRed: 0.851, green: 0.388, blue: 0.561, alpha: 1), // 玫红 #D9638F
        "droid":       NSColor(calibratedRed: 0.604, green: 0.561, blue: 0.722, alpha: 1), // 灰紫 #9A8FB8
    ]

    static let hairline = NSColor.separatorColor.withAlphaComponent(0.55)
}
