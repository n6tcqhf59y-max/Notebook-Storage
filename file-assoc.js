'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PROGID = 'NotebookStorage.TextFile';
const APP_NAME = '笔记收纳';
// Windows UserChoice Protection Driver (UCPD) blocks programmatic default changes
// for these types (typically browser-handled). We still register as an Open With
// option, but do not treat a failed automatic set as a reason to send the user
// through Settings for .txt and other unprotected formats.
const UCPD_PROTECTED_EXTENSIONS = ['.html', '.htm'];
const TEXT_EXTENSIONS = [
  '.txt', '.md', '.py', '.js', '.ts', '.jsx', '.tsx',
  '.json', '.css', '.html', '.htm', '.xml', '.yml', '.yaml',
  '.ini', '.log', '.csv',
  '.java', '.c', '.cpp', '.h', '.hpp', '.go', '.rs', '.sql', '.vue', '.toml',
];

// Never claim these as the system default (double-click must not open 笔记收纳).
// .cmd is listed even though it was never in TEXT_EXTENSIONS, so a casual
// list edit cannot add it back. Open-with / in-app open is still allowed.
const EXECUTABLE_EXTENSIONS = [
  '.bat', '.cmd', '.ps1', '.sh',
  '.vbs', '.vbe', '.wsf', '.wsh', '.ws',
  '.exe', '.com', '.msi', '.msp', '.scr',
  '.pif', '.cpl', '.msc', '.hta', '.jse',
  '.application', '.gadget',
];
// Intentionally empty: never register script/executable types even as
// "Open with" options. Putting NotebookStorage.TextFile into
// HKCU\Software\Classes\.bat\OpenWithProgids made Windows show an
// "Open with" chooser for .bat / .lnk->.bat after reboot whenever this
// app re-registered associations. Notes app must not claim .bat/.cmd/.ps1/.sh.
const OPEN_WITH_ONLY_EXTENSIONS = [];
const SYSTEM_DEFAULT_PROGID = { '.bat': 'batfile', '.cmd': 'cmdfile' };

function isExecutableExt(ext) {
  return EXECUTABLE_EXTENSIONS.indexOf(String(ext || '').toLowerCase()) >= 0;
}

function defaultExtensions(opts) {
  const raw = (opts && opts.extensions) || TEXT_EXTENSIONS;
  return raw.map((e) => e.toLowerCase()).filter((e) => !isExecutableExt(e));
}

function openWithExtensions(opts) {
  const def = defaultExtensions(opts);
  if (opts && opts.extensions) return def;
  const out = def.slice();
  for (const e of OPEN_WITH_ONLY_EXTENSIONS) {
    if (out.indexOf(e) < 0) out.push(e);
  }
  return out;
}

const VALUE_SWITCHES = new Set([
  '--user-data-dir', '--app', '--inspect', '--inspect-brk',
  '--remote-debugging-port', '--js-flags', '--inspect-port',
]);

function isPackedAsar(opts) {
  const exe = (opts && opts.execPath) || process.execPath;
  try {
    return fs.existsSync(path.join(path.dirname(exe), 'resources', 'app.asar'));
  } catch (_) {
    return false;
  }
}

function openCommand(opts) {
  const exe = opts.execPath;
  const appPath = opts.appPath;
  // 开发态把 electron.exe 复制成了 Jot.exe。Electron 会因此把 app.isPackaged
  // 当成 true，若按「已打包」写成 Jot.exe "%1"，双击文件时 Node 会把这份
  // 文档当成应用入口，直接报 ERR_UNKNOWN_FILE_EXTENSION。
  // 只有 exe 旁边真有 resources/app.asar 才省略应用目录。
  if (!isPackedAsar(opts) && appPath) return `"${exe}" "${appPath}" "%1"`;
  return `"${exe}" "%1"`;
}

