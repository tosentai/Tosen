use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    Uk,
    En,
}

// Also used from the Windows callbacks and panic handler where locking
// the config or accessing a webview would be unsafe.
static ENGLISH: AtomicBool = AtomicBool::new(false);

impl Language {
    pub fn activate(self) {
        ENGLISH.store(self == Self::En, Ordering::Relaxed);
    }
}

pub fn t(uk: &'static str, en: &'static str) -> &'static str {
    if ENGLISH.load(Ordering::Relaxed) { en } else { uk }
}

pub fn code() -> &'static str {
    t("uk", "en")
}

// Keep both format strings checked by the compiler, including named captures.
macro_rules! tr_format {
    ($uk:literal, $en:literal $(, $arg:expr)* $(,)?) => {
        if $crate::language::code() == "en" {
            format!($en $(, $arg)*)
        } else {
            format!($uk $(, $arg)*)
        }
    };
}
pub(crate) use tr_format;
