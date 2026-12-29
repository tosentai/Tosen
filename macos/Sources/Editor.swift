import AppKit
import SwiftUI
import ServiceManagement
import UniformTypeIdentifiers

struct Prompt: Identifiable {
    enum Action { case create, rename, remove }
    let id = UUID()
    let action: Action
    var item: Entry? = nil
    var title: String {
        switch action {
        case .create: return L.newFolder
        case .rename: return L.rename
        case .remove: return L.removeQuestion(item?.displayName ?? "")
        }
    }
}

final class Editor: ObservableObject {
    @Published var draft: Configuration
    @Published var saved: Configuration
    @Published var trail: [UUID] = []
    @Published var prompt: Prompt?
    @Published var notice = ""
    @Published var recording = false
    @Published var login = false
    @Published var needsApproval = false
    @Published var hasHotkey = false
    var loginSaved = false
    var store: ConfigStore
    let keyboard = Keyboard()
    private let recorder = Recorder()
    @Published private(set) var language: Language
    private let preferences: UserDefaults
    var onLanguage: () -> Void = {}
    var onSave: () -> Void = {}
    var openWheel: () -> Void = {}

    init(_ config: Configuration, store:ConfigStore, preferences: UserDefaults = .standard) {
        self.preferences = preferences
        let initial = Language.selected(in:preferences)
        self.language = initial
        L.language = initial
        self.saved = config
        self.draft = config
        self.store = store
    }
    // Apply only this preference. Do not save or revert any pending menu edits.
    func setLanguage(_ next: Language) {
        guard next != language else { return }
        stopRecording()
        preferences.set(next.rawValue, forKey:Language.key)
        L.language = next
        language = next
        notice = ""
        onLanguage()
    }
    var changed: Bool { saved != draft || login != loginSaved }
    var items: [Entry] { draft.level(trail) ?? [] }
    var folder: String? {
        guard let id = trail.last else { return nil }
        return draft.level(Array(trail.dropLast()))?.first { $0.id == id }?.displayName
    }
    func refreshLogin() {
        let status = SMAppService.mainApp.status
        needsApproval = status == .requiresApproval
        loginSaved = status == .enabled || needsApproval
        login = loginSaved
    }
    func bindSaved() {
        do { try keyboard.bind(saved.shortcut); hasHotkey = true }
        catch { notice = error.localizedDescription; hasHotkey = false }
    }
    func stopRecording() {
        guard recording else { return }
        recorder.stop()
        recording = false
        bindSaved()
    }
    func record() {
        if recording { stopRecording(); return }
        notice = ""
        recording = true
        keyboard.unbind()
        recorder.begin { [weak self] key in
            guard let self else { return }
            self.stopRecording()
            guard let key else { return }
            guard key.valid else {
                self.notice = L.invalidCombo
                return
            }
            self.draft.shortcut = key
            self.notice = ""
        }
    }
    func discard() {
        stopRecording()
        draft = saved
        login = loginSaved
        trail.removeAll()
        notice = ""
    }
    @discardableResult func save() -> Bool {
        stopRecording()
        do {
            try draft.validate()
            try keyboard.bind(draft.shortcut)
            hasHotkey = true
            do { try store.save(draft) }
            catch {
                keyboard.unbind()
                bindSaved()
                throw error
            }
            saved = draft
            notice = ""
            onSave()
            if login != loginSaved {
                do {
                    if login { try SMAppService.mainApp.register() }
                    else { try SMAppService.mainApp.unregister() }
                } catch {
                    refreshLogin()
                    throw Message(L.loginError)
                }
                refreshLogin()
            }
            return true
        } catch {
            notice = error.localizedDescription
            return false
        }
    }

    func change(_ update:(inout [Entry]) throws -> Void) {
        do { try draft.update(trail, update); notice = "" }
        catch { notice = error.localizedDescription }
    }
    func move(_ id: UUID, by offset:Int) {
        change { list in
            guard let i = list.firstIndex(where: { $0.id == id }), list.indices.contains(i+offset) else { return }
            list.swapAt(i,i+offset)
        }
    }
    func confirm(_ prompt: Prompt, name: String) {
        let clean = name.trimmingCharacters(in:.whitespacesAndNewlines)
        change { list in
            switch prompt.action {
            case .create: list.append(Entry(folder:clean))
            case .rename:
                if let i = list.firstIndex(where:{ $0.id == prompt.item?.id }), list[i].displayName != clean {
                    list[i].name = clean
                    list[i].customLabel = true
                }
            case .remove: list.removeAll { $0.id == prompt.item?.id }
            }
        }
        self.prompt = nil
    }
    func add(_ urls:[URL], into path:[UUID]) {
        guard path == trail else { return }
        change { list in
            guard !urls.isEmpty else { throw Message(L.dragApp) }
            for url in urls {
                let item = try Entry(url:url)
                guard item.bundleID != "app.tosen.launcher" else { throw Message(L.alreadyThere) }
                list.append(item)
            }
        }
    }
    func browse() {
        stopRecording()
        let open = NSOpenPanel()
        open.directoryURL = URL(fileURLWithPath:"/Applications")
        open.canChooseDirectories = false
        open.canChooseFiles = true
        open.allowsMultipleSelection = true
        open.allowedContentTypes = [.applicationBundle]
        open.treatsFilePackagesAsDirectories = false
        open.prompt = L.add
        if open.runModal() == .OK { add(open.urls,into:trail) }
    }
    func drop(_ providers:[NSItemProvider]) -> Bool {
        let path = trail
        let group = DispatchGroup()
        let values = NSMutableDictionary()
        guard !providers.isEmpty else { return false }
        for (i,provider) in providers.enumerated() {
            group.enter()
            provider.loadDataRepresentation(forTypeIdentifier:UTType.fileURL.identifier) { data,_ in
                DispatchQueue.main.async {
                    if let data, let url = URL(dataRepresentation:data,relativeTo:nil) { values[i] = url }
                    group.leave()
                }
            }
        }
        group.notify(queue:.main) { [weak self] in
            let urls = providers.indices.compactMap { values[$0] as? URL }
            self?.add(urls,into:path)
        }
        return true
    }
}
