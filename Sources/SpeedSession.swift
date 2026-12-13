import Foundation

// MARK: - 事件驱动的实时速率会话
//
// 平时不持有任何子进程。收到 FSEvents 的变更路径时才拉起 live-speed.mjs --stream，
// 把路径从 stdin 喂进去（node 不再遍历目录），空闲 60 秒无新事件后自行结束。

final class SpeedSession {
    /// 空闲多久后结束会话。测试可改小。
    static var idleTimeout: TimeInterval = 60
    /// 两次发送之间的最小间隔：流式写入时的事件防抖。
    private static let minSendInterval: TimeInterval = 0.5
    private static let debounce: TimeInterval = 0.3
    /// 兜底补扫：长时间没有任何事件时主动 rescan，防止 FSEvents 丢事件后永久停更。
    static var fallbackInterval: TimeInterval = 120
    static var fallbackQuiet: TimeInterval = 600

    var onSnapshot: ((LiveSpeedSnapshot) -> Void)?
    /// 有文件活动（收到变更路径或触发补扫），供汇总刷新调度使用。
    var onActivity: (() -> Void)?
    /// 兜底补扫触发时调用：用来重载监听根目录（新装的工具在启动时还不存在）。
    var onFallback: (() -> Void)?

    private var process: Process?
    private var inHandle: FileHandle?
    private var outHandle: FileHandle?
    private var buffer = Data()
    private var pending = Set<String>()
    private var debounceTimer: Timer?
    private var idleTimer: Timer?
    private var fallbackTimer: Timer?
    private var decayTimer: Timer?
    private var lastWasActive = false
    private var lastSend = Date.distantPast
    private var lastEvent = Date()
    private var isStopped = false

    func start() {
        isStopped = false
        fallbackTimer?.invalidate()
        fallbackTimer = Timer.scheduledTimer(withTimeInterval: Self.fallbackInterval, repeats: true) { [weak self] _ in
            guard let self = self, !self.isStopped else { return }
            guard Date().timeIntervalSince(self.lastEvent) >= Self.fallbackQuiet else { return }
            self.onFallback?()
            self.rescan()
        }
    }

    /// FSEvents 送来一批变更路径。
    func handle(paths: [String]) {
        guard !isStopped, !paths.isEmpty else { return }
        lastEvent = Date()
        pending.formUnion(paths)
        ensureRunning()
        scheduleFlush()
        resetIdleTimer()
        onActivity?()
    }

    /// 要求 node 重新 detect 并对全部来源完整扫描一次。
    func rescan() {
        guard !isStopped else { return }
        lastEvent = Date()
        ensureRunning()
        send("{\"rescan\":true}")
        resetIdleTimer()
        onActivity?()
    }

    func stop() {
        isStopped = true
        fallbackTimer?.invalidate()
        fallbackTimer = nil
        teardown()
    }

    // MARK: - 进程

    private func ensureRunning() {
        guard process == nil else { return }
        guard let node = DataStore.shared.findNode() else { return }
        let script = DataStore.shared.collectorDir.appendingPathComponent("live-speed.mjs").path
        guard FileManager.default.fileExists(atPath: script) else { return }

        let p = Process()
        p.executableURL = URL(fileURLWithPath: node)
        p.arguments = ["--no-warnings", script, "--stream", "--parent-pid", String(getpid())]

        let inPipe = Pipe()
        let outPipe = Pipe()
        p.standardInput = inPipe
        p.standardOutput = outPipe
        p.standardError = FileHandle.nullDevice

        buffer.removeAll(keepingCapacity: true)
        outPipe.fileHandleForReading.readabilityHandler = { [weak self] fh in
            let chunk = fh.availableData
            if chunk.isEmpty {
                fh.readabilityHandler = nil
                return
            }
            self?.consume(chunk)
        }
        p.terminationHandler = { [weak self] _ in
            DispatchQueue.main.async { self?.cleanup() }
        }

        do {
            try p.run()
            process = p
            inHandle = inPipe.fileHandleForWriting
            outHandle = outPipe.fileHandleForReading
        } catch {
            outPipe.fileHandleForReading.readabilityHandler = nil
        }
    }

