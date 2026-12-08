import AppKit
import Foundation
import QuartzCore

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

final class WaveformIndicatorView: NSView {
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

final class StatusBarContentView: NSView {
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
        return waveform.intrinsicContentSize.width + 5 + speedLabel.fittingSize.width + sidePadding * 2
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
