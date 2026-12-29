import Foundation

enum Language: String, CaseIterable {
    case uk, en
    static let key = "TosenInterfaceLanguage"
    var title: String { self == .uk ? "Українська" : "English" }

    static func selected(in defaults: UserDefaults) -> Self {
        if let value = defaults.string(forKey: key), let saved = Self(rawValue:value) { return saved }
        return Locale.preferredLanguages.first?.hasPrefix("en") == true ? .en : .uk
    }
}

// All Tosen windows and menus share one display language. Never change AppleLanguages.
enum L {
    static var language = Language.selected(in: .standard)
    static func pick(_ uk: String, _ en: String) -> String { language == .uk ? uk : en }
    static var languageLabel: String { pick("Мова", "Language") }
    static var space: String { pick("Пробіл", "Space") }
    static var newFolder: String { pick("Нова папка", "New Folder") }
    static var rename: String { pick("Змінити назву", "Rename") }
    static var removeFolder: String { pick("Папка зникне з кола разом із вкладеними пунктами. Програми залишаться на Mac.", "The folder and its contents will be removed from the wheel. The apps will stay on your Mac.") }
    static var removeApp: String { pick("Програма залишиться на Mac.", "The app will stay on your Mac.") }
    static var name: String { pick("Назва", "Name") }
    static var cancel: String { pick("Скасувати", "Cancel") }
    static var remove: String { pick("Прибрати", "Remove") }
    static var done: String { pick("Готово", "Done") }
    static var openFolder: String { pick("Відкрити папку", "Open folder") }
    static var up: String { pick("Вище", "Move up") }
    static var down: String { pick("Нижче", "Move down") }
    static var removeFromWheel: String { pick("Прибрати з кола", "Remove from wheel") }
    static var openWheel: String { pick("Відкрити коло", "Open Wheel") }
    static var wheelHelp: String { pick("Клацни програму, щоб запустити її. Esc закриє коло.", "Click an app to launch it. Press Esc to close the wheel.") }
    static var shortcut: String { pick("Гаряча клавіша", "Shortcut") }
    static var record: String { pick("Введи комбінацію…", "Press keys…") }
    static var changeShortcut: String { pick("Змінити комбінацію", "Change shortcut") }
    static var recordHelp: String { pick("Натисни клавіші разом. Esc скасовує зміну.", "Press the keys together. Press Esc to cancel.") }
    static var gestureHelp: String { pick("Утримуй клавіші, наведи на програму й відпусти. Щоб відкрити папку, клацни її.", "Hold the shortcut, point to an app and release the keys. Click a folder to open it.") }
    static var login: String { pick("Запускати при вході", "Open at login") }
    static var allow: String { pick("Дозволити", "Allow") }
    static var back: String { pick("Назад", "Back") }
    static var wheel: String { pick("Кругове меню", "Radial Menu") }
    static var drag: String { pick("Перетягни сюди програми з Finder", "Drag apps here from Finder") }
    static var drop: String { pick("Додати до кола", "Add to wheel") }
    static var addApp: String { pick("Додати програму", "Add App") }
    static var saved: String { pick("Збережено", "Saved") }
    static var saveChanges: String { pick("Зберегти зміни", "Save Changes") }
    static var settings: String { pick("Налаштування Tosen", "Tosen Settings") }
    static var settingsMenu: String { pick("Налаштування Tosen…", "Tosen Settings…") }
    static var quit: String { pick("Вийти з Tosen", "Quit Tosen") }
    static var edit: String { pick("Редагування", "Edit") }
    static var cut: String { pick("Вирізати", "Cut") }
    static var copy: String { pick("Копіювати", "Copy") }
    static var paste: String { pick("Вставити", "Paste") }
    static var selectAll: String { pick("Вибрати все", "Select All") }
    static var window: String { pick("Вікно", "Window") }
    static var close: String { pick("Закрити", "Close") }
    static var saveQuestion: String { pick("Зберегти зміни в Tosen?", "Save changes to Tosen?") }
    static var save: String { pick("Зберегти", "Save") }
    static var dontSave: String { pick("Не зберігати", "Don’t Save") }
    static var invalidCombo: String { pick("Додай ⌃, ⌥ або ⌘ до літери, цифри, F1–F12 чи пробілу.", "Use ⌃, ⌥ or ⌘ with a letter, number, F1–F12 or Space.") }
    static var loginError: String { pick("Коло збережено. Не вдалося змінити автозапуск. Перемісти Tosen у «Програми» та перевір «Об’єкти входу».", "Wheel saved. Couldn’t change the login setting. Move Tosen to Applications and check Login Items.") }
    static var dragApp: String { pick("Перетягни програму з Finder.", "Drag an app from Finder.") }
    static var alreadyThere: String { pick("Tosen уже є в смузі меню.", "Tosen is already in the menu bar.") }
    static var add: String { pick("Додати", "Add") }
    static var chooseApp: String { pick("Вибери програму з розширенням .app.", "Choose an application ending in .app.") }
    static var deleted: String { pick("Папку вже видалено.", "This folder has already been removed.") }
    static var badShortcut: String { pick("Некоректна комбінація клавіш.", "Invalid keyboard shortcut.") }
    static var depth: String { pick("Доступно п’ять рівнів разом із головним колом.", "The wheel supports five levels, including the main menu.") }
    static var capacity: String { pick("У колі може бути до 8 пунктів.", "A wheel can hold up to 8 items.") }
    static var unique: String { pick("Перевір назви й унікальність пунктів.", "Check that each item is unique and has a valid name.") }
    static var path: String { pick("Некоректний шлях до програми.", "Invalid app path.") }
    static var tooLarge: String { pick("Файл налаштувань завеликий.", "The settings file is too large.") }
    static var comboHelp: String { pick("Вибери ⌃, ⌥ або ⌘ разом з літерою, цифрою, F1–F12 чи пробілом.", "Choose ⌃, ⌥ or ⌘ with a letter, number, F1–F12 or Space.") }
    static var emptyMenu: String { pick("Меню порожнє", "Empty menu") }
    static var emptyFolder: String { pick("Папка порожня", "Empty folder") }
    static var tip: String { pick("Клік — налаштування, правий клік — меню", "Click for settings. Right-click for the menu.") }
    static var utilities: String { pick("Утиліти", "Utilities") }