    private func teardown() {
        debounceTimer?.invalidate()
        debounceTimer = nil
        idleTimer?.invalidate()
        idleTimer = nil
        decayTimer?.invalidate()
        decayTimer = nil
        pending.removeAll()
        outHandle?.readabilityHandler = nil
        outHandle = nil
        try? inHandle?.close()
        inHandle = nil
        if let p = process {
            process = nil
            if p.isRunning { p.terminate() }
        }
        emitDecayIfNeeded()
    }

    /// 进程自己退出后的清理（terminationHandler）。
    private func cleanup() {
        decayTimer?.invalidate()
        decayTimer = nil
        outHandle?.readabilityHandler = nil
        outHandle = nil
        try? inHandle?.close()
        inHandle = nil
        process = nil
        buffer.removeAll(keepingCapacity: false)
        emitDecayIfNeeded()
    }

    // MARK: - 收发

    private func scheduleFlush() {
        debounceTimer?.invalidate()
        let elapsed = Date().timeIntervalSince(lastSend)
        let delay = max(Self.debounce, Self.minSendInterval - elapsed)
        debounceTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
            self?.flush()
        }
    }

    private func flush() {
        debounceTimer = nil
        guard !pending.isEmpty else { return }
        let paths = pending.sorted()
        pending.removeAll()
        lastSend = Date()
        guard let data = try? JSONSerialization.data(withJSONObject: ["paths": paths]),
              let line = String(data: data, encoding: .utf8) else { return }
        send(line)
    }

    private func send(_ line: String) {
        guard let h = inHandle, let data = (line + "\n").data(using: .utf8) else { return }
        do {
            try h.write(contentsOf: data)
        } catch {
            teardown() // 管道已断，下一次事件会重新拉起
        }
    }

    private func consume(_ chunk: Data) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.buffer.append(chunk)
            let newline = Data([0x0A])
            while let range = self.buffer.range(of: newline) {
                let line = self.buffer.subdata(in: self.buffer.startIndex..<range.lowerBound)
                self.buffer.removeSubrange(self.buffer.startIndex..<range.upperBound)
                guard !line.isEmpty,
                      let snap = try? JSONDecoder().decode(LiveSpeedSnapshot.self, from: line) else { continue }
                self.handleSnapshot(snap)
            }
        }
    }

    private func handleSnapshot(_ snap: LiveSpeedSnapshot) {
        if snap.active && snap.tokPerSec >= 0.1 {
            lastWasActive = true
            decayTimer?.invalidate()
            // --stream 不再定时轮询，若文件停止写入，12 秒滑动窗口到期后由 App 侧主动触发归零回落。
            decayTimer = Timer.scheduledTimer(withTimeInterval: 12.0, repeats: false) { [weak self] _ in
                self?.emitDecayIfNeeded(source: snap.source, model: snap.model)
            }
        } else {
            lastWasActive = false
            decayTimer?.invalidate()
            decayTimer = nil
        }
        onSnapshot?(snap)
    }

    private func emitDecayIfNeeded(source: String? = nil, model: String? = nil) {
        guard lastWasActive else { return }
        lastWasActive = false
        decayTimer?.invalidate()
        decayTimer = nil
        onSnapshot?(LiveSpeedSnapshot(tokPerSec: 0, active: false, windowTokens: 0, source: source, model: model))
    }

    private func resetIdleTimer() {
        idleTimer?.invalidate()
        idleTimer = Timer.scheduledTimer(withTimeInterval: Self.idleTimeout, repeats: false) { [weak self] _ in
            self?.teardown()
        }
    }

    // MARK: - 启动清理

    /// 清理父进程已死（ppid == 1）且脚本路径相同的残留 live-speed 进程。
    static func killStaleProcesses() {
        let script = DataStore.shared.collectorDir.appendingPathComponent("live-speed.mjs").path
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/ps")
        p.arguments = ["-axo", "pid=,ppid=,command="]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()

        guard let text = String(data: data, encoding: .utf8) else { return }
        for line in text.split(separator: "\n") {
            let parts = line.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true)
            guard parts.count == 3,
                  let pid = Int32(parts[0]),
                  parts[1] == "1",
                  parts[2].contains(script) else { continue }
            kill(pid, SIGTERM)
        }
    }
}
