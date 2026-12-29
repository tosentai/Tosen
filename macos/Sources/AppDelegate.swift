import AppKit
import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var status: NSStatusItem!
    private var preferences: NSWindow?
    private var editor: Editor!
    private var wheel: WheelController!
    private let actions = NSMenu()
    private var ready = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let identifier = Bundle.main.bundleIdentifier,
           let existing = NSRunningApplication.runningApplications(withBundleIdentifier:identifier)
              .first(where: { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier && !$0.isTerminated }) {
            if let bundle = existing.bundleURL {
                NSWorkspace.shared.openApplication(at:bundle,configuration:.init(),completionHandler:nil)
            }
            NSApp.terminate(nil)
            return
        }
        NSApp.setActivationPolicy(.accessory)
        installMenus()
        let store = ConfigStore.standard
        let first = !FileManager.default.fileExists(atPath:store.file.path)
        var (initial, notice) = (Configuration.initial(), Optional<String>.none)
        do {
            (initial, notice) = try store.load()
            if first || notice != nil { try store.save(initial) }
        } catch { notice = L.configError(error.localizedDescription) }
        editor = Editor(initial,store:store)
        editor.notice = notice ?? ""
        editor.refreshLogin()
        wheel = WheelController()
        editor.keyboard.press = { [weak self] in
            guard let self else { return }
            self.wheel.start(self.editor.saved)
        }
        editor.keyboard.release = { [weak self] in self?.wheel.finish() }
        editor.keyboard.cancel = { [weak self] in self?.wheel.finish(cancel:true) }
        wheel.ended = { [weak self] in self?.editor.keyboard.endGesture() }
        wheel.settings = { [weak self] in self?.showSettings() }
        wheel.launch = { [weak self] item in self?.launch(item) }
        editor.openWheel = { [weak self] in self?.showWheel() }
        editor.onSave = { [weak self] in self?.updateStatus() }
        editor.onLanguage = { [weak self] in
            guard let self else { return }
            self.wheel.finish(cancel:true)
            self.preferences?.title = L.settings
            self.refreshMenus()
            self.updateStatus()
        }
        editor.bindSaved()
        updateStatus()
        NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(suspendMenu),
            name:NSWorkspace.willSleepNotification,object:nil)
        NSWorkspace.shared.notificationCenter.addObserver(self,selector:#selector(suspendMenu),
            name:NSWorkspace.sessionDidResignActiveNotification,object:nil)
        ready = true
        if first || !editor.notice.isEmpty { showSettings() }
    }

    @objc private func suspendMenu() { wheel.finish(cancel:true) }

    func applicationShouldHandleReopen(_ sender: NSApplication,hasVisibleWindows flag: Bool) -> Bool {
        if ready { showSettings() }
        return false
    }
    private func updateStatus() {
        status.button?.toolTip = "Tosen · \(editor.saved.shortcut.title)\n\(L.tip)"
    }
    private func installMenus() {
        status = NSStatusBar.system.statusItem(withLength:NSStatusItem.squareLength)
        if let button = status.button {
            let icon = NSImage(systemSymbolName:"t.circle.fill",accessibilityDescription:"Tosen")
            icon?.isTemplate = true
            button.image = icon
            button.target = self
            button.action = #selector(statusClick)
            button.sendAction(on:[.leftMouseUp,.rightMouseUp])
        }
        refreshMenus()
    }
    private func refreshMenus() {
        actions.removeAllItems()
        actions.addItem(withTitle:L.openWheel,action:#selector(showWheel),keyEquivalent:"").target = self
        actions.addItem(withTitle:L.settingsMenu,action:#selector(showSettings),keyEquivalent:",").target = self
        actions.addItem(.separator())
        actions.addItem(withTitle:L.quit,action:#selector(NSApplication.terminate(_:)),keyEquivalent:"q")
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        appItem.submenu = actions.copy() as? NSMenu
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let edit = NSMenu(title:L.edit)
        for (name, selector, key) in [(L.cut,"cut:","x"),(L.copy,"copy:","c"),
                                      (L.paste,"paste:","v"),(L.selectAll,"selectAll:","a")] {
            edit.addItem(withTitle:name,action:NSSelectorFromString(selector),keyEquivalent:key)
        }
        editItem.submenu = edit
        let windowItem = NSMenuItem()
        main.addItem(windowItem)
        let window = NSMenu(title:L.window)
        window.addItem(withTitle:L.close,action:#selector(NSWindow.performClose(_:)),keyEquivalent:"w")
        windowItem.submenu = window
        NSApp.mainMenu = main
    }
    @objc private func statusClick() {
        if let event = NSApp.currentEvent, event.type == .rightMouseUp || event.modifierFlags.contains(.control) {
            status.menu = actions
            status.button?.performClick(nil)
            status.menu = nil
        } else { showSettings() }
    }
    @objc private func showWheel() {
        editor.stopRecording()
        wheel.finish(cancel:true)
        editor.keyboard.reserveEscape()
        wheel.start(editor.draft,clickMode:true)
    }
    @objc private func showSettings() {
        wheel.finish(cancel:true)
        if preferences == nil {
            let root = NSHostingController(rootView:Settings(editor:editor))
            let window = NSWindow(contentViewController:root)
            window.styleMask = [.titled,.closable,.miniaturizable,.resizable]
            window.appearance = NSAppearance(named:.darkAqua)
            window.title = L.settings
            window.titlebarAppearsTransparent = true
            window.backgroundColor = NSColor(srgbRed:0.11,green:0.115,blue:0.135,alpha:1)
            window.isReleasedWhenClosed = false
            window.contentMinSize = NSSize(width:820,height:598)
            window.setContentSize(NSSize(width:856,height:618))
            window.center()
            window.setFrameAutosaveName("TosenPreferences")
            window.delegate = self
            preferences = window
        }
        if !editor.changed { editor.refreshLogin() }
        if preferences?.isMiniaturized == true { preferences?.deminiaturize(nil) }
        if #available(macOS 14.0, *) { NSApp.activate() }
        else { NSApp.activate(ignoringOtherApps:true) }
        preferences?.makeKeyAndOrderFront(nil)
    }
    func windowDidResignKey(_ notification: Notification) { editor.stopRecording() }
    func windowDidBecomeKey(_ notification: Notification) {
        if !editor.changed { editor.refreshLogin() }
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        editor.stopRecording()
        return confirmEdits()
    }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard ready else { return .terminateNow }
        return confirmEdits() ? .terminateNow : .terminateCancel
    }
    private func confirmEdits() -> Bool {
        guard editor.changed else { return true }
        let alert = NSAlert()
        alert.messageText = L.saveQuestion
        alert.addButton(withTitle:L.save)
        alert.addButton(withTitle:L.cancel)
        alert.addButton(withTitle:L.dontSave)
        switch alert.runModal() {
        case .alertFirstButtonReturn: return editor.save()
        case .alertThirdButtonReturn: editor.discard(); return true
        default: return false
        }
    }
    private func launch(_ item:Entry) {
        do {
            let url = try item.launchURL()
            let options = NSWorkspace.OpenConfiguration()
            options.activates = true
            options.createsNewApplicationInstance = false
            if item.bundleID == "com.apple.finder" {
                NSWorkspace.shared.open(FileManager.default.homeDirectoryForCurrentUser)
                return
            }
            NSWorkspace.shared.openApplication(at:url,configuration:options) { [weak self] _,error in
                if let error { DispatchQueue.main.async { self?.showError(error) } }
            }
        } catch { showError(error) }
    }
    private func showError(_ error:Error) {
        showSettings()
        editor.notice = error.localizedDescription
    }
    func applicationWillTerminate(_ notification:Notification) {
        editor?.keyboard.unbind()
        if let status { NSStatusBar.system.removeStatusItem(status) }
    }
}
