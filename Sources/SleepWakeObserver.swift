import AppKit

// MARK: - 睡眠/唤醒
//
// FSEvents 在睡眠期间不投递事件，唤醒后可能已经丢了一批。
// 睡眠前停流，唤醒后重建并补扫。

final class SleepWakeObserver {
    var onSleep: (() -> Void)?
    var onWake: (() -> Void)?

    private var tokens: [NSObjectProtocol] = []

    init() {
        let nc = NSWorkspace.shared.notificationCenter
        tokens.append(
            nc.addObserver(forName: NSWorkspace.willSleepNotification, object: nil, queue: .main) { [weak self] _ in
                self?.onSleep?()
            }
        )
        tokens.append(
            nc.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in
                self?.onWake?()
            }
        )
    }

    func stop() {
        let nc = NSWorkspace.shared.notificationCenter
        tokens.forEach { nc.removeObserver($0) }
        tokens.removeAll()
    }

    deinit { stop() }
}
