import Cocoa
import Carbon.HIToolbox

struct Message: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

struct Shortcut: Codable, Equatable {
    var code: UInt32 = UInt32(kVK_Space)
    var modifiers: UInt32 = UInt32(controlKey | optionKey)

    static let keys: [UInt32: String] = [
        0:"A", 1:"S", 2:"D", 3:"F", 4:"H", 5:"G", 6:"Z", 7:"X", 8:"C", 9:"V", 11:"B",
        12:"Q", 13:"W", 14:"E", 15:"R", 16:"Y", 17:"T", 18:"1", 19:"2", 20:"3", 21:"4",
        22:"6", 23:"5", 25:"9", 26:"7", 28:"8", 29:"0", 31:"O", 32:"U", 34:"I", 35:"P",
        37:"L", 38:"J", 40:"K", 45:"N", 46:"M", 49:"Space", 122:"F1", 120:"F2",
        99:"F3", 118:"F4", 96:"F5", 97:"F6", 98:"F7", 100:"F8", 101:"F9", 109:"F10",
        103:"F11", 111:"F12"
    ]
    static let flags: [(NSEvent.ModifierFlags, Int, String)] = [
        (.control,controlKey,"⌃"), (.option,optionKey,"⌥"),
        (.shift,shiftKey,"⇧"), (.command,cmdKey,"⌘")
    ]
    static func mask(_ flags: NSEvent.ModifierFlags) -> UInt32 {
        Self.flags.reduce(0) { $0 | (flags.contains($1.0) ? UInt32($1.1) : 0) }
    }
    var symbols: [String] {
        Self.flags.filter { modifiers & UInt32($0.1) != 0 }.map(\.2) + [code == UInt32(kVK_Space) ? L.space : (Self.keys[code] ?? "?")]
    }
    var title: String { symbols.joined(separator: " ") }
    var valid: Bool {
        let mask = UInt32(controlKey | optionKey | shiftKey | cmdKey)
        return modifiers & mask == modifiers && modifiers & ~UInt32(shiftKey) != 0 && Self.keys[code] != nil
    }
    func stillHeld(_ flags: NSEvent.ModifierFlags) -> Bool { Self.mask(flags) & modifiers == modifiers }
}

struct Entry: Codable, Equatable, Identifiable {
    let id: UUID
    var name: String
    var customLabel: Bool?
    var path: String?
    var bundleID: String?
    var children: [Entry] = []
    var folder: Bool { path == nil }
    init(folder name: String) { self.id = UUID(); self.name = name; self.customLabel = true }
    init(url: URL, customName: String? = nil) throws {
        guard url.isFileURL, url.pathExtension.lowercased() == "app",
              let bundle = Bundle(url: url), (bundle.infoDictionary?["CFBundlePackageType"] as? String == "APPL" || bundle.bundleIdentifier == "com.apple.finder"),
              let executable = bundle.executableURL, FileManager.default.isExecutableFile(atPath: executable.path)
        else { throw Message(L.chooseApp) }
        id = UUID()
        path = url.standardizedFileURL.path
        bundleID = bundle.bundleIdentifier
        customLabel = false
        name = String((customName ?? url.deletingPathExtension().lastPathComponent).prefix(64))
    }
    func resolved() -> URL? {
        guard let path else { return nil }
        if FileManager.default.fileExists(atPath: path) {
            let url = URL(fileURLWithPath: path)
            if bundleID == nil || Bundle(url: url)?.bundleIdentifier == bundleID { return url }
        }
        if let bundleID { return NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) }
        return nil
    }
    func launchURL() throws -> URL {
        guard let url = resolved(), (try? Entry(url: url)) != nil else {
            throw Message(L.appMissing(displayName))
        }
        return url
    }
}

