import Foundation

// MARK: - 汇总刷新调度
//
// 没有固定周期的定时器：只有收到文件活动信号才安排刷新，机器空闲时完全不唤醒。
// 任何路径（活动触发或收尾）都遵守同一个最小间隔，所以刷新频率有硬上限。

final class SummaryScheduler {
    /// 两次刷新的最小间隔：活跃时最多每 5 分钟一次，活动停止后最多 5 分钟收尾。
    static var minInterval: TimeInterval = 300
    /// 活动刚停时的收尾延迟，避免为了收尾而提前刷新。
    static var quietDelay: TimeInterval = 30

    var onRefresh: (() -> Void)?

    private var lastRefresh: Date
    private var isDirty = false
    private var quietTimer: Timer?

    /// lastRefresh 传启动时那次刷新的时间，避免启动后立刻重复采集。
    init(lastRefresh: Date = Date()) {
        self.lastRefresh = lastRefresh
    }

    /// 有文件活动，可能产生了新用量。
    func noteActivity() {
        isDirty = true
        let elapsed = Date().timeIntervalSince(lastRefresh)
        if elapsed >= Self.minInterval {
            refresh()
        } else {
            armQuietTimer(after: max(Self.quietDelay, Self.minInterval - elapsed))
        }
    }

    func stop() {
        quietTimer?.invalidate()
        quietTimer = nil
    }

    private func armQuietTimer(after delay: TimeInterval) {
        quietTimer?.invalidate()
        quietTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            self?.quietFired()
        }
    }

    private func quietFired() {
        quietTimer = nil
        guard isDirty else { return }
        let elapsed = Date().timeIntervalSince(lastRefresh)
        if elapsed >= Self.minInterval {
            refresh()
        } else {
            armQuietTimer(after: Self.minInterval - elapsed)
        }
    }

    private func refresh() {
        quietTimer?.invalidate()
        quietTimer = nil
        isDirty = false
        lastRefresh = Date()
        onRefresh?()
    }
}
