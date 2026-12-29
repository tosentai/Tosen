@echo off
setlocal
cd /d "%~dp0"
set "CARGO_HOME=%CD%\.cache\cargo"
set "npm_config_cache=%CD%\.cache\npm"
call npm.cmd install --no-fund --no-audit --ignore-scripts
if errorlevel 1 goto failed
cargo info tauri-bundler@2 --registry crates-io > .cache\bundler-info.txt 2>&1
if errorlevel 1 cargo info tauri-bundler --registry crates-io > .cache\bundler-info.txt 2>&1
call node_modules\.bin\tauri.cmd bundle --debug --bundles nsis > .cache\bundle-prep.log 2>&1
type .cache\bundle-prep.log
if errorlevel 1 goto failed
echo Tosen tools ready. No installation was run.
goto done
:failed
echo See the error above.
:done
pause
