const { app, BrowserWindow, ipcMain, screen, desktopCapturer, clipboard, nativeImage, powerMonitor, shell, net } = require('electron');

// 锁要在后面加载 koffi、壁纸之前拿走。第二次点击如果赶在窗口创建之前，
// 只记下来，等窗口一建出来就显示；以前这里直接 return，那些点击就丢了，
// 窗口又是 show:false，人就只能一直点到某一次正好赶上。
let pendingReveal = false;
const earlyArgvs = [];
let onSecondInstance = null;
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.exit(0);
app.on('second-instance', (_e, argv) => {
  pendingReveal = true;
  if (Array.isArray(argv)) earlyArgvs.push(argv);
  if (onSecondInstance) onSecondInstance();
});

const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');
const { fork } = require('child_process');
const { TEXT_EXTENSIONS, collectOpenFiles, associationStatus, isPackedAsar } = require('./file-assoc');

if (process.platform === 'win32') {
  try { app.setAppUserModelId('com.zhaoyang.text-manager'); } catch (_) {}
}

const SCHEMA_VERSION = 1;
const USER_DATA_DIR = app.getPath('userData');
const SETTINGS_PATH = path.join(USER_DATA_DIR, 'settings.json');
const NOTES_PATH = path.join(USER_DATA_DIR, 'notes.json');
const TMP_PATH = `${NOTES_PATH}.tmp`;
const BACKUP_DIR = path.join(USER_DATA_DIR, 'backups');
const LOG_PATH = path.join(USER_DATA_DIR, 'error.log');
const MAX_BACKUPS = 30;
const BACKUP_MIN_INTERVAL_MS = 5 * 60 * 1000;

let lastBackupAt = 0;

function logError(context, err) {
  const line = `[${new Date().toISOString()}] ${context}: ${(err && err.stack) || err}\n`;
  fsSync.appendFile(LOG_PATH, line, () => {});
}

// 未来数据结构变化时，在这里按 version 逐级迁移，而不是让新代码直接读旧格式。
function migrate(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.notes)) {
    return { version: SCHEMA_VERSION, notes: [], folders: [] };
  }
  return { version: SCHEMA_VERSION, notes: data.notes, folders: Array.isArray(data.folders) ? data.folders : [] };
}

async function ensureDirs() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
}

async function pruneBackups() {
  try {
    const files = (await fs.readdir(BACKUP_DIR))
      .filter((f) => f.startsWith('notes-') && f.endsWith('.json'))
      .sort();
    const excess = files.length - MAX_BACKUPS;
    if (excess > 0) {
      await Promise.all(files.slice(0, excess).map((f) => fs.unlink(path.join(BACKUP_DIR, f)).catch(() => {})));
    }
  } catch (err) {
    logError('pruneBackups', err);
  }
}

// 保存前把当前磁盘上的旧文件先快照一份，这样即使新代码把数据写坏，也能从 backups/ 里找回上一份。
async function backupCurrentFile(force) {
  const now = Date.now();
  if (!force && now - lastBackupAt < BACKUP_MIN_INTERVAL_MS) return;
  try {
    await fs.access(NOTES_PATH);
  } catch {
    return;
  }
  try {
    await ensureDirs();
    const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
    await fs.copyFile(NOTES_PATH, path.join(BACKUP_DIR, `notes-${stamp}.json`));
    lastBackupAt = now;
    await pruneBackups();
  } catch (err) {
    logError('backupCurrentFile', err);
  }
}

async function loadNotes() {
  await ensureDirs();
  // 每次启动先快照一次：如果这一次启动用的是改过数据结构的新版本，
  // 旧格式文件在被覆盖前已经有备份可以恢复。
  await backupCurrentFile(true);

  let raw;
  try {
    raw = await fs.readFile(NOTES_PATH, 'utf-8');
  } catch (err) {
    if (err.code === 'ENOENT') return { version: SCHEMA_VERSION, notes: [], folders: [] };
    logError('loadNotes:readFile', err);
    return { version: SCHEMA_VERSION, notes: [], folders: [] };
  }

  try {
    return migrate(JSON.parse(raw));
  } catch (err) {
    logError('loadNotes:parse', err);
    // JSON 损坏时不要直接丢弃，先把原文件保留到 backups/ 里供人工找回。
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      await fs.copyFile(NOTES_PATH, path.join(BACKUP_DIR, `notes-corrupt-${stamp}.json`));
    } catch (copyErr) {
      logError('loadNotes:preserveCorrupt', copyErr);
    }
    return { version: SCHEMA_VERSION, notes: [], folders: [] };
  }
}

async function saveNotes(data) {
  await ensureDirs();
  await backupCurrentFile(false);
  const payload = {
    version: SCHEMA_VERSION,
    notes: Array.isArray(data.notes) ? data.notes : [],
    folders: Array.isArray(data.folders) ? data.folders : [],
  };
  const json = JSON.stringify(payload, null, 2);
  try {
    // 先写临时文件再 rename，避免写到一半时崩溃/断电导致 notes.json 本身损坏。
    await fs.writeFile(TMP_PATH, json, 'utf-8');
    await fs.rename(TMP_PATH, NOTES_PATH);
  } catch (err) {
    logError('saveNotes', err);
    throw err;
  }
}

