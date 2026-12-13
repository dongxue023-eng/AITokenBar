import AppKit
import Foundation

// MARK: - 面板

final class PopoverVC: NSViewController {
    private final class FlippedView: NSView {
        override var isFlipped: Bool { true }
    }

    private final class ClickableSourceView: NSView {
        var onTap: (() -> Void)?
        private var tracking: NSTrackingArea?

        override func updateTrackingAreas() {
            super.updateTrackingAreas()
            if let t = tracking { removeTrackingArea(t) }
            let area = NSTrackingArea(
                rect: bounds,
                options: [.mouseEnteredAndExited, .cursorUpdate, .activeAlways, .inVisibleRect],
                owner: self,
                userInfo: nil
            )
            addTrackingArea(area)
            tracking = area
        }

        override func cursorUpdate(with event: NSEvent) {
            NSCursor.pointingHand.set()
        }

        override func resetCursorRects() {
            addCursorRect(bounds, cursor: .pointingHand)
        }

        override func mouseUp(with event: NSEvent) {
            let pt = convert(event.locationInWindow, from: nil)
            if bounds.contains(pt) {
                onTap?()
            } else {
                super.mouseUp(with: event)
            }
        }
    }

    private let scroll = NSScrollView()
    private let stack = NSStackView()
    private let width: CGFloat = 328
    private let maxHeight: CGFloat = 480

    var currentRange = "today"
    var onRangeChange: ((String) -> Void)?
    private var selectedSource: String?

    private static let rangeKeys = ["today", "week", "month", "all"]
    private static var rangeNames: [String] { L10n.rangeShort }

