const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs/promises');
const fsSync = require('fs');

const SCHEMA_VERSION = 1;
const USER_DATA_DIR = app.getPath('userData');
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
    return { version: SCHEMA_VERSION, notes: [] };
  }
  return { version: SCHEMA_VERSION, notes: data.notes };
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
    if (err.code === 'ENOENT') return { version: SCHEMA_VERSION, notes: [] };
    logError('loadNotes:readFile', err);
    return { version: SCHEMA_VERSION, notes: [] };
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
    return { version: SCHEMA_VERSION, notes: [] };
  }
}

async function saveNotes(data) {
  await ensureDirs();
  await backupCurrentFile(false);
  const payload = { version: SCHEMA_VERSION, notes: Array.isArray(data.notes) ? data.notes : [] };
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

function createWindow() {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 640,
    minHeight: 420,
    // 真透明：桌面原样透出，不经过 DWM 的材质层，所以没有 acrylic 那层灰调。
    // 代价是拿不到系统绘制的模糊——想要毛玻璃只能自己截屏再模糊（ClaudeZy 的做法），
    // 这里不做，保持"清玻璃"。
    transparent: true,
    backgroundColor: '#00000000',
    // 刻意不用 frame:false：那会让 Windows 一并收回缩放手柄和贴边分屏，
    // 就得自己按像素重写窗口管理，而手写的像素逻辑正是跟不上系统显示缩放的根源。
    // titleBarStyle:'hidden' 只摘掉标题栏，窗口边框和 DPI 缩放仍归系统管。
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8ecf4', height: 38 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile('index.html');
}

ipcMain.handle('notes:load', () => loadNotes());
ipcMain.handle('notes:save', (_e, data) => saveNotes(data));

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
