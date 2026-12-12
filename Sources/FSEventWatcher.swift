import Foundation
import CoreServices

// MARK: - 文件系统事件监听
//
// 只负责把内核 FSEvents 的变更路径交给上层，不做任何解析。
// 空闲时没有定时器、没有轮询，CPU 占用为零。

final class FSEventWatcher {
    /// 一批变更路径（已去重）。
    var onPaths: (([String]) -> Void)?
    /// 根目录被移动/删除，或内核丢弃了事件：需要一次完整补扫。
    var onNeedsRescan: (() -> Void)?

    private var stream: FSEventStreamRef?
    private let queue = DispatchQueue(label: "aitokenbar.fsevents")

    /// latency 0.3 秒做内核级去抖；NoDefer 保证空闲时第一个事件立即送达。
    private static let latency: CFTimeInterval = 0.3
    private static let createFlags = UInt32(
        kFSEventStreamCreateFlagFileEvents
            | kFSEventStreamCreateFlagNoDefer
            | kFSEventStreamCreateFlagWatchRoot
    )

    func start(paths: [String]) {
        stop()
        guard !paths.isEmpty else { return }

        var context = FSEventStreamContext(
            version: 0,
            info: Unmanaged.passUnretained(self).toOpaque(),
            retain: nil,
            release: nil,
            copyDescription: nil
        )

        let callback: FSEventStreamCallback = { _, info, count, eventPaths, flags, _ in
            guard let info else { return }
            let watcher = Unmanaged<FSEventWatcher>.fromOpaque(info).takeUnretainedValue()
            // eventPaths 是 C 字符串数组（char **），FileEvents 只影响路径粒度与 flags，不改变容器类型。
            let cPaths = eventPaths.assumingMemoryBound(to: UnsafePointer<CChar>?.self)
            var paths: [String] = []
            paths.reserveCapacity(count)
            var needsRescan = false
            for i in 0..<count {
                if let c = cPaths[i] { paths.append(String(cString: c)) }
                let f = flags[i]
                if f & UInt32(kFSEventStreamEventFlagRootChanged) != 0
                    || f & UInt32(kFSEventStreamEventFlagUserDropped) != 0
                    || f & UInt32(kFSEventStreamEventFlagKernelDropped) != 0 {
                    needsRescan = true
                }
            }
            watcher.deliver(paths: paths, needsRescan: needsRescan)
        }

        guard let s = FSEventStreamCreate(
            kCFAllocatorDefault,
            callback,
            &context,
            paths as CFArray,
            FSEventStreamEventId(kFSEventStreamEventIdSinceNow),
            Self.latency,
            Self.createFlags
        ) else { return }

        FSEventStreamSetDispatchQueue(s, queue)
        FSEventStreamStart(s)
        stream = s
    }

    func stop() {
        guard let s = stream else { return }
        FSEventStreamStop(s)
        FSEventStreamInvalidate(s)
        FSEventStreamRelease(s)
        stream = nil
    }

    private func deliver(paths: [String], needsRescan: Bool) {
        let unique = Array(Set(paths))
        DispatchQueue.main.async { [weak self] in
            if needsRescan { self?.onNeedsRescan?() }
            if !unique.isEmpty { self?.onPaths?(unique) }
        }
    }

    deinit { stop() }
}
