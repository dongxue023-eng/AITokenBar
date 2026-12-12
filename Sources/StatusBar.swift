import AppKit
import Foundation
import UniformTypeIdentifiers

// MARK: - 状态栏

final class StatusBar {
    let item: NSStatusItem
    private var popover: NSPopover?
    private let contentView = StatusBarContentView()
    private let speedSession = SpeedSession()
    private let watcher = FSEventWatcher()
    private let summaryScheduler = SummaryScheduler()
    private let power = SleepWakeObserver()
    private var watchRoots: [String] = []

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

        speedSession.onSnapshot = { [weak self] snap in
            self?.handleLiveSpeed(snap)
        }
        speedSession.onActivity = { [weak self] in
            self?.summaryScheduler.noteActivity()
        }
        speedSession.onFallback = { [weak self] in
            self?.reloadWatchRoots(forceRestart: false)
        }
        speedSession.start()
        watcher.onPaths = { [weak self] paths in
            self?.speedSession.handle(paths: paths)
        }
        watcher.onNeedsRescan = { [weak self] in
            guard let self = self else { return }
            // 根目录被移动/删除或内核丢了事件：重建流并补扫
            self.reloadWatchRoots(forceRestart: true)
            self.speedSession.rescan()
        }
        power.onSleep = { [weak self] in
            self?.watcher.stop()
            self?.speedSession.stop()
        }
        power.onWake = { [weak self] in
            guard let self = self else { return }
            self.speedSession.start()
            self.reloadWatchRoots(forceRestart: true)
            self.speedSession.rescan()
        }
        reloadWatchRoots(forceRestart: true)

        DataStore.shared.onChange = { [weak self] in self?.render() }
        DataStore.shared.loadCached()
        render()
        DataStore.shared.refresh()
        // 汇总刷新由文件活动驱动：活跃时最多每 5 分钟一次，活动结束后 30 秒收尾。
        summaryScheduler.onRefresh = {
            DataStore.shared.refresh()
            DataStore.shared.refreshPricingIfDue()
        }
    }

    func shutdown() {
        power.stop()
        summaryScheduler.stop()
        speedSession.stop()
        watcher.stop()
    }

    /// 重新读取监听根目录。根目录集合变化或强制重建时才重启 FSEvents 流。
    private func reloadWatchRoots(forceRestart: Bool) {
        DataStore.shared.loadWatchRoots { [weak self] paths in
            guard let self = self else { return }
            let changed = Set(paths) != Set(self.watchRoots)
            guard changed || forceRestart else { return }
            self.watchRoots = paths
            if paths.isEmpty {
                self.watcher.stop()
            } else {
                self.watcher.start(paths: paths)
            }
        }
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
            DispatchQueue.main.async {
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