    static func removeQuestion(_ name: String) -> String {
        pick("Прибрати «\(name)»?", "Remove “\(name)”?")
    }
    static func configError(_ detail: String) -> String {
        pick("Не вдалося відкрити налаштування. \(detail)", "Couldn’t open settings. \(detail)")
    }
    static func appMissing(_ name: String) -> String {
        pick("Не вдалося знайти «\(name)». Додай програму ще раз у налаштуваннях Tosen.",
             "Couldn’t find “\(name)”. Add the app again in Tosen Settings.")
    }
    static func duplicate(_ name: String) -> String {
        pick("«\(name)» уже є в цьому колі.", "“\(name)” is already on this wheel.")
    }
    static func recovered(_ backup: String) -> String {
        pick("Відновлено початкове меню. Попередній файл збережено як \(backup).",
             "Restored the default menu. Your previous settings are in \(backup).")
    }
    static func keyboardError(_ code: Int32) -> String {
        pick("macOS не підключила клавіатуру до Tosen (\(code)).",
             "macOS couldn’t set up keyboard shortcuts for Tosen (\(code)).")
    }
    static func busy(_ name: String) -> String {
        pick("Комбінацію \(name) уже зайнято. Спробуй іншу.", "\(name) is already in use. Choose another shortcut.")
    }
    static func registration(_ name: String, _ code: Int32) -> String {
        pick("macOS не зареєструвала \(name) (код \(code)). Вибери іншу комбінацію.",
             "macOS couldn’t register \(name) (code \(code)). Choose another shortcut.")
    }
}

extension Entry {
    // 1.0.1 saved the starter names as ordinary strings. Recognize only matching
    // built-in app paths and the original Utilities folder, never arbitrary labels.
    private static let names: [String:(uk:String,en:String)] = [
        "/System/Applications/Notes.app": ("Нотатки","Notes"),
        "/System/Applications/Calculator.app": ("Калькулятор","Calculator"),
        "/System/Applications/Music.app": ("Музика","Music"),
        "/System/Applications/Utilities/Terminal.app": ("Термінал","Terminal"),
        "/System/Applications/Utilities/Activity Monitor.app": ("Монітор активності","Activity Monitor"),
        "/System/Applications/System Settings.app": ("Системні параметри","System Settings")
    ]
    var displayName: String {
        guard customLabel != true else { return name }
        if let path, let pair = Self.names[path], name == pair.uk || name == pair.en {
            return L.pick(pair.uk, pair.en)
        }
        if folder, name == "Утиліти", customLabel == false ||
            children.contains(where: { $0.path?.hasPrefix("/System/Applications/Utilities/") == true }) {
            return L.utilities
        }
        return name
    }
}
