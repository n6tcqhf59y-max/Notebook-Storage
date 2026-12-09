'use strict';

const assoc = require('./file-assoc');

function shortError(err) {
  let s = '';
  if (err == null) s = '';
  else if (typeof err === 'string') s = err;
  else s = err.message || String(err);
  s = String(s).replace(/\s+/g, ' ').trim();
  const cut = s.search(/To change it anyway|Disable-Ucpd|powershell -NoProfile|打开 PowerShell/i);
  if (cut > 0) s = s.slice(0, cut).trim();
  if (s.length > 120) s = s.slice(0, 117) + '…';
  return s || '未知错误';
}

function summarize(on, st) {
  if (on) {
    if (st && st.autoDefaultOk) return { ok: true, status: st };
    const miss = (st && st.missingSettableExts) || [];
    let error = '未能把文本格式设为默认打开方式';
    if (miss.length) error = '未能设为默认：' + miss.join(' ');
    if (st && st.error) error = shortError(st.error);
    return { ok: false, error, status: st };
  }
  const failed = st && st.restore && Array.isArray(st.restore.failed) ? st.restore.failed : [];
  if (failed.length) return { ok: false, error: '未能取消默认打开方式', status: st };
  return { ok: true, status: st };
}

function run(op, opts) {
  const o = opts || {};
  if (op === 'ping') return { ok: true, ping: true };
  if (op === 'enable') return summarize(true, assoc.enableDefaultManager(o));
  if (op === 'disable') return summarize(false, assoc.disableDefaultManager(o));
  // 启动时的修复和撤回。每一步自己吞掉错误，避免一步失败就跳过后面的。
  if (op === 'startup') {
    const out = { ok: true };
    try { out.repair = assoc.repairOpenCommand(o); }
    catch (err) { out.repairError = shortError(err); }
    try { out.withdraw = assoc.withdrawExecutableDefaults(o); }
    catch (err) { out.withdrawError = shortError(err); }
    if (o.defaultTextManager) {
      try {
        out.enable = summarize(true, assoc.enableDefaultManager(Object.assign({}, o, { skipUcpdProtected: true })));
      } catch (err) { out.enableError = shortError(err); }
    }
    return out;
  }
  throw new Error('未知的关联操作');
}

function reply(msg) {
  try {
    if (typeof process.send === 'function') process.send(msg);
    else process.stdout.write(JSON.stringify(msg));
  } catch (_) {}
}

if (typeof process.send === 'function') {
  process.on('message', (msg) => {
    try {
      reply(run(msg && msg.op, msg && msg.opts));
    } catch (err) {
      reply({ ok: false, error: shortError(err) });
    }
  });
} else {
  const op = process.argv[2];
  let opts = {};
  try { if (process.argv[3]) opts = JSON.parse(process.argv[3]); } catch (_) {}
  try {
    const out = run(op, opts);
    process.stdout.write(JSON.stringify(out));
    if (!out.ok) process.exitCode = 1;
  } catch (err) {
    process.stdout.write(JSON.stringify({ ok: false, error: shortError(err) }));
    process.exitCode = 1;
  }
}
