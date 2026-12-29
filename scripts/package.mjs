// Run from the project root. All simulated installs use a fresh, unique App ID.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const cache = resolve('.cache')
const output = resolve('src-tauri/target/release/bundle/nsis')
const target = resolve('release/Tosen-Setup.exe')
const exe = resolve('src-tauri/target/release/tosen.exe')
const conf = JSON.parse(readFileSync('src-tauri/tauri.conf.json','utf8'))
process.env.CARGO_HOME = join(cache,'cargo')
process.env.CARGO_NET_OFFLINE='true'
mkdirSync('release',{recursive:true})
assert.ok(existsSync(exe),'Run Build.cmd before packaging')
const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')
function run(file,args,timeout=120000) {
  const r=spawnSync(file,args,{stdio:'inherit',timeout,windowsHide:true})
  if (r.error) throw r.error
  assert.equal(r.status,0,file+' failed with status '+r.status)
}
function bundle(extra) {
  const args=[cli,'bundle','--bundles','nsis','--ci']
  // The first bundle stamps the NSIS marker into the build in place.
  // Further packages reuse that same binary without attempting a second patch.
  if(extra || readFileSync(exe).includes(Buffer.from('__TAURI_BUNDLE_TYPE_VAR_NSS'))) args.push('--no-binary-patching')
  if(extra) {
    const filename=join(cache,'installer-smoke.json')
    writeFileSync(filename,JSON.stringify(extra))
    args.push('--config',filename)
  }
  run(process.execPath,args)
  const {productName,version}=extra||conf
  const pkg=join(output,productName+'_'+version+'_x64-setup.exe')
  assert.ok(statSync(pkg).size>100000,'No installer output')
  return pkg
}
function waitUntil(fn) {
  for(let i=0;i<150;i++){
    if(fn()) return
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100)
  }
  throw Error('Timed out waiting for uninstall')
}
function verifyLifecycle(){
  const suffix=randomUUID().replaceAll('-','')
  const productName='TosenQA'+suffix
  const identifier='app.tosen.qa'+suffix
  const dir=join(cache,productName)
  const data=join(process.env.APPDATA,identifier)
  const config=join(data,'config.json')
  const uninstall=join(dir,'uninstall.exe')
  const installed=join(dir,'tosen.exe')
  assert.ok(!existsSync(dir)&& !existsSync(data) && !existsSync(join(process.env.LOCALAPPDATA,identifier)))
  const variant=version=>({productName,identifier,version,bundle:{publisher:productName,windows:{nsis:{displayLanguageSelector:false}}}})
  const old=bundle(variant('0.9.0'))
  const next=bundle(variant(conf.version))
  function installedVersion(version) {
    assert.ok(existsSync(uninstall)&&existsSync(installed))
    const result=spawnSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\'+productName,'/v','DisplayVersion','/reg:64'],{encoding:'utf8',windowsHide:true})
    assert.ok(result.stdout.includes(version),'Uninstall registration missing version '+version)
    assert.equal(statSync(installed).size,statSync(exe).size)
  }
  function remove(erase){
    run(uninstall,erase?['/S','/DELETEAPPDATA']:['/S'])
    waitUntil(()=>!existsSync(installed)&&!existsSync(uninstall))
  }
  const sentinel=JSON.stringify({shortcut:'Ctrl+Shift+KeyQ',items:[]})
  try {
    run(old,['/S','/NS','/D='+dir])
    installedVersion('0.9.0')
    console.log('PASS fresh install and Programs registration')
    mkdirSync(data)
    writeFileSync(config,sentinel,{flag:'wx'})
    run(next,['/S','/NS','/UPDATE','/D='+dir])
    installedVersion(conf.version)
    assert.equal(readFileSync(config,'utf8'),sentinel)
    console.log('PASS update preserves configuration')
    remove(false)
    assert.equal(readFileSync(config,'utf8'),sentinel)
    console.log('PASS uninstall keeps data')
    run(next,['/S','/NS','/D='+dir])
    installedVersion(conf.version)
    remove(true)
    waitUntil(()=>!existsSync(data))
    console.log('PASS uninstall with data removal')
  } finally {
    if(existsSync(uninstall))remove(true)
  }
}
copyFileSync(bundle(),target)
console.log('READY '+target)
if(process.argv.includes('--verify'))verifyLifecycle()
console.log('Done')

