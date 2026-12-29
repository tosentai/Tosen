@echo off
cd /d "%~dp0"
set "CARGO_HOME=%CD%\.cache\cargo"
cargo fetch --manifest-path src-tauri\Cargo.toml --target x86_64-pc-windows-msvc
if errorlevel 1 (
  echo Could not download dependencies. Please share the error.
) else (
  echo Tosen dependencies ready.
)
pause
