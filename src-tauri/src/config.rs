use crate::language::{t, tr_format};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use windows_sys::Win32::Storage::FileSystem::{
    MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
};

const FILE_NAME: &str = "config.json";
const MAX_CONFIG_BYTES: usize = 16 * 1024 * 1024;
const MAX_ITEMS: usize = 8;
const MAX_DEPTH: usize = 5;
const MAX_NAME_CHARS: usize = 64;
static CONFIG_IO: Mutex<()> = Mutex::new(());
static FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Config {
    #[serde(default)]
    pub language: crate::language::Language,
    pub shortcut: String,
    pub items: Vec<Item>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct Item {
    pub name: String,
    pub path: Option<String>,
    #[serde(default)]
    pub children: Vec<Item>,
}

const STARTERS: [(&str, &str, &str); 3] = [
    ("Блокнот", "Notepad", r"System32\notepad.exe"),
    ("Калькулятор", "Calculator", r"System32\calc.exe"),
    ("Провідник", "File Explorer", "explorer.exe"),
];

// Only localize the original starter labels. Never rewrite user-supplied names.
impl Item {
    pub fn english_name(&self) -> Option<&'static str> {
        let path = self.path.as_deref()?;
        STARTERS.iter().find_map(|&(uk, en, file)| {
            (self.name == uk && windows_root().join(file).to_string_lossy().eq_ignore_ascii_case(path))
                .then_some(en)
        })
    }
}

fn windows_root() -> PathBuf {
    std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"))
}

impl Default for Config {
    fn default() -> Self {
        let root = windows_root();
        let items = STARTERS
            .into_iter()
            .map(|(name, _, file)| Item {
                name: name.into(),
                path: Some(root.join(file).to_string_lossy().into_owned()),
                children: Vec::new(),
            })
            .collect();
        Self {
            language: Default::default(),
            shortcut: "Ctrl+Alt+Space".into(),
            items,
        }
    }
}

pub fn validate(config: &Config) -> Result<(), String> {
    crate::hotkey::parse(&config.shortcut)?;
    validate_items(&config.items, 1)
}

fn validate_items(items: &[Item], depth: usize) -> Result<(), String> {
    if items.len() > MAX_ITEMS {
        return Err(tr_format!(
            "У кожному кільці може бути до {MAX_ITEMS} пунктів.", "Each ring can contain up to {MAX_ITEMS} items."
        ));
    }
    for item in items {
        if item.name.trim().is_empty()
            || item.name.chars().count() > MAX_NAME_CHARS
            || item.name.chars().any(char::is_control)
        {
            return Err(tr_format!(
                "Назва має містити від 1 до {MAX_NAME_CHARS} символів.", "Names must contain 1 to {MAX_NAME_CHARS} characters."
            ));
        }
        if let Some(path) = &item.path {
            if !item.children.is_empty() {
                return Err(tr_format!(
                    "Пункт «{}» одночасно містить шлях і вкладені пункти.", "“{}” cannot have both a path and nested items.",
                    item.name
                ));
            }
            crate::launcher::app_path(path).map_err(|error| format!("«{}». {error}", item.name))?;
        } else if !item.children.is_empty() {
            if depth >= MAX_DEPTH {
                return Err(tr_format!("Меню підтримує до {MAX_DEPTH} рівнів вкладення.", "Menus support up to {MAX_DEPTH} levels."));
            }
            validate_items(&item.children, depth + 1)?;
        }
    }
    Ok(())
}

pub fn load(dir: &Path) -> Result<Config, String> {
    let _guard = CONFIG_IO.lock().unwrap_or_else(|error| error.into_inner());
    let path = dir.join(FILE_NAME);
    let file = match File::open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return restore_defaults(dir),
        Err(error) => return Err(tr_format!("Не вдалося відкрити файл налаштувань. {error}", "Could not open the settings file. {error}")),
    };

    let mut contents = Vec::new();
    file.take(MAX_CONFIG_BYTES as u64 + 1)
        .read_to_end(&mut contents)
        .map_err(|error| tr_format!("Не вдалося прочитати файл налаштувань. {error}", "Could not read the settings file. {error}"))?;
    match decode(&contents) {
        Ok(config) => Ok(config),
        Err(error) => {
            let backup = backup_broken(dir, &path)
                .map_err(|error| tr_format!("Не вдалося зберегти пошкоджені налаштування. {error}", "Could not back up the damaged settings file. {error}"))?;
            crate::log(&format!(
                "config recovery: {error}; backup={}",
                backup.display()
            ));
            restore_defaults(dir)
        }
    }
}

fn decode(contents: &[u8]) -> Result<Config, String> {
    if contents.len() > MAX_CONFIG_BYTES {
        return Err(t("Файл налаштувань завеликий.", "The settings file is too large.").into());
    }
    let contents = contents.strip_prefix(b"\xef\xbb\xbf").unwrap_or(contents);
    let config = serde_json::from_slice(contents).map_err(|error| error.to_string())?;
    validate(&config)?;
    Ok(config)
}

fn restore_defaults(dir: &Path) -> Result<Config, String> {
    let config = Config::default();
    write_config(dir, &config)?;
    Ok(config)
}

