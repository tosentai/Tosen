import SwiftUI
import AppKit

extension Color {
    init(rgb: UInt32) {
        self.init(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
                  blue: Double(rgb & 255) / 255)
    }
    static let frost = Color(rgb: 0xBFD5EF)
    static let silver = Color(rgb: 0xAEB6C3)
}

enum Art {
    static let cache = NSCache<NSString, NSImage>()
    static let mark = NSImage(named: "TosenMark") ?? NSImage(contentsOfFile: "Tools/tosen.svg") ?? NSImage()
    static func icon(_ item: Entry) -> NSImage {
        guard let path = item.path else { return NSImage() }
        let key = path as NSString
        if let image = cache.object(forKey: key) { return image }
        let url = item.resolved() ?? URL(fileURLWithPath: path)
        var image = NSWorkspace.shared.icon(forFile: url.resolvingSymlinksInPath().path)
        // The offline test renderer doesn't have access to the Dock's icon service.
        if NSScreen.screens.isEmpty, let bundle = Bundle(url:url),
           let name = bundle.infoDictionary?["CFBundleIconFile"] as? String,
           let resource = bundle.url(forResource:(name as NSString).deletingPathExtension, withExtension:"icns"),
           let local = NSImage(contentsOf: resource) { image = local }
        cache.setObject(image, forKey:key)
        return image
    }
}

struct ItemIcon: View {
    let entry: Entry
    let size: CGFloat
    var body: some View {
        Group {
            if entry.folder {
                Image(systemName:"folder.fill").resizable().scaledToFit()
                    .foregroundStyle(LinearGradient(colors:[Color(rgb:0xD6E7FE), Color(rgb:0x8BA4C3)], startPoint:.top, endPoint:.bottom))
                    .padding(size * 0.12)
            } else {
                Image(nsImage: Art.icon(entry)).resizable().interpolation(.high).scaledToFit()
            }
        }.frame(width:size, height:size).accessibilityHidden(true)
    }
}

private struct Slice: Shape {
    let index: Int
    let count: Int
    var rim = false
    func path(in rect: CGRect) -> Path {
        let center = CGPoint(x:rect.midX,y:rect.midY), r = rect.width / 2
        let width = 360.0 / Double(count)
        let angle = Double(index) * width - 90
        let start = angle - width / 2, end = angle + width / 2
        var path = Path()
        if rim {
            let gap = count == 1 ? 0.0 : 3.0
            path.addArc(center:center, radius:r-5, startAngle:.degrees(start+gap), endAngle:.degrees(end-gap), clockwise:false)
        } else {
            path.addArc(center:center, radius:r, startAngle:.degrees(start), endAngle:.degrees(end), clockwise:false)
            path.addArc(center:center, radius:r * 0.40, startAngle:.degrees(end), endAngle:.degrees(start), clockwise:true)
            path.closeSubpath()
        }
        return path
    }
}