struct Configuration: Codable, Equatable {
    var shortcut = Shortcut()
    var items: [Entry]
    static let capacity = 8, maxLevels = 5
    static func initial() -> Configuration {
        func apps(_ paths: [(String, String)]) -> [Entry] {
            paths.compactMap { try? Entry(url: URL(fileURLWithPath: $0.0 + ".app"), customName: $0.1) }
        }
        var items = apps([
            ("/Applications/Safari", "Safari"), ("/System/Applications/Notes", "Нотатки"),
            ("/System/Applications/Calculator", "Калькулятор"),
            ("/System/Library/CoreServices/Finder", "Finder"),
            ("/System/Applications/Music", "Музика")
        ])
        var tools = Entry(folder: "Утиліти")
        tools.customLabel = false
        tools.children = apps([("/System/Applications/Utilities/Terminal", "Термінал"),
                               ("/System/Applications/Utilities/Activity Monitor", "Монітор активності"),
                               ("/System/Applications/System Settings", "Системні параметри")])
        items.append(tools)
        return Configuration(items: items)
    }
    func level(_ trail: [UUID]) -> [Entry]? {
        var result = items
        for id in trail {
            guard let folder = result.first(where: { $0.id == id && $0.folder }) else { return nil }
            result = folder.children
        }
        return result
    }
    mutating func update(_ trail: [UUID], _ change: (inout [Entry]) throws -> Void) throws {
        func apply(_ list: inout [Entry], _ rest: ArraySlice<UUID>) throws {
            guard let id = rest.first else { try change(&list); return }
            guard let i = list.firstIndex(where: { $0.id == id && $0.folder }) else {
                throw Message(L.deleted)
            }
            try apply(&list[i].children, rest.dropFirst())
        }
        var next = items
        try apply(&next, trail[...])
        try Configuration(shortcut: shortcut, items: next).validate()
        items = next
    }
    func validate() throws {
        guard shortcut.valid else { throw Message(L.badShortcut) }
        var ids = Set<UUID>()
        func check(_ list: [Entry], level: Int) throws {
            guard level <= Self.maxLevels else { throw Message(L.depth) }
            guard list.count <= Self.capacity else { throw Message(L.capacity) }
            var paths = Set<String>()
            for item in list {
                guard ids.insert(item.id).inserted, item.name.count <= 64,
                      !item.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw Message(L.unique)
                }
                if let path = item.path {
                    guard path.hasPrefix("/"), path.lowercased().hasSuffix(".app"), item.children.isEmpty else {
                        throw Message(L.path)
                    }
                    guard paths.insert(path).inserted else { throw Message(L.duplicate(item.displayName)) }
                } else {
                    try check(item.children, level: level + 1)
                }
            }
        }
        try check(items, level: 1)
    }
}

struct ConfigStore {
    let dir: URL
    var file: URL { dir.appendingPathComponent("config.json") }
    static var standard: Self {
        Self(dir: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("app.tosen.launcher", isDirectory: true))
    }
    func read() throws -> Configuration {
        let data = try Data(contentsOf: file)
        guard data.count < 16 * 1024 * 1024 else { throw Message(L.tooLarge) }
        let config = try JSONDecoder().decode(Configuration.self, from: data)
        try config.validate()
        return config
    }
    func load() throws -> (Configuration, String?) {
        guard FileManager.default.fileExists(atPath: file.path) else { return (.initial(), nil) }
        do { return (try read(), nil) }
        catch {
            let backup = "config.broken-\(UUID().uuidString).json"
            try FileManager.default.moveItem(at: file, to: dir.appendingPathComponent(backup))
            return (.initial(), L.recovered(backup))
        }
    }
    func save(_ config: Configuration) throws {
        try config.validate()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(config).write(to: file, options: .atomic)
    }
}

// Screen coordinates in AppKit have their origin at the bottom left.
struct WheelLayout {
    let origin: CGPoint
    let frame: CGRect
    var entered = false
    var scale: CGFloat { frame.width / 328 }
    var center: CGPoint { CGPoint(x: frame.midX, y: frame.midY) }
    init(point: CGPoint, visible: CGRect) {
        origin = point
        let size = min(328, visible.width, visible.height)
        let x = min(max(point.x - size/2, visible.minX), visible.maxX - size)
        let y = min(max(point.y - size/2, visible.minY), visible.maxY - size)
        frame = CGRect(x:x, y:y, width:size, height:size)
    }
    static func sector(x: CGFloat, y: CGFloat, count: Int) -> Int? {
        guard (1...8).contains(count) else { return nil }
        let angle = atan2(x,y) / (2 * .pi)
        return Int(floor(angle * CGFloat(count) + 0.5 + CGFloat(count))) % count
    }
    mutating func pick(at point: CGPoint, count: Int) -> Int? {
        let x = point.x - center.x, y = point.y - center.y
        guard hypot(point.x-origin.x, point.y-origin.y) >= 5 * scale else { return nil }
        let r = hypot(x,y)
        if r <= 150 * scale { entered = true }
        guard r >= 61 * scale, entered || hypot(origin.x-center.x, origin.y-center.y) <= 150 * scale else { return nil }
        return Self.sector(x:x, y:y, count:count)
    }
    enum Click: Equatable { case settings, folder(Int), program(Int), none }
    func click(_ point: CGPoint, items: [Entry]) -> Click {
        let x = point.x - center.x, y = point.y - center.y
        if hypot(x,y) < 61 * scale { return .settings }
        guard hypot(x,y) <= 150 * scale, let i = Self.sector(x:x, y:y, count:items.count) else { return .none }
        return items[i].folder ? .folder(i) : .program(i)
    }
}
