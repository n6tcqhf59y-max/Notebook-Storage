#!/usr/bin/env node
/*
 * 开发运行时的品牌化：让 `electron .` 在任务栏和任务管理器里显示成「笔记收纳」。
 *
 * 为什么必须做这一步：开发模式下应用跑的是 node_modules/electron/dist/electron.exe，
 * 而 **Windows 任务栏的图标取自 exe 的 PE 图标资源，不是 BrowserWindow 的
 * `icon:`**。只设 `icon:` 的话，任务栏上显示的仍然是 Electron 的原子图标
 * （已实测）。打包版本不受影响——electron-builder 会自己改名并 rcedit。
 *
 * 三件事：复制 electron.exe -> Jot.exe、rcedit 图标与版本字符串、
 * 把 path.txt 指向副本。由 postinstall 调用，幂等，--force 可强制重做。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const ROOT = path.join(__dirname, '..')
const DIST = path.join(ROOT, 'node_modules', 'electron', 'dist')
const SRC_EXE = path.join(DIST, 'electron.exe')
const OUT_EXE = path.join(DIST, 'Jot.exe')
const PATH_TXT = path.join(ROOT, 'node_modules', 'electron', 'path.txt')
// 多尺寸 ICO，16~256 每个尺寸都是 appicon.png（1024px 肥皂泡图标）预先缩放好的。
const ICO = path.join(ROOT, 'appicon.ico')
// 显示名。exe 文件名仍叫 Jot.exe：path.txt 和各处启动器都按这个名字找，改中文文件名没收益只添风险。
const NAME = '笔记收纳'
const RCEDIT = path.join(ROOT, 'node_modules', 'electron-winstaller', 'vendor', 'rcedit.exe')

const log = (...a) => console.log('[brand]', ...a)

if (process.platform !== 'win32') { log('not Windows, nothing to do'); process.exit(0) }
if (!fs.existsSync(SRC_EXE)) { log('no electron.exe yet, skipping'); process.exit(0) }
if (!fs.existsSync(RCEDIT)) { log('rcedit.exe missing, skipping'); process.exit(0) }
if (!fs.existsSync(ICO)) { log('appicon.ico missing, skipping'); process.exit(0) }

try {
  const fresh = fs.existsSync(OUT_EXE) &&
    fs.statSync(OUT_EXE).mtimeMs >= fs.statSync(SRC_EXE).mtimeMs &&
    fs.statSync(OUT_EXE).mtimeMs >= fs.statSync(ICO).mtimeMs
  if (fresh && !process.argv.includes('--force')) {
    log('Jot.exe already branded, skipping (pass --force to redo)')
  } else {
    // rcedit.exe 走 ANSI 文件 API，路径里有中文（项目目录叫「笔记收纳」）
    // 就报 "Unable to load file"。所以 exe 和 ico 先复制到纯 ASCII 的临时目录
    // 里改，改完再整份复制回来。
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-'))
    const tmpExe = path.join(tmpDir, 'app.exe')
    const tmpIco = path.join(tmpDir, 'app.ico')
    fs.copyFileSync(SRC_EXE, tmpExe)
    fs.copyFileSync(ICO, tmpIco)
    const version = require(path.join(ROOT, 'package.json')).version
    execFileSync(RCEDIT, [
      tmpExe,
      '--set-icon', tmpIco,
      '--set-version-string', 'CompanyName', NAME,
      '--set-version-string', 'ProductName', NAME,
      '--set-version-string', 'FileDescription', NAME,   // <- 任务管理器那一行的标签
      '--set-version-string', 'InternalName', NAME,
      '--set-version-string', 'OriginalFilename', 'Jot.exe',
      '--set-version-string', 'LegalCopyright', NAME,
      '--set-file-version', version,
      '--set-product-version', version,
    ], { stdio: 'inherit' })
    fs.copyFileSync(tmpExe, OUT_EXE)
    fs.rmSync(tmpDir, { recursive: true, force: true })
    log('Jot.exe branded')
  }
  if (fs.readFileSync(PATH_TXT, 'utf8').trim() !== 'Jot.exe') {
    fs.writeFileSync(PATH_TXT, 'Jot.exe')
    log('path.txt -> Jot.exe')
  }
} catch (e) {
  log('branding failed (dev exe stays "Electron"):', e.message)
}