/// One view for both the non-activating panel and the live settings preview.
struct Wheel: View {
    let items: [Entry]
    var folder: String? = nil
    var selected: Int? = nil
    @Environment(\.accessibilityReduceMotion) var reduced
    var label: String? {
        if let i = selected, items.indices.contains(i) { return items[i].displayName }
        return folder
    }
    var body: some View {
        ZStack {
            Circle().fill(Color(rgb:0x111215)).offset(y:2)
            Circle().fill(LinearGradient(colors:[Color(rgb:0x26272B),Color(rgb:0x1B1C20)],startPoint:.top,endPoint:.bottom))
            ForEach(Array(items.enumerated()), id:\.element.id) { i, item in
                let active = i == selected
                let angle = 2 * Double.pi * Double(i) / Double(items.count)
                Slice(index:i,count:items.count)
                    .fill(Color(rgb:0x40454E).opacity(active ? 0.90 : 0))
                    .overlay(Slice(index:i,count:items.count).stroke(Color.black.opacity(items.count > 1 ? 0.6 : 0),lineWidth:0.8))
                Slice(index:i,count:items.count,rim:true)
                    .stroke(Color.frost,style:StrokeStyle(lineWidth:2.2,lineCap:.round))
                    .opacity(active ? 1 : 0)
                ItemIcon(entry:item,size:39)
                    .saturation(active ? 1 : 0).opacity(active ? 1 : 0.87)
                    .scaleEffect(active ? 1.12 : 1)
                    .shadow(color:.black.opacity(0.4),radius:2,y:2)
                    .offset(x:105*sin(angle),y:-105*cos(angle)-(active ? 2:0))
            }
            Circle().strokeBorder(.white.opacity(0.14),lineWidth:1)
            Circle().fill(Color(rgb:0x111216)).frame(width:127,height:127)
                .overlay(Circle().strokeBorder(.white.opacity(0.17), lineWidth:1))
                .shadow(color:.black.opacity(0.48),radius:4,y:3)
            Circle().fill(LinearGradient(colors:[Color(rgb:0x33353B), Color(rgb:0x25272D)],startPoint:.top,endPoint:.bottom))
                .frame(width:120,height:120).overlay(Circle().strokeBorder(.white.opacity(0.11)))
            Image(nsImage:Art.mark).resizable().frame(width:60,height:60)
                .shadow(color:.black.opacity(0.32),radius:2,y:2)
                .scaleEffect(label == nil ? 1 : 0.65).offset(y:label == nil ? 0 : -13)
            Text(label ?? "").font(.system(size:14,weight:.medium)).lineLimit(1)
                .minimumScaleFactor(0.8).frame(width:103).offset(y:20).foregroundStyle(.white)
            if items.isEmpty {
                Text(folder == nil ? L.emptyMenu : L.emptyFolder)
                    .font(.system(size:12,weight:.medium)).foregroundStyle(Color.silver).offset(y:103)
            }
        }
        .frame(width:300,height:300)
        .shadow(color:.black.opacity(0.25),radius:5,y:4)
        .frame(width:328,height:328)
        .animation(reduced ? nil : .easeOut(duration:0.135), value:selected)
        .accessibilityElement(children:.ignore).accessibilityLabel(label ?? "Tosen")
    }
}

private final class FloatingMenu: NSPanel {
    var onClick: ((CGPoint) -> Void)?
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    override func sendEvent(_ event: NSEvent) {
        // Control-click can arrive as a right click while the default shortcut is held.
        if event.type == .leftMouseDown || (event.type == .rightMouseDown && event.modifierFlags.contains(.control)) {
            onClick?(convertPoint(toScreen:event.locationInWindow))
            return
        }
        super.sendEvent(event)
    }
}

final class WheelController {
    private let panel = FloatingMenu(contentRect:NSRect(x:0,y:0,width:328,height:328),
        styleMask:[.borderless,.nonactivatingPanel], backing:.buffered, defer:false)
    private let view = NSHostingView(rootView: Wheel(items:[]))
    private var timer: Timer?
    private var generation = 0
    private var layout: WheelLayout?
    private var shortcut = Shortcut()
    private var owner: pid_t?
    private var clickMode = false
    private var localClick: Any?
    private var outsideClick: Any?
    var ended: () -> Void = {}
    var settings: () -> Void = {}
    var launch: (Entry) -> Void = { _ in }
    var active: Bool { layout != nil }

    init() {
        panel.backgroundColor = .clear
        panel.isOpaque = false
        panel.hasShadow = false
        panel.hidesOnDeactivate = false
        panel.level = .popUpMenu
        panel.collectionBehavior = [.canJoinAllSpaces,.fullScreenAuxiliary,.ignoresCycle,.stationary]
        panel.isReleasedWhenClosed = false
        panel.isMovable = false
        panel.contentView = view
        panel.onClick = { [weak self] p in self?.click(p) }
    }