    override func loadView() {
        let root = NSView(frame: NSRect(x: 0, y: 0, width: width, height: maxHeight))
        let effect = NSVisualEffectView(frame: root.bounds)
        effect.autoresizingMask = [.width, .height]
        effect.material = .popover
        effect.state = .active
        effect.blendingMode = .behindWindow
        root.addSubview(effect)

        scroll.frame = root.bounds
        scroll.autoresizingMask = [.width, .height]
        scroll.hasVerticalScroller = true
        scroll.drawsBackground = false
        scroll.borderType = .noBorder
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets = NSEdgeInsets(top: 16, left: 0, bottom: 12, right: 0)

        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 0
        stack.translatesAutoresizingMaskIntoConstraints = false

        // 使用 top-down 坐标系，避免内容不足一屏时贴底导致顶部出现大块留白。
        let doc = FlippedView()
        doc.translatesAutoresizingMaskIntoConstraints = false
        doc.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: doc.topAnchor),
            stack.leadingAnchor.constraint(equalTo: doc.leadingAnchor, constant: 18),
            stack.trailingAnchor.constraint(equalTo: doc.trailingAnchor, constant: -18),
            stack.bottomAnchor.constraint(equalTo: doc.bottomAnchor),
            doc.widthAnchor.constraint(equalToConstant: width),
        ])
        scroll.documentView = doc

        effect.addSubview(scroll)
        view = root
        reload()
    }

    // ---- 构件 ----

    private func label(_ text: String, size: CGFloat, weight: NSFont.Weight = .regular,
                       color: NSColor = .labelColor, mono: Bool = false) -> NSTextField {
        let l = NSTextField(labelWithString: text)
        l.font = mono
            ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
            : NSFont.systemFont(ofSize: size, weight: weight)
        l.textColor = color
        l.lineBreakMode = .byTruncatingTail
        return l
    }

    private func row(_ views: [NSView], spacing: CGFloat = 6) -> NSStackView {
        let r = NSStackView(views: views)
        r.orientation = .horizontal
        r.alignment = .firstBaseline
        r.spacing = spacing
        return r
    }

    private func spacer(_ h: CGFloat) -> NSView {
        let v = NSView()
        v.translatesAutoresizingMaskIntoConstraints = false
        v.heightAnchor.constraint(equalToConstant: h).isActive = true
        return v
    }

    private func hairline() -> NSView {
        let line = NSBox()
        line.boxType = .separator
        line.translatesAutoresizingMaskIntoConstraints = false
        line.heightAnchor.constraint(equalToConstant: 1).isActive = true
        return line
    }

    private final class TintedBarView: NSView {
        var fillColor: NSColor {
            didSet { applyColor() }
        }

        init(color: NSColor) {
            self.fillColor = color
            super.init(frame: .zero)
            wantsLayer = true
            layer?.cornerRadius = 2
            applyColor()
        }

        required init?(coder: NSCoder) {
            fatalError("init(coder:) has not been implemented")
        }

        override func viewDidChangeEffectiveAppearance() {
            super.viewDidChangeEffectiveAppearance()
            applyColor()
        }

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            applyColor()
        }

        private func applyColor() {
            effectiveAppearance.performAsCurrentDrawingAppearance {
                layer?.backgroundColor = fillColor.cgColor
            }
        }
    }

    private func bar(fraction: Double, color: NSColor) -> NSView {
        let track = TintedBarView(color: NSColor.quaternaryLabelColor.withAlphaComponent(0.35))
        track.translatesAutoresizingMaskIntoConstraints = false
        track.heightAnchor.constraint(equalToConstant: 4).isActive = true

        let fill = TintedBarView(color: color)
        fill.translatesAutoresizingMaskIntoConstraints = false
        track.addSubview(fill)
        NSLayoutConstraint.activate([
            fill.leadingAnchor.constraint(equalTo: track.leadingAnchor),
            fill.topAnchor.constraint(equalTo: track.topAnchor),
            fill.bottomAnchor.constraint(equalTo: track.bottomAnchor),
            fill.widthAnchor.constraint(equalTo: track.widthAnchor,
                                        multiplier: max(0.02, min(1, fraction))),
        ])
        return track
    }

    /// 时间范围切换：一行小字按钮，当前项加深。挤在标题行右侧，不占额外高度。
    private func rangeSwitcher() -> NSView {
        let r = NSStackView()
        r.orientation = .horizontal
        r.spacing = 8
        r.setHuggingPriority(.defaultHigh, for: .horizontal)
        for (i, key) in Self.rangeKeys.enumerated() {
            let b = NSButton(title: Self.rangeNames[i], target: self, action: #selector(rangeTapped(_:)))
            b.bezelStyle = .inline
            b.isBordered = false
            b.font = NSFont.systemFont(ofSize: 11, weight: key == currentRange ? .medium : .regular)
            b.contentTintColor = key == currentRange ? .labelColor : .tertiaryLabelColor
            b.identifier = NSUserInterfaceItemIdentifier(key)
            r.addArrangedSubview(b)
        }
        return r
    }

    @objc private func rangeTapped(_ sender: NSButton) {
        guard let key = sender.identifier?.rawValue else { return }
        currentRange = key
        onRangeChange?(key)
        reload()
    }

    private func toggleSource(_ name: String) {
        selectedSource = (selectedSource == name) ? nil : name
        reload()
    }

    // ---- 内容 ----

    func reload() {
        guard isViewLoaded else { return }
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        defer { updateLayoutSize() }

        guard let s = DataStore.shared.summary else {
            stack.addArrangedSubview(label(L10n.s("no_data"), size: 13, color: .secondaryLabelColor))
            if let e = DataStore.shared.lastError {
                stack.addArrangedSubview(spacer(6))
                stack.addArrangedSubview(label(e, size: 11, color: .tertiaryLabelColor))
            }
            return
        }

        guard let r = s.range(currentRange) else {
            stack.addArrangedSubview(label(L10n.s("no_range"), size: 13, color: .secondaryLabelColor))
            return
        }

        let t = r.bucket

        // 头部：范围名在左，范围切换挤在同一行右侧
        let fill = NSView()
        fill.setContentHuggingPriority(.defaultLow, for: .horizontal)
        stack.addArrangedSubview(row([
            label(L10n.rangeHeading(r.key), size: 11, weight: .medium, color: .secondaryLabelColor),
            fill,
            rangeSwitcher(),
        ], spacing: 6))
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(Fmt.tokens(t.total), size: 26, weight: .light, mono: true),
            label(L10n.s("token_unit"), size: 11, color: .tertiaryLabelColor),
        ], spacing: 5))
        stack.addArrangedSubview(spacer(2))
        stack.addArrangedSubview(row([
            label(Fmt.money(t.cost), size: 15, weight: .regular, mono: true),
            label(L10n.requestsLine(t.requests), size: 11, color: .tertiaryLabelColor),
        ], spacing: 6))

        // 输入 / 输出 / 缓存 + 缓存命中率
        stack.addArrangedSubview(spacer(8))
        stack.addArrangedSubview(row([
            label(L10n.s("in"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.input), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("out"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.output), size: 11, color: .secondaryLabelColor, mono: true),
            label(L10n.s("cache"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.tokens(t.cacheRead + t.cacheWrite), size: 11, color: .secondaryLabelColor, mono: true),
        ], spacing: 5))
        let hitRate = t.cacheHitRate ?? {
            let denom = t.input + t.cacheRead + t.cacheWrite
            return denom > 0 ? Double(t.cacheRead) / Double(denom) : nil
        }()
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(L10n.s("cache_hit"), size: 11, color: .tertiaryLabelColor),
            label(Fmt.percent(hitRate), size: 11, color: .secondaryLabelColor, mono: true),
        ], spacing: 5))

        stack.addArrangedSubview(spacer(14))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 来源
        stack.addArrangedSubview(label(L10n.s("sources"), size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))

        let activeSource = selectedSource.flatMap { sel in r.sources.first(where: { $0.name == sel }) }
        if selectedSource != nil && activeSource == nil { selectedSource = nil }

        let maxTotal = Double(r.sources.map(\.total).max() ?? 1)
        for src in r.sources {
            let frac = maxTotal > 0 ? Double(src.total) / maxTotal : 0
            let box = ClickableSourceView()
            box.translatesAutoresizingMaskIntoConstraints = false
            box.wantsLayer = true
            box.alphaValue = (activeSource == nil || activeSource?.name == src.name) ? 1.0 : 0.35
            box.onTap = { [weak self] in self?.toggleSource(src.name) }

            let inner = NSStackView()
            inner.orientation = .vertical
            inner.alignment = .leading
            inner.spacing = 0
            inner.translatesAutoresizingMaskIntoConstraints = false
            inner.addArrangedSubview(row([
                label(src.displayName, size: 12.5),
                label(src.subscription ? L10n.s("sub") : L10n.s("paygo"),
                      size: 10, color: .tertiaryLabelColor),
                NSView(),
                label(Fmt.tokens(src.total), size: 12, color: .secondaryLabelColor, mono: true),
                label(Fmt.money(src.cost), size: 12, mono: true),
            ], spacing: 6))
            inner.addArrangedSubview(spacer(5))
            inner.addArrangedSubview(bar(fraction: frac, color: Palette.source(src.name)))
            inner.addArrangedSubview(spacer(10))

            box.addSubview(inner)
            NSLayoutConstraint.activate([
                inner.topAnchor.constraint(equalTo: box.topAnchor),
                inner.leadingAnchor.constraint(equalTo: box.leadingAnchor),
                inner.trailingAnchor.constraint(equalTo: box.trailingAnchor),
                inner.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            ])
            stack.addArrangedSubview(box)
            box.widthAnchor.constraint(equalTo: stack.widthAnchor).isActive = true
        }

        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(12))

        // 模型
        let modelsHeading = activeSource.map { "\(L10n.s("models")) · \($0.displayName)" } ?? L10n.s("models")
        stack.addArrangedSubview(label(modelsHeading, size: 11, weight: .medium, color: .secondaryLabelColor))
        stack.addArrangedSubview(spacer(8))
        let displayModels = activeSource != nil ? (activeSource?.models ?? []) : r.models
        for m in displayModels.prefix(8) {
            stack.addArrangedSubview(row([
                label(m.label, size: 12.5),
                label(m.vendor ?? "", size: 10, color: .tertiaryLabelColor),
                NSView(),
                label(Fmt.tokens(m.total), size: 12, color: .secondaryLabelColor, mono: true),
                label(m.priced ? Fmt.money(m.cost) : "—",
                      size: 12, color: m.priced ? .labelColor : .tertiaryLabelColor, mono: true),
            ], spacing: 6))
            stack.addArrangedSubview(spacer(7))
        }

        stack.addArrangedSubview(spacer(6))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(10))

        // 成本性质说明
        stack.addArrangedSubview(row([
            label(L10n.s("metered"), size: 11, color: .secondaryLabelColor),
            NSView(),
            label(Fmt.money(r.costSplit.metered), size: 11, weight: .medium, mono: true),
        ]))
        stack.addArrangedSubview(spacer(4))
        stack.addArrangedSubview(row([
            label(L10n.s("equivalent"), size: 11, color: .secondaryLabelColor),
            NSView(),
            label(Fmt.money(r.costSplit.equivalent), size: 11, weight: .medium, mono: true),
        ]))
        stack.addArrangedSubview(spacer(6))
        stack.addArrangedSubview(label(L10n.s("disclaimer"), size: 10, color: .tertiaryLabelColor))

        // 缺价警告：金额只算能定价的部分，缺价模型单列出来，避免「token 数旁边跟一个漏算的金额」。
        if !s.unpricedModels.isEmpty {
            stack.addArrangedSubview(spacer(8))
            stack.addArrangedSubview(row([
                label(L10n.unpricedTitle(s.unpricedModels.count), size: 11, color: .systemOrange),
                NSView(),
                label(L10n.unpricedNames(s.unpricedModels), size: 10, color: .tertiaryLabelColor),
            ]))
            stack.addArrangedSubview(spacer(3))
            stack.addArrangedSubview(label(L10n.s("unpriced_note"), size: 10, color: .tertiaryLabelColor))
        }

        stack.addArrangedSubview(spacer(10))
        stack.addArrangedSubview(hairline())
        stack.addArrangedSubview(spacer(8))

        // 底栏
        stack.addArrangedSubview(row([
            label(L10n.s("pricing_at", ["{d}": s.pricingAsOf]), size: 10, color: .tertiaryLabelColor),
            NSView(),
            label(L10n.s("updated_at", ["{t}": Fmt.shortTime(s.generatedAt)]), size: 10, color: .tertiaryLabelColor),
        ]))

        if let e = DataStore.shared.lastError {
            stack.addArrangedSubview(spacer(6))
            stack.addArrangedSubview(label(e, size: 10, color: .systemOrange))
        }
    }

    private func updateLayoutSize() {
        // 让文档视图撑开，并按内容自适应弹窗高度（超过上限时内部滚动）。
        guard let doc = scroll.documentView else { return }
        doc.layoutSubtreeIfNeeded()
        let contentH = ceil(stack.fittingSize.height)
        let totalH = contentH + 28
        doc.frame = NSRect(x: 0, y: 0, width: width, height: contentH)
        preferredContentSize = NSSize(width: width, height: min(max(totalH, 120), maxHeight))
        scroll.contentView.scroll(to: NSPoint(x: 0, y: -scroll.contentInsets.top))
        scroll.reflectScrolledClipView(scroll.contentView)
    }
}