function repairOpenCommand(opts) {
  const expected = openCommand(opts);
  const k = keys(opts);
  const cmdPath = k.progid + '\\shell\\open\\command';
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$path = '" + cmdPath.replace(/'/g, "''") + "'",
    "$expected = '" + expected.replace(/'/g, "''") + "'",
    "if (-not (Test-Path $path)) { Write-Output '{\"exists\":false,\"repaired\":false}'; exit 0 }",
    "$current = [string](Get-ItemProperty -Path $path -ErrorAction SilentlyContinue).'(default)'",
    "if ($current -eq $expected) { Write-Output '{\"exists\":true,\"repaired\":false,\"matches\":true}'; exit 0 }",
    "Set-ItemProperty -Path $path -Name '(default)' -Value $expected",
    "Write-Output '{\"exists\":true,\"repaired\":true,\"matches\":true}'",
  ].join('\n');
  const r = ps(script);
  let data = {};
  try { data = JSON.parse((r.stdout || '').trim().split('\n').pop() || '{}'); } catch (_) { data = { parseError: r.stdout, stderr: r.stderr }; }
  data.command = expected;
  if (r.status !== 0) data.error = r.stderr || r.error;
  if (data.repaired) notifyAssocChanged();
  return data;
}

function keys(opts) {
  if (opts && opts.testRoot) {
    const root = opts.testRoot;
    return {
      progid: `${root}\\Classes\\${PROGID}`,
      classes: `${root}\\Classes`,
      cap: `${root}\\Capabilities`,
      registered: `${root}\\RegisteredApplications`,
      testRoot: root,
    };
  }
  return {
    progid: `HKCU:\\Software\\Classes\\${PROGID}`,
    classes: `HKCU:\\Software\\Classes`,
    cap: `HKCU:\\Software\\ZhaoYang\\NotebookStorage\\Capabilities`,
    registered: `HKCU:\\Software\\RegisteredApplications`,
    testRoot: '',
  };
}

function ps(script, timeoutMs) {
  const file = path.join(os.tmpdir(), `nb-assoc-${process.pid}-${Date.now()}.ps1`);
  fs.writeFileSync(file, '\ufeff' + script, { encoding: 'utf16le' });
  const r = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file,
  ], { encoding: 'utf8', windowsHide: true, timeout: timeoutMs || 30000, windowsVerbatimArguments: false });
  try { fs.unlinkSync(file); } catch (_) {}
  return {
    status: r.status,
    stdout: (r.stdout || '').trim(),
    stderr: (r.stderr || '').trim(),
    error: r.error ? String(r.error) : '',
  };
}

