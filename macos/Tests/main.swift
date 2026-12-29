import AppKit
import SwiftUI
let _ = NSApplication.shared
let config = Configuration.initial()
try config.validate()
print(config.items.map{$0.name})

func render<V: View>(_ root: V, width: CGFloat, height:CGFloat, file:String) throws {
    let view = NSHostingView(rootView: root.frame(width:width,height:height).environment(\.displayScale, 2).preferredColorScheme(.dark))
    view.appearance = NSAppearance(named:.darkAqua)
    view.frame = NSRect(x:0,y:0,width:width,height:height)
    view.layoutSubtreeIfNeeded()
    let rep = view.bitmapImageRepForCachingDisplay(in:view.bounds)!
    view.cacheDisplay(in:view.bounds,to:rep)
    let data = rep.representation(using:.png,properties:[:])!
    try data.write(to:URL(fileURLWithPath:file))
}
try render(Wheel(items:config.items,selected:2),width:328,height:328,file:".build/preview.png")
let ed = Editor(config,store: .standard)
ed.hasHotkey = true
try render(Settings(editor:ed),width:856,height:618,file:".build/settings.png")

var assertions = 0
func check(_ condition:Bool,_ message:String = #function) {
    precondition(condition, message)
    assertions += 1
}
func reject(_ task:() throws -> Void) {
    do { try task(); fatalError("Accepted invalid input") } catch { assertions += 1 }
}
func runTests() throws {
    check(config.items.contains { $0.bundleID == "com.apple.finder" })
    check(config.items.count >= 4)
    for entry in config.items.flatMap({ $0.folder ? $0.children:[$0] }) {
        let url = try entry.launchURL()
        check(url.pathExtension == "app")
    }
    let screen = CGRect(x:-1920,y:-80,width:1920,height:1050)
    let center = CGPoint(x:-920,y:454)
    var geometry = WheelLayout(point:center,visible:screen)
    check(geometry.center == center)
    check(geometry.click(center,items:config.items) == .settings)
    check(geometry.pick(at:center,count:8) == nil)
    check(geometry.pick(at:CGPoint(x:center.x+60,y:center.y),count:8) == nil)
    check(geometry.pick(at:CGPoint(x:center.x+180,y:center.y),count:8) == 2)
    check(geometry.click(CGPoint(x:center.x+170,y:center.y),items:config.items) == .none)
    check(geometry.pick(at:CGPoint(x:center.x,y:center.y-100),count:0) == nil)
    for n in 1...8 {
        for i in 0..<n {
            for skew in [-0.48,0,0.48] {
                let angle = (Double(i)+skew)*2*Double.pi/Double(n)
                let p = CGPoint(x:center.x+110*sin(angle),y:center.y+110*cos(angle))
                check(geometry.pick(at:p,count:n) == i,"Incorrect selection at \(n), \(i)")
            }
        }
    }
    for x in [screen.minX,screen.maxX] {
        for y in [screen.minY,screen.maxY] {
            let p = CGPoint(x:x,y:y)
            var edge = WheelLayout(point:p,visible:screen)
            check(screen.contains(edge.frame))
            check(edge.pick(at:p,count:6) == nil)
            check(edge.pick(at:CGPoint(x:x+5,y:y+7),count:6) == nil)
            check(edge.pick(at:edge.center,count:6) == nil)
            check(edge.pick(at:CGPoint(x:edge.center.x,y:edge.center.y+100),count:6) == 0)
        }
    }
    let above = CGPoint(x:center.x,y:center.y+105)
    let group = Entry(folder:"📁")
    check(geometry.click(above,items:[group]) == .folder(0))
    check(geometry.click(above,items:config.items) == .program(0))
    check(geometry.pick(at:above,count:1) == 0)
    check(Shortcut().stillHeld([.option,.control,.capsLock]))
    check(!Shortcut().stillHeld([.option]))
    check(!Shortcut(code:3,modifiers:0).valid)
    check(!Shortcut(code:99,modifiers:Shortcut.mask([.shift])).valid)
    check(Shortcut(code:13,modifiers:Shortcut.mask([.command,.option])).valid)

    var tree = Configuration(items:[])
    var trail:[UUID] = []
    for i in 1...4 {
        let f = Entry(folder:"Рівень \(i+1)")
        try tree.update(trail) { $0.append(f) }
        trail.append(f.id)
    }
    let before = tree
    reject { try tree.update(trail) { $0.append(group) } }
    check(tree == before)
    try tree.update(trail) { $0.append(config.items[0]) }
    reject { try tree.update(trail) { $0.append(config.items[0]) } }
    check(tree.level(trail)?.count == 1)
    reject { try tree.update([]) { $0.append(Entry(folder:" ")) } }
    reject { try tree.update([UUID()]) { $0.append(group) } }
    reject { try tree.update([]) { $0.append(contentsOf:(1...8).map { Entry(folder:"\($0)") }) } }
    reject { _ = try Entry(url:URL(fileURLWithPath:"/bin/ls")) }
    reject { _ = try Entry(url:URL(fileURLWithPath:"/tmp/nonexistent.app")) }

    let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("Tosen-test-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at:tmp) }
    let store = ConfigStore(dir:tmp)
    try store.save(tree)
    check(try store.read() == tree)
    let model = Editor(config,store:store)
    model.move(config.items[0].id,by:1)
    check(model.draft.items[1] == config.items[0])
    model.discard()
    check(!model.changed)
    model.confirm(Prompt(action:.rename,item:config.items[0]),name:"Браузер")
    check(model.items.first?.name == "Браузер")
    let sample = URL(fileURLWithPath:"/System/Applications/Calendar.app")
    model.add([sample],into:[])
    check(model.items.count == config.items.count + 1)
    model.add([sample],into:[])
    check(!model.notice.isEmpty && model.items.count == config.items.count + 1)
    model.confirm(Prompt(action:.remove,item:model.items.last),name:"")
    check(model.items.count == config.items.count)
    check(FileManager.default.fileExists(atPath:sample.path))
    try Data("{bad".utf8).write(to:store.file)
    let (restored,notice) = try store.load()
    check(!restored.items.isEmpty && notice != nil)
    check(try FileManager.default.contentsOfDirectory(atPath:tmp.path).contains { $0.hasPrefix("config.broken-") })
    try store.save(restored)
    check(try store.read() == restored)
}
try runTests()

func testLanguage() throws {
    let suite = "app.tosen.test." + UUID().uuidString
    let prefs = UserDefaults(suiteName:suite)!
    let previous = L.language
    defer {
        prefs.removePersistentDomain(forName:suite)
        L.language = previous
    }
    prefs.set("uk", forKey: Language.key)
    let legacyJSON = try JSONEncoder().encode(config)
    var legacy = String(decoding: legacyJSON, as:UTF8.self)
    legacy = legacy.replacingOccurrences(of:#""customLabel":false,"#,with:"")
                   .replacingOccurrences(of:#","customLabel":false"#,with:"")
    let previousConfig = try JSONDecoder().decode(Configuration.self,from:Data(legacy.utf8))
    try previousConfig.validate()
    check(!legacy.contains("customLabel"))
    let editor = Editor(previousConfig,store:.standard,preferences:prefs)
    editor.hasHotkey = true
    let names = editor.items.map(\.displayName)
    check(names.contains("Нотатки") && names.last == "Утиліти")
    check(editor.draft.shortcut.title.hasSuffix("Пробіл"))
    var events = 0
    editor.onLanguage = { events += 1 }
    editor.setLanguage(.en)
    check(events == 1)
    check(!editor.changed)
    check(editor.items.map(\.displayName).contains("Calculator"))
    check(editor.items.last?.displayName == "Utilities")
    check(editor.items.last?.children.map(\.displayName).contains("Activity Monitor") == true)
    check(editor.draft.shortcut.title.hasSuffix("Space"))
    check(Wheel(items:editor.items,selected:1).label == "Notes")
    check(L.emptyFolder == "Empty folder")
    check(Prompt(action:.remove,item:editor.items[1]).title == "Remove “Notes”?")
    try render(Settings(editor:editor),width:820,height:598,file:".build/settings-en.png")
    editor.trail = [editor.items.last!.id]
    check(editor.folder == "Utilities")
    editor.confirm(Prompt(action:.create),name:"Мої файли")
    let draft = editor.draft
    let location = editor.trail
    editor.setLanguage(.uk)
    check(editor.draft == draft && editor.saved == previousConfig && editor.changed)
    check(editor.trail == location && editor.folder == "Утиліти")
    check(editor.items.last?.displayName == "Мої файли")
    editor.setLanguage(.en)
    editor.setLanguage(.en)
    check(events == 3)
    check(editor.items.last?.displayName == "Мої файли")
    editor.discard()
    check(editor.saved == previousConfig && editor.language == .en)
    check(Entry(folder:"Утиліти").displayName == "Утиліти")
    editor.confirm(Prompt(action:.rename,item:editor.items[1]),name:"Мої нотатки")
    editor.setLanguage(.uk)
    check(editor.items[1].displayName == "Мої нотатки")
    editor.setLanguage(.en)
    check(editor.items[1].displayName == "Мої нотатки")
    check(editor.saved == previousConfig)
    let persisted = UserDefaults(suiteName:suite)!
    let fresh = Editor(previousConfig,store:.standard,preferences:persisted)
    check(fresh.language == .en && fresh.items.last?.displayName == "Utilities")
    fresh.setLanguage(.uk)
    check(Language.selected(in:prefs) == .uk)
    check(fresh.items.map(\.displayName) == names)
    check(fresh.items.map(\.id) == previousConfig.items.map(\.id))
}
try testLanguage()
print("\(assertions) checks passed")
