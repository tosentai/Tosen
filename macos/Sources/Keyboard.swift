import AppKit
import Carbon.HIToolbox

/// Carbon delivers press AND release with no keyboard event tap or input monitoring.
/// Escape is reserved only for the duration of the gesture, with the same modifiers.
final class Keyboard {
    private var listener: EventHandlerRef?
    private var registered: EventHotKeyRef?
    private var escape: EventHotKeyRef?
    private var ident: UInt32 = 0
    private static let signature: OSType = 0x54534E4D
    private(set) var binding: Shortcut?
    var press: () -> Void = {}
    var release: () -> Void = {}
    var cancel: () -> Void = {}

    func bind(_ key: Shortcut) throws {
        guard key.valid else { throw Message(L.comboHelp) }
        if binding == key { return }
        if listener == nil {
            var types = [UInt32(kEventHotKeyPressed), UInt32(kEventHotKeyReleased)].map {
                EventTypeSpec(eventClass:OSType(kEventClassKeyboard),eventKind:$0)
            }
            let status = InstallEventHandler(GetApplicationEventTarget(), { _, event, pointer in
                guard let event, let pointer else { return OSStatus(eventNotHandledErr) }
                var value = EventHotKeyID()
                let result = GetEventParameter(event, EventParamName(kEventParamDirectObject),
                    EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &value)
                guard result == noErr, value.signature == Keyboard.signature else { return OSStatus(eventNotHandledErr) }
                let keyboard = Unmanaged<Keyboard>.fromOpaque(pointer).takeUnretainedValue()
                keyboard.handle(id:value.id, down:GetEventKind(event) == UInt32(kEventHotKeyPressed))
                return noErr
            }, 2, &types, Unmanaged.passUnretained(self).toOpaque(), &listener)
            guard status == noErr else { throw Message(L.keyboardError(status)) }
        }
        var next: EventHotKeyRef?
        let newID = ident &+ 1
        let status = RegisterEventHotKey(key.code, key.modifiers, EventHotKeyID(signature:Self.signature,id:newID),
                                         GetApplicationEventTarget(), OptionBits(kEventHotKeyExclusive), &next)
        guard status == noErr, let next else {
            if status == eventHotKeyExistsErr { throw Message(L.busy(key.title)) }
            throw Message(L.registration(key.title, status))
        }
        unbind()
        registered = next
        ident = newID
        binding = key
    }
    func reserveEscape() {
        endGesture()
        RegisterEventHotKey(UInt32(kVK_Escape), 0, EventHotKeyID(signature:Self.signature,id:0),
                            GetApplicationEventTarget(),0,&escape)
    }
    private func handle(id:UInt32,down:Bool) {
        if id == 0 {
            if down { cancel() }
        } else if id == ident, let binding {
            if down {
                if escape == nil {
                    RegisterEventHotKey(UInt32(kVK_Escape), binding.modifiers, EventHotKeyID(signature:Self.signature,id:0),
                                        GetApplicationEventTarget(),0,&escape)
                }
                press()
            } else {
                endGesture()
                release()
            }
        }
    }
    func endGesture() {
        if let escape { UnregisterEventHotKey(escape) }
        escape = nil
    }
    func unbind() {
        endGesture()
        if let registered { UnregisterEventHotKey(registered) }
        registered = nil
        binding = nil
    }
    deinit {
        unbind()
        if let listener { RemoveEventHandler(listener) }
    }
}

final class Recorder {
    private var monitor: Any?
    func begin(_ result: @escaping (Shortcut?) -> Void) {
        stop()
        monitor = NSEvent.addLocalMonitorForEvents(matching:.keyDown) { [weak self] event in
            guard !event.isARepeat else { return nil }
            self?.stop()
            if event.keyCode == kVK_Escape { result(nil) }
            else { result(Shortcut(code: UInt32(event.keyCode), modifiers: Shortcut.mask(event.modifierFlags))) }
            return nil
        }
    }
    func stop() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
    }
    deinit { stop() }
}