function registerAssociations(opts) {
  const k = keys(opts);
  const cmd = openCommand(opts).replace(/'/g, "''");
  const icon = String(opts.iconPath || opts.execPath || '').replace(/'/g, "''");
  const exts = defaultExtensions(opts);
  const openWith = openWithExtensions(opts);
  const extList = exts.map((e) => e.replace(/'/g, "''")).join("','");
  const openWithList = openWith.map((e) => e.replace(/'/g, "''")).join("','");
  const execList = EXECUTABLE_EXTENSIONS.map((e) => e.replace(/'/g, "''")).join("','");
  const script = `
$ErrorActionPreference = 'Stop'
$progid = '${k.progid.replace(/'/g, "''")}'
$classes = '${k.classes.replace(/'/g, "''")}'
$cap = '${k.cap.replace(/'/g, "''")}'
$regApps = '${k.registered.replace(/'/g, "''")}'
$cmd = '${cmd}'
$icon = '${icon}'
$exts = @('${extList}')
$openWith = @('${openWithList}')
$execExts = @('${execList}')
New-Item -Path $progid -Force | Out-Null
Set-ItemProperty -Path $progid -Name '(default)' -Value '${APP_NAME} 文本文件'
New-Item -Path "$progid\\DefaultIcon" -Force | Out-Null
Set-ItemProperty -Path "$progid\\DefaultIcon" -Name '(default)' -Value $icon
New-Item -Path "$progid\\shell\\open\\command" -Force | Out-Null
Set-ItemProperty -Path "$progid\\shell\\open\\command" -Name '(default)' -Value $cmd
foreach ($ext in $openWith) {
  $ow = Join-Path $classes ($ext + '\\OpenWithProgids')
  New-Item -Path $ow -Force | Out-Null
  New-ItemProperty -Path $ow -Name '${PROGID}' -PropertyType String -Value '' -Force | Out-Null
}
foreach ($ext in $execExts) {
  $ow = Join-Path $classes ($ext + '\\OpenWithProgids')
  if (Test-Path $ow) { Remove-ItemProperty -Path $ow -Name '${PROGID}' -ErrorAction SilentlyContinue }
}
New-Item -Path $cap -Force | Out-Null
Set-ItemProperty -Path $cap -Name 'ApplicationName' -Value '${APP_NAME}'
Set-ItemProperty -Path $cap -Name 'ApplicationDescription' -Value '用笔记收纳打开和编辑文本、代码文件'
$fa = Join-Path $cap 'FileAssociations'
New-Item -Path $fa -Force | Out-Null
foreach ($ext in $exts) {
  New-ItemProperty -Path $fa -Name $ext -PropertyType String -Value '${PROGID}' -Force | Out-Null
}
if (Test-Path $fa) {
  $keep = @{}
  foreach ($ext in $exts) { $keep[$ext] = $true }
  $item = Get-Item -Path $fa
  foreach ($name in @($item.Property)) {
    if ($name -and -not $keep.ContainsKey($name)) {
      Remove-ItemProperty -Path $fa -Name $name -ErrorAction SilentlyContinue
    }
  }
}
New-Item -Path $regApps -Force | Out-Null
$capForReg = $cap
if ($capForReg.StartsWith('HKCU:\\')) { $capForReg = $capForReg.Substring(6) }
Set-ItemProperty -Path $regApps -Name '${APP_NAME}' -Value $capForReg
try { Start-Process -FilePath "$env:SystemRoot\\System32\\ie4uinit.exe" -ArgumentList '-show' -WindowStyle Hidden -ErrorAction SilentlyContinue } catch {}
'OK'
`;
  const r = ps(script);
  if (r.status !== 0 || (r.stdout && !r.stdout.includes('OK'))) {
    const err = new Error(r.stderr || r.stdout || r.error || 'register failed');
    err.detail = r;
    throw err;
  }
  notifyAssocChanged();
  return associationStatus(opts);
}

function unregisterAssociations(opts) {
  const k = keys(opts);
  const exts = defaultExtensions(opts);
  const openWith = openWithExtensions(opts);
  const cleanup = Array.from(new Set(openWith.concat(EXECUTABLE_EXTENSIONS)));
  const extList = cleanup.map((e) => e.replace(/'/g, "''")).join("','");
  const script = `
$ErrorActionPreference = 'Continue'
$progid = '${k.progid.replace(/'/g, "''")}'
$classes = '${k.classes.replace(/'/g, "''")}'
$cap = '${k.cap.replace(/'/g, "''")}'
$regApps = '${k.registered.replace(/'/g, "''")}'
$exts = @('${extList}')
foreach ($ext in $exts) {
  $ow = Join-Path $classes ($ext + '\\OpenWithProgids')
  if (Test-Path $ow) { Remove-ItemProperty -Path $ow -Name '${PROGID}' -ErrorAction SilentlyContinue }
}
if (Test-Path $progid) { Remove-Item -Path $progid -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path $cap) { Remove-Item -Path $cap -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path $regApps) { Remove-ItemProperty -Path $regApps -Name '${APP_NAME}' -ErrorAction SilentlyContinue }
$testRoot = '${(k.testRoot || '').replace(/'/g, "''")}'
if ($testRoot -and (Test-Path $testRoot)) { Remove-Item -Path $testRoot -Recurse -Force -ErrorAction SilentlyContinue }
'OK'
`;
  const r = ps(script);
  if (r.status !== 0) {
    const err = new Error(r.stderr || r.stdout || r.error || 'unregister failed');
    err.detail = r;
    throw err;
  }
  notifyAssocChanged();
  return associationStatus(opts);
}

function notifyAssocChanged() {
  ps(`Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class NBShell { [DllImport("shell32.dll")] public static extern void SHChangeNotify(int ev, uint flags, IntPtr i1, IntPtr i2); }'; [NBShell]::SHChangeNotify(0x8000000, 0, [IntPtr]::Zero, [IntPtr]::Zero); 'OK'`);
}

function associationStatus(opts) {
  const k = keys(opts);
  const exts = defaultExtensions(opts);
  const extList = exts.map((e) => e.replace(/'/g, "''")).join("','");
  const expectedCmd = openCommand(opts).replace(/'/g, "''");
  const script = `
$progid = '${k.progid.replace(/'/g, "''")}'
$classes = '${k.classes.replace(/'/g, "''")}'
$cap = '${k.cap.replace(/'/g, "''")}'
$regApps = '${k.registered.replace(/'/g, "''")}'
$exts = @('${extList}')
$cmd = $null
if (Test-Path "$progid\\shell\\open\\command") {
  $cmd = (Get-ItemProperty -Path "$progid\\shell\\open\\command" -ErrorAction SilentlyContinue).'(default)'
}
$registered = [bool]($cmd)
$defaults = @()
foreach ($ext in $exts) {
  $prog = $null
  $ucl = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoiceLatest\\ProgId"
  if (Test-Path $ucl) { $prog = (Get-ItemProperty -Path $ucl -ErrorAction SilentlyContinue).ProgId }
  if (-not $prog) {
    $ucl2 = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoiceLatest"
    if (Test-Path $ucl2) { $prog = (Get-ItemProperty -Path $ucl2 -ErrorAction SilentlyContinue).ProgId }
  }
  if (-not $prog) {
    $uc = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoice"
    if (Test-Path $uc) { $prog = (Get-ItemProperty -Path $uc -ErrorAction SilentlyContinue).ProgId }
  }
  if (-not $prog) {
    $dk = Join-Path $classes $ext
    if (Test-Path $dk) { $prog = (Get-ItemProperty -Path $dk -ErrorAction SilentlyContinue).'(default)' }
  }
  $ow = $false
  $owPath = Join-Path $classes ($ext + '\\OpenWithProgids')
  if (Test-Path $owPath) {
    $p = Get-ItemProperty -Path $owPath -ErrorAction SilentlyContinue
    if ($p -and ($p.PSObject.Properties.Name -contains '${PROGID}')) { $ow = $true }
  }
  $defaults += [pscustomobject]@{ ext = $ext; progId = $prog; openWith = $ow; isDefault = ($prog -eq '${PROGID}') }
}
$obj = [pscustomobject]@{
  registered = $registered
  command = $cmd
  expected = '${expectedCmd}'
  commandMatches = ($cmd -eq '${expectedCmd}')
  defaultExts = @($defaults | Where-Object { $_.isDefault } | ForEach-Object { $_.ext })
  openWithCount = @($defaults | Where-Object { $_.openWith }).Count
}
$obj | ConvertTo-Json -Compress
`;
  const r = ps(script);
  let data = {};
  try { data = JSON.parse(r.stdout.trim().split('\n').pop() || '{}'); } catch (_) { data = { parseError: r.stdout, stderr: r.stderr }; }
  data.extensions = exts;
  data.defaultExts = Array.isArray(data.defaultExts) ? data.defaultExts : [];
  data.missingExts = exts.filter((e) => data.defaultExts.indexOf(e) < 0);
  data.protectedExts = UCPD_PROTECTED_EXTENSIONS.filter((e) => exts.indexOf(e) >= 0);
  data.missingProtectedExts = data.missingExts.filter((e) => UCPD_PROTECTED_EXTENSIONS.indexOf(e) >= 0);
  data.missingSettableExts = data.missingExts.filter((e) => UCPD_PROTECTED_EXTENSIONS.indexOf(e) < 0);
  data.autoDefaultOk = !!data.registered && data.missingSettableExts.length === 0;
  // Kept for older callers. Not used as a "you must open Windows Settings" flag.
  data.needsWindowsConfirm = !!data.registered && data.missingSettableExts.length > 0;
  data.progId = PROGID;
  data.appName = APP_NAME;
  if (r.status !== 0) data.error = r.stderr || r.error;
  return data;
}

function collectOpenFiles(argv, opts) {
  const execPath = opts && opts.execPath;
  const appPath = opts && opts.appPath;
  const skip = new Set();
  const addSkip = (p) => {
    try { skip.add(path.resolve(p).toLowerCase()); } catch (_) {}
  };
  if (execPath) addSkip(execPath);
  if (appPath) addSkip(appPath);
  const out = [];
  const seen = new Set();
  for (let i = 0; i < (argv || []).length; i++) {
    const a = argv[i];
    if (!a || typeof a !== 'string') continue;
    if (a.startsWith('--')) {
      const name = a.includes('=') ? a.slice(0, a.indexOf('=')) : a;
      if (!a.includes('=') && VALUE_SWITCHES.has(name)) i++;
      continue;
    }
    if (a.startsWith('-')) continue;
    let resolved;
    try { resolved = path.resolve(a); } catch (_) { continue; }
    if (skip.has(resolved.toLowerCase())) continue;
    let st;
    try { st = fs.statSync(resolved); } catch (_) { continue; }
    if (!st.isFile()) continue;
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

const SFTA_SCRIPT = path.join(__dirname, 'vendor', 'PS-SFTA', 'SFTA.ps1');

function usesRealFileExts(opts) {
  return !(opts && opts.testRoot);
}

function previousDefaultsPath(opts) {
  if (opts && opts.previousDefaultsPath) return opts.previousDefaultsPath;
  if (opts && opts.userDataDir) return path.join(opts.userDataDir, 'assoc-previous-defaults.json');
  return path.join(os.tmpdir(), 'nb-assoc-previous-defaults.json');
}

function loadPreviousDefaults(opts) {
  try {
    const raw = JSON.parse(fs.readFileSync(previousDefaultsPath(opts), 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (_) {
    return {};
  }
}

function savePreviousDefaults(opts, data) {
  const p = previousDefaultsPath(opts);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
}

function clearPreviousDefaults(opts) {
  try { fs.unlinkSync(previousDefaultsPath(opts)); } catch (_) {}
}

function parseJsonPayload(stdout) {
  const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
  const raw = lines.length ? lines[lines.length - 1] : '';
  if (!raw) return null;
  return JSON.parse(raw);
}

function readEffectiveProgIds(opts) {
  const k = keys(opts);
  const exts = (opts.extensions || TEXT_EXTENSIONS).map((e) => e.toLowerCase());
  const extList = exts.map((e) => e.replace(/'/g, "''")).join("','");
  const testRoot = (k.testRoot || '').replace(/'/g, "''");
  const script = `
$ErrorActionPreference = 'Continue'
$classes = '${k.classes.replace(/'/g, "''")}'
$exts = @('${extList}')
$map = [ordered]@{}
foreach ($ext in $exts) {
  $prog = $null
  $ucl = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoiceLatest\\ProgId"
  if (Test-Path $ucl) { $prog = (Get-ItemProperty -Path $ucl -ErrorAction SilentlyContinue).ProgId }
  if (-not $prog) {
    $ucl2 = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoiceLatest"
    if (Test-Path $ucl2) { $prog = (Get-ItemProperty -Path $ucl2 -ErrorAction SilentlyContinue).ProgId }
  }
  if (-not $prog) {
    $uc = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\$ext\\UserChoice"
    if (Test-Path $uc) { $prog = (Get-ItemProperty -Path $uc -ErrorAction SilentlyContinue).ProgId }
  }
  if (-not $prog -and -not '${testRoot}') {
    $dk = Join-Path $classes $ext
    if (Test-Path $dk) { $prog = (Get-ItemProperty -Path $dk -ErrorAction SilentlyContinue).'(default)' }
  }
  $map[$ext] = [string]$prog
}
$map | ConvertTo-Json -Compress
`;
  const r = ps(script);
  if (r.status !== 0) {
    const err = new Error(r.stderr || r.stdout || r.error || 'readEffectiveProgIds failed');
    err.detail = r;
    throw err;
  }
  let data = {};
  try { data = parseJsonPayload(r.stdout) || {}; } catch (_) { data = {}; }
  const out = {};
  for (const ext of exts) out[ext] = data[ext] ? String(data[ext]) : '';
  return out;
}

function runSftaActions(actions, timeoutMs) {
  if (!actions || !actions.length) return [];
  if (!fs.existsSync(SFTA_SCRIPT)) {
    throw new Error('缺少 UserChoice 设置脚本：' + SFTA_SCRIPT);
  }
  const sfta = SFTA_SCRIPT.replace(/'/g, "''");
  const rows = actions.map((a) => {
    const op = a.op === 'remove' ? 'remove' : 'set';
    const ext = String(a.ext || '').toLowerCase().replace(/'/g, "''");
    const progId = String(a.progId || PROGID).replace(/'/g, "''");
    return "  @{ op = '" + op + "'; ext = '" + ext + "'; progId = '" + progId + "' }";
  }).join(",\n");
  const script = `
$ErrorActionPreference = 'Stop'
$WarningPreference = 'SilentlyContinue'
$sfta = '${sfta}'
if (-not (Test-Path -LiteralPath $sfta)) { throw "SFTA script missing: $sfta" }
. $sfta
$actions = @(
${rows}
)
$results = @()
$didSelfCheck = $false
foreach ($a in $actions) {
  $row = [ordered]@{ ext = $a.ext; op = $a.op; ok = $false; current = ''; error = '' }
  try {
    if ($a.op -eq 'set') {
      if (-not $didSelfCheck) {
        Set-FTA -ProgId $a.progId -Extension $a.ext | Out-Null
        $didSelfCheck = $true
      } else {
        Set-FTA -ProgId $a.progId -Extension $a.ext -SkipSelfCheck | Out-Null
      }
    } else {
      Remove-FTA -ProgramPath $a.progId -Extension $a.ext | Out-Null
    }
    $now = [string](Get-FTA $a.ext)
    $row.current = $now
    if ($a.op -eq 'set') { $row.ok = ($now -eq $a.progId) }
    else { $row.ok = ($now -ne $a.progId) }
    if (-not $row.ok -and -not $row.error) {
      $row.error = if ($a.op -eq 'set') { "effective default is '$now', expected '$($a.progId)'" } else { "still defaulted to '$now'" }
    }
  } catch {
    $row.error = $_.Exception.Message
  }
  $results += New-Object psobject -Property $row
}
ConvertTo-Json -InputObject @($results) -Compress
`;
  const r = ps(script, timeoutMs || 180000);
  if (r.status !== 0) {
    const err = new Error(r.stderr || r.stdout || r.error || 'Set/Remove FTA failed');
    err.detail = r;
    throw err;
  }
  let data;
  try { data = parseJsonPayload(r.stdout); } catch (e) {
    const err = new Error('FTA result was not JSON');
    err.detail = r;
    throw err;
  }
  if (!data) return [];
  return Array.isArray(data) ? data : [data];
}

function applyUserChoiceDefaults(opts) {
  if (!usesRealFileExts(opts)) return { skipped: true, reason: 'testRoot' };
  const exts = defaultExtensions(opts);
  const current = readEffectiveProgIds(Object.assign({}, opts, { extensions: exts }));
  const saved = loadPreviousDefaults(opts);
  let dirty = false;
  const toSet = [];
  const skippedProtected = [];
  for (const ext of exts) {
    if (opts.skipUcpdProtected && UCPD_PROTECTED_EXTENSIONS.indexOf(ext) >= 0) {
      skippedProtected.push(ext);
      continue;
    }
    const cur = current[ext] || '';
    if (cur !== PROGID) {
      if (!Object.prototype.hasOwnProperty.call(saved, ext)) {
        saved[ext] = cur;
        dirty = true;
      }
      toSet.push(ext);
    }
  }
  if (dirty) savePreviousDefaults(opts, saved);
  if (!toSet.length) {
    return { applied: 0, already: exts.length - skippedProtected.length, skippedProtected, results: [], previous: saved };
  }
  const results = runSftaActions(toSet.map((ext) => ({ op: 'set', ext, progId: PROGID })));
  const failed = results.filter((row) => !row.ok).map((row) => row.ext);
  return { applied: toSet.length, already: exts.length - toSet.length - skippedProtected.length, skippedProtected, failed, results, previous: saved };
}

function restoreUserChoiceDefaults(opts) {
  if (!usesRealFileExts(opts)) return { skipped: true, reason: 'testRoot' };
  const exts = defaultExtensions(opts);
  const current = readEffectiveProgIds(Object.assign({}, opts, { extensions: exts }));
  const saved = loadPreviousDefaults(opts);
  const actions = [];
  for (const ext of exts) {
    const cur = current[ext] || '';
    if (cur !== PROGID) continue;
    const prev = saved[ext] || '';
    if (prev) actions.push({ op: 'set', ext, progId: prev });
    else actions.push({ op: 'remove', ext, progId: PROGID });
  }
  const results = actions.length ? runSftaActions(actions) : [];
  const failed = results.filter((row) => !row.ok).map((row) => row.ext);
  if (!failed.length) clearPreviousDefaults(opts);
  return { restored: actions.length, failed, results, previous: saved };
}

function stripExecutableOpenWithProgids(opts) {
  const k = keys(opts);
  const extList = EXECUTABLE_EXTENSIONS.map((e) => e.replace(/'/g, "''")).join("','");
  const script = `
$ErrorActionPreference = 'Continue'
$classes = '${k.classes.replace(/'/g, "''")}'
$exts = @('${extList}')
$removed = @()
foreach ($ext in $exts) {
  $ow = Join-Path $classes ($ext + '\\OpenWithProgids')
  if (Test-Path $ow) {
    $props = Get-ItemProperty -Path $ow -ErrorAction SilentlyContinue
    if ($props -and ($props.PSObject.Properties.Name -contains '${PROGID}')) {
      Remove-ItemProperty -Path $ow -Name '${PROGID}' -ErrorAction SilentlyContinue
      $removed += $ext
    }
  }
}
if ($removed.Count) { $removed -join ',' } else { 'NONE' }
`;
  const r = ps(script);
  const out = (r.stdout || '').trim().split(/\r?\n/).pop() || 'NONE';
  return {
    removed: out === 'NONE' ? [] : out.split(',').filter(Boolean),
    status: r.status,
    stderr: r.stderr || '',
  };
}

function withdrawExecutableDefaults(opts) {
  if (!usesRealFileExts(opts)) return { skipped: true, reason: 'testRoot' };
  const openWithStrip = stripExecutableOpenWithProgids(opts);
  const exts = EXECUTABLE_EXTENSIONS.slice();
  const current = readEffectiveProgIds(Object.assign({}, opts, { extensions: exts }));
  const saved = loadPreviousDefaults(opts);
  const actions = [];
  const skipped = [];
  for (const ext of exts) {
    const cur = current[ext] || '';
    if (cur !== PROGID) {
      if (cur) skipped.push({ ext, current: cur, reason: 'not-ours' });
      continue;
    }
    const prev = saved[ext] || '';
    if (prev && prev !== PROGID) {
      actions.push({ op: 'set', ext, progId: prev, reason: 'restore-previous' });
    } else if (SYSTEM_DEFAULT_PROGID[ext]) {
      actions.push({ op: 'set', ext, progId: SYSTEM_DEFAULT_PROGID[ext], reason: 'system-default' });
    } else {
      actions.push({ op: 'remove', ext, progId: PROGID, reason: 'clear-ours' });
    }
  }
  const results = actions.length ? runSftaActions(actions.map((a) => ({ op: a.op, ext: a.ext, progId: a.progId }))) : [];
  const failed = results.filter((row) => !row.ok).map((row) => row.ext);
  return {
    withdrawn: actions.length,
    failed,
    actions,
    results,
    skipped,
    openWithStrip,
  };
}

function enableDefaultManager(opts) {
  registerAssociations(opts);
  const applied = applyUserChoiceDefaults(opts);
  const withdrawn = withdrawExecutableDefaults(opts);
  const st = associationStatus(opts);
  st.apply = applied;
  st.withdrawn = withdrawn;
  return st;
}

function disableDefaultManager(opts) {
  const restored = restoreUserChoiceDefaults(opts);
  const st = unregisterAssociations(opts);
  st.restore = restored;
  return st;
}

module.exports = {
  PROGID,
  APP_NAME,
  TEXT_EXTENSIONS,
  openCommand,
  isPackedAsar,
  repairOpenCommand,
  registerAssociations,
  unregisterAssociations,
  associationStatus,
  enableDefaultManager,
  disableDefaultManager,
  applyUserChoiceDefaults,
  restoreUserChoiceDefaults,
  readEffectiveProgIds,
  previousDefaultsPath,
  UCPD_PROTECTED_EXTENSIONS,
  EXECUTABLE_EXTENSIONS,
  OPEN_WITH_ONLY_EXTENSIONS,
  defaultExtensions,
  openWithExtensions,
  withdrawExecutableDefaults,
  stripExecutableOpenWithProgids,
  collectOpenFiles,
};
