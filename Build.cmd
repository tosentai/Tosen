@echo off
setlocal
cd /d "%~dp0"
set "CARGO_HOME=%CD%\.cache\cargo"
node scripts\build.mjs || exit /b 1
cargo build --release --locked --manifest-path src-tauri\Cargo.toml || exit /b 1
if not exist release mkdir release
copy /Y src-tauri\target\release\tosen.exe release\Tosen.exe >nul || exit /b 1
echo %CD%\release\Tosen.exe