// ===========================================================================
// 窗口设置持久化
// ===========================================================================
// notes.json 存的是用户数据，出错要能恢复，所以有备份和原子写；
// settings.json 只是窗口尺寸这类界面偏好，丢了重开一次就重建，
// 因此刻意用最朴素的同步读写，不掺进上面那套备份机制里。
function loadSettings() {
  try {
    const s = JSON.parse(fsSync.readFileSync(SETTINGS_PATH, 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch {
    return {};
  }
}

function saveSettings(patch) {
  try {
    fsSync.writeFileSync(SETTINGS_PATH, JSON.stringify({ ...loadSettings(), ...patch }, null, 2), 'utf8');
  } catch (err) {
    logError('saveSettings', err);
  }
}

// 存下来的窗口矩形可能指向一块已经不存在的屏幕（笔记本拔掉外接屏是常态），
// 直接拿去开窗会把窗口放到看不见的地方，用户以为程序没启动。
// 所以要求它跟某块现存屏幕的工作区有足够的交集，否则退回默认尺寸让系统居中。
function sanitizeBounds(b) {
  if (!b || typeof b.x !== 'number' || typeof b.y !== 'number'
      || typeof b.width !== 'number' || typeof b.height !== 'number') return null;
  if (b.width < 200 || b.height < 150) return null;
  const visible = screen.getAllDisplays().some((d) => {
    const wa = d.workArea;
    const ox = Math.min(b.x + b.width, wa.x + wa.width) - Math.max(b.x, wa.x);
    const oy = Math.min(b.y + b.height, wa.y + wa.height) - Math.max(b.y, wa.y);
    // 至少露出 120x60，够用户看见并拖回来。
    return ox > 120 && oy > 60;
  });
  return visible ? b : null;
}

// ===========================================================================
// 玻璃背景：截屏 → 渲染层
// ===========================================================================
// transparent:true 的窗口，其"背后"的桌面根本不在 Chromium 的合成树里，
// 所以 CSS 的 backdrop-filter 没有任何东西可以模糊——它在这种窗口上是空转的。
// 想要真磨砂，只能自己把桌面截下来送进页面，让页面去糊这张图。
// 这是 ClaudeZy 的做法，也是本项目现在这套的由来。

const WDA_NONE = 0x00000000;
// Electron 自带的 setContentProtection() 用的是 WDA_MONITOR，它把窗口在所有
// 截屏里画成纯黑——我们自己的截屏于是拿到一块黑洞，玻璃里就是黑的。
// 需要的是 WDA_EXCLUDEFROMCAPTURE（Win10 2004+）：窗口被整个跳过，
// 截到的是它背后真实的画面。Electron 没有暴露这个值，只能直接调 user32。
const WDA_EXCLUDEFROMCAPTURE = 0x00000011;

let setWindowDisplayAffinity = null;
let getForegroundWindow = null;
let getWindowRect = null;
let getSystemMetrics = null;
try {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  setWindowDisplayAffinity = user32.func(
    'int __stdcall SetWindowDisplayAffinity(uint64_t hWnd, uint32_t dwAffinity)'
  );
  getForegroundWindow = user32.func('uint64_t __stdcall GetForegroundWindow()');
  const RECT = koffi.struct('RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
  getWindowRect = user32.func('int __stdcall GetWindowRect(uint64_t hWnd, _Out_ RECT* r)');
  getSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');
} catch (err) {
  // 拿不到 FFI 不是致命错误：玻璃会退化成"截图里带着自己"，
  // 视觉上是套娃，但程序仍可用。记一条日志便于事后判断。
  logError('koffi:load', err);
}

// 远程桌面会话。远程连过来时，玻璃这套东西的代价全落在带宽上：
// 每次刷新都要把一整屏的画面重新编码传过去，而远端看到的还是一样的糊。
// 所以远程时干脆不截屏，渲染层退化成素色面板。
const SM_REMOTESESSION = 0x1000;
let remoteMode = false;
function detectRemote() {
  if (!getSystemMetrics) return false;
  try {
    return getSystemMetrics(SM_REMOTESESSION) !== 0;
  } catch {
    return false;
  }
}

function setAffinity(win, value) {
  if (!setWindowDisplayAffinity || !win || win.isDestroyed()) return false;
  try {
    const hbuf = win.getNativeWindowHandle();
    const hwnd = hbuf.length >= 8 ? hbuf.readBigUInt64LE(0) : BigInt(hbuf.readUInt32LE(0));
    return !!setWindowDisplayAffinity(hwnd, value);
  } catch (err) {
    logError('setAffinity', err);
    return false;
  }
}

// DWM 需要一两帧才会真正按新的 affinity 出图，太早截会把自己拍进去。
const AFFINITY_SETTLE_MS = 30;
// 两次截屏的最小间隔。焦点来回切换时不能每次都去开一次"排除窗口"。
const SNAPSHOT_THROTTLE_MS = 3000;
// 背景来源（2026-10-03，跟 Claude Code 同步）：
//   'wallpaper' —— 按系统壁纸设置重新拼出这块屏的纯壁纸（wallpaper-bg.js）：
//                  身后的窗口、桌面图标都不出现；也不截屏，所以没有排除窗口期。
//   'screen'    —— 原来的 desktopCapturer 截屏，代码原样保留；
//                  设环境变量 GLASS_BG_SOURCE=screen 切回去。
const BG_SOURCE = process.env.GLASS_BG_SOURCE === 'screen' ? 'screen' : 'wallpaper';
const wallpaperBg = require('./wallpaper-bg');
// 壁纸模式：上次发出去的那张图的指纹，和正在合成的这张的指纹。见 wallpaper-bg.js 的 virtualKey()。
let wpLastKey = '';
let wpPendingKey = '';
// 获得焦点后先停留这么久再截。用户连续按截图热键时，我们的排除窗口最可能
// 撞上的就是焦点刚回来的那一刻；等一下能把它挪出那个时刻，而且期间只要
// 再失焦一次，计时器就被取消，通常根本不会触发。
const FOCUS_DWELL_MS = 1200;
// "用户离开后再没回来"的兜底：背后的画面变了但没有任何可观察的事件
// （比如别的程序自己关了个窗口），否则玻璃会一直折射一张过期的桌面。
const BLUR_BACKSTOP_MS = 3000;

let win = null;
// 最近一次成功截屏的元信息。texW/texH 必须是 thumbnail 实际返回的尺寸，
// 不能用 size*scaleFactor 算——desktopCapturer 的 thumbnailSize 是一个
// **上限**而不是精确值（请求 4096x4096，1920x1080 的屏会返回 4096x2304），
// 差一点点比例，shader 采样就整体歪掉。
let lastSnap = { displayId: null, texW: 0, texH: 0 };
let snapshotInFlight = null;
let snapLastAt = 0;
let snapThrottleTimer = null;
let snapLastHash = '';

function currentDisplay() {
  if (!win || win.isDestroyed()) return screen.getPrimaryDisplay();
  const b = win.getBounds();
  return screen.getDisplayNearestPoint({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
}

async function doCapture() {
  // 壁纸模式：合成而不是截屏，下面那套排除/恢复全部用不上。
  if (BG_SOURCE === 'wallpaper') {
    try {
      // 一张贴图覆盖**所有屏幕**，按窗口在整个桌面上的物理位置去采样
      // （见 geometry()）：放副屏、拖着跨屏、横跨两块屏都对，跨屏也不用重拼。
      // displayId 固定 'virtual'，渲染层的「图属于当前屏」检查因此永远成立。
      // getVirtual()：按壁纸指纹缓存（内存 + 几个玻璃软件共用的磁盘缓存），
      // 只有壁纸或屏幕布局真的变了才重新合成。
      const v = wallpaperBg.getVirtual();
      wpPendingKey = v.key;
      return { dataURL: v.dataURL, texW: v.rect.width, texH: v.rect.height, displayId: 'virtual' };
    } catch (err) {
      logError('composeWallpaper', err);
      return null;
    }
  }
  const excludable = !!setWindowDisplayAffinity && win && !win.isDestroyed() && win.isVisible();
  let excluded = false;
  try {
    if (excludable) {
      // 截图里绝不能有我们自己：shader 是按屏幕绝对坐标去采样这张图的，
      // 采到的正好是我们占的那块矩形。一旦把自己拍进去，玻璃就在折射
      // 自己的上一帧，每刷新一次就多套一层。
      excluded = setAffinity(win, WDA_EXCLUDEFROMCAPTURE);
      if (excluded) await new Promise((r) => setTimeout(r, AFFINITY_SETTLE_MS));
    }

    const d = currentDisplay();
    // 按**窗口所在这块屏**的物理分辨率去截，而不是主屏。两块屏分辨率或
    // 缩放不同的时候（本机就是 1920x1080@1x + 2880x1800@2x），按主屏
    // 尺寸请求会让另一块屏的画面被拉伸，玻璃里的桌面就是变形的。
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor),
      },
    });
    const source = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];

    // 先恢复可见性，再做编码。编码是纯 CPU 活，图已经拿到手了，
    // 没必要让"用户自己截屏看不到我们"这个窗口期白白拉长。
    if (excluded) { setAffinity(win, WDA_NONE); excluded = false; }

    if (!source || !source.thumbnail) return null;
    const img = source.thumbnail;
    const size = img.getSize();
    // JPEG 而不是 PNG：整屏 PNG 动辄几 MB，这串东西每次刷新都要过一次 IPC
    // 再在渲染层解码。图最终是要透过玻璃折射的，q90 与无损肉眼无从分辨，
    // 但编码时间和体积都小一个数量级。
    const dataURL = 'data:image/jpeg;base64,' + img.toJPEG(90).toString('base64');
    return { dataURL, texW: size.width, texH: size.height, displayId: d.id };
  } catch (err) {
    logError('doCapture', err);
    return null;
  } finally {
    // 任何路径都不能让窗口停在"被排除"的状态，否则用户自己的截图工具
    // 从此永远拍不到这个程序。
    if (excluded) setAffinity(win, WDA_NONE);
  }
}

// 所有刷新触发点都走这里，节流因此是全局的：两个触发同时认为背景过期了，
// 也只该付出一次排除窗口的代价。
function requestSnapshot(reason) {
  if (!win || win.isDestroyed()) return;
  // 远程会话只挡截屏：壁纸是静态的一张图，发一次就不会再变，远程下照样给。
  if (remoteMode && BG_SOURCE !== 'wallpaper') return;
  if (snapshotInFlight) return;
  // 壁纸模式：焦点/身后窗口/心跳/跨屏这些触发照旧会来，但贴图已经覆盖整个
  // 桌面，只有壁纸本身和屏幕布局要紧——都没变就跳过。首次加载、手动刷新放行
  // （渲染层可能刚丢了纹理）；屏幕变了但指纹没变不用重发，屏幕矩形本来就在指纹里。
  if (BG_SOURCE === 'wallpaper' && !/^(first-load|manual)/.test(reason)) {
    let key = '';
    try { key = wallpaperBg.virtualKey(); } catch {}
    if (key && key === wpLastKey) return;
  }

  // 壁纸模式不节流：没有排除窗口期要保护，重复已经被上面的指纹挡住了；
  // 节流只会让「刚发完图渲染层就重载」那次多显示最多 3 秒纯色。
  const since = Date.now() - snapLastAt;
  if (BG_SOURCE !== 'wallpaper' && since < SNAPSHOT_THROTTLE_MS) {
    // 不是丢弃而是推迟：真正变化的画面不能因为来得太密就永远看不到。
    if (!snapThrottleTimer) {
      snapThrottleTimer = setTimeout(() => {
        snapThrottleTimer = null;
        requestSnapshot(reason + '(deferred)');
      }, SNAPSHOT_THROTTLE_MS - since);
    }
    return;
  }

  snapshotInFlight = doCapture().then((snap) => {
    snapLastAt = Date.now();
    // 心跳多数时候拍到的是没变的桌面。JPEG 编码是确定的，哈希相同就是像素
    // 相同——省掉一整屏的 IPC、解码和纹理上传。只有心跳走这条捷径：其它触发
    // 可能紧跟在渲染层重载之后（纹理已丢），必须每次都送到。
    const hash = snap ? require('crypto').createHash('sha1').update(snap.dataURL).digest('hex') : '';
    if (snap && reason.startsWith('heartbeat') && hash === snapLastHash) return;
    if (snap) snapLastHash = hash;
    if (snap && win && !win.isDestroyed()) {
      lastSnap = { displayId: snap.displayId, texW: snap.texW, texH: snap.texH };
      if (BG_SOURCE === 'wallpaper') wpLastKey = wpPendingKey;
      win.webContents.send('glass:snapshot', snap);
      pushGeometry();
    }
  }).finally(() => { snapshotInFlight = null; });
}

// 渲染层的 shader 需要知道：自己这块画布，对应截图里的哪个矩形。
// 全部换算成**当前这块屏的物理像素**，并且以该屏原点为参照——
// 多屏时 getBounds() 给的是跨屏的全局 DIP 坐标，直接乘 scaleFactor 会
// 把另一块屏的偏移也算进去。
function geometry() {
  if (!win || win.isDestroyed()) return null;
  // 最小化时系统把窗口挪到 (-32000,-32000)、尺寸 0×0。把这个推给渲染层，shader
  // 就按屏幕外的位置去采样，被 CLAMP 到壁纸边缘像素——整窗一片纯色；还原时又
  // 不一定有 move 事件把正确位置补回来，于是一直纯色到下次别的推送（失焦兜底）。
  // 所以最小化/隐藏期间不给几何，渲染层继续用最小化前那份。
  if (win.isMinimized() || !win.isVisible()) return null;
  const b = win.getContentBounds();
  const d = currentDisplay();
  const sf = d.scaleFactor;
  // 壁纸模式：贴图是整个虚拟桌面，winPos 取窗口相对桌面原点的物理坐标。
  if (BG_SOURCE === 'wallpaper') {
    const v = wallpaperBg.winPosInVirtual(win, b);
    return {
      winPos: v.winPos,
      winSize: [Math.round(b.width * sf), Math.round(b.height * sf)],
      scaleFactor: sf,
      displayId: 'virtual',
      snapDisplayId: lastSnap.displayId,
      texSize: [lastSnap.texW, lastSnap.texH],
      maximized: win.isMaximized(),
      // 壁纸贴图不会因为远程而过期，渲染层不必把它当不可信降级成纯色。
      remote: false,
    };
  }
  return {
    // 窗口客户区左上角相对该屏原点的物理像素偏移
    winPos: [Math.round((b.x - d.bounds.x) * sf), Math.round((b.y - d.bounds.y) * sf)],
    winSize: [Math.round(b.width * sf), Math.round(b.height * sf)],
    scaleFactor: sf,
    displayId: d.id,
    // 当前手上这张截图属于哪块屏、多大。窗口刚跨屏到还没截新图的那一小段
    // 时间里，displayId 与 snapDisplayId 不相等，渲染层据此知道背景暂不可信。
    snapDisplayId: lastSnap.displayId,
    texSize: [lastSnap.texW, lastSnap.texH],
    maximized: win.isMaximized(),
    remote: remoteMode,
  };
}

// 只靠焦点变化来刷新是不够的：焦点一直在我们身上、而背后那个窗口自己变了
// （视频在放、消息在滚），玻璃就会一直折射一张过期的画面。所以另外盯一下
// 前台窗口是谁——它换人且跟我们有重叠，就认为背后的画面已经不一样了。
let fgTimer = null;
let fgLast = null;
function watchForeground() {
  if (!getForegroundWindow || !getWindowRect) return;
  fgTimer = setInterval(() => {
    if (!win || win.isDestroyed() || remoteMode || !win.isVisible() || win.isMinimized()) return;
    let fg;
    try {
      fg = getForegroundWindow();
    } catch {
      return;
    }
    if (fg === fgLast) return;
    fgLast = fg;
    try {
      const selfBuf = win.getNativeWindowHandle();
      const self = selfBuf.length >= 8 ? selfBuf.readBigUInt64LE(0) : BigInt(selfBuf.readUInt32LE(0));
      // 自己成为前台不算：我们盖住的那块画面不会因为我们自己被点一下而改变。
      if (String(fg) === String(self)) return;
      const a = {};
      const b = {};
      if (!getWindowRect(fg, a) || !getWindowRect(self, b)) return;
      // 不重叠的窗口变化跟我们无关，没必要为它开一次排除窗口。
      const overlap = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      if (overlap) requestSnapshot('foreground-change');
    } catch (err) {
      logError('watchForeground', err);
    }
  }, 500);
}

// --- 身后窗口指纹 -----------------------------------------------------------
// 上面的前台轮询在「我们自己就是前台」时整个不管事——而那恰恰是用户盯着玻璃
// 看的时候。背后的窗口自己开/关/挪/缩放、换文档换标签页，玻璃都停在旧画面上，
// 只能点一下桌面再点回来才刷新。
//
// 这里从自己的 hwnd 沿 z 序往下走（GetWindow(GW_HWNDNEXT)，没有回调，全扫一遍
// 实测 0.19ms），给每个可见、没被 cloak、跟我们重叠的窗口记 hwnd+矩形（几何）
// 和标题（内容的替身：浏览器换标签、编辑器换文件、Excel 换表都会改标题）。
// 读的全是 Win32 状态，不截图。变化要稳定两次轮询才算，拖动/动画途中不触发。
// 几何变了立刻刷；只改标题的限 BW_TITLE_MIN_MS 一次（有的程序标题一直在跳），
// 限流期内挂起、不丢。移植自 Claude Code 外壳的 wireBehindWatch。
const BW_POLL_MS = 500;
const BW_TITLE_MIN_MS = 10000;
const BW_MAX_WINDOWS = 40;
let bw = null;
try {
  const koffi = require('koffi');
  const u = koffi.load('user32.dll');
  const dwm = koffi.load('dwmapi.dll');
  koffi.struct('BWRECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
  bw = {
    getWindow: u.func('uint64_t __stdcall GetWindow(uint64_t hwnd, uint32_t uCmd)'),
    isVisible: u.func('bool __stdcall IsWindowVisible(uint64_t hwnd)'),
    isIconic: u.func('bool __stdcall IsIconic(uint64_t hwnd)'),
    rect: u.func('bool __stdcall GetWindowRect(uint64_t hwnd, _Out_ BWRECT *r)'),
    text: u.func('int __stdcall GetWindowTextW(uint64_t hwnd, _Out_ uint16_t *buf, int n)'),
    cloaked: dwm.func('int __stdcall DwmGetWindowAttribute(uint64_t hwnd, uint32_t attr, _Out_ uint32_t *v, uint32_t cb)'),
  };
} catch (err) {
  logError('koffi:behind', err);
}

function selfHwnd() {
  const b = win.getNativeWindowHandle();
  return b.length >= 8 ? b.readBigUInt64LE(0) : BigInt(b.readUInt32LE(0));
}

function watchBehind() {
  if (!bw) return;
  const GW_HWNDNEXT = 2;
  const DWMWA_CLOAKED = 14;
  const buf = new Uint16Array(160);

  const scan = () => {
    const own = selfHwnd();
    const ours = {};
    if (!bw.rect(own, ours)) return null;
    const ownSet = new Set(BrowserWindow.getAllWindows().map((w) => {
      try { const b = w.getNativeWindowHandle(); return String(b.length >= 8 ? b.readBigUInt64LE(0) : b.readUInt32LE(0)); } catch { return ''; }
    }));
    const geo = [];
    const titles = [];
    let h = bw.getWindow(own, GW_HWNDNEXT);
    let guard = 0;
    while (h && guard++ < 3000 && geo.length < BW_MAX_WINDOWS) {
      if (!ownSet.has(String(h)) && bw.isVisible(h) && !bw.isIconic(h)) {
        const c = [0];
        if (!(bw.cloaked(h, DWMWA_CLOAKED, c, 4) === 0 && c[0])) {
          const r = {};
          if (bw.rect(h, r) && r.right > r.left && r.bottom > r.top
              && r.left < ours.right && r.right > ours.left && r.top < ours.bottom && r.bottom > ours.top) {
            geo.push(h + ':' + r.left + ',' + r.top + ',' + r.right + ',' + r.bottom);
            const n = bw.text(h, buf, buf.length);
            titles.push(n > 0 ? String.fromCharCode.apply(null, buf.subarray(0, n)) : '');
          }
        }
      }
      h = bw.getWindow(h, GW_HWNDNEXT);
    }
    return { geo: geo.join('|'), title: titles.join('\u0001') };
  };

  let seenKey = null;
  let stable = 0;
  let baseGeo = null;
  let baseTitle = null;
  let titlePending = false;
  let lastTitleFire = 0;

  setInterval(() => {
    if (!win || win.isDestroyed() || remoteMode || !win.isVisible() || win.isMinimized()) { baseGeo = null; return; }
    let s;
    try { s = scan(); } catch (err) { logError('watchBehind', err); return; }
    if (!s) return;
    // 第一眼（以及隐藏/远程一段时间回来后）只记基准，不刷新：
    // 那时候就已经过期的画面归焦点 / 首帧那几条路管。
    if (baseGeo === null) { baseGeo = s.geo; baseTitle = s.title; seenKey = s.geo + '#' + s.title; return; }
    const key = s.geo + '#' + s.title;
    if (key !== seenKey) { seenKey = key; stable = 0; return; }
    if (++stable < 2) return;
    if (s.geo !== baseGeo) {
      baseGeo = s.geo; baseTitle = s.title; titlePending = false;
      requestSnapshot('behind-change');
      return;
    }
    if (s.title !== baseTitle) { baseTitle = s.title; titlePending = true; }
    if (titlePending && Date.now() - lastTitleFire >= BW_TITLE_MIN_MS) {
      titlePending = false;
      lastTitleFire = Date.now();
      requestSnapshot('behind-title');
    }
  }, BW_POLL_MS);
}

// --- 空闲心跳 ---------------------------------------------------------------
// 上面两条都看不见「像素在变」（视频、网页滚动、聊天窗口来消息），只有截图
// 看得见，而每次截图都要付一段「用户自己截屏拍不到我们」的窗口期。所以只在
// 用户短暂空闲（HB_IDLE_MIN_S 秒没碰键鼠）时慢慢补一张：截屏前必然有按键，
// 空闲门控基本撞不上。长时间空闲（多半人走了/屏灭了）就停。画面没变的心跳
// 不发给渲染层（见 requestSnapshot 里的哈希比对）。
const HB_INTERVAL_MS = 30000;
const HB_IDLE_MIN_S = 2;
const HB_IDLE_MAX_S = 300;
// 壁纸模式专用：用户换了壁纸（或 Bing/轮播自动换）时刷新。轮询指纹不到 1ms、
// 不截任何东西，间隔短一点也没成本。
function watchWallpaper() {
  if (BG_SOURCE !== 'wallpaper') return;
  setInterval(() => {
    if (!win || win.isDestroyed() || snapshotInFlight || !wpLastKey) return;
    let key = '';
    try { key = wallpaperBg.virtualKey(); } catch { return; }
    if (key && key !== wpLastKey) requestSnapshot('wallpaper-change');
  }, 3000);
}

function watchHeartbeat() {
  setInterval(() => {
    if (!win || win.isDestroyed() || remoteMode || !win.isVisible() || win.isMinimized()) return;
    if (snapshotInFlight || Date.now() - snapLastAt < HB_INTERVAL_MS) return;
    let idle = 0;
    try { idle = powerMonitor.getSystemIdleTime(); } catch {}
    if (idle < HB_IDLE_MIN_S || idle > HB_IDLE_MAX_S) return;
    requestSnapshot('heartbeat');
  }, 2000);
}

// 远程会话可能是中途接上的（本地开着，人在外面用远程连进来），
// 所以不能只在启动时判断一次。这个调用很便宜，半分钟一次没有负担。
function watchRemote() {
  const apply = () => {
    const now = detectRemote();
    if (now === remoteMode) return;
    remoteMode = now;
    pushGeometry();
    // 从远程切回本地时，背景多半已经过期很久了，立刻补一张。
    if (!remoteMode) { snapLastAt = 0; requestSnapshot('remote-off'); }
  };
  remoteMode = detectRemote();
  setInterval(apply, 30000);
}

function pushGeometry() {
  if (!win || win.isDestroyed()) return;
  const g = geometry();
  if (g) win.webContents.send('glass:geometry', g);
}

// 只允许 http(s) 外链：点笔记里的链接、窗口导航拦截、取网页标题都走这一关，
// 不让 javascript: / file: / data: 之类的地址离开渲染进程。
function isSafeHttpUrl(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      const n = parseInt(h, 16);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/&#(\d+);/g, (_, d) => {
      const n = parseInt(d, 10);
      return Number.isFinite(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
}

function decodeHtmlBuffer(buf, contentType) {
  let charset = '';
  const ct = String(contentType || '');
  const headerCs = ct.match(/charset\s*=\s*["']?([^\s;"']+)/i);
  if (headerCs) charset = headerCs[1].trim();
  const head = buf.slice(0, 8192).toString('latin1');
  if (!charset) {
    const meta = head.match(/<meta[^>]*charset\s*=\s*["']?([^\s"'\/>]+)/i)
      || head.match(/<meta[^>]*http-equiv\s*=\s*["']?content-type["']?[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([^\s"';]+)/i);
    if (meta) charset = meta[1].trim();
  }
  const map = {
    'utf-8': 'utf-8', utf8: 'utf-8',
    gbk: 'gbk', gb2312: 'gbk', gb18030: 'gb18030',
    big5: 'big5', 'iso-8859-1': 'iso-8859-1', 'windows-1252': 'windows-1252',
  };
  const enc = map[charset.toLowerCase()] || 'utf-8';
  try {
    return new TextDecoder(enc).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

function extractPageTitle(html) {
  const og = html.match(/<meta[^>]+(?:property|name)\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']*)/i)
    || html.match(/<meta[^>]+content\s*=\s*["']([^"']*)["'][^>]*(?:property|name)\s*=\s*["']og:title["']/i);
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let raw = (og && og[1]) || (t && t[1]) || '';
  raw = decodeEntities(raw).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  return raw.slice(0, 200);
}

// 只读前 256KB：标题和 og:title 都在页头，不必把整页下完。超时或非 HTML 就放弃，
// 渲染进程会用主机名当可见文字。
async function fetchPageTitle(url) {
  if (!isSafeHttpUrl(url)) return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10000);
  try {
    const res = await net.fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: ac.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
    if (!isSafeHttpUrl(res.url)) return null;
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    const mime = ct.split(';')[0].trim();
    if (mime && !/html|xhtml|xml|text\/plain/i.test(mime) && !/^text\//i.test(mime)) return null;
    const reader = res.body ? res.body.getReader() : null;
    if (!reader) return null;
    const chunks = [];
    let total = 0;
    const LIMIT = 256 * 1024;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.byteLength;
      if (total >= LIMIT) {
        try { await reader.cancel(); } catch { /* ignore */ }
        break;
      }
    }
    return extractPageTitle(decodeHtmlBuffer(Buffer.concat(chunks), ct));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ===========================================================================
// 窗口
// ===========================================================================
function createWindow() {
  const saved = sanitizeBounds(loadSettings().winBounds);
  const hideForTest = process.argv.includes('--nb-hidden-test');

  win = new BrowserWindow({
    width: saved ? saved.width : 1100,
    height: saved ? saved.height : 720,
    x: saved ? saved.x : undefined,
    y: saved ? saved.y : undefined,
    // 记住的矩形如果落在跟主屏缩放比例不同的副屏上（本机就是主屏1x、副屏
    // 1.25x），Windows 会先按主屏DPI把构造函数传入的width/height转一遍，
    // 等窗口真正落到目标屏、DPI上下文确定后又按目标屏缩放比例再纠正一次，
    // 两次换算叠加就让窗口比记住的尺寸大了一圈——而且每次关闭都会把这个
    // 走样后的尺寸当成"用户当前尺寸"存回去，越开越大。
    // 以前有记住的位置时 show:false，要等 ready-to-show 才显示。第一次绘制如果
    // 被 GPU / 透明窗口拖住，窗口就一直不出现，只有之后的 second-instance 调
    // 了 show() 才看得到。先显示，等 DPI 落定再把记住的矩形摆回去；在那之前
    // 不把走样的尺寸写进设置。
    show: hideForTest ? false : true,
    minWidth: 640,
    minHeight: 420,
    // 任务栏和 Alt+Tab 里显示的就是它。用 .ico 而不是 .png：appicon.png 是
    // 1024px 的肥皂泡图标（透明底），.ico 把它预先缩到 16~256 每个
    // 标准尺寸存一份，Windows 不用再自己重采样。
    icon: path.join(__dirname, 'appicon.ico'),
    // 真透明：桌面原样透出，不经过 DWM 的材质层，所以没有 acrylic 那层灰调。
    // 磨砂由上面那套截屏 + 渲染层的 shader 提供。
    transparent: true,
    backgroundColor: '#00000000',
    // 刻意不用 frame:false：那会让 Windows 一并收回缩放手柄、贴边分屏和
    // 最大化，就得自己按像素重写窗口管理，而手写的像素逻辑正是跟不上系统
    // 显示缩放的根源（本机两块屏一块 1x 一块 2x，这个坑一定会踩到）。
    // titleBarStyle:'hidden' 只摘掉标题栏，窗口边框和 DPI 缩放仍归系统管。
    // 实测在这个模式下，原生最大化、拖拽还原、贴边分屏全都照常工作。
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile('index.html');

  // 有记住的矩形时，先别把构造出来的尺寸当作用户的尺寸存回去。
  let boundsSettled = !saved;
  if (saved) {
    win.once('ready-to-show', () => {
      if (!win || win.isDestroyed()) return;
      win.setBounds(saved);
      boundsSettled = true;
      if (!hideForTest && !win.isVisible()) win.show();
    });
  }

  // 打包后没有菜单栏，Electron 默认菜单带的 F12/Ctrl+Shift+I 快捷键也就没了
  // 挂载的地方——直接在 webContents 上劫持按键，不依赖菜单也能开发者工具。
  // 排查完 UI 问题后可以删掉。
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const isF12 = input.key === 'F12';
    const isCtrlShiftI = input.control && input.shift && input.key.toUpperCase() === 'I';
    if (isF12 || isCtrlShiftI) win.webContents.toggleDevTools();
  });

  // --- 窗口矩形记忆 -------------------------------------------------------
  let boundsSaveTimer = null;
  const rememberBounds = () => {
    if (!boundsSettled) return;
    clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      // 最大化/最小化状态下的矩形不是用户想记住的那个尺寸，
      // 记下来会导致"还原"之后窗口仍然是满屏大小。
      if (win && !win.isDestroyed() && !win.isMaximized() && !win.isMinimized()) {
        saveSettings({ winBounds: win.getBounds() });
      }
    }, 400);
  };

  win.on('resize', () => { rememberBounds(); pushGeometry(); });
  win.on('move', () => { rememberBounds(); pushGeometry(); });
  // 还原/重新显示/拿到焦点时补推几何：从最小化还原时 move 事件可能在窗口还处于
  // 最小化状态时就发完了，那一次被 geometry() 挡掉，这里补上。窗口矩形要一两帧才
  // 落定，所以隔一会儿再推一次。
  const settleGeometry = () => { pushGeometry(); setTimeout(pushGeometry, 60); setTimeout(pushGeometry, 300); };
  win.on('restore', settleGeometry);
  win.on('show', settleGeometry);
  win.on('focus', settleGeometry);
  win.on('maximize', () => pushGeometry());
  win.on('unmaximize', () => pushGeometry());
  win.on('close', () => {
    clearTimeout(boundsSaveTimer);
    if (!boundsSettled) return;
    if (!win.isMaximized() && !win.isMinimized()) saveSettings({ winBounds: win.getBounds() });
  });

  // --- 玻璃刷新时机 -------------------------------------------------------
  let dwellTimer = null;
  let blurBackstop = null;
  win.on('focus', () => {
    clearTimeout(blurBackstop);
    clearTimeout(dwellTimer);
    dwellTimer = setTimeout(() => { dwellTimer = null; requestSnapshot('focus'); }, FOCUS_DWELL_MS);
  });
  win.on('blur', () => {
    // 失焦即取消停留计时：连续切换窗口时一次都不该截。
    clearTimeout(dwellTimer);
    clearTimeout(blurBackstop);
    blurBackstop = setTimeout(() => requestSnapshot('blur-backstop'), BLUR_BACKSTOP_MS);
  });

  // 跨屏是必须立刻重截的：新屏的分辨率和缩放都不一样，
  // 继续用旧纹理会整体采歪。
  let lastDisplayId = null;
  win.on('move', () => {
    const id = currentDisplay().id;
    if (id !== lastDisplayId) { lastDisplayId = id; requestSnapshot('display-hop'); }
  });

  win.webContents.on('did-finish-load', () => {
    lastDisplayId = currentDisplay().id;
    // 首帧要尽快有背景，不走 FOCUS_DWELL 的等待。
    // 壁纸模式立刻发（多半直接读缓存）：这里每拖一毫秒，玻璃就多显示一毫秒纯色兜底。
    if (BG_SOURCE === 'wallpaper') requestSnapshot('first-load');
    else setTimeout(() => requestSnapshot('first-load'), 300);
  });

  // 笔记里的 <a> 或 window.open 绝不能把这个窗口导航走。http(s) 交给系统浏览器，其余一律丢掉。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeHttpUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url === win.webContents.getURL()) return;
    e.preventDefault();
    if (isSafeHttpUrl(url)) shell.openExternal(url);
  });

  win.on('closed', () => { win = null; });
}

// 显示器插拔、分辨率或缩放变化，旧截图的尺寸就全错了。
function watchDisplays() {
  const onChange = () => { pushGeometry(); requestSnapshot('display-change'); };
  screen.on('display-metrics-changed', onChange);
  screen.on('display-added', onChange);
  screen.on('display-removed', onChange);
}

ipcMain.handle('notes:load', () => loadNotes());
ipcMain.handle('notes:save', (_e, data) => saveNotes(data));
// 设置面板（快捷键这类界面偏好）复用窗口尺寸那份 settings.json，
// 同一套 loadSettings/saveSettings，只是现在也开放给渲染进程读写。
ipcMain.handle('settings:load', () => loadSettings());
ipcMain.handle('settings:save', (_e, patch) => { saveSettings(patch); return true; });

// --- 打开/保存外部文本文件（写回原路径，不进 notes.json） -----------------
const MAX_OPEN_FILE_BYTES = 8 * 1024 * 1024;
const openedFilePaths = new Set();

function normalizeOpenPath(p) {
  if (!p || typeof p !== 'string') throw new Error('invalid path');
  return path.resolve(p);
}

function decodeTextBuffer(buf) {
  if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) {
    return { text: buf.slice(3).toString('utf8'), encoding: 'utf8-bom' };
  }
  return { text: buf.toString('utf8'), encoding: 'utf8' };
}

function encodeTextBuffer(text, encoding) {
  const body = Buffer.from(String(text), 'utf8');
  if (encoding === 'utf8-bom') return Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), body]);
  return body;
}

ipcMain.handle('files:read', async (_e, filePath) => {
  try {
    const p = normalizeOpenPath(filePath);
    const st = await fs.stat(p);
    if (!st.isFile()) return { ok: false, error: 'not-a-file' };
    if (st.size > MAX_OPEN_FILE_BYTES) return { ok: false, error: 'too-large', size: st.size };
    const buf = await fs.readFile(p);
    if (buf.includes(0)) return { ok: false, error: 'binary' };
    const { text, encoding } = decodeTextBuffer(buf);
    openedFilePaths.add(p.toLowerCase());
    return { ok: true, path: p, text, encoding, mtimeMs: st.mtimeMs, size: st.size };
  } catch (err) {
    logError('files:read', err);
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('files:write', async (_e, filePath, text, encoding) => {
  try {
    const p = normalizeOpenPath(filePath);
    if (!openedFilePaths.has(p.toLowerCase())) return { ok: false, error: 'not-open' };
    await fs.writeFile(p, encodeTextBuffer(text, encoding));
    const st = await fs.stat(p);
    return { ok: true, path: p, mtimeMs: st.mtimeMs, size: st.size };
  } catch (err) {
    logError('files:write', err);
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('files:showInFolder', (_e, filePath) => {
  try {
    shell.showItemInFolder(normalizeOpenPath(filePath));
    return true;
  } catch (err) {
    logError('files:showInFolder', err);
    return false;
  }
});

function assocOpts() {
  return {
    execPath: process.execPath,
    appPath: app.getAppPath(),
    iconPath: path.join(__dirname, 'appicon.ico'),
    packaged: isPackedAsar({ execPath: process.execPath }),
    userDataDir: USER_DATA_DIR,
  };
}

ipcMain.handle('assoc:extensions', () => TEXT_EXTENSIONS.slice());
ipcMain.handle('assoc:status', () => associationStatus(assocOpts()));
function shortAssocError(err) {
  let s = '';
  if (err == null) s = '';
  else if (typeof err === 'string') s = err;
  else s = err.message || String(err);
  s = String(s).replace(/\s+/g, ' ').trim();
  const cut = s.search(/To change it anyway|Disable-Ucpd|powershell -NoProfile/i);
  if (cut > 0) s = s.slice(0, cut).trim();
  if (s.length > 120) s = s.slice(0, 117) + '…';
  return s || '未知错误';
}

function runAssocWorker(op, opts) {
  return new Promise((resolve, reject) => {
    const child = fork(path.join(__dirname, 'assoc-worker.js'), [], {
      execPath: process.execPath,
      execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    let stderr = '';
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch (_) {}
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error('设置超时')));
    }, 180000);
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('message', (msg) => {
      finish(() => resolve(msg));
    });
    child.on('error', (err) => {
      finish(() => reject(err));
    });
    child.on('exit', (code) => {
      if (settled) return;
      finish(() => reject(new Error(shortAssocError(stderr) || ('关联进程退出 ' + code))));
    });
    child.send({ op, opts });
  });
}

// 这几步都会 spawnSync('powershell.exe')，超时 30 秒（设默认打开方式时更长）。
// 放在创建窗口之前会卡住主进程：窗口还没建出来，第二次点击的 second-instance
// 也要等这些进程结束才能执行。放到子进程里，窗口和读笔记不用等它。
function scheduleStartupAssociations() {
  const opts = assocOpts();
  opts.defaultTextManager = !!loadSettings().defaultTextManager;
  runAssocWorker('startup', opts).then((result) => {
    if (result && result.repair && result.repair.repaired) {
      logError('repairOpenCommand', new Error('updated file-association command: ' + (result.repair.command || '')));
    }
    if (result && result.repairError) logError('repairOpenCommand', new Error(result.repairError));
    if (result && result.withdrawError) logError('withdrawExecutableDefaults', new Error(result.withdrawError));
    if (result && result.enableError) logError('enableDefaultManager', new Error(result.enableError));
  }).catch((err) => logError('startupAssociations', err));
}

ipcMain.handle('assoc:set', async (_e, on) => {
  const opts = assocOpts();
  try {
    const result = await runAssocWorker(on ? 'enable' : 'disable', opts);
    if (result && result.ok) saveSettings({ defaultTextManager: !!on });
    return result && typeof result === 'object'
      ? { ok: !!result.ok, error: result.error || '', autoDefaultOk: !!(result.status && result.status.autoDefaultOk) }
      : { ok: false, error: '设置未返回结果' };
  } catch (err) {
    logError('assoc:set', err);
    return { ok: false, error: shortAssocError(err) };
  }
});
ipcMain.handle('assoc:openDefaultApps', async () => {
  try {
    await shell.openExternal('ms-settings:defaultapps');
    return true;
  } catch (err) {
    logError('assoc:openDefaultApps', err);
    return false;
  }
});
ipcMain.handle('glass:geometry', () => geometry());
// 编辑器里的图片右键「复制图片」：渲染进程只有 data URL，写系统剪贴板
// 得在主进程用 nativeImage 转一下，粘到微信/Word 等外部程序才认图片。
// 右键菜单「粘贴 / 粘贴为纯文本」用：菜单项是点出来的，没有 paste 事件可拿
// clipboardData，只能找主进程要。图片只在没有文字时才转 dataURL，省得每次都编码。
ipcMain.handle('clip:read', () => {
  const text = clipboard.readText();
  const html = clipboard.readHTML();
  let image = null;
  if (!text && !html) {
    const img = clipboard.readImage();
    if (!img.isEmpty()) image = img.toDataURL();
  }
  return { text, html, image };
});
ipcMain.handle('clip:writeImage', (_e, dataUrl) => {
  const img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) return false;
  clipboard.writeImage(img);
  return true;
});
// 笔记里点链接：渲染进程把校验过的 http(s) 地址交过来，用系统默认浏览器打开。
ipcMain.handle('shell:openExternal', async (_e, url) => {
  if (!isSafeHttpUrl(url)) return false;
  await shell.openExternal(url);
  return true;
});
// 粘贴网址后取网页 <title> / og:title，给链接当可见文字。失败返回 null，渲染进程用主机名兜底。
ipcMain.handle('page:title', (_e, url) => fetchPageTitle(url));
ipcMain.handle('glass:refresh', () => { snapLastAt = 0; requestSnapshot('manual'); });

// 自绘窗口按钮。这里全部转交给原生实现，不自己算矩形——
// 手写最大化正是跟不上系统缩放的来源，而实测原生 maximize 在
// titleBarStyle:'hidden' 下贴合工作区完全正常，没有自己动手的理由。
// 窗口的移动交给 CSS 的 `-webkit-app-region: drag`（见 index.html 的 .titlebar），
// 也就是 Chromium 在 WM_NCHITTEST 上返回 HTCAPTION，之后一切归 Windows 管：
// 移动、拖到边缘吸附半屏、拖到顶端最大化，以及最大化状态下拖拽还原。
//
// 曾经在这里手写过一套 ReleaseCapture + WM_NCLBUTTONDOWN 的接管方案，
// 起因是自动化测试显示"最大化时拖拽不还原"。后来发现那个测试是假失败——
// 用 mouse_event 合成的鼠标事件根本驱动不了 Chromium 的窗口拖动，
// 连确定可用的普通拖动都测不出来。既然前提不成立，那套代码也就没有理由存在。
ipcMain.on('win:minimize', () => win && !win.isDestroyed() && win.minimize());
ipcMain.on('win:toggleMaximize', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMaximized()) win.unmaximize(); else win.maximize();
});
ipcMain.on('win:close', () => win && !win.isDestroyed() && win.close());

// --- 从外面直接新建笔记 ----------------------------------------------------------
// 任务栏 / 开始菜单上右键笔记收纳的图标有一项"新建笔记"（跳转列表），桌面小家里右键它的图标
// 也是同一个启动参数：带 --new-note 启动 = 打开并立刻新建一条。单实例：已经开着就把参数转给开着的那个。
const NEW_NOTE_ARG = '--new-note';
let pendingNewNote = process.argv.includes(NEW_NOTE_ARG);
function requestNewNote() {
  if (!win || win.isDestroyed()) { pendingNewNote = true; return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send('app:new-note');
}
function argvOpenFiles(argv) {
  return collectOpenFiles(argv || [], { execPath: process.execPath, appPath: app.getAppPath() });
}
let pendingOpenFiles = argvOpenFiles(process.argv);
function requestOpenFiles(files) {
  const list = (files || []).filter(Boolean);
  if (!list.length) return;
  if (!win || win.isDestroyed()) { pendingOpenFiles.push(...list); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send('app:open-files', list);
}
// 渲染进程载入完数据后来取：启动时带着参数的那一次，窗口还没载好，推送会丢
ipcMain.handle('app:takePendingNewNote', () => { const p = pendingNewNote; pendingNewNote = false; return p; });
ipcMain.handle('app:takePendingOpenFiles', () => { const p = pendingOpenFiles.slice(); pendingOpenFiles = []; return p; });

function flushSecondInstance() {
  const argvs = earlyArgvs.splice(0);
  for (const argv of argvs) {
    const files = argvOpenFiles(argv);
    if (files.length) requestOpenFiles(files);
    if (argv.includes(NEW_NOTE_ARG)) requestNewNote();
  }
  if (!pendingReveal || !win || win.isDestroyed()) return;
  if (process.argv.includes('--nb-hidden-test')) return;
  pendingReveal = false;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
onSecondInstance = flushSecondInstance;

app.whenReady().then(() => {
  // 开发态 execPath 是 electron.exe，要把应用目录一起带上；打包后 execPath 就是本程序
  // 跳转列表失败不能挡住窗口。Linux 上没有这个 API，抛出会让 whenReady
  // 停在创建窗口之前，后面的点击又因为窗口还不存在而被丢掉。
  try {
    if (typeof app.setUserTasks === 'function') {
      app.setUserTasks([{
        program: process.execPath,
        arguments: isPackedAsar({ execPath: process.execPath }) ? NEW_NOTE_ARG : `"${app.getAppPath()}" ${NEW_NOTE_ARG}`,
        iconPath: process.execPath,
        iconIndex: 0,
        title: '新建笔记',
        description: '打开笔记收纳并新建一条笔记',
      }]);
    }
  } catch (err) {
    logError('setUserTasks', err);
  }
  watchRemote();
  createWindow();
  // 窗口创建前到的点击：文件参数已经排队，这里把窗口带到前面。
  flushSecondInstance();
  // 文件关联仍会在每次启动时修一次，但不再堵在窗口前面。
  scheduleStartupAssociations();
  watchDisplays();
  watchForeground();
  watchBehind();
  watchHeartbeat();
  watchWallpaper();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