    func start(_ config: Configuration, clickMode: Bool = false) {
        if active && self.clickMode { finish(cancel:true) }
        guard !active else { return }
        self.clickMode = clickMode
        owner = NSWorkspace.shared.frontmostApplication?.processIdentifier
        shortcut = config.shortcut
        display(config.items, at:NSEvent.mouseLocation)
        guard active else { ended(); return }
        if clickMode {
            localClick = NSEvent.addLocalMonitorForEvents(matching:[.leftMouseDown,.rightMouseDown,.keyDown]) { [weak self] event in
                if let self, event.window != self.panel || event.type == .keyDown { self.finish(cancel:true) }
                return event
            }
            outsideClick = NSEvent.addGlobalMonitorForEvents(matching:[.leftMouseDown,.rightMouseDown]) { [weak self] _ in
                self?.finish(cancel:true)
            }
        }
        let t = Timer(timeInterval:1/90, repeats:true) { [weak self] _ in self?.tick() }
        timer = t
        RunLoop.main.add(t, forMode:.common)
    }

    private func display(_ items:[Entry], folder:String? = nil, at point:CGPoint) {
        guard let screen = NSScreen.screens.first(where:{ $0.frame.contains(point) }) ?? NSScreen.main else { return }
        generation += 1
        let current = WheelLayout(point:point,visible:screen.visibleFrame)
        layout = current
        panel.setFrame(current.frame,display:false)
        panel.ignoresMouseEvents = false
        view.rootView = Wheel(items:items,folder:folder)
        view.layoutSubtreeIfNeeded()
        panel.alphaValue = 1
        panel.orderFrontRegardless()
        if let layer = view.layer, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            let fade = CABasicAnimation(keyPath:"opacity")
            fade.fromValue = folder == nil ? 0 : 0.6
            fade.toValue = 1
            fade.duration = 0.14
            layer.add(fade,forKey:"open")
        }
    }
    private func click(_ p:CGPoint) {
        guard let layout else { return }
        let items = view.rootView.items
        switch layout.click(p,items:items) {
        case .folder(let i): display(items[i].children, folder:items[i].displayName, at:p)
        case .settings: finish(cancel:true); settings()
        case .program(let i):
            if clickMode {
                finish(cancel:true)
                launch(items[i])
            }
        case .none: if clickMode { finish(cancel:true) }
        }
    }
    private var focusChanged: Bool {
        if let owner, let now = NSWorkspace.shared.frontmostApplication?.processIdentifier { return owner != now }
        return false
    }
    private func tick() {
        guard active else { return }
        if focusChanged { finish(cancel:true); return }
        if !clickMode && !shortcut.stillHeld(NSEvent.modifierFlags) { finish(); return }
        let next = layout?.pick(at:NSEvent.mouseLocation,count:view.rootView.items.count)
        if view.rootView.selected != next { view.rootView.selected = next }
    }
    func finish(cancel:Bool = false) {
        guard active else { return }
        let items = view.rootView.items
        let picked = layout?.pick(at:NSEvent.mouseLocation,count:items.count)
        let shouldLaunch = !clickMode && !cancel && !focusChanged
        if let localClick { NSEvent.removeMonitor(localClick) }
        if let outsideClick { NSEvent.removeMonitor(outsideClick) }
        localClick = nil
        outsideClick = nil
        clickMode = false
        timer?.invalidate()
        timer = nil
        layout = nil
        owner = nil
        ended()
        let previous = generation
        panel.ignoresMouseEvents = true
        if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
            panel.orderOut(nil)
        } else {
            NSAnimationContext.runAnimationGroup { ctx in
                ctx.duration = 0.095
                panel.animator().alphaValue = 0
            } completionHandler: { [weak self] in
                guard let self, self.generation == previous else { return }
                self.panel.orderOut(nil)
            }
        }
        if shouldLaunch, let picked, !items[picked].folder { launch(items[picked]) }
    }
}
