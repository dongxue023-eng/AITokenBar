import AppKit
import Foundation

// MARK: - 入口

final class AppDelegate: NSObject, NSApplicationDelegate {
    private var bar: StatusBar?

    func applicationDidFinishLaunching(_ n: Notification) {
        LoginItem.enableByDefaultIfNeeded()
        // 上一次被强杀时留下的 live-speed 孤儿进程会永久驻留，先清掉。
        SpeedSession.killStaleProcesses()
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