pub fn save(dir: &Path, config: &Config) -> Result<(), String> {
    validate(config)?;
    let _guard = CONFIG_IO.lock().unwrap_or_else(|error| error.into_inner());
    write_config(dir, config)
}

fn write_config(dir: &Path, config: &Config) -> Result<(), String> {
    let mut bytes = serde_json::to_vec_pretty(config).map_err(|error| error.to_string())?;
    bytes.push(b'\n');
    if bytes.len() > MAX_CONFIG_BYTES {
        return Err(t("Файл налаштувань завеликий.", "The settings file is too large.").into());
    }
    write_atomic(dir, &bytes).map_err(|error| tr_format!("Не вдалося зберегти налаштування. {error}", "Could not save settings. {error}"))
}

fn write_atomic(dir: &Path, contents: &[u8]) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let (temp, mut file) = loop {
        let candidate = dir.join(format!("config.{}.tmp", unique_suffix()));
        match File::create_new(&candidate) {
            Ok(file) => break (candidate, file),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    };
    let written = file.write_all(contents).and_then(|()| file.sync_all());
    drop(file);
    let result = written.and_then(|()| move_file(&temp, &dir.join(FILE_NAME), true));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn backup_broken(dir: &Path, source: &Path) -> io::Result<PathBuf> {
    loop {
        let candidate = dir.join(format!("config.broken-{}.json", unique_suffix()));
        match move_file(source, &candidate, false) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
}

fn unique_suffix() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let process = std::process::id();
    let sequence = FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!("{millis}-{process}-{sequence}")
}

fn move_file(from: &Path, to: &Path, replace: bool) -> io::Result<()> {
    let from = from
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    let to = to.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let mut flags = MOVEFILE_WRITE_THROUGH;
    if replace {
        flags |= MOVEFILE_REPLACE_EXISTING;
    }
    // The files are on the same volume and the replacement has already been synced.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), flags) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TestDir(PathBuf);

    impl TestDir {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("tosen-config-{}", unique_suffix()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn folder(children: Vec<Item>) -> Item {
        Item {
            name: "Папка".into(),
            path: None,
            children,
        }
    }

    #[test]
    fn creates_defaults_and_round_trips_an_empty_menu() {
        let dir = TestDir::new();
        let defaults = Config::default();
        assert_eq!(load(&dir.0).unwrap(), defaults);
        assert!(dir.0.join(FILE_NAME).is_file());
        let empty = Config {
            items: vec![],
            ..defaults
        };
        save(&dir.0, &empty).unwrap();
        assert_eq!(load(&dir.0).unwrap(), empty);
    }

    #[test]
    fn language_survives_restart_and_does_not_rename_programs() {
        use crate::language::Language;
        let dir = TestDir::new();
        let mut cfg = Config::default();
        assert_eq!(cfg.items[0].english_name(), Some("Notepad"));
        cfg.items[1].name = "Мої розрахунки".into();
        assert_eq!(cfg.items[1].english_name(), None);
        cfg.items[2].path = Some(r"C:\Tools\explorer.exe".into());
        assert_eq!(cfg.items[2].english_name(), None);
        cfg.language = Language::En;
        save(&dir.0, &cfg).unwrap();
        assert_eq!(load(&dir.0).unwrap(), cfg);
        assert_eq!(cfg.items[0].name, "Блокнот");
    }

    #[test]
    fn preserves_every_broken_file() {
        let dir = TestDir::new();
        for bytes in [
            b"{bad json".as_slice(),
            b"[\"different invalid shape\"]".as_slice(),
        ] {
            fs::write(dir.0.join(FILE_NAME), bytes).unwrap();
            assert_eq!(load(&dir.0).unwrap(), Config::default());
        }
        let mut backups: Vec<_> = fs::read_dir(&dir.0)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .filter(|path| {
                path.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("config.broken-")
            })
            .map(|path| fs::read(path).unwrap())
            .collect();
        backups.sort();
        assert_eq!(
            backups,
            [
                b"[\"different invalid shape\"]".to_vec(),
                b"{bad json".to_vec()
            ]
        );
    }

    #[test]
    fn enforces_ring_breadth_and_depth() {
        let mut config = Config {
            items: vec![folder(vec![]); MAX_ITEMS],
            ..Config::default()
        };
        assert!(validate(&config).is_ok());
        config.items.push(folder(vec![]));
        assert!(validate(&config).is_err());

        let nested = (1..MAX_DEPTH).fold(folder(vec![]), |child, _| folder(vec![child]));
        config.items = vec![nested];
        assert!(validate(&config).is_ok());
        config.items = vec![folder(config.items)];
        assert!(validate(&config).is_err());
    }

    #[test]
    fn accepts_missing_executable_and_legacy_items_without_children() {
        let config = decode(
            br#"{"shortcut":"Ctrl+Alt+Space","items":[{"name":"App","path":"C:\\missing.lnk"}]}"#,
        )
        .unwrap();
        assert_eq!(config.language, crate::language::Language::Uk);
        assert_eq!(config.items[0].path.as_deref(), Some(r"C:\missing.lnk"));
        assert!(config.items[0].children.is_empty());
    }
}
