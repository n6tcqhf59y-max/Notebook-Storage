(() => {
  const btnNew = document.getElementById('btnNew');
  const searchInput = document.getElementById('searchInput');
  const sidebar = document.getElementById('sidebar');
  const noteListUnfiled = document.getElementById('noteListUnfiled');
  const noteListProjects = document.getElementById('noteListProjects');
  const sbStage = document.getElementById('sbStage');
  const sbCube = document.getElementById('sbCube');
  const editorEmpty = document.getElementById('editorEmpty');
  const editorWrap = document.getElementById('editorWrap');
  const editorHeading = document.getElementById('editorHeading');
  const editorMeta = document.getElementById('editorMeta');
  const editor = document.getElementById('editor');
  const hovertip = document.getElementById('hovertip');
  const tipHead = document.getElementById('tipHead');
  const ctxMenu = document.getElementById('ctxMenu');
  const btnNewFolder = document.getElementById('btnNewFolder');
  const btnSettings = document.getElementById('btnSettings');

  // headingKeys 是"标题级别 -> 组合键字符串"，字符串格式跟 keyComboFromEvent
  // 拼出来的一致（比如 "Ctrl+1"），这样存的和比对的是同一种写法，不用
  // 另外维护一套解析。settings 在 boot 阶段从磁盘读出来后原地覆盖这份默认值。
  const DEFAULT_HEADING_KEYS = { h1: 'Ctrl+1', h2: 'Ctrl+2', h3: 'Ctrl+3' };
  const HEADING_LABELS = { h1: '最大标题', h2: '中等标题', h3: '小标题' };
  const HEADING_TAGS = { h1: 'H1', h2: 'H2', h3: 'H3' };

  // selectedId 是左边列表里高亮的那篇（永远是顶层文本）；viewId 是编辑器里
  // 实际正在看/改的那一页——平时跟 selectedId 相同，点进子页面后就是子页面的 id。
  const state = {
    notes: [], folders: [], openFiles: [], selectedId: null, viewId: null,
    settings: { headingKeys: { ...DEFAULT_HEADING_KEYS } },
  };
  let saveTimer = null;
  // 正在被拖动的文本 id——文件夹头、"未分类"分隔线在 dragover/drop 时读它。
  let draggingNoteId = null;
  // 展开文件夹时要不要放"铺开"动画，跟 dealArchive 是同一个道理，只是要
  // 按 id 区分——同一时刻可能不止一个文件夹在展开。
  const dealFolders = new Set();
  // 正在播收起动画的文件夹 -> 收尾的 setTimeout。动画中途再点一次要能取消它。
  const folderAnimating = new Map();
  // 刚新建的文件夹 id，只在建出来那一次渲染里播"落进来"的动画。
  let justAddedFolder = null;

  // "未分类"不是真文件夹，但在列表里当成排在最前面的一个分组：不能改名、不能删，
  // 折叠状态存在设置里（unfiledCollapsed）。
  const UNFILED_ID = '__unfiled__';
  const UNFILED = { id: UNFILED_ID, name: '未分类', collapsed: false };
  // 点了 ✓ 隐藏的文本（note.archived）留在原来的分组里，收在分组最上面的"已隐藏 N 个"后面。
  // 哪些分组把隐藏区展开着只存在于运行期、不落盘：每次打开都是收起的。
  const hiddenOpen = new Set();
  // 刚展开的那一次要放"铺开"动画，跟 dealFolders 同理，按分组 id 区分。
  const dealHidden = new Set();
  // 隐藏区收起动画播放期间锁住对应分组的 toggle，防止连点。
  const hiddenAnimating = new Set();

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      window.notesAPI.save({ notes: state.notes, folders: state.folders }).catch((err) => {
        console.error('保存失败', err);
        editorMeta.textContent = '保存失败，请检查磁盘空间或权限（详情见 error.log）';
      });
    }, 400);
  }

  function formatTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function deriveTitleFromText(text) {
    const lines = (text || '').split('\n').map((s) => s.trim()).filter(Boolean);
    return lines[0] ? lines[0].slice(0, 200) : '新文本';
  }

  // 标题栏（第一行）留空也没关系——这时左边列表就拿正文首行顶上。
  function computeTitle(note) {
    const heading = (note.heading || '').trim();
    if (heading) return heading.slice(0, 200);
    const hit = titleCache.get(note);
    if (hit && hit.content === note.content) return hit.title;
    const title = firstLineFromHTML(note.content);
    titleCache.set(note, { content: note.content, title });
    return title;
  }

  function plainTextFromHTML(html) {
    const tmp = document.createElement('div');
    // 不能用 visibility:hidden 藏它——按 innerText 的规范定义，
    // visibility:hidden 的节点不算"being rendered"，取到的永远是空串。
    // 挪到屏幕外但保持正常渲染，innerText 才能量出真实的换行。
    tmp.style.position = 'fixed';
    tmp.style.left = '-99999px';
    tmp.style.top = '0';
    tmp.style.whiteSpace = 'pre-wrap';
    tmp.innerHTML = html || '';
    document.body.appendChild(tmp);
    const text = tmp.innerText;
    document.body.removeChild(tmp);
    return text;
  }

  // 列表标题只要正文第一行。冷启动时 WeakMap 是空的，整篇替换会把 data URL
  // 和第一行之后的正文都扫一遍。这里读到第一行非空文字就停，图片、script、
  // style、注释整段跳过，不创建 DOM。
  const titleCache = new WeakMap();
  function firstLineFromHTML(html) {
    const s = String(html || '');
    const n = s.length;
    let i = 0;
    let out = '';

    // 只解码已经收集到的第一行，顺序和原先的整篇替换一致。
    // 空行要和「新文本」分开，所以这里先看有没有字，再交给 deriveTitleFromText。
    const firstLine = (text) => {
      const decoded = text
        .replace(/&nbsp;/gi, '\u00a0')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
      const hasLine = decoded.split('\n').some((part) => part.trim());
      return hasLine ? deriveTitleFromText(decoded) : '';
    };

    const lowerAt = (pos) => {
      const c = s[pos];
      return c >= 'A' && c <= 'Z' ? String.fromCharCode(c.charCodeAt(0) + 32) : c;
    };
    const startsTag = (name) => {
      const lit = '<' + name;
      if (i + lit.length > n) return false;
      for (let k = 0; k < lit.length; k++) if (lowerAt(i + k) !== lit[k]) return false;
      if (name === 'img') {
        const next = s[i + lit.length];
        if (next && /[A-Za-z0-9_]/.test(next)) return false;
      }
      return true;
    };
    const findClose = (needle, from) => {
      const len = needle.length;
      for (let p = from; p <= n - len; p++) {
        let ok = true;
        for (let k = 0; k < len; k++) if (lowerAt(p + k) !== needle[k]) { ok = false; break; }
        if (ok) return p;
      }
      return -1;
    };

    while (i < n) {
      if (s[i] !== '<') {
        const lt = s.indexOf('<', i);
        const end = lt < 0 ? n : lt;
        const nl = s.indexOf('\n', i);
        if (nl >= 0 && nl < end) {
          out += s.slice(i, nl);
          const ready = firstLine(out);
          if (ready) return ready;
          out += '\n';
          i = nl + 1;
          continue;
        }
        out += s.slice(i, end);
        i = end;
        continue;
      }

      if (s.startsWith('<!--', i)) {
        const end = s.indexOf('-->', i + 4);
        if (end < 0) {
          const gt = s.indexOf('>', i);
          if (gt < 0) { out += s.slice(i); break; }
          i = gt + 1;
          continue;
        }
        i = end + 3;
        continue;
      }

      if (startsTag('script')) {
        const close = findClose('</script>', i + 7);
        if (close >= 0) { i = close + '</script>'.length; continue; }
      } else if (startsTag('style')) {
        const close = findClose('</style>', i + 6);
        if (close >= 0) { i = close + '</style>'.length; continue; }
      } else if (startsTag('img')) {
        const gt = s.indexOf('>', i);
        if (gt >= 0) { i = gt + 1; continue; }
      }

      const gt = s.indexOf('>', i);
      if (gt < 0) { out += s.slice(i); break; }
      const tag = s.slice(i, gt + 1);
      i = gt + 1;
      if (/^<br\s*\/?>$/i.test(tag) || /^<\/(div|p|h1|h2|h3|li|tr|blockquote|pre|table)>$/i.test(tag)) {
        const ready = firstLine(out);
        if (ready) return ready;
        out += '\n';
      }
    }

    return firstLine(out) || '新文本';
  }

  function isFileNote(note) { return !!(note && note.filePath); }

  function fileNoteId(filePath) {
    return 'file:' + String(filePath || '').replace(/\\/g, '/').toLowerCase();
  }

  function findNote(id) {
    return state.notes.find((n) => n.id === id)
      || (state.openFiles || []).find((n) => n.id === id)
      || null;
  }

  function getSelectedNote() {
    return findNote(state.selectedId);
  }

  // --- 子页面 -------------------------------------------------------------------
  // 子页面就是一条带 parentId 的普通 note，跟顶层文本存在同一个 notes 数组里，
  // 只是不进左边列表。正文里指向它的是一个 <span class="sub-link" data-sub=id>，
  // contenteditable=false 做成一整块：点它就是进子页面，不会把光标放进去改字。
  // 子页面里还能再挂子页面，层级完全靠 parentId 往上追。

  function getViewNote() {
    return findNote(state.viewId) || getSelectedNote();
  }

  // 从这一页一路追到顶层文本，返回 [顶层, …, 这一页]。guard 防的是手改数据
  // 改出环来——那样宁可截断也不能死循环把界面卡死。
  function chainOf(note) {
    const chain = [];
    let n = note;
    for (let guard = 0; n && guard < 64; guard++) {
      chain.unshift(n);
      if (!n.parentId) break;
      n = state.notes.find((x) => x.id === n.parentId);
    }
    return chain;
  }

  function rootOf(note) {
    return chainOf(note)[0] || note;
  }

  // 子页面最多往下钻几层（顶层文本算第 0 层）。层级一深人就会迷路，5 层也正好
  // 对应 index.html 里 --lv1…--lv5 五种层级色——想放宽就把这里和颜色一起加。
  const MAX_SUB_DEPTH = 5;

  function depthOf(note) {
    return Math.max(0, chainOf(note).length - 1);
  }

  // 第 n 层的层级色，给元素挂上 --lc，样式表里统一用 rgb(var(--lc))。
  function paintLevel(el, n) {
    const lv = Math.min(MAX_SUB_DEPTH, Math.max(1, n));
    el.style.setProperty('--lc', `var(--lv${lv})`);
  }

  // 某一页底下的全部子孙（不含自己），删除父页时一起带走。
  function descendantIds(id) {
    const out = new Set();
    const queue = [id];
    while (queue.length) {
      const cur = queue.shift();
      for (const n of state.notes) {
        if (n.parentId === cur && !out.has(n.id)) { out.add(n.id); queue.push(n.id); }
      }
    }
    return out;
  }

  // 父页已经不在了的子页面（顶层被收纳区到期清掉之类）一并清走，
  // 否则它们永远看不见、却一直占着 notes.json。
  function pruneOrphans() {
    let changed = false;
    for (;;) {
      const ids = new Set(state.notes.map((n) => n.id));
      const keep = state.notes.filter((n) => !n.parentId || ids.has(n.parentId));
      if (keep.length === state.notes.length) return changed;
      state.notes = keep;
      changed = true;
    }
  }

  function touchNote(note) {
    if (isFileNote(note)) { note.updatedAt = Date.now(); return; }
    const now = Date.now();
    note.updatedAt = now;
    // 改子页面也算改了这篇文本：顶层跟着刷新时间，左边列表才会把它顶上来。
    const root = rootOf(note);
    if (root !== note) root.updatedAt = now;
    touchFolder(root.folderId);
  }

  // --- 文件夹自动收纳 ---------------------------------------------------------
  // 口径照抄 Claude Code 的「闲置项目自动收纳」：计时单位是**软件开过的日子**
  // （settings.openDays，当天开过就 +1，没开的日子不算），不是日历时间——出门一周
  // 回来不会一下子全被收走。
  //   folder.usedDay     最后一次在这个文件夹里改字 / 新建 / 拖进文本的那个开机日（点开看不算）
  //   folder.archived    在收纳区里；autoArchived = 是自动收进去的（再改到里面的文本就自己移出）
  //   folder.archivedDay 进收纳区的那个开机日
  // 收纳只是挪到列表底部的收纳区，里面的文本一个字不动，搜索照样搜得到。
  const ARCHIVE_DAYS = 14;
  const dayCounter = { openDays: 0, lastOpenDay: '' };
  // 弹窗提醒的待确认队列，落在 settings.json：没点「知道了」就关软件/重启电脑，下次打开还弹。
  let archiveNotice = [];
  // 收纳区展开与否只存运行期：每次打开都是收起的。
  let folderArchOpen = false;

  function localDayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function touchFolder(folderId) {
    if (!folderId) return;
    const f = state.folders.find((x) => x.id === folderId);
    if (!f) return;
    f.usedDay = dayCounter.openDays;
    if (f.archived && f.autoArchived) {
      unarchiveFolder(f, true);
      renderList(searchInput.value);
    }
  }

  function archiveFolder(f) {
    f.archived = true;
    delete f.autoArchived;            // 手动收纳是你的决定：改到里面的文本也不自动挪出
    f.archivedDay = dayCounter.openDays;
    scheduleSave();
    renderList(searchInput.value);
  }

  function unarchiveFolder(f, silent) {
    delete f.archived; delete f.autoArchived; delete f.archivedDay;
    // 闲置计时从今天重新数，否则下一次 sweep 立刻又把它收回去。
    f.usedDay = dayCounter.openDays;
    scheduleSave();
    if (!silent) renderList(searchInput.value);
  }

  // 悬停文件夹时气泡里那一行。null = 不显示（未分类）。calm = 不急，灰字。
  function folderArchiveCountdown(f) {
    if (!f || f.id === UNFILED_ID) return null;
    if (f.archived) {
      return { text: f.autoArchived ? '已自动收纳 · 在里面改文本会自动移出' : '已手动收纳 · 右键可移出', calm: true };
    }
    const used = typeof f.usedDay === 'number' ? f.usedDay : dayCounter.openDays;
    const left = ARCHIVE_DAYS - (dayCounter.openDays - used);
    if (left <= 0) return { text: '闲置已到期 · 正在看里面的文本，暂不收纳' };
    return { text: `还剩 ${left} 个开机日自动收纳（在里面改文本就重新计时）`, calm: left > 3 };
  }

  // 开机日 +1、收走闲置文件夹。启动时跑一次，之后每小时再看一次（跨午夜开着也能数到新的一天）。
  function sweepIdleFolders() {
    const k = localDayKey();
    let settingsDirty = false;
    if (dayCounter.lastOpenDay !== k) {
      dayCounter.lastOpenDay = k;
      dayCounter.openDays += 1;
      settingsDirty = true;
    }
    const D = dayCounter.openDays;
    // 正在看的那篇所在的文件夹不算「没在用」。
    const viewing = state.notes.find((n) => n.id === state.selectedId);
    const viewingFolder = viewing && viewing.folderId;
    let dirty = false;
    const moved = [];
    for (const f of state.folders) {
      // 功能上线前就有的 / 新建的文件夹没有记录 —— 从今天开始数，而不是当场收走。
      if (typeof f.usedDay !== 'number') { f.usedDay = D; dirty = true; }
      if (f.archived) continue;
      if (D - f.usedDay < ARCHIVE_DAYS || f.id === viewingFolder) continue;
      f.archived = true; f.autoArchived = true; f.archivedDay = D; f.collapsed = true;
      moved.push(f.name || '未命名文件夹');
      dirty = true;
    }
    if (moved.length) {
      for (const name of moved) archiveNotice.push({ name, days: ARCHIVE_DAYS, at: Date.now() });
      settingsDirty = true;
      renderList(searchInput.value);
    }
    if (dirty) scheduleSave();
    if (settingsDirty) {
      window.settingsAPI.save({ openDays: dayCounter.openDays, lastOpenDay: dayCounter.lastOpenDay, archiveNotice })
        .catch((err) => console.error('保存设置失败', err));
    }
    showArchiveNotice();
  }

  const archNoticeDlg = document.getElementById('archNoticeDlg');
  function showArchiveNotice() {
    if (!archiveNotice.length) return;
    document.getElementById('anTitle').textContent = `${archiveNotice.length} 个文件夹已自动收纳`;
    document.getElementById('anSub').textContent = `这些文件夹 ${ARCHIVE_DAYS} 个开机日没改过里面的文本，`
      + '已移到列表最底下的收纳区，文本一个字没动。在里面再改文本会自动移出，也可以右键手动移出。';
    const list = document.getElementById('anList');
    list.innerHTML = '';
    for (const it of archiveNotice) {
      const row = document.createElement('div');
      row.className = 'anotice-item';
      const b = document.createElement('b'); b.textContent = it.name;
      const sp = document.createElement('span');
      const d = new Date(it.at || Date.now());
      sp.textContent = `${d.getMonth() + 1}/${d.getDate()} 收纳`;
      row.append(b, sp); list.appendChild(row);
    }
    archNoticeDlg.classList.add('show');
    document.getElementById('anOk').focus();
  }
  function closeArchiveNotice() {
    if (!archNoticeDlg.classList.contains('show')) return;
    archNoticeDlg.classList.remove('show');
    archiveNotice = [];
    window.settingsAPI.save({ archiveNotice: [] }).catch((err) => console.error('保存设置失败', err));
  }
  document.getElementById('anOk').addEventListener('click', closeArchiveNotice);
  archNoticeDlg.addEventListener('mousedown', (e) => { if (e.target === archNoticeDlg) closeArchiveNotice(); });
  archNoticeDlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); closeArchiveNotice(); }
  });

  // --- sidebar list ---------------------------------------------------------

  const tipArch = document.getElementById('tipArch');
  // getArch 给了就是文件夹：不管名字有没有被截断都弹，气泡里多一行收纳倒计时（现算，跨天也准）。
  function attachTooltip(el, getText, getArch) {
    el.addEventListener('mouseenter', () => {
      const arch = getArch ? getArch() : null;
      if (!arch && el.scrollWidth <= el.clientWidth) return;
      tipHead.textContent = getText();
      tipArch.textContent = arch ? arch.text : '';
      tipArch.classList.toggle('calm', !!(arch && arch.calm));
      tipArch.style.display = arch ? '' : 'none';
      hovertip.classList.add('show');
      positionTip(el);
    });
    el.addEventListener('mousemove', () => positionTip(el));
    el.addEventListener('mouseleave', () => hovertip.classList.remove('show'));
  }

  function positionTip(el) {
    const r = el.getBoundingClientRect();
    hovertip.style.left = `${r.left}px`;
    hovertip.style.top = `${r.bottom + 8}px`;
  }

  // 右键菜单的内容按目标类型（文本 / 文件夹）现拼，不再是写死的单个"删除"。
  function showCtxMenu(x, y, type, id) {
    ctxMenu.innerHTML = '';

    const addItem = (label, handler, danger) => {
      const item = document.createElement('div');
      item.className = 'ctx-item' + (danger ? ' danger' : '');
      item.textContent = label;
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        ctxMenu.style.display = 'none';
        handler();
      });
      ctxMenu.appendChild(item);
    };
    const addSep = () => {
      const sep = document.createElement('div');
      sep.className = 'ctx-sep';
      ctxMenu.appendChild(sep);
    };

    if (type === 'note') {
      const note = findNote(id);
      if (!note) return;
      if (isFileNote(note)) {
        addItem('关闭', () => closeExternalFile(id));
        addItem('在资源管理器中显示', () => window.filesAPI && window.filesAPI.showInFolder(note.filePath));
        placeCtxMenu(x, y);
        return;
      }
      addItem(note.archived ? '取消隐藏' : '隐藏', () => toggleHidden(id));
      addSep();
      if (state.folders.length) {
        for (const f of state.folders) {
          if (note.folderId === f.id) continue;
          addItem(`移到「${f.name || '未命名文件夹'}」`, () => moveNoteToFolder(id, f.id));
        }
        if (note.folderId) addItem('移出文件夹', () => moveNoteToFolder(id, null));
        addSep();
      }
      addItem('新建文件夹并移入…', () => openFolderDlg({ mode: 'create', thenMoveNoteId: id }));
      addSep();
      addItem('删除', () => removeNote(id), true);
    } else if (type === 'image') {
      addItem('复制图片', () => copyImage(id));
    } else if (type === 'text') {
      // id 在这个分支是 { range, chkEls, strikeEl }：range 是右键那一刻的
      // 选区快照（菜单本身会偷走一次 mousedown，靠它而不是靠实时 selection
      // 才不会点到菜单项时选区已经被清掉）；chkEls 是这次要取消的所有勾选项
      // （选区碰到的每一条，加上光标底下那一条），strikeEl 是光标底下的删除线。
      const { range, chkEls, strikeEl, subEl, codeEl, caret, linkEl } = id;
      // 框里面右键只管框本身——勾选框、划横线、子页面放进框里都没意义。
      if (codeEl) {
        addItem('复制代码框里的文字', () => copyCodeBox(codeEl));
        addItem('粘贴', () => pasteFromMenu(range || caret, true));
        addItem('取消代码框', () => unwrapCodeBox(codeEl), true);
        placeCtxMenu(x, y);
        return;
      }
      if (linkEl) {
        addItem('复制链接', () => copyNoteLink(linkEl));
        addSep();
      }
      if (subEl) {
        addItem('进入子页面', () => enterSubPage(subEl));
        addItem('取消子页面', () => removeSubLink(subEl), true);
        if (chkEls.length || strikeEl || range) addSep();
      }
      if (chkEls.length) addItem('取消勾选框', () => chkEls.forEach(unwrapChecklistItem));
      if (strikeEl) addItem('取消划横线', () => unwrapEl(strikeEl));
      if (range) {
        if (chkEls.length || strikeEl) addSep();
        addItem('加勾选框', () => addChecklist(range));
        addItem('划横线', () => wrapRangeWith(range, 'txt-strike'));
        addItem('放进代码框里', () => wrapInCodeBox(range));
        if (!subEl) {
          const view = getViewNote();
          if (view && depthOf(view) >= MAX_SUB_DEPTH) {
            // 到底了也照样把这一项摆出来，只是灰掉并说清原因——直接不显示的话，
            // 用户会以为这个功能坏了。
            const item = document.createElement('div');
            item.className = 'ctx-item disabled';
            item.textContent = `添加子页面（已到第 ${MAX_SUB_DEPTH} 层，最深了）`;
            item.addEventListener('click', (e) => e.stopPropagation());
            ctxMenu.appendChild(item);
          } else {
            addItem('添加子页面', () => addSubPage(range));
          }
        }
      } else {
        // 没选中文字：在右键点到的位置插一个空框。
        if (chkEls.length || strikeEl || subEl) addSep();
        addItem('插入一个代码框', () => insertCodeBox(caret));
      }
      addSep();
      addItem('粘贴', () => pasteFromMenu(range || caret, false));
      addItem('粘贴为纯文本', () => pasteFromMenu(range || caret, true));
    } else if (type === 'folder') {
      addItem('在此新建文本', () => createNote(id));
      if (id !== UNFILED_ID) {
        addItem('重命名…', () => openFolderDlg({ mode: 'rename', folderId: id }));
        const f = state.folders.find((x) => x.id === id);
        if (f) addItem(f.archived ? '移出收纳' : '收纳', () => (f.archived ? unarchiveFolder(f) : archiveFolder(f)));
        addSep();
        addItem('删除文件夹', () => deleteFolder(id), true);
      }
    }

    placeCtxMenu(x, y);
  }

  // 菜单默认从鼠标处往右下展开；下面放不下就翻到鼠标上方往上展开，右边放不下
  // 就翻到左边。翻过去还是放不下（菜单比窗口还高）就贴着窗口边、限高、里面滚动。
  // 弹出动画从鼠标那个角长出来，所以 transform-origin 跟着翻转方向走。
  function placeCtxMenu(x, y) {
    const EDGE = 8;
    ctxMenu.style.maxHeight = '';
    ctxMenu.style.left = '0px';
    ctxMenu.style.top = '0px';
    ctxMenu.style.display = 'block';
    const w = ctxMenu.offsetWidth;
    let h = ctxMenu.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (h > vh - EDGE * 2) {
      h = vh - EDGE * 2;
      ctxMenu.style.maxHeight = `${h}px`;
    }
    let left = x;
    let top = y;
    let fromRight = false;
    let fromBottom = false;
    if (x + w > vw - EDGE) { left = x - w; fromRight = true; }
    if (y + h > vh - EDGE) { top = y - h; fromBottom = true; }
    left = Math.max(EDGE, Math.min(left, vw - EDGE - w));
    top = Math.max(EDGE, Math.min(top, vh - EDGE - h));
    ctxMenu.style.left = `${left}px`;
    ctxMenu.style.top = `${top}px`;
    ctxMenu.style.transformOrigin = `${fromRight ? 'right' : 'left'} ${fromBottom ? 'bottom' : 'top'}`;
    ctxMenu.classList.remove('ctx-pop');
    void ctxMenu.offsetWidth; // 连着右键两次时让动画从头再播
    ctxMenu.classList.add('ctx-pop');
  }

  function buildRow(note, isHidden) {
    const row = document.createElement('div');
    row.className = 'note-row'
      + (note.id === state.selectedId ? ' on' : '')
      + (isHidden ? ' archived' : '');
    row.dataset.id = note.id;
    row.draggable = !isFileNote(note);

    const dot = document.createElement('span');
    dot.className = 'note-dot';

    const main = document.createElement('div');
    main.className = 'note-main';

    const titleEl = document.createElement('div');
    titleEl.className = 'note-title';
    titleEl.textContent = computeTitle(note);

    const timeEl = document.createElement('div');
    timeEl.className = 'note-time';
    timeEl.textContent = formatTime(note.updatedAt);

    main.appendChild(titleEl);
    main.appendChild(timeEl);

    const btns = document.createElement('div');
    btns.className = 'note-btns';
    const btnX = document.createElement('button');
    btnX.className = 'note-x';
    btnX.textContent = '✕';
    btnX.title = isFileNote(note) ? '关闭' : '删除';
    const btnPin = document.createElement('button');
    btnPin.className = 'note-pin';
    btnPin.textContent = '✓';
    btnPin.title = isHidden ? '取消隐藏' : '隐藏';
    btns.appendChild(btnX);
    if (!isFileNote(note)) btns.appendChild(btnPin);

    row.appendChild(dot);
    row.appendChild(main);
    row.appendChild(btns);

    row.addEventListener('click', () => selectNote(note.id));
    // 按钮上的点击不能冒泡成"选中这一行"：删掉之后再去选它没有意义，
    // 收纳后行会换个位置，选中态跟着跳也很怪。
    btnX.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isFileNote(note)) closeExternalFile(note.id);
      else removeNote(note.id);
    });
    btnPin.addEventListener('click', (e) => { e.stopPropagation(); toggleHidden(note.id); });
    // 标题现在活在编辑器面板的第一行输入框里，双击这里就是跳过去改，
    // 不再就地弹一个输入框出来。
    titleEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectNote(note.id);
      if (isFileNote(note)) { if (fileText) fileText.focus(); return; }
      editorHeading.focus();
      editorHeading.select();
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, 'note', note.id);
    });
    attachTooltip(titleEl, () => computeTitle(note));

    // 拖到文件夹头上挪进去、拖到"未分类"分隔线上挪出来——落点的
    // dragover/drop 在 buildFolderGroup / renderList 里挂。这里只管
    // 拖动本身的起止状态。
    row.addEventListener('dragstart', (e) => {
      draggingNoteId = note.id;
      row.classList.add('dragging-row');
      document.body.classList.add('note-dragging');
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', () => {
      draggingNoteId = null;
      row.classList.remove('dragging-row');
      document.body.classList.remove('note-dragging');
      document.querySelectorAll('.drop-target').forEach((el) => el.classList.remove('drop-target'));
    });

    return row;
  }

  // 整份重建会先把列表清空，内容高度归零的那一下 scrollTop 被夹回 0——
  // 翻到底下点收纳区里的一条，列表就弹回第一行。重建前记下、建完放回去。
  function queryNoteList(sel) {
    return noteListUnfiled.querySelector(sel) || noteListProjects.querySelector(sel);
  }

  function renderList(filter) {
    const keepU = noteListUnfiled.scrollTop;
    const keepP = noteListProjects.scrollTop;
    buildList(filter);
    noteListUnfiled.scrollTop = keepU;
    noteListProjects.scrollTop = keepP;
  }

  function buildList(filter) {
    const q = (filter || '').trim().toLowerCase();
    const textOf = (n) => ((n.heading || '') + ' ' + (n.content || '').replace(/<[^>]+>/g, ' ')).toLowerCase();
    // 子页面不单独上列表，但搜到子页面里的字要能把它所在的那篇顶层文本找出来。
    const childrenOf = new Map();
    for (const n of state.notes) {
      if (!n.parentId) continue;
      if (!childrenOf.has(n.parentId)) childrenOf.set(n.parentId, []);
      childrenOf.get(n.parentId).push(n);
    }
    const subtreeHas = (n, depth = 0) => textOf(n).includes(q)
      || (depth < 64 && (childrenOf.get(n.id) || []).some((c) => subtreeHas(c, depth + 1)));
    const match = (n) => !q || subtreeHas(n);

    const sorted = state.notes.filter((n) => !n.parentId).sort((a, b) => b.updatedAt - a.updatedAt);
    const shown = sorted.filter(match);

    const byFolder = new Map(state.folders.map((f) => [f.id, []]));
    const unfiled = [];
    for (const note of shown) {
      const bucket = note.folderId && byFolder.has(note.folderId) ? byFolder.get(note.folderId) : null;
      if (bucket) bucket.push(note);
      else unfiled.push(note);
    }
    const fileItems = (state.openFiles || []).filter((n) => {
      if (!q) return true;
      return ((n.heading || '') + ' ' + (n.content || '')).toLowerCase().includes(q);
    });
    // 从外面打开的文件按打开先后排到未分组列表末尾，不和已有笔记按更新时间混排。
    unfiled.push(...fileItems);
    const folders = state.folders.slice().sort((a, b) => a.createdAt - b.createdAt);

    fillUnfiledList(unfiled, q, shown.length === 0 && sorted.length === 0 && !(state.openFiles || []).length);
    fillProjectsList(byFolder, folders, q);
  }

  function attachHiddenToggle(group, folderId, hidden, hiddenRows, open, q, wrap) {
    if (!hidden.length) return;
    const toggle = document.createElement('div');
    toggle.className = 'arch-toggle' + (open ? ' open' : '');
    toggle.innerHTML = open
      ? '<span class="arch-dots">▴</span><span class="arch-count">收起已隐藏</span>'
      : `<span class="arch-dots">•••</span><span class="arch-count">已隐藏 ${hidden.length} 个</span>`;
    toggle.addEventListener('click', () => {
      if (q || hiddenAnimating.has(folderId)) return;
      if (!open) {
        hiddenOpen.add(folderId);
        dealHidden.add(folderId);
        renderList(searchInput.value);
        return;
      }
      hiddenAnimating.add(folderId);
      collapseRows([...wrap.querySelectorAll('.note-row.archived')], () => {
        hiddenAnimating.delete(folderId);
        hiddenOpen.delete(folderId);
        renderList(searchInput.value);
      });
    });
    group.insertBefore(toggle, group.firstChild);
    if (open) {
      const divide = document.createElement('div');
      divide.className = 'arch-divide';
      divide.textContent = '以上为已隐藏';
      group.insertBefore(divide, group.children[1 + hiddenRows.length] || null);
    }
  }

  // 未分组页：只列出未放入用户文件夹的笔记，不显示「未分类」这个分组名。
  function fillUnfiledList(unfiled, q, noNotesAtAll) {
    noteListUnfiled.innerHTML = '';
    const hidden = unfiled.filter((n) => n.archived);
    const live = unfiled.filter((n) => !n.archived);
    if (!unfiled.length) {
      const empty = document.createElement('div');
      empty.className = 'sb-empty';
      empty.textContent = q ? '没有匹配的结果' : (noNotesAtAll ? '还没有文本' : '还没有未分组的文本');
      noteListUnfiled.appendChild(empty);
      return;
    }
    const open = hiddenOpen.has(UNFILED_ID) || (!!q && hidden.length > 0);
    const hiddenRows = open ? hidden.map((note) => buildRow(note, true)) : [];
    const rows = [...hiddenRows, ...live.map((note) => buildRow(note, false))];
    const group = buildGroup(rows);
    attachHiddenToggle(group, UNFILED_ID, hidden, hiddenRows, open, q, noteListUnfiled);
    if (!live.length && !open) {
      const empty = document.createElement('div');
      empty.className = 'folder-empty';
      empty.textContent = hidden.length ? '没有显示的文本' : '还没有文本';
      group.appendChild(empty);
    }
    noteListUnfiled.appendChild(group);
    if (dealHidden.has(UNFILED_ID)) {
      dealHidden.delete(UNFILED_ID);
      queueMicrotask(() => dealRows(hiddenRows));
    }
  }

  function fillProjectsList(byFolder, folders, q) {
    noteListProjects.innerHTML = '';
    const drop = document.createElement('div');
    drop.className = 'unfile-drop';
    drop.textContent = '拖到这里移出分组';
    drop.addEventListener('dragover', (e) => {
      if (!draggingNoteId) return;
      e.preventDefault();
      drop.classList.add('drop-target');
    });
    drop.addEventListener('dragleave', (e) => {
      if (!drop.contains(e.relatedTarget)) drop.classList.remove('drop-target');
    });
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('drop-target');
      if (draggingNoteId) moveNoteToFolder(draggingNoteId, null);
    });
    noteListProjects.appendChild(drop);

    const liveFolders = folders.filter((f) => !f.archived);
    const archived = folders.filter((f) => f.archived && (!q || (byFolder.get(f.id) || []).length));
    if (!liveFolders.length && !archived.length) {
      const empty = document.createElement('div');
      empty.className = 'sb-empty';
      empty.textContent = q ? '没有匹配的结果' : '还没有文件夹，点左上角按钮新建';
      noteListProjects.appendChild(empty);
      return;
    }
    for (const folder of liveFolders) {
      noteListProjects.appendChild(buildFolderGroup(folder, byFolder.get(folder.id) || [], q));
    }
    if (archived.length) {
      const open = folderArchOpen || !!q;
      const toggle = document.createElement('div');
      toggle.className = 'farch-toggle';
      toggle.textContent = open ? `收纳 · ${archived.length} 个文件夹 ▴` : `收纳 · ${archived.length} 个文件夹 ▾`;
      toggle.addEventListener('click', () => {
        if (q) return;
        folderArchOpen = !folderArchOpen;
        renderList(searchInput.value);
      });
      noteListProjects.appendChild(toggle);
      if (open) {
        for (const folder of archived) {
          const g = buildFolderGroup(folder, byFolder.get(folder.id) || [], q);
          g.classList.add('archived-folder');
          noteListProjects.appendChild(g);
        }
      }
    }
  }

  // 侧栏两页切换。默认未分组页；上次停在哪一页会写进 settings.sidebarPage。
  let sidebarPage = 'unfiled';
  let sidebarFlipTimer = null;
  let sidebarFlipping = false;
  const SWIPE_MIN_DX = 64;

  function syncSidebarHalf() {
    if (!sbStage) return;
    const half = sbStage.clientWidth / 2;
    if (half) sbStage.style.setProperty('--sb-half', half + 'px');
  }

  function applySidebarPage(anim) {
    const idx = sidebarPage === 'projects' ? 1 : 0;
    clearTimeout(sidebarFlipTimer);
    syncSidebarHalf();
    const flatten = () => { sbStage.classList.add('flat'); sidebarFlipping = false; };
    const unflatten = () => {
      sbCube.style.transition = 'none';
      sbStage.classList.remove('flat');
      void sbCube.offsetWidth;
      sbCube.style.transition = '';
    };
    if (anim) {
      unflatten();
      sidebarFlipping = true;
    } else {
      sbCube.style.transition = 'none';
    }
    sbCube.style.setProperty('--sb-rot', (-90 * idx) + 'deg');
    noteListUnfiled.classList.toggle('front', idx === 0);
    noteListProjects.classList.toggle('front', idx === 1);
    if (!anim) {
      flatten();
      requestAnimationFrame(() => { sbCube.style.transition = ''; });
    } else {
      sidebarFlipTimer = setTimeout(() => flatten(), 900);
    }
  }

  function setSidebarPage(page, anim) {
    if (page !== 'unfiled' && page !== 'projects') return;
    const changed = page !== sidebarPage;
    sidebarPage = page;
    window.settingsAPI.save({ sidebarPage }).catch((err) => console.error('保存侧栏页面失败', err));
    applySidebarPage(!!(anim && changed));
  }

  // 一串文本行装进同一个容器，:first-child 才能把第一行顶上的细线去掉。
  function buildGroup(rows) {
    const group = document.createElement('div');
    group.className = 'note-group';
    rows.forEach((row) => group.appendChild(row));
    return group;
  }

  // 单个文件夹：上面一块玻璃板（箭头 · 名字 · hover 的 ＋），
  // 下面是这个文件夹里的文本行。结构照抄 Dock 的 .project > .proj-row + .convs。
  function buildFolderGroup(folder, notes, q) {
    // 搜索有命中时强制展开，跟收纳区一个道理：收着的文件夹会让用户
    // 以为搜索没搜到。
    const isUnfiled = folder.id === UNFILED_ID;
    const collapsed = !!folder.collapsed && !q;

    const wrap = document.createElement('div');
    wrap.className = 'folder-group' + (isUnfiled ? ' unfiled' : '')
      + (collapsed ? ' collapsed' : '')
      + (justAddedFolder === folder.id ? ' just-added' : '');
    wrap.dataset.id = folder.id;

    const row = document.createElement('div');
    row.className = 'folder-row';
    row.dataset.id = folder.id;

    const caret = document.createElement('span');
    caret.className = 'folder-caret';
    caret.textContent = '▾';

    const nameEl = document.createElement('span');
    nameEl.className = 'folder-name';
    nameEl.textContent = folder.name || '未命名文件夹';
    if (isUnfiled) nameEl.title = '';

    const plus = document.createElement('button');
    plus.className = 'folder-plus';
    plus.textContent = '＋';
    plus.title = isUnfiled ? '新建文本' : '在这个文件夹里新建文本';

    row.appendChild(caret);
    row.appendChild(nameEl);
    row.appendChild(plus);

    row.addEventListener('click', (e) => {
      if (e.target.closest('.folder-plus')) return;
      toggleFolder(folder.id);
    });
    plus.addEventListener('click', (e) => {
      e.stopPropagation();
      createNote(isUnfiled ? undefined : folder.id);
    });
    row.addEventListener('dblclick', (e) => {
      if (isUnfiled || e.target.closest('.folder-plus')) return;
      e.stopPropagation();
      openFolderDlg({ mode: 'rename', folderId: folder.id });
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      showCtxMenu(e.clientX, e.clientY, 'folder', folder.id);
    });
    row.addEventListener('dragover', (e) => {
      if (!draggingNoteId) return;
      e.preventDefault();
      row.classList.add('drop-target');
    });
    row.addEventListener('dragleave', (e) => {
      if (!row.contains(e.relatedTarget)) row.classList.remove('drop-target');
    });
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop-target');
      if (draggingNoteId) moveNoteToFolder(draggingNoteId, isUnfiled ? null : folder.id);
    });
    if (isUnfiled) attachTooltip(nameEl, () => folder.name || '未命名文件夹');
    else attachTooltip(row, () => folder.name || '未命名文件夹', () => folderArchiveCountdown(folder));

    wrap.appendChild(row);

    // 隐藏的排在分组最前面：先是"已隐藏 N 个"一行，点开后隐藏的文本在上、一条分隔线、正常的在下。
    const hidden = notes.filter((n) => n.archived);
    const live = notes.filter((n) => !n.archived);
    const open = hiddenOpen.has(folder.id) || (!!q && hidden.length > 0);
    const hiddenRows = open ? hidden.map((note) => buildRow(note, true)) : [];
    const rows = collapsed ? [] : [...hiddenRows, ...live.map((note) => buildRow(note, false))];
    const group = buildGroup(rows);
    if (!collapsed && hidden.length) {
      const toggle = document.createElement('div');
      toggle.className = 'arch-toggle' + (open ? ' open' : '');
      toggle.innerHTML = open
        ? '<span class="arch-dots">▴</span><span class="arch-count">收起已隐藏</span>'
        : `<span class="arch-dots">•••</span><span class="arch-count">已隐藏 ${hidden.length} 个</span>`;
      toggle.addEventListener('click', () => {
        if (q || hiddenAnimating.has(folder.id)) return;
        if (!open) {
          hiddenOpen.add(folder.id);
          dealHidden.add(folder.id);
          renderList(searchInput.value);
          return;
        }
        // 收起：隐藏的几行先自己卷回去，动画播完再重渲染。
        hiddenAnimating.add(folder.id);
        collapseRows([...wrap.querySelectorAll('.note-row.archived')], () => {
          hiddenAnimating.delete(folder.id);
          hiddenOpen.delete(folder.id);
          renderList(searchInput.value);
        });
      });
      group.insertBefore(toggle, group.firstChild);
      if (open) {
        const divide = document.createElement('div');
        divide.className = 'arch-divide';
        divide.textContent = '以上为已隐藏';
        group.insertBefore(divide, group.children[1 + hiddenRows.length] || null);
      }
    }
    if (!collapsed && !live.length && !open) {
      const empty = document.createElement('div');
      empty.className = 'folder-empty';
      empty.textContent = hidden.length ? '没有显示的文本' : isUnfiled ? '没有未分类的文本' : '空文件夹 · 把文本拖到上面放进来';
      group.appendChild(empty);
    }
    wrap.appendChild(group);

    // 行已经挂进来量得到高度了，才能挂动画类——dealRows 里先量后挂。
    // 这里 wrap 还没进文档，推迟到本轮渲染结束再铺。
    if (!collapsed && dealFolders.has(folder.id)) {
      const rows = [...group.querySelectorAll('.note-row')];
      queueMicrotask(() => dealRows(rows));
    }
    dealFolders.delete(folder.id);
    if (dealHidden.has(folder.id)) {
      dealHidden.delete(folder.id);
      queueMicrotask(() => dealRows(hiddenRows));
    }

    return wrap;
  }

  // 收起时照 Dock 的 foldProject：**最后一行先走**，整串从底下往上卷进
  // 文件夹板里，而不是从板子底下塌掉。箭头在点下去那一刻就转（.folding），
  // collapsed 等最后一行走完才翻。动画中途再点一次＝撤销这次收起。
  function toggleFolder(id) {
    const folder = id === UNFILED_ID ? UNFILED : state.folders.find((f) => f.id === id);
    if (!folder) return;
    const wrap = queryNoteList(`.folder-group[data-id="${id}"]`);

    if (folderAnimating.has(id)) {
      clearTimeout(folderAnimating.get(id));
      folderAnimating.delete(id);
      renderList(searchInput.value);
      return;
    }

    if (folder.collapsed) {
      folder.collapsed = false;
      dealFolders.add(id);
      saveFolderState(folder);
      renderList(searchInput.value);
      return;
    }

    const rows = wrap ? [...wrap.querySelectorAll('.note-row')] : [];
    if (!rows.length) {
      folder.collapsed = true;
      saveFolderState(folder);
      renderList(searchInput.value);
      return;
    }
    wrap.classList.add('folding');
    const t = collapseRows(rows.slice().reverse(), () => {
      folderAnimating.delete(id);
      folder.collapsed = true;
      saveFolderState(folder);
      renderList(searchInput.value);
    });
    folderAnimating.set(id, t);
  }

  // 真文件夹的折叠状态跟着笔记数据存；"未分类"不在数据里，存进设置。
  function saveFolderState(folder) {
    if (folder.id !== UNFILED_ID) { scheduleSave(); return; }
    window.settingsAPI.save({ unfiledCollapsed: !!folder.collapsed }).catch((err) => console.error('保存设置失败', err));
  }

  function createFolder(name) {
    const folder = { id: crypto.randomUUID(), name, createdAt: Date.now(), collapsed: false };
    state.folders.push(folder);
    justAddedFolder = folder.id;
    scheduleSave();
    renderList(searchInput.value);
    justAddedFolder = null;
    if (sidebarPage !== 'projects') setSidebarPage('projects', true);
    return folder;
  }

  // --- 新建 / 重命名文件夹弹窗 ----------------------------------------------------
  // 照 Dock 的「新建项目」：点按钮弹一块居中的玻璃卡片，一个输入框、取消/创建。
  // 回车确认、Esc 取消、点暗纱空白处关闭。重名直接拦下，在卡片里说原因。
  const folderDlg = document.getElementById('folderDlg');
  const fdlgTitle = document.getElementById('fdlgTitle');
  const fdlgSub = document.getElementById('fdlgSub');
  const fdlgInput = document.getElementById('fdlgInput');
  const fdlgMsg = document.getElementById('fdlgMsg');
  const fdlgOk = document.getElementById('fdlgOk');
  // { mode: 'create' | 'rename', folderId?, thenMoveNoteId? }
  let fdlgCtx = null;

  function fdlgSay(text, bad) {
    fdlgMsg.textContent = text || '';
    fdlgMsg.classList.toggle('bad', !!bad);
  }

  function openFolderDlg(ctx) {
    fdlgCtx = ctx;
    fdlgSay('');
    if (ctx.mode === 'rename') {
      const folder = state.folders.find((f) => f.id === ctx.folderId);
      if (!folder) return;
      fdlgTitle.textContent = '重命名文件夹';
      fdlgSub.textContent = `当前名字：${folder.name}`;
      fdlgOk.textContent = '保存';
      fdlgInput.value = folder.name || '';
    } else {
      fdlgTitle.textContent = '新建文件夹';
      fdlgSub.textContent = ctx.thenMoveNoteId ? '建好后这篇文本会直接放进去' : '给文件夹起个名字';
      fdlgOk.textContent = '创建';
      fdlgInput.value = '';
    }
    folderDlg.classList.add('show');
    fdlgInput.focus();
    fdlgInput.select();
  }

  function closeFolderDlg() {
    folderDlg.classList.remove('show');
    fdlgCtx = null;
  }

  function confirmFolderDlg() {
    if (!fdlgCtx) return;
    const name = fdlgInput.value.trim();
    if (!name) { fdlgSay('名字不能为空', true); fdlgInput.focus(); return; }
    const dupe = state.folders.find((f) => f.id !== fdlgCtx.folderId
      && (f.name || '').trim().toLowerCase() === name.toLowerCase());
    if (dupe) { fdlgSay(`已经有一个叫「${dupe.name}」的文件夹了`, true); fdlgInput.focus(); return; }

    const ctx = fdlgCtx;
    closeFolderDlg();
    if (ctx.mode === 'rename') {
      const folder = state.folders.find((f) => f.id === ctx.folderId);
      if (!folder) return;
      folder.name = name;
      scheduleSave();
      renderList(searchInput.value);
    } else {
      const folder = createFolder(name);
      if (ctx.thenMoveNoteId) moveNoteToFolder(ctx.thenMoveNoteId, folder.id);
    }
  }

  fdlgOk.addEventListener('click', confirmFolderDlg);
  document.getElementById('fdlgCancel').addEventListener('click', closeFolderDlg);
  folderDlg.addEventListener('mousedown', (e) => { if (e.target === folderDlg) closeFolderDlg(); });
  fdlgInput.addEventListener('input', () => fdlgSay(''));
  folderDlg.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); confirmFolderDlg(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFolderDlg(); }
  });

  // --- 删除确认弹窗 ---------------------------------------------------------------
  // 顶替原生 confirm()：系统对话框是白底 Windows 样式，跟整窗玻璃完全不搭。
  // 复用新建文件夹那块玻璃卡片，确认键染红表示危险操作。返回 Promise<boolean>。
  // 键位跟原生 confirm 保持一致：回车＝确认、Esc＝取消，另外点暗纱空白处也是取消。
  const confirmDlg = document.getElementById('confirmDlg');
  const cdlgTitle = document.getElementById('cdlgTitle');
  const cdlgSub = document.getElementById('cdlgSub');
  const cdlgOk = document.getElementById('cdlgOk');
  const cdlgCancel = document.getElementById('cdlgCancel');
  let cdlgResolve = null;

  function askConfirm({ title, sub, okText }) {
    if (cdlgResolve) cdlgResolve(false);
    cdlgTitle.textContent = title;
    cdlgSub.textContent = sub || '';
    cdlgOk.textContent = okText || '删除';
    confirmDlg.classList.add('show');
    cdlgOk.focus();
    return new Promise((resolve) => { cdlgResolve = resolve; });
  }

  function closeConfirm(result) {
    if (!cdlgResolve) return;
    const resolve = cdlgResolve;
    cdlgResolve = null;
    confirmDlg.classList.remove('show');
    resolve(result);
  }

  cdlgOk.addEventListener('click', () => closeConfirm(true));
  cdlgCancel.addEventListener('click', () => closeConfirm(false));
  confirmDlg.addEventListener('mousedown', (e) => { if (e.target === confirmDlg) closeConfirm(false); });
  confirmDlg.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeConfirm(false); }
    else if (e.key === 'Enter' && document.activeElement !== cdlgCancel) { e.preventDefault(); closeConfirm(true); }
  });

  // --- 设置弹窗 -----------------------------------------------------------
  // 左上角 ☰ 胶囊点开的是它正下方的一块两页玻璃面板（跟 Claude Code 的设置
  // 面板同一套：再点一次胶囊、或点面板外面就收起）。第一页是选项列表（以后加的
  // 设置项都往 SETTINGS_MENU 里追加一行），点进某一项才翻到它自己的第二页。
  // 目前只有"快捷键设置"一项。
  const settingsPop = document.getElementById('settingsPop');
  const stgPageMenu = document.getElementById('stgPageMenu');
  const stgPageKb = document.getElementById('stgPageKb');
  const stgPageAssoc = document.getElementById('stgPageAssoc');
  const stgMenu = document.getElementById('stgMenu');
  const stgBack = document.getElementById('stgBack');
  const stgBackAssoc = document.getElementById('stgBackAssoc');
  const assocToggle = document.getElementById('assocToggle');
  const assocToggleRow = document.getElementById('assocToggleRow');
  let defaultTextManagerOn = false;
  let assocBusy = false;
  const kbList = document.getElementById('kbList');
  const kbMsg = document.getElementById('kbMsg');
  const sdlgReset = document.getElementById('sdlgReset');

  function openKbPage() {
    kbMsg.textContent = '';
    kbMsg.classList.remove('bad');
    renderKbList();
    showSettingsPage(stgPageKb);
  }

  // 选项列表数据：label 是显示文字，onOpen 是点进去之后要做的事（通常就是
  // 翻到自己的第二页）。新功能要加设置项时，往这个数组末尾追加一条就行，
  // 不用碰别的代码。
  function setAssocSwitch(on, animate) {
    if (!assocToggle) return;
    if (!animate) assocToggle.classList.add('no-anim');
    assocToggle.setAttribute('aria-checked', on ? 'true' : 'false');
    if (!animate) {
      void assocToggle.offsetWidth;
      assocToggle.classList.remove('no-anim');
    }
  }

  function openAssocPage() {
    // 只按已保存的开关状态立刻显示，不在进页时查询或改写系统关联。
    setAssocSwitch(defaultTextManagerOn, false);
    showSettingsPage(stgPageAssoc);
  }

  const SETTINGS_MENU = [
    { label: '快捷键设置', onOpen: openKbPage },
    { label: '设置为文本默认管理器', onOpen: openAssocPage },
  ];

  function renderStgMenu() {
    stgMenu.innerHTML = '';
    for (const item of SETTINGS_MENU) {
      const row = document.createElement('div');
      row.className = 'stg-menu-item';
      const label = document.createElement('span');
      label.textContent = item.label;
      const chev = document.createElement('span');
      chev.className = 'stg-chev';
      chev.textContent = '›';
      row.appendChild(label);
      row.appendChild(chev);
      row.addEventListener('click', item.onOpen);
      stgMenu.appendChild(row);
    }
  }

  // 两页共用同一块面板，谁在显示只看 display——面板本身的开关是 settingsPop
  // 的 .show 类，跟这个是两回事。
  function showSettingsPage(page) {
    stgPageMenu.style.display = page === stgPageMenu ? '' : 'none';
    stgPageKb.style.display = page === stgPageKb ? '' : 'none';
    if (stgPageAssoc) stgPageAssoc.style.display = page === stgPageAssoc ? '' : 'none';
  }
  // 正在等待下一次按键的标题级别；同一时刻只录一个，非空时全局标题快捷键
  // 监听要让路，否则录制途中弹出来的按键会先把当前标题切了。
  let recordingAction = null;

  // 把一次 keydown 拼成跟存盘格式一致的字符串，比如 "Ctrl+Shift+1"。
  // 顺序固定 Ctrl→Alt→Shift→键本身，这样同一个组合任何时候拼出来的
  // 字符串都长一个样，能直接用 === 比对。
  function keyComboFromEvent(e) {
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    let k = e.key;
    if (k === ' ') k = 'Space';
    else if (k.length === 1) k = k.toUpperCase();
    parts.push(k);
    return parts.join('+');
  }

  function saveHeadingKeys() {
    window.settingsAPI.save({ headingKeys: state.settings.headingKeys }).catch((err) => {
      console.error('保存快捷键失败', err);
    });
  }

  function renderKbList() {
    kbList.innerHTML = '';
    for (const action of Object.keys(HEADING_LABELS)) {
      const row = document.createElement('div');
      row.className = 'kb-row';
      const label = document.createElement('span');
      label.className = 'kb-label';
      label.textContent = HEADING_LABELS[action];
      const btn = document.createElement('button');
      btn.className = 'kb-key';
      btn.textContent = state.settings.headingKeys[action] || '未设置';
      btn.addEventListener('click', () => startRecording(action, btn));
      row.appendChild(label);
      row.appendChild(btn);
      kbList.appendChild(row);
    }
  }

  function startRecording(action, btnEl) {
    if (recordingAction) return; // 一次只录一个，点别的键位按钮前得先完成或 Esc 取消这个
    recordingAction = action;
    kbMsg.textContent = '';
    kbMsg.classList.remove('bad');
    btnEl.classList.add('recording');
    btnEl.textContent = '按下新组合键…';

    const cleanup = () => {
      document.removeEventListener('keydown', onKey, true);
      recordingAction = null;
    };
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { cleanup(); renderKbList(); return; }
      // 光按下修饰键本身不算一次组合，等真正的主键按下再拼。
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
      const combo = keyComboFromEvent(e);
      const conflictAction = Object.keys(state.settings.headingKeys)
        .find((k) => k !== action && state.settings.headingKeys[k] === combo);
      if (conflictAction) {
        kbMsg.textContent = `「${combo}」已经是「${HEADING_LABELS[conflictAction]}」的快捷键，换一个组合`;
        kbMsg.classList.add('bad');
        return; // 保持录制态，可以直接按下一个组合再试
      }
      state.settings.headingKeys[action] = combo;
      saveHeadingKeys();
      cleanup();
      renderKbList();
    };
    document.addEventListener('keydown', onKey, true);
  }

  let settingsOpen = false;

  // 面板左边对齐胶囊、顶边在胶囊下方 10px，跟 Claude Code 的 place() 一样。
  function placeSettings() {
    const r = btnSettings.getBoundingClientRect();
    const w = settingsPop.offsetWidth, EDGE = 8, GAP = 10;
    settingsPop.style.left = Math.min(Math.max(EDGE, r.left), window.innerWidth - EDGE - w) + 'px';
    settingsPop.style.top = (r.bottom + GAP) + 'px';
  }

  function openSettingsDlg() {
    settingsOpen = true;
    renderStgMenu();
    showSettingsPage(stgPageMenu); // 每次点开都从选项列表这一页开始，不记上次翻到哪
    btnSettings.classList.add('on');
    settingsPop.classList.remove('closing');
    settingsPop.classList.add('show');
    placeSettings();
    settingsPop.classList.remove('opening'); void settingsPop.offsetWidth; settingsPop.classList.add('opening');
    // 焦点挪进面板自己身上——Esc 监听挂在 settingsPop 上，焦点不在它或它的
    // 子孙里的话键盘事件根本冒不到这儿。
    settingsPop.focus({ preventScroll: true });
  }
  function closeSettingsDlg() {
    if (!settingsOpen) return;
    settingsOpen = false;
    btnSettings.classList.remove('on');
    settingsPop.classList.remove('opening');
    settingsPop.classList.add('closing');
  }
  settingsPop.addEventListener('animationend', (e) => {
    if (e.animationName === 'setPopOut' && !settingsOpen) settingsPop.classList.remove('show', 'closing');
    else if (e.animationName === 'setPopIn') settingsPop.classList.remove('opening');
  });

  btnSettings.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsOpen ? closeSettingsDlg() : openSettingsDlg();
  });
  // 点面板和胶囊以外的任何地方都收起。录制快捷键途中不收，免得点歪一下前功尽弃。
  document.addEventListener('mousedown', (e) => {
    if (!settingsOpen || recordingAction) return;
    if (settingsPop.contains(e.target) || btnSettings.contains(e.target)) return;
    closeSettingsDlg();
  }, true);
  window.addEventListener('resize', () => { if (settingsOpen) placeSettings(); });
  stgBack.addEventListener('click', () => showSettingsPage(stgPageMenu));
  if (stgBackAssoc) stgBackAssoc.addEventListener('click', () => showSettingsPage(stgPageMenu));
  async function toggleDefaultManager() {
    if (!window.assocAPI || !assocToggle || assocBusy) return;
    const on = assocToggle.getAttribute('aria-checked') !== 'true';
    assocBusy = true;
    setAssocSwitch(on, true);
    assocToggle.disabled = true;
    let ok = false;
    let error = '';
    try {
      const res = await window.assocAPI.set(on);
      ok = !!(res && res.ok);
      error = (res && res.error) || '';
    } catch (err) {
      ok = false;
      error = (err && err.message) || String(err);
    }
    if (ok) {
      defaultTextManagerOn = on;
      showFileToast(on ? '已成功设置为默认文本管理器' : '已取消默认文本管理器');
    } else {
      setAssocSwitch(!on, true);
      showFileToast('设置失败：' + (error || '未知错误'));
    }
    assocToggle.disabled = false;
    assocBusy = false;
  }
  if (assocToggle) assocToggle.addEventListener('click', (e) => { e.stopPropagation(); toggleDefaultManager(); });
  if (assocToggleRow) assocToggleRow.addEventListener('click', (e) => {
    if (e.target === assocToggle) return;
    toggleDefaultManager();
  });
  sdlgReset.addEventListener('click', () => {
    state.settings.headingKeys = { ...DEFAULT_HEADING_KEYS };
    saveHeadingKeys();
    kbMsg.textContent = '';
    kbMsg.classList.remove('bad');
    renderKbList();
  });
  settingsPop.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || recordingAction) return;
    e.preventDefault();
    // 在快捷键这层按 Esc 先退回选项列表，退到头了再按一次才真正收起面板，
    // 跟点 ‹ 返回箭头是同一件事。
    if (stgPageKb.style.display !== 'none' || (stgPageAssoc && stgPageAssoc.style.display !== 'none')) showSettingsPage(stgPageMenu);
    else closeSettingsDlg();
  });

  async function deleteFolder(id) {
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) return;
    const count = state.notes.filter((n) => n.folderId === id).length;
    const ok = await askConfirm({
      title: '删除文件夹',
      sub: count > 0
        ? `「${folder.name}」里的 ${count} 篇文本会移到未分类，文本本身不会被删除。`
        : `「${folder.name}」是空文件夹。`,
    });
    if (!ok || !state.folders.some((f) => f.id === id)) return;
    state.folders = state.folders.filter((f) => f.id !== id);
    for (const n of state.notes) {
      if (n.folderId === id) delete n.folderId;
    }
    scheduleSave();
    renderList(searchInput.value);
  }

  function moveNoteToFolder(noteId, folderId) {
    const note = state.notes.find((n) => n.id === noteId);
    if (!note) return;
    if (folderId) note.folderId = folderId; else delete note.folderId;
    touchFolder(folderId);
    scheduleSave();
    renderList(searchInput.value);
  }

  // --- 折叠 / 展开动画 ---------------------------------------------------------
  // 照抄 ClaudeZy dock 软件里 collapseRows/dealProj 那一套：离场的行自己播完
  // "收起"动画再重渲染，登场的行逐条从 0 高度铺开，其余行不用跟着整份列表
  // 一起跳一下。stagger 给整批动画定一个"总预算"再摊到每一行头上，这样
  // 11 行跟 2 行展开花的总时间差不多，不会行数一多就等半天。
  const DEAL = { dur: 220, total: 300, maxStep: 40 };
  const FOLD = { dur: 180, total: 250, maxStep: 34 };

  function stagger(n, cfg) {
    return n > 1 ? Math.min(cfg.maxStep, (cfg.total - cfg.dur) / (n - 1)) : 0;
  }

  // rows 的先后就是离场的先后；想从底下往上卷，调用方先 reverse 再传。
  // 返回收尾的 timer，调用方可以拿它取消。
  function collapseRows(rows, done) {
    if (!rows.length) { done(); return null; }
    const step = stagger(rows.length, FOLD);
    rows.forEach((el, i) => {
      el.style.setProperty('--h', `${el.offsetHeight}px`);
      el.style.setProperty('--i', i);
      el.style.setProperty('--step', `${step}ms`);
    });
    rows.forEach((el) => el.classList.add('collapsing-row'));
    return setTimeout(done, (rows.length - 1) * step + FOLD.dur + 30);
  }

  // 展开收纳区时，新铺出来的行逐条播 noteDeal——测量要趁行还没挂动画类
  // （挂了之后量到的是 max-height:0 的起始态）。播完把类摘掉，不然
  // animation-fill-mode:both 会把 max-height 焊死，往后这一行内容一长
  // 高度就被这个焊死的值裁掉。
  function dealRows(rows) {
    if (!rows.length) return;
    const step = stagger(rows.length, DEAL);
    rows.forEach((el, i) => {
      el.style.setProperty('--h', `${el.offsetHeight}px`);
      el.style.setProperty('--i', i);
      el.style.setProperty('--step', `${step}ms`);
      el.classList.add('dealing-row');
    });
    setTimeout(() => rows.forEach((el) => el.classList.remove('dealing-row')),
      (rows.length - 1) * step + DEAL.dur + 60);
  }

  // --- 收纳 / 删除 ------------------------------------------------------------

  function toggleHidden(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const hiding = !note.archived;

    const commit = () => {
      // 隐藏 / 取消隐藏都不动分组（folderId），取消隐藏就是回到原来的分组里。
      if (hiding) note.archived = true; else delete note.archived;
      delete note.archivedAt;
      // 刻意不动 updatedAt：这是整理动作而不是编辑，改了会把这条顶到分组最前面。
      // 收纳的若是正在看的这篇（或它底下的子页面），右侧切走，跟删除当前篇一样：
      // 换到另一篇未隐藏的顶层文本；没有其他可显示的就走空编辑器。取消隐藏不改正在看的是哪篇。
      if (hiding) {
        const hiddenIds = descendantIds(id);
        hiddenIds.add(id);
        if (state.selectedId === id) {
          const next = pickFallbackNote(id);
          state.selectedId = next ? next.id : null;
        }
        if (hiddenIds.has(state.viewId)) state.viewId = state.selectedId;
      }
      scheduleSave();
      renderList(searchInput.value);
      renderEditor();
    };

    // 只有"它在分组里正常显示、隐藏区又是收着的"才需要离场动画——那一行会
    // 缩进"已隐藏 N 个"里；其余情况行本来就还在看得见的地方，直接重渲染。
    const gid = note.folderId && state.folders.some((f) => f.id === note.folderId) ? note.folderId : UNFILED_ID;
    const row = hiding && !hiddenOpen.has(gid)
      ? queryNoteList(`.note-row[data-id="${id}"]`)
      : null;
    if (row) collapseRows([row], commit);
    else commit();
  }

  async function removeNote(id) {
    const existing = findNote(id);
    if (isFileNote(existing)) { await closeExternalFile(id); return; }
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const ok = await askConfirm({
      title: '删除文本',
      sub: `「${computeTitle(note)}」会被永久删除，此操作不可撤销。`,
    });
    // 弹窗开着的这段时间里，收纳区到期清理可能已经把它删掉了。
    if (!ok || !state.notes.some((n) => n.id === id)) return;
    const gone = descendantIds(id);
    gone.add(id);
    state.notes = state.notes.filter((n) => !gone.has(n.id));
    if (state.selectedId === id) {
      const next = pickFallbackNote(id);
      state.selectedId = next ? next.id : null;
    }
    if (gone.has(state.viewId)) state.viewId = state.selectedId;
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
  }


  function pickFallbackNote(exceptId) {
    // 关掉/删掉当前这条后，选可见列表里相邻的下一条；没有下一条就选上一条。
    const primary = sidebarPage === 'projects' ? noteListProjects : noteListUnfiled;
    const secondary = sidebarPage === 'projects' ? noteListUnfiled : noteListProjects;
    const idsOf = (root) => [...root.querySelectorAll('.note-row')].map((el) => el.dataset.id).filter(Boolean);
    const ids = idsOf(primary);
    const list = ids.includes(exceptId) ? ids : idsOf(secondary);
    const at = list.indexOf(exceptId);
    if (at < 0) return null;
    const nextId = list[at + 1] || list[at - 1];
    return nextId ? findNote(nextId) : null;
  }

  function persistOpenFiles() {
    const paths = (state.openFiles || []).map((n) => n.filePath).filter(Boolean);
    window.settingsAPI.save({ openFilePaths: paths }).catch((err) => console.error('保存已打开文件失败', err));
  }

  const fileEditor = document.getElementById('fileEditor');
  const fileHl = document.getElementById('fileHl');
  const fileText = document.getElementById('fileText');
  const fileToast = document.getElementById('fileToast');
  let fileSaveTimer = null;
  let fileToastTimer = null;

  function showFileToast(text) {
    if (!fileToast) return;
    fileToast.textContent = text;
    fileToast.classList.add('show');
    clearTimeout(fileToastTimer);
    fileToastTimer = setTimeout(() => fileToast.classList.remove('show'), 1800);
  }

  function fileLangOf(note) {
    if (!note || !note.filePath) return 'txt';
    const base = String(note.filePath).split(/[/\\]/).pop() || '';
    const i = base.lastIndexOf('.');
    const ext = i >= 0 ? base.slice(i) : '';
    return (window.fileHighlight && window.fileHighlight.langFromExt(ext)) || 'txt';
  }

  function refreshFileHighlight() {
    if (!fileHl || !fileText) return;
    const text = fileText.value;
    const lang = fileLangOf(getViewNote());
    const html = window.fileHighlight
      ? window.fileHighlight.highlight(text, lang)
      : String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    fileHl.innerHTML = html + '\n';
    fileHl.scrollTop = fileText.scrollTop;
    fileHl.scrollLeft = fileText.scrollLeft;
  }

  function syncFileScroll() {
    if (!fileHl || !fileText) return;
    fileHl.scrollTop = fileText.scrollTop;
    fileHl.scrollLeft = fileText.scrollLeft;
  }

  async function flushFileSave(note) {
    clearTimeout(fileSaveTimer);
    if (!isFileNote(note)) return false;
    if (getViewNote() === note && fileText && fileEditor && fileEditor.style.display !== 'none') {
      note.content = fileText.value;
    }
    if (note.content === note.savedContent) return false;
    if (!window.filesAPI) return false;
    const res = await window.filesAPI.write(note.filePath, note.content, note.encoding || 'utf8');
    if (!res || !res.ok) {
      if (editorMeta) editorMeta.textContent = '保存失败：' + ((res && res.error) || '未知错误');
      return false;
    }
    note.savedContent = note.content;
    note.dirty = false;
    if (res.mtimeMs) note.updatedAt = res.mtimeMs;
    showFileToast('已保存当前文件');
    return true;
  }

  function scheduleFileSave(note) {
    if (!isFileNote(note)) return;
    if (fileText && getViewNote() === note) note.content = fileText.value;
    note.dirty = note.content !== note.savedContent;
    note.updatedAt = Date.now();
    renderList(searchInput.value);
    updateEditorCounts();
    refreshFileHighlight();
    clearTimeout(fileSaveTimer);
    fileSaveTimer = setTimeout(() => { flushFileSave(note).catch((err) => console.error('自动保存失败', err)); }, 600);
  }

  async function closeExternalFile(id) {
    const note = (state.openFiles || []).find((n) => n.id === id);
    if (!note) return;
    if (getViewNote() === note && fileText && fileEditor && fileEditor.style.display !== 'none') {
      note.content = fileText.value;
    }
    if (note.content !== note.savedContent) await flushFileSave(note);
    state.openFiles = state.openFiles.filter((n) => n.id !== id);
    persistOpenFiles();
    if (state.selectedId === id || state.viewId === id) {
      const next = pickFallbackNote(id);
      state.selectedId = next ? next.id : null;
      state.viewId = state.selectedId;
    }
    renderList(searchInput.value);
    renderEditor();
  }

  async function openExternalFiles(paths, selectLast) {
    const opened = [];
    for (const raw of paths || []) {
      if (!window.filesAPI) break;
      const res = await window.filesAPI.read(raw);
      if (!res || !res.ok) {
        const why = res && res.error === 'binary' ? '这不是文本文件' : ((res && res.error === 'too-large') ? '文件太大' : ((res && res.error) || '无法打开'));
        showFileToast(why + '：' + String(raw).split(/[/\\]/).pop());
        continue;
      }
      const id = fileNoteId(res.path);
      let note = (state.openFiles || []).find((n) => n.id === id);
      if (!note) {
        note = {
          id,
          filePath: res.path,
          heading: String(res.path).split(/[/\\]/).pop(),
          content: res.text,
          savedContent: res.text,
          encoding: res.encoding,
          createdAt: res.mtimeMs || Date.now(),
          updatedAt: res.mtimeMs || Date.now(),
        };
        state.openFiles.push(note);
      } else if (!note.dirty && note.content === note.savedContent) {
        note.content = res.text;
        note.savedContent = res.text;
        note.encoding = res.encoding;
        note.updatedAt = res.mtimeMs || Date.now();
      }
      opened.push(note);
    }
    if (opened.length) {
      persistOpenFiles();
      if (sidebarPage !== 'unfiled') setSidebarPage('unfiled', true);
      if (selectLast !== false) {
        const last = opened[opened.length - 1];
        state.selectedId = last.id;
        state.viewId = last.id;
      }
      renderList(searchInput.value);
      renderEditor();
    }
    return opened;
  }

    // --- editor -----------------------------------------------------------------

  function renderEditorMeta() {
    const note = getViewNote();
    if (!note) return;
    editorMeta.textContent = `创建于 ${formatTime(note.createdAt)} · 更新于 ${formatTime(note.updatedAt)}`;
  }

  // 子页面顶上的一条路径：‹ 返回 · 顶层标题 › … › 当前页。顶层文本不显示。
  // 路径上的每一段都能点，直接跳回那一层。
  const subCrumb = document.getElementById('subCrumb');
  function renderCrumb(note) {
    const chain = chainOf(note);
    subCrumb.innerHTML = '';
    subCrumb.style.display = chain.length > 1 ? '' : 'none';
    if (chain.length < 2) return;
    const back = document.createElement('button');
    back.className = 'crumb-back';
    back.textContent = '‹ 返回';
    back.title = '回到上一层（Alt+← / 鼠标侧键）';
    back.addEventListener('click', goBack);
    subCrumb.appendChild(back);
    chain.forEach((n, i) => {
      if (i > 0) {
        const sep = document.createElement('span');
        sep.className = 'crumb-sep';
        sep.textContent = '›';
        subCrumb.appendChild(sep);
      }
      const seg = document.createElement('span');
      seg.className = 'crumb-seg' + (i === chain.length - 1 ? ' cur' : '') + (i > 0 ? ' lv' : '');
      if (i > 0) paintLevel(seg, i);
      seg.textContent = computeTitle(n);
      if (i < chain.length - 1) seg.addEventListener('click', () => navigateTo(n.id, 'out'));
      subCrumb.appendChild(seg);
    });
    const badge = document.createElement('span');
    badge.className = 'crumb-lv';
    paintLevel(badge, chain.length - 1);
    badge.textContent = `第 ${chain.length - 1} 层 / ${MAX_SUB_DEPTH}`;
    subCrumb.appendChild(badge);
  }

  // 层级标识：编辑区左边一排竖条，第几层就几根，每根是那一层的颜色——
  // 一眼看出自己钻得多深。正文里的子页面链接用"下一层"的颜色，
  // 点进去之后看到的竖条/路径/徽标颜色跟刚才点的链接是同一个色。
  const depthRail = document.getElementById('depthRail');
  function renderDepth(note) {
    const depth = depthOf(note);
    paintLevel(editor, depth + 1);
    paintLevel(subCrumb, depth);
    editorWrap.dataset.depth = String(depth);
    const had = depthRail.children.length;
    depthRail.innerHTML = '';
    for (let i = 1; i <= depth; i++) {
      const bar = document.createElement('span');
      bar.className = 'rail-bar' + (i > had ? ' grow' : '');
      paintLevel(bar, i);
      depthRail.appendChild(bar);
    }
  }

  // 每篇文本各自的阅读位置（编辑器 scrollTop）+ 最后看的是哪篇。
  // 存进 settings.json 而不是 notes.json：这是界面状态，滚一下就要写，
  // 不该每次都去碰带备份/原子写的用户数据文件。
  const scrollPos = new Map();
  let viewSaveTimer = null;

  function saveViewState() {
    if (viewSaveTimer) { clearTimeout(viewSaveTimer); viewSaveTimer = null; }
    // 顺手丢掉已删除文本的位置，不让 settings.json 越攒越大。
    const alive = new Set(state.notes.map((n) => n.id).concat((state.openFiles || []).map((n) => n.id)));
    const pos = {};
    for (const [id, top] of scrollPos) if (alive.has(id) && top > 0) pos[id] = Math.round(top);
    window.settingsAPI.save({ lastNoteId: renderedNoteId, scrollPos: pos })
      .catch((err) => console.error('保存阅读位置失败', err));
  }

  function scheduleViewSave() {
    if (viewSaveTimer) clearTimeout(viewSaveTimer);
    viewSaveTimer = setTimeout(saveViewState, 600);
  }
  // 防抖窗口里关掉程序的话，最后那一下滚动来不及落盘，这里补写一次。
  window.addEventListener('beforeunload', () => { if (viewSaveTimer) saveViewState(); });
  let renderedNoteId = null;
  // 恢复期间（等图片解码撑开高度）编辑器会因 innerHTML 重写 / 高度不足
  // 被动触发 scroll，那些不是用户滚的，不能记下来覆盖目标位置。
  let restoringScroll = 0;

  editor.addEventListener('scroll', () => {
    if (restoringScroll || !renderedNoteId) return;
    scrollPos.set(renderedNoteId, editor.scrollTop);
    scheduleViewSave();
  });

  function restoreEditorScroll(noteId) {
    const target = scrollPos.get(noteId) || 0;
    const token = ++restoringScroll;
    editor.scrollTop = target;
    // 图片是 dataURL，解码前高度为 0，scrollTop 会被夹小；等全部解码后再设一次。
    const imgs = Array.from(editor.querySelectorAll('img'));
    Promise.all(imgs.map((img) => img.decode().catch(() => {}))).then(() => {
      requestAnimationFrame(() => {
        if (token !== restoringScroll) return;
        if (renderedNoteId === noteId) editor.scrollTop = target;
        restoringScroll = 0;
      });
    });
  }

  function renderEditor() {
    // 先把当前这篇的位置记下来（包括重绘同一篇的情况，比如收纳/改文件夹后
    // 也会走到这里，不该把人弹回顶部）。
    if (renderedNoteId && !restoringScroll && editorWrap.style.display !== 'none') {
      const prev = findNote(renderedNoteId);
      if (isFileNote(prev) && fileText) scrollPos.set(renderedNoteId, fileText.scrollTop);
      else scrollPos.set(renderedNoteId, editor.scrollTop);
      if (isFileNote(prev) && prev.id !== (getViewNote() && getViewNote().id)) {
        flushFileSave(prev).catch((err) => console.error('切换前保存失败', err));
      }
    }
    const note = getViewNote();
    if (!note) {
      editorEmpty.style.display = 'flex';
      editorWrap.style.display = 'none';
      if (fileEditor) fileEditor.style.display = 'none';
      renderedNoteId = null;
      scheduleCodeBoxCopyButtons();
      updateEditorCounts();
      return;
    }
    editorEmpty.style.display = 'none';
    editorWrap.style.display = 'flex';
    const fileMode = isFileNote(note);
    if (editor) editor.style.display = fileMode ? 'none' : '';
    if (fileEditor) fileEditor.style.display = fileMode ? 'block' : 'none';
    if (depthRail) depthRail.style.display = fileMode ? 'none' : '';
    editorHeading.readOnly = !!fileMode;
    if (fileMode) {
      editorHeading.value = note.heading || '';
      editorHeading.placeholder = '文件名';
      editorMeta.textContent = note.filePath || '';
      if (subCrumb) { subCrumb.innerHTML = ''; subCrumb.style.display = 'none'; }
      if (fileText) {
        fileText.value = note.content || '';
        refreshFileHighlight();
      }
      if (renderedNoteId !== note.id) scheduleViewSave();
      renderedNoteId = note.id;
      restoreEditorScroll(note.id);
      if (fileText && scrollPos.has(note.id)) fileText.scrollTop = scrollPos.get(note.id);
      syncFileScroll();
      scheduleCodeBoxCopyButtons();
      updateEditorCounts();
      return;
    }
    editorHeading.value = note.heading || '';
    editorHeading.placeholder = note.parentId ? '子页面标题' : '标题（留空则用下面正文首行）';
    editor.innerHTML = note.content || '';
    normalizeSubLinks();
    const linksRewritten = decorateNoteLinks();
    renderCrumb(note);
    renderDepth(note);
    if (renderedNoteId !== note.id) scheduleViewSave();
    renderedNoteId = note.id;
    renderEditorMeta();
    restoreEditorScroll(note.id);
    // 以前自动抓过网页标题的链接，打开时改回显示网址本身并照常存盘。
    if (linksRewritten) handleEditorInput();
    scheduleCodeBoxCopyButtons();
    updateEditorCounts();
  }

  function handleHeadingInput() {
    const note = getViewNote();
    if (!note || isFileNote(note)) return;
    note.heading = editorHeading.value;
    touchNote(note);
    if (note.parentId) {
      // 路径条最后一段跟着改名；正文里那个链接字不动——它是父页自己的文字。
      const cur = subCrumb.querySelector('.crumb-seg.cur');
      if (cur) cur.textContent = computeTitle(note);
    }
    renderList(searchInput.value);
    renderEditorMeta();
    scheduleSave();
  }

  function handleEditorInput() {
    const note = getViewNote();
    if (!note || isFileNote(note)) {
      updateEditorCounts();
      return;
    }
    normalizeSubLinks();
    // Chromium's contenteditable often leaves a stray <br> behind after the
    // last character is deleted, which breaks the :empty placeholder and
    // stores a non-empty "blank" note. Normalize back to a true empty string.
    if (!editor.textContent.trim() && !editor.querySelector('img, .code-box') && editor.innerHTML !== '') {
      editor.innerHTML = '';
    }
    note.content = stripCodeBoxCopyUi(editor.innerHTML);
    touchNote(note);
    renderList(searchInput.value);
    renderEditorMeta();
    scheduleSave();
    scheduleCodeBoxCopyButtons();
    updateEditorCounts();
  }

  function insertImageAtCaret(dataUrl) {
    const img = document.createElement('img');
    img.src = dataUrl;
    img.className = 'note-img';

    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      range.setStartAfter(img);
      range.setEndAfter(img);
      sel.removeAllRanges();
      sel.addRange(range);
    } else {
      editor.appendChild(img);
    }
  }

  editorHeading.addEventListener('input', handleHeadingInput);
  // 标题回车＝换到正文，跟"第一行是标题、后面才是正文"的心智模型对上。
  editorHeading.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); editor.focus(); }
  });

  // --- 框：一个 <pre class="code-box">，原样保留空格和换行，代码、文字都能放 --------
  // （class 名沿用 code-box，已经存进笔记里的框才认得出来）
  // 右键选中文字＝把这些字放进框里（只留纯文字，换行照旧）；没选中＝在点到的
  // 位置插一个空框。框里回车是框内换行，不会把框劈成两半。

  // 框后面要是什么都没有，光标就出不去了——补一个空行垫在后面。
  function ensureLineAfter(box) {
    let top = box;
    while (top.parentNode !== editor) top = top.parentNode;
    let n = top.nextSibling;
    while (n && n.nodeType === 3 && !n.data) n = n.nextSibling;
    if (n) return;
    const div = document.createElement('div');
    div.appendChild(document.createElement('br'));
    top.after(div);
  }

  function fillCodeBox(box, text) {
    box.textContent = text;
    // 空框或以换行结尾时，末尾这一行没有字撑不起高度，垫一个 <br>。
    if (!text || text.endsWith('\n')) box.appendChild(document.createElement('br'));
  }

  function placeCodeBox(box, range) {
    if (range && editor.contains(range.startContainer)) range.insertNode(box);
    else editor.appendChild(box);
    ensureLineAfter(box);
    const sel = window.getSelection();
    editor.focus();
    // 光标放到框里最后一个字后面（垫的 <br> 前面），插完直接就能打字。
    const end = document.createRange();
    if (box.lastChild && box.lastChild.nodeName === 'BR') end.setStartBefore(box.lastChild);
    else { end.selectNodeContents(box); end.collapse(false); }
    end.collapse(true);
    sel.removeAllRanges();
    sel.addRange(end);
    handleEditorInput();
    // 先存盘再挂动画类，存下去的 HTML 里不带 code-pop。
    box.classList.add('code-pop');
    box.addEventListener('animationend', () => box.classList.remove('code-pop'), { once: true });
  }

  function newCodeBox() {
    const box = document.createElement('pre');
    box.className = 'code-box';
    box.spellcheck = false;
    return box;
  }

  function insertCodeBox(caret) {
    const box = newCodeBox();
    fillCodeBox(box, '');
    placeCodeBox(box, caret);
  }

  const NBSP = String.fromCharCode(160);

  function wrapInCodeBox(range) {
    if (!range) return;
    const frag = range.extractContents();
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    const box = newCodeBox();
    // contenteditable 把连续空格存成 &nbsp;，进代码框还原成普通空格，复制出去才是真空格。
    fillCodeBox(box, plainTextFromHTML(tmp.innerHTML).split(NBSP).join(' ').replace(/\n+$/, ''));
    placeCodeBox(box, range);
    // 整行挖走后原来那几行只剩空壳 <div></div>，顺手清掉。
    for (const n of [box.previousSibling, box.nextSibling]) {
      if (n && n.nodeType === 1 && LINE_BLOCK_TAGS.has(n.tagName)
        && !n.textContent && !n.querySelector('img, br')) n.remove();
    }
    handleEditorInput();
  }

  // 取消代码框：每一行还原成一个普通 <div>，空行用 <div><br></div> 保住。
  function unwrapCodeBox(box) {
    if (!box || !box.parentNode) return;
    const frag = document.createDocumentFragment();
    for (const line of box.innerText.replace(/\n$/, '').split('\n')) {
      const div = document.createElement('div');
      if (line) div.textContent = line;
      else div.appendChild(document.createElement('br'));
      frag.appendChild(div);
    }
    box.replaceWith(frag);
    handleEditorInput();
  }

  async function copyCodeBox(box) {
    await navigator.clipboard.writeText(box.innerText.replace(/\n$/, ''));
  }

  // 代码框右上角「复制」是 #editor 外面的浮层按钮，不进 editor.innerHTML，
  // 所以也不会写进 notes.json。位置按框的 getBoundingClientRect 对齐。
  const codeBoxCopyLayer = document.getElementById('codeBoxCopyLayer');
  const codeBoxCopyBtns = new Map();
  let codeBoxCopySyncRaf = 0;

  function stripCodeBoxCopyUi(html) {
    if (!html || !(html.includes('code-box-copy') || html.includes('editor-counts') || html.includes('editorCounts'))) return html;
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    wrap.querySelectorAll('.code-box-copy-btn, #codeBoxCopyLayer, #editorCounts, .editor-counts').forEach((el) => el.remove());
    return wrap.innerHTML;
  }

  // 当前这篇笔记正文的字数、行数。只读 #editor 里的可见文字，不含标题栏、
  // 代码框「复制」按钮等界面。空笔记计 0 行 0 字；换行符不计入字数，
  // 但会增加行数。
  const editorCounts = document.getElementById('editorCounts');

  function computeEditorCounts() {
    // 只统计 #editor 正文：不含标题栏、不含「创建于 / 更新于」那一行，
    // 也不含左下角计数本身和代码框「复制」按钮。
    const raw = (isFileNote(getViewNote()) && fileText) ? fileText.value : (editor.innerText || '');
    const text = (raw || '').replace(/\u00a0/g, ' ').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const body = (text === '' || text === '\n') ? '' : text;
    const chars = body.replace(/\n/g, '').length;
    const lines = body === '' ? 0 : body.split('\n').length;
    const bytes = new TextEncoder().encode(body).length;
    return { chars, lines, bytes };
  }

  function formatBodySize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) {
      const n = bytes / 1024;
      return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' KB';
    }
    const n = bytes / (1024 * 1024);
    return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + ' MB';
  }

  function updateEditorCounts() {
    if (!editorCounts) return;
    if (!editorWrap || editorWrap.style.display === 'none' || !getViewNote()) {
      editorCounts.textContent = '字数 0 · 行数 0 · 大小 0 B';
      return;
    }
    const { chars, lines, bytes } = computeEditorCounts();
    editorCounts.textContent = '字数 ' + chars + ' · 行数 ' + lines + ' · 大小 ' + formatBodySize(bytes);
  }

  function scheduleCodeBoxCopyButtons() {
    syncCodeBoxCopyButtons();
    if (codeBoxCopySyncRaf) cancelAnimationFrame(codeBoxCopySyncRaf);
    codeBoxCopySyncRaf = requestAnimationFrame(() => {
      codeBoxCopySyncRaf = 0;
      syncCodeBoxCopyButtons();
    });
    // 隐藏或未聚焦的窗口里 rAF 可能被暂停，用 timeout 兜底，避免新框没有按钮。
    clearTimeout(scheduleCodeBoxCopyButtons._t);
    scheduleCodeBoxCopyButtons._t = setTimeout(syncCodeBoxCopyButtons, 32);
  }

  function syncCodeBoxCopyButtons() {
    if (!codeBoxCopyLayer) return;
    if (!editorWrap || editorWrap.style.display === 'none') {
      codeBoxCopyLayer.style.display = 'none';
      codeBoxCopyLayer.replaceChildren();
      codeBoxCopyBtns.clear();
      return;
    }
    const wrapRect = editorWrap.getBoundingClientRect();
    const edRect = editor.getBoundingClientRect();
    codeBoxCopyLayer.style.display = 'block';
    codeBoxCopyLayer.style.left = `${edRect.left - wrapRect.left}px`;
    codeBoxCopyLayer.style.top = `${edRect.top - wrapRect.top}px`;
    codeBoxCopyLayer.style.width = `${edRect.width}px`;
    codeBoxCopyLayer.style.height = `${edRect.height}px`;

    const boxes = [...editor.querySelectorAll('.code-box')];
    const live = new Set(boxes);
    for (const [box, btn] of [...codeBoxCopyBtns]) {
      if (!live.has(box) || !editor.contains(box)) {
        btn.remove();
        codeBoxCopyBtns.delete(box);
      }
    }
    for (const box of boxes) {
      let btn = codeBoxCopyBtns.get(box);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'code-box-copy-btn';
        btn.textContent = '复制';
        btn.title = '复制代码框里的文字';
        btn.tabIndex = -1;
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          copyCodeBox(box).then(() => {
            if (!btn.isConnected) return;
            btn.textContent = '已复制';
            clearTimeout(btn._resetTimer);
            btn._resetTimer = setTimeout(() => {
              if (btn.isConnected) btn.textContent = '复制';
              scheduleCodeBoxCopyButtons();
            }, 1200);
            scheduleCodeBoxCopyButtons();
          }).catch((err) => console.error('复制失败', err));
        });
        codeBoxCopyLayer.appendChild(btn);
        codeBoxCopyBtns.set(box, btn);
      }
      const boxRect = box.getBoundingClientRect();
      const bh = btn.offsetHeight || 18;
      const bw = btn.offsetWidth || 36;
      const top = boxRect.top - edRect.top - bh - 2;
      const left = boxRect.right - edRect.left - bw;
      btn.style.top = `${top}px`;
      btn.style.left = `${left}px`;
      const inView = boxRect.bottom > edRect.top && boxRect.top < edRect.bottom;
      btn.style.visibility = inView ? 'visible' : 'hidden';
    }
  }

  editor.addEventListener('scroll', syncCodeBoxCopyButtons, { passive: true });
  window.addEventListener('resize', scheduleCodeBoxCopyButtons);
  if (typeof ResizeObserver === 'function') {
    const copyBtnResizeObs = new ResizeObserver(() => scheduleCodeBoxCopyButtons());
    copyBtnResizeObs.observe(editor);
    if (editorWrap) copyBtnResizeObs.observe(editorWrap);
  }

  if (typeof MutationObserver === 'function') {
    const copyBtnMutObs = new MutationObserver(() => scheduleCodeBoxCopyButtons());
    copyBtnMutObs.observe(editor, { childList: true, subtree: true });
  }


  // 框里回车＝框内换行（默认行为会把 <pre> 劈成两个框）；Tab＝缩进两格，
  // 不让焦点跳走。Chromium 在 <pre> 里 execCommand('insertLineBreak') 经常
  // 是空操作，所以改插真正的换行符，并在末尾空行垫一个 <br> 把高度撑起来。
  function padCodeBoxTrailingBr(box) {
    if (!box.lastChild) {
      box.appendChild(document.createElement('br'));
      return;
    }
    const last = box.lastChild;
    if (last.nodeName === 'BR') return;
    if (last.nodeType === 3 && last.data.endsWith('\n')) {
      box.appendChild(document.createElement('br'));
    }
  }

  function insertBreakInCodeBox(box) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    let range = sel.getRangeAt(0);
    // 选区跨出了框：只在框内光标处换行，不删框外的内容。
    if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) {
      if (box.contains(range.startContainer)) range = range.cloneRange(), range.collapse(true);
      else if (box.contains(range.endContainer)) range = range.cloneRange(), range.collapse(false);
      else return;
      sel.removeAllRanges();
      sel.addRange(range);
    }
    // 光标若落在末尾垫着的 <br> 后面，先挪到它前面，换行才还在框的行模型里。
    if (sel.isCollapsed && box.lastChild && box.lastChild.nodeName === 'BR') {
      const r = sel.getRangeAt(0);
      if (r.startContainer === box && r.startOffset === box.childNodes.length) {
        r.setStartBefore(box.lastChild);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    }

    const beforeHTML = box.innerHTML;
    if (document.execCommand('insertText', false, '\n') && box.innerHTML !== beforeHTML) {
      const html = box.innerHTML;
      padCodeBoxTrailingBr(box);
      if (box.innerHTML !== html) handleEditorInput();
      return;
    }

    range = sel.getRangeAt(0);
    if (!range.collapsed && box.contains(range.startContainer) && box.contains(range.endContainer)) {
      range.deleteContents();
    }
    const nl = document.createTextNode('\n');
    range.insertNode(nl);
    const caret = document.createRange();
    caret.setStartAfter(nl);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    padCodeBoxTrailingBr(box);
    handleEditorInput();
  }

  // 框里粘贴不能走 execCommand('insertText')：Chromium 遇到换行/空行会把
  // 这一个 <pre class="code-box"> 拆成好多份，每一段都变成独立的框。
  // 这里自己把文字（换行原样保留）插进同一个框。
  function insertTextInCodeBox(box, text) {
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    let range = sel.getRangeAt(0);
    if (!box.contains(range.startContainer) || !box.contains(range.endContainer)) {
      if (box.contains(range.startContainer)) range = range.cloneRange(), range.collapse(true);
      else if (box.contains(range.endContainer)) range = range.cloneRange(), range.collapse(false);
      else {
        range = document.createRange();
        if (box.lastChild && box.lastChild.nodeName === 'BR') range.setStartBefore(box.lastChild);
        else { range.selectNodeContents(box); range.collapse(false); }
        range.collapse(true);
      }
      sel.removeAllRanges();
      sel.addRange(range);
    }
    if (sel.isCollapsed && box.lastChild && box.lastChild.nodeName === 'BR') {
      const r = sel.getRangeAt(0);
      if (r.startContainer === box && r.startOffset === box.childNodes.length) {
        r.setStartBefore(box.lastChild);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    }
    range = sel.getRangeAt(0);
    if (!range.collapsed && box.contains(range.startContainer) && box.contains(range.endContainer)) {
      range.deleteContents();
    }
    const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!raw) return;
    const node = document.createTextNode(raw);
    range.insertNode(node);
    const caret = document.createRange();
    caret.setStartAfter(node);
    caret.collapse(true);
    sel.removeAllRanges();
    sel.addRange(caret);
    padCodeBoxTrailingBr(box);
  }

  editor.addEventListener('keydown', (e) => {
    if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Tab')) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return;
    const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const box = el && el.closest('.code-box');
    if (!box || !editor.contains(box)) return;
    e.preventDefault();
    e.stopImmediatePropagation(); // 序号接龙的回车处理不要再接手
    if (e.key === 'Enter') insertBreakInCodeBox(box);
    else if (!e.shiftKey) document.execCommand('insertText', false, '  ');
  });

  // 光标或选区在某个代码框里时，Ctrl+A（macOS 上是 Cmd+A）只选这个框里的
  // 全部文字。浏览器默认会把整个 contenteditable 编辑器都选上。
  // 选区跨出这个框（或两个框之间）时不插手，仍按整篇全选。
  editor.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (!((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'a' || e.key === 'A'))) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return;
    const startEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const focus = sel.focusNode || sel.anchorNode;
    const endEl = focus.nodeType === 1 ? focus : focus.parentElement;
    const startBox = startEl && startEl.closest('.code-box');
    const endBox = endEl && endEl.closest('.code-box');
    if (!startBox || startBox !== endBox || !editor.contains(startBox)) return;
    e.preventDefault();
    e.stopPropagation();
    const range = document.createRange();
    range.selectNodeContents(startBox);
    sel.removeAllRanges();
    sel.addRange(range);
  });

  // --- 随手算：打 "11+22"（或 "11+22="）光标后面浮出灰色的 "= 33"，按 Tab 写进正文 ---
  // 支持 + - * / ^ 括号 百分号，× ÷ x 和全角符号也认。自己写的小解析器，不用 eval。
  // 只看光标所在行、光标前面紧挨着的那段算式；光标后面紧跟数字/符号（在算式中间）不弹。
  // 日期 2026-10-28、电话 138-1234-5678 这种长得像减法的不算。Esc 收起，再打字又会出来。

  const calcGhost = document.createElement('div');
  calcGhost.className = 'calc-ghost';
  document.body.appendChild(calcGhost);
  let calcPending = null; // { insert } —— 当前浮着的结果，Tab 时写进去
  let calcDismissed = false;

  function calcEval(src) {
    const s = src
      .replace(/[×xX＊]/g, '*').replace(/[÷／]/g, '/').replace(/＋/g, '+').replace(/[－—]/g, '-')
      .replace(/（/g, '(').replace(/）/g, ')').replace(/％/g, '%').replace(/\s+/g, '');
    const toks = s.match(/\d+\.?\d*|\.\d+|[-+*/^()%]/g);
    if (!toks || toks.join('') !== s) return null;
    let i = 0, binOps = 0;
    const peek = () => toks[i];
    const num = (t) => t !== undefined && /^[\d.]/.test(t);
    function expr() {
      let v = term();
      while (peek() === '+' || peek() === '-') { const op = toks[i++]; binOps++; const r = term(); v = op === '+' ? v + r : v - r; }
      return v;
    }
    function term() {
      let v = power();
      while (peek() === '*' || peek() === '/') { const op = toks[i++]; binOps++; const r = power(); v = op === '*' ? v * r : v / r; }
      return v;
    }
    function power() {
      const v = unary();
      if (peek() === '^') { i++; binOps++; return Math.pow(v, power()); }
      return v;
    }
    function unary() {
      if (peek() === '-') { i++; return -unary(); }
      if (peek() === '+') { i++; return unary(); }
      let v;
      if (num(peek())) v = parseFloat(toks[i++]);
      else if (peek() === '(') { i++; v = expr(); if (toks[i++] !== ')') throw 0; }
      else throw 0;
      while (peek() === '%') { i++; v /= 100; }
      return v;
    }
    try {
      const v = expr();
      if (i !== toks.length || !binOps || !isFinite(v)) return null;
      return String(Number(v.toPrecision(12))); // 0.1+0.2 显示 0.3 而不是 0.30000000000000004
    } catch { return null; }
  }

  function hideCalcGhost() {
    calcPending = null;
    calcGhost.classList.remove('show');
  }

  function updateCalcGhost() {
    const sel = window.getSelection();
    if (calcDismissed || !sel.rangeCount || !sel.isCollapsed || document.activeElement !== editor) return hideCalcGhost();
    const node = sel.anchorNode;
    if (!node || node.nodeType !== 3 || !editor.contains(node)) return hideCalcGhost();
    if (node.parentElement.closest('.code-box, .sub-link')) return hideCalcGhost();
    // 光标后面紧跟着数字或运算符＝在算式中间，或者结果已经写过了（"11+22=33" 里点到 = 后面）
    if (/^\s*[\d.+\-*/×÷^=＝（）()%]/.test(node.data.slice(sel.anchorOffset))) return hideCalcGhost();
    // 往前把同一行里相邻的文字节点拼起来（加粗等行内标签会把一行切成好几个节点）
    let before = node.data.slice(0, sel.anchorOffset);
    for (let p = node.previousSibling; p && p.nodeType === 3; p = p.previousSibling) before = p.data + before;
    const eq = before.match(/\s*[=＝]\s*$/);
    let body = eq ? before.slice(0, -eq[0].length) : before;
    if (!eq && /\s$/.test(body)) return hideCalcGhost(); // 打完算式又敲了空格＝已经往下写了
    const m = body.match(/[\d.+\-*/×÷xX^()（）＋－＊／％%\s]+$/);
    if (!m) return hideCalcGhost();
    const expr = m[0].replace(/^[\s+*/×÷xX^)）＋＊／%％.]+/, '').trim();
    if (!/^[-(（\d]/.test(expr) || !/\d[%％)）]*$/.test(expr)) return hideCalcGhost();
    if (/^\d{2,4}([-/.])\d{1,2}\1\d{1,2}$/.test(expr) || /^\d+(-\d+){2,}$/.test(expr)) return hideCalcGhost();
    const result = calcEval(expr);
    if (result === null) return hideCalcGhost();

    const spaced = /\s/.test(expr);
    const insert = eq ? (/\s$/.test(eq[0]) || !spaced ? result : ' ' + result) : (spaced ? ` = ${result}` : `=${result}`);
    const rect = sel.getRangeAt(0).getClientRects()[0];
    if (!rect) return hideCalcGhost();
    const cs = getComputedStyle(node.parentElement);
    calcGhost.style.font = `${cs.fontWeight} ${cs.fontSize} / ${rect.height}px ${cs.fontFamily}`;
    calcGhost.style.left = `${rect.right}px`;
    calcGhost.style.top = `${rect.top}px`;
    calcGhost.innerHTML = '';
    calcGhost.append(insert, Object.assign(document.createElement('span'), { className: 'k', textContent: 'Tab' }));
    calcPending = { insert };
    calcGhost.classList.add('show');
  }

  editor.addEventListener('input', () => { calcDismissed = false; updateCalcGhost(); });
  document.addEventListener('selectionchange', updateCalcGhost);
  editor.addEventListener('scroll', updateCalcGhost);
  editor.addEventListener('blur', hideCalcGhost);
  window.addEventListener('resize', updateCalcGhost);

  editor.addEventListener('keydown', (e) => {
    if (!calcPending || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'Escape') { e.preventDefault(); calcDismissed = true; hideCalcGhost(); return; }
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const { insert } = calcPending;
    hideCalcGhost();
    document.execCommand('insertText', false, insert); // 走 execCommand，Ctrl+Z 能撤销，也会触发存盘
  });

  // --- 序号接龙：一行以 "1." 开头，回车后下一行自动带上 "2."；在空的一条上再回车
  // 就收尾。删掉其中一行，同一串的序号自动从 1 重排。
  // "行"按屏幕上看到的算：<br> 和块级元素（<div>/<p>/标题…）都是分界，
  // 跟加勾选框那边拆行的规则一致。

  const NUM_RE = /^(\d+)\.(?!\d)(\s*)/; // "3.5" 这种小数不算序号
  const LINE_BLOCK_TAGS = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'LI']);
  let numberingBusy = false; // 回车接龙自己发的 execCommand 也会触发 input，期间不要重排

  // 把正文拆成行。每行记下它的文字节点、拼起来的文字、有没有图片，以及行首在
  // DOM 里的位置（用来判断光标落在哪一行）。空行也算一行——空行是接龙的终点。
  function collectLines() {
    const lines = [];
    let cur;
    const begin = (node, offset) => { cur = { texts: [], open: false, hasImg: false, node, offset }; };
    const push = () => lines.push(cur);
    const indexOf = (n) => Array.prototype.indexOf.call(n.parentNode.childNodes, n);
    const walk = (parent) => {
      for (const n of Array.from(parent.childNodes)) {
        if (n.nodeType === 3) {
          if (n.data) { cur.texts.push(n); cur.open = true; }
        } else if (n.nodeType !== 1 || n.contentEditable === 'false') {
          continue;
        } else if (n.classList.contains('code-box')) {
          // 代码框整体当成一行不带序号的"墙"：里面的 "1." 不接龙也不重排，
          // 框上下的序号也不会隔着它连成一串。
          if (cur.open) push();
          begin(n, 0);
          push();
          begin(parent, indexOf(n) + 1);
        } else if (n.tagName === 'BR') {
          push();
          begin(n.parentNode, indexOf(n) + 1);
        } else if (n.tagName === 'IMG') {
          cur.open = true;
          cur.hasImg = true;
        } else if (LINE_BLOCK_TAGS.has(n.tagName)) {
          if (cur.open) push();
          begin(n, 0);
          walk(n);
          if (cur.open) push();
          begin(parent, indexOf(n) + 1);
        } else {
          walk(n);
        }
      }
    };
    begin(editor, 0);
    walk(editor);
    if (cur.open) push();
    for (const l of lines) l.text = l.texts.map((t) => t.data).join('');
    return lines;
  }

  // 光标所在行 = 行首不晚于光标的最后一行。
  function lineIndexAt(lines, node, offset) {
    const r = document.createRange();
    r.setStart(node, offset);
    let idx = -1;
    lines.forEach((l, i) => { if (r.comparePoint(l.node, l.offset) <= 0) idx = i; });
    return idx;
  }

  // 行内第 n 个字符对应到哪个文字节点的哪个偏移。
  function pointInLine(line, n) {
    for (const t of line.texts) {
      if (n <= t.data.length) return [t, n];
      n -= t.data.length;
    }
    const last = line.texts[line.texts.length - 1];
    return last ? [last, last.data.length] : [line.node, line.offset];
  }

  // 把光标附近（所在行和上下各一行）碰到的每一串连续序号行重排成 1、2、3…
  // 直接改文字节点的 data，光标如果正好在被改的节点里，按位数变化挪一下。
  function renumberAroundCaret() {
    const sel = window.getSelection();
    if (!sel.rangeCount || !editor.contains(sel.focusNode)) return;
    const lines = collectLines();
    const idx = lineIndexAt(lines, sel.focusNode, sel.focusOffset);
    const isNum = (i) => !!lines[i] && NUM_RE.test(lines[i].text);
    let { anchorNode, anchorOffset, focusNode, focusOffset } = sel;
    let moved = false;
    const done = new Set();
    for (const i of [idx - 1, idx, idx + 1]) {
      if (!isNum(i) || done.has(i)) continue;
      let k = i;
      while (isNum(k - 1)) k--;
      for (let n = 1; isNum(k); k++, n++) {
        done.add(k);
        const old = lines[k].text.match(NUM_RE)[1];
        const t = lines[k].texts[0];
        if (Number(old) === n || !t.data.startsWith(old)) continue;
        const neu = String(n);
        t.data = neu + t.data.slice(old.length);
        const fix = (node, off) => {
          if (node !== t) return off;
          moved = true;
          return off >= old.length ? off + neu.length - old.length : Math.min(off, neu.length);
        };
        anchorOffset = fix(anchorNode, anchorOffset);
        focusOffset = fix(focusNode, focusOffset);
      }
    }
    if (moved) sel.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  }

  editor.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !sel.isCollapsed || !editor.contains(sel.anchorNode)) return;
    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    if (anchorEl.closest('.chk-item, .code-box')) return; // 勾选项、代码框有自己的结构，不掺和
    const lines = collectLines();
    const idx = lineIndexAt(lines, sel.anchorNode, sel.anchorOffset);
    const line = lines[idx];
    const m = line && line.text.match(NUM_RE);
    if (!m) return;
    // 光标在序号前面（行首）回车＝普通回车，整行往下推，不接龙。
    const before = document.createRange();
    before.setStart(line.node, line.offset);
    before.setEnd(sel.anchorNode, sel.anchorOffset);
    if (before.toString().length < m[0].length) return;

    e.preventDefault();
    const emptyItem = !line.hasImg && !line.text.slice(m[0].length).trim();
    const inChain = idx > 0 && NUM_RE.test(lines[idx - 1].text);
    numberingBusy = true;
    try {
      if (emptyItem && inChain) {
        // 接龙里的空条目再回车＝收尾：把 "3. " 擦掉，留下一个空行。
        const [sn, so] = pointInLine(line, 0);
        const [en, eo] = pointInLine(line, line.text.length);
        sel.setBaseAndExtent(sn, so, en, eo);
        document.execCommand('delete');
      } else {
        // 序号后面的空白照抄上一行，用户敲的是 "1.   " 新行就是 "2.   "。
        document.execCommand('insertParagraph');
        document.execCommand('insertText', false, `${Number(m[1]) + 1}.${m[2] || ' '}`);
      }
    } finally {
      numberingBusy = false;
    }
    renumberAroundCaret(); // 从中间插一条，后面的序号要跟着往后顺
    handleEditorInput();
  });

  // 删除（退格/Delete/剪切）和撤销重做之后重排序号。打字不重排——用户手敲
  // "5." 的时候不该被改成别的。这个监听要排在 handleEditorInput 前面，存盘
  // 存的才是重排后的样子。
  editor.addEventListener('input', (e) => {
    if (numberingBusy) return;
    if (/^(delete|historyUndo|historyRedo)/.test(e.inputType || '')) renumberAroundCaret();
  });

  editor.addEventListener('input', handleEditorInput);

  // --- 粘贴 -----------------------------------------------------------------
  // Ctrl+V 保留原来的格式（加粗、斜体、下划线、标题、列表、引用、表格、图片、
  // 看得清的文字颜色……），但要先洗一遍：网页 / Word / 飞书复制出来的 HTML
  // 带着一堆字体、字号、底色、脚本和事件属性，原样塞进来要么跟玻璃界面格格
  // 不入（黑字在深色底上根本看不见），要么有安全隐患。
  // Ctrl+Shift+V 或右键「粘贴为纯文本」只要文字。框（code-box）里永远只粘纯文字。

  // --- 网页链接 -----------------------------------------------------------------
  // 粘贴 http(s)（或 www.）网址会变成可点的 <a class="note-link">：可见文字就是网址本身，
  // 不再去抓网页标题。悬停和右键「复制链接」用的也是这个地址。
  // 点击走系统默认浏览器（notesAPI.openExternal），不在笔记窗口里打开。

  const URL_IN_TEXT = /(?:https?:\/\/|www\.)[^\s<>"'`\u3000-\u303F\uFF00-\uFF65]+/gi;

  function isSafeHttpUrl(raw) {
    if (typeof raw !== 'string' || !raw || raw.length > 2048) return false;
    try {
      const u = new URL(raw);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  // 句子末尾常被一起复制进来的标点不算网址的一部分。括号只有多出来的才剥：
  // https://en.wikipedia.org/wiki/Foo_(bar) 这种配对的要留下。
  function trimUrlCandidate(raw) {
    let s = String(raw || '');
    s = s.replace(/[.,;:!?，。；：！？、]+$/g, '');
    const pairs = { ')': '(', ']': '[', '}': '{', '》': '《', '」': '「', '』': '『', '>': '<' };
    while (s.length) {
      const last = s[s.length - 1];
      const open = pairs[last];
      if (!open) break;
      const opens = [...s].filter((c) => c === open).length;
      const closes = [...s].filter((c) => c === last).length;
      if (closes > opens) s = s.slice(0, -1);
      else break;
    }
    return s;
  }

  function normalizeHref(raw) {
    let s = trimUrlCandidate(String(raw || '').trim());
    if (!s) return null;
    if (/^www\./i.test(s)) s = 'https://' + s;
    return isSafeHttpUrl(s) ? s : null;
  }

  function makeNoteLink(href, text) {
    const a = document.createElement('a');
    a.className = 'note-link';
    a.setAttribute('href', href);
    a.setAttribute('title', href);
    a.setAttribute('rel', 'noopener noreferrer');
    a.textContent = text || href;
    return a;
  }

  function decorateNoteLinks(root) {
    const scope = root || editor;
    let rewritten = false;
    for (const a of [...scope.querySelectorAll('a')]) {
      if (a.closest('.code-box')) continue;
      const href = normalizeHref(a.getAttribute('href') || '');
      if (!href) {
        const parent = a.parentNode;
        if (!parent) continue;
        while (a.firstChild) parent.insertBefore(a.firstChild, a);
        a.remove();
        continue;
      }
      a.classList.add('note-link');
      a.setAttribute('href', href);
      a.setAttribute('title', href);
      a.setAttribute('rel', 'noopener noreferrer');
      a.removeAttribute('target');
      a.removeAttribute('onclick');
      const visible = (a.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
      if (visible !== href) {
        a.textContent = href;
        rewritten = true;
      }
    }
    return rewritten;
  }

  function linkifyTextNode(node) {
    const text = node.data;
    const re = new RegExp(URL_IN_TEXT.source, 'gi');
    const pieces = [];
    let last = 0;
    let found = false;
    let m;
    while ((m = re.exec(text))) {
      const raw = m[0];
      const trimmed = trimUrlCandidate(raw);
      const href = normalizeHref(trimmed);
      if (!href) continue;
      if (m.index > last) pieces.push(document.createTextNode(text.slice(last, m.index)));
      pieces.push(makeNoteLink(href, href));
      const trail = raw.slice(trimmed.length);
      if (trail) pieces.push(document.createTextNode(trail));
      last = m.index + raw.length;
      found = true;
    }
    if (!found) return false;
    if (last < text.length) pieces.push(document.createTextNode(text.slice(last)));
    const parent = node.parentNode;
    for (const p of pieces) parent.insertBefore(p, node);
    node.remove();
    return true;
  }

  function shouldSkipLinkify(node) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !el || !!el.closest('a, .code-box, code, pre, script, style, .sub-link, .sub-go, .chk-box');
  }

  function linkifyRoot(root) {
    const walk = (n) => {
      if (n.nodeType === 3) {
        if (!shouldSkipLinkify(n)) linkifyTextNode(n);
        return;
      }
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches('a, .code-box, code, pre, script, style, .sub-link, .sub-go, .chk-box')) return;
      for (const c of [...n.childNodes]) walk(c);
    };
    walk(root);
  }

  function linkifyHtmlString(html) {
    const box = document.createElement('div');
    box.innerHTML = html;
    linkifyRoot(box);
    decorateNoteLinks(box);
    return box.innerHTML;
  }

  // 纯文本里的网址转成链接 HTML。没有网址就返回 null，调用方继续走 insertText，
  // 免得把换行从「一段一行」变成一堆 <br>。
  function linkifyPlainTextToHTML(text) {
    const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const re = new RegExp(URL_IN_TEXT.source, 'gi');
    if (!re.test(src)) return null;
    re.lastIndex = 0;
    let out = '';
    let last = 0;
    let found = false;
    let m;
    const br = (s) => escHTML(s).replace(/\n/g, '<br>');
    while ((m = re.exec(src))) {
      const raw = m[0];
      const trimmed = trimUrlCandidate(raw);
      const href = normalizeHref(trimmed);
      if (!href) continue;
      out += br(src.slice(last, m.index));
      const a = makeNoteLink(href, href);
      out += a.outerHTML;
      out += br(raw.slice(trimmed.length));
      last = m.index + raw.length;
      found = true;
    }
    if (!found) return null;
    out += br(src.slice(last));
    return out;
  }

  async function copyNoteLink(linkEl) {
    const href = normalizeHref(linkEl.getAttribute('href') || '') || '';
    if (!href) return;
    try {
      await navigator.clipboard.writeText(href);
    } catch (err) {
      console.error('复制链接失败', err);
    }
  }

  // 复制/剪切选区里如果有网页链接：富文本保留可点的真实 href，纯文本一般就是网址。
  // 可见文字若还不是网址（少见），则写成「文字 (https://…)」。
  // 选区里没有 .note-link 时不插手，图片、框、普通文字走浏览器默认复制。
  // 右键「复制链接」仍只复制地址，走上面的 copyNoteLink。
  function formatNoteLinkPlain(a) {
    const href = normalizeHref(a.getAttribute('href') || '') || (a.getAttribute('href') || '').trim();
    const text = (a.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href) return text;
    if (!text || text === href) return href;
    const hrefBare = href.replace(/^https?:\/\//i, '');
    if (text === hrefBare) return href;
    if (text.includes(href) || (hrefBare && text.includes(hrefBare))) return text;
    return text + ' (' + href + ')';
  }

  function selectionIntersectsEditor(range) {
    const root = range.commonAncestorContainer;
    if (editor.contains(root)) return true;
    return root.nodeType === 1 && root.contains(editor);
  }

  function selectionHasNoteLink() {
    const sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return false;
    for (let i = 0; i < sel.rangeCount; i++) {
      const r = sel.getRangeAt(i);
      if (!selectionIntersectsEditor(r)) continue;
      const startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
      const endEl = r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement;
      const startLink = startEl && startEl.closest && startEl.closest('a.note-link');
      const endLink = endEl && endEl.closest && endEl.closest('a.note-link');
      if ((startLink && editor.contains(startLink)) || (endLink && editor.contains(endLink))) return true;
      const frag = r.cloneContents();
      if (frag.querySelector && frag.querySelector('a.note-link')) return true;
    }
    return false;
  }

  const COPY_BLOCK_TAGS = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'LI', 'PRE', 'BLOCKQUOTE', 'TR', 'TABLE', 'UL', 'OL', 'HR']);

  function plainTextFromClonedRoot(root) {
    let out = '';
    const walk = (n) => {
      if (n.nodeType === 3) {
        out += n.data.replace(/\u00a0/g, ' ');
        return;
      }
      if (n.nodeType !== 1) return;
      if (n.classList && (n.classList.contains('chk-box') || n.classList.contains('sub-go'))) return;
      if (n.tagName === 'A' && n.classList.contains('note-link')) {
        out += formatNoteLinkPlain(n);
        return;
      }
      if (n.tagName === 'BR') { out += '\n'; return; }
      if (n.tagName === 'IMG') return;
      const block = COPY_BLOCK_TAGS.has(n.tagName) || (n.classList && n.classList.contains('chk-item'));
      if ((n.tagName === 'TD' || n.tagName === 'TH') && out && !out.endsWith('\n') && !out.endsWith('\t')) out += '\t';
      if (block && out && !out.endsWith('\n')) out += '\n';
      for (const c of n.childNodes) walk(c);
      if (block && !out.endsWith('\n')) out += '\n';
    };
    walk(root);
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
  }

  function wrapLinkPartialClone(range, holder) {
    const ancestor = range.commonAncestorContainer;
    const el = ancestor.nodeType === 1 ? ancestor : ancestor.parentElement;
    const link = el && el.closest && el.closest('a.note-link');
    if (link && editor.contains(link) && link.contains(range.startContainer) && link.contains(range.endContainer)) {
      const a = link.cloneNode(false);
      a.appendChild(range.cloneContents());
      if (!a.textContent.trim()) {
        const href = normalizeHref(a.getAttribute('href') || '') || a.getAttribute('href') || '';
        a.textContent = href;
      }
      holder.appendChild(a);
      return;
    }
    holder.appendChild(range.cloneContents());
  }

  function clonedEditorSelection() {
    const sel = window.getSelection();
    const holder = document.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) {
      const r = sel.getRangeAt(i);
      if (!selectionIntersectsEditor(r)) continue;
      wrapLinkPartialClone(r, holder);
    }
    return holder;
  }

  function onEditorCopyOrCut(e) {
    if (e.defaultPrevented || !e.clipboardData || !selectionHasNoteLink()) return;
    const holder = clonedEditorSelection();
    const html = holder.innerHTML;
    const text = plainTextFromClonedRoot(holder);
    if (!html && !text) return;
    e.preventDefault();
    if (html) {
      e.clipboardData.setData('text/html', '<html><body><!--StartFragment-->' + html + '<!--EndFragment--></body></html>');
    }
    e.clipboardData.setData('text/plain', text);
    if (e.type === 'cut') {
      document.execCommand('delete');
      handleEditorInput();
    }
  }

  document.addEventListener('copy', onEditorCopyOrCut);
  document.addEventListener('cut', onEditorCopyOrCut);

  const PASTE_TAGS = {
    B: 'b', STRONG: 'b', I: 'i', EM: 'i', U: 'u', S: 's', STRIKE: 's', DEL: 's',
    SUB: 'sub', SUP: 'sup', MARK: 'mark', CODE: 'code', SPAN: 'span', BR: 'br', HR: 'hr', IMG: 'img',
    H1: 'h1', H2: 'h2', H3: 'h3', H4: 'h3', H5: 'h3', H6: 'h3',
    P: 'p', DIV: 'div', UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote', PRE: 'pre',
    TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TFOOT: 'tfoot', TR: 'tr', TD: 'td', TH: 'th',
    SECTION: 'div', ARTICLE: 'div', HEADER: 'div', FOOTER: 'div', MAIN: 'div', FIGURE: 'div',
    FIGCAPTION: 'div', ASIDE: 'div', NAV: 'div', DD: 'div', DT: 'div', DL: 'div', CENTER: 'div',
  };
  // 连内容一起扔掉的标签。其余不认识的（<font>、Word 的 <o:p>…）拆掉外壳、留下里面的字。
  // <a href> 只在是 http(s) 时留下，做成 .note-link；点击由上面的处理函数交给系统浏览器，
  // 不会把笔记窗口导航走。
  const PASTE_DROP = new Set(['SCRIPT', 'STYLE', 'META', 'LINK', 'TITLE', 'HEAD', 'NOSCRIPT', 'IFRAME',
    'OBJECT', 'EMBED', 'TEMPLATE', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'FORM']);
  // 本软件自己的结构（从这篇复制到那篇时）原样保留。子页面链接不在里面——
  // 复制出第二个指向同一子页面的链接，取消其中一个就会把另一个也弄断。
  const PASTE_OWN_CLASSES = new Set(['txt-strike', 'chk-item', 'chk-box', 'chk-text', 'checked', 'code-box', 'note-link']);

  // 文字颜色只在深色玻璃底上看得清时才留：按相对亮度算，太暗的（黑、深蓝、
  // 深灰）丢掉，回落成正文默认的浅色。
  const colorProbe = document.createElement('span');
  function readableColor(value) {
    colorProbe.style.color = '';
    colorProbe.style.color = value;
    if (!colorProbe.style.color) return null;
    document.body.appendChild(colorProbe);
    const m = getComputedStyle(colorProbe).color.match(/[\d.]+/g);
    colorProbe.remove();
    if (!m || (m[3] !== undefined && +m[3] < 0.3)) return null;
    const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(+m[0]) + 0.7152 * lin(+m[1]) + 0.0722 * lin(+m[2]);
    if (L < 0.13) return null;
    // 跟正文默认色（#eef1f6）几乎一样的也不留——从本软件里复制出来的字
    // 每一段都带着这个颜色，留下来等于把默认色焊死在字上。
    if (Math.abs(m[0] - 238) + Math.abs(m[1] - 241) + Math.abs(m[2] - 246) < 40) return null;
    return `rgb(${m[0]}, ${m[1]}, ${m[2]})`;
  }

  // 行内样式只挑这几样：粗细、斜体、划线/下划线、看得清的颜色、对齐。
  // 字体、字号、底色、边距一律不要，粘进来的字跟自己写的字长一个样。
  function cleanStyle(style, tag) {
    const out = [];
    const fw = style.fontWeight;
    if (fw && (fw === 'bold' || fw === 'bolder' || +fw >= 600)) out.push('font-weight: 700');
    if (style.fontStyle === 'italic' || style.fontStyle === 'oblique') out.push('font-style: italic');
    const deco = style.textDecorationLine || style.textDecoration || '';
    const lines = ['underline', 'line-through'].filter((d) => deco.includes(d));
    if (lines.length) out.push(`text-decoration: ${lines.join(' ')}`);
    if (style.color) { const c = readableColor(style.color); if (c) out.push(`color: ${c}`); }
    if (/^(p|div|h1|h2|h3|li|td|th)$/.test(tag) && /^(center|right|justify)$/.test(style.textAlign)) {
      out.push(`text-align: ${style.textAlign}`);
    }
    return out.join('; ');
  }

  function sanitizePastedHTML(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = document.createDocumentFragment();
    const walk = (src, dst) => {
      for (const n of Array.from(src.childNodes)) {
        if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.data)); continue; }
        if (n.nodeType !== 1) continue;
        const name = n.tagName.toUpperCase();
        if (PASTE_DROP.has(name)) continue;
        // 子页面链接拆回普通字，↗ 按钮扔掉。
        if (n.classList.contains('sub-go')) continue;
        if (n.classList.contains('sub-link')) { walk(n, dst); continue; }
        if (name === 'A') {
          const href = normalizeHref(n.getAttribute('href') || '');
          if (!href) { walk(n, dst); continue; }
          const el = makeNoteLink(href, href);
          dst.appendChild(el);
          continue;
        }
        // Google Docs 会把整段包在 <b style="font-weight:normal"> 里，不能真当加粗。
        const fakeBold = (name === 'B' || name === 'STRONG') && /^(normal|[1-5]00)$/.test(n.style.fontWeight);
        const tag = fakeBold ? 'span' : PASTE_TAGS[name];
        if (!tag) { walk(n, dst); continue; }
        if (tag === 'img') {
          const src2 = n.getAttribute('src') || '';
          // file:// 和 cid: 是 Word/Outlook 的临时文件，过会儿就没了，留着只会是个裂图。
          if (!/^(data:image\/|https?:)/i.test(src2)) continue;
          const img = document.createElement('img');
          img.src = src2;
          img.className = 'note-img';
          dst.appendChild(img);
          continue;
        }
        const el = document.createElement(tag);
        const style = cleanStyle(n.style, tag);
        if (style) el.setAttribute('style', style);
        const own = [...n.classList].filter((c) => PASTE_OWN_CLASSES.has(c));
        if (own.length) el.className = own.join(' ');
        if (own.includes('chk-box')) el.contentEditable = 'false';
        if (tag === 'td' || tag === 'th') {
          for (const a of ['colspan', 'rowspan']) if (n.hasAttribute(a)) el.setAttribute(a, n.getAttribute(a));
        }
        walk(n, el);
        // 洗完什么都没剩的行内空壳（只剩样式的 <span></span>）不要。
        // 勾选项的方框本来就是空 span，靠 class 画出来，不算空壳。
        if (/^(span|b|i|u|s|sub|sup|mark|code)$/.test(tag) && !el.childNodes.length && !own.length) continue;
        dst.appendChild(el);
      }
    };
    walk(doc.body, out);
    const box = document.createElement('div');
    box.appendChild(out);
    return box.innerHTML.trim();
  }

  // --- 纯文本里认结构 ---------------------------------------------------------
  // 从终端（比如 Claude Code 的输出）复制出来的只有纯文字：加粗、颜色在复制
  // 那一刻就没了，剩下的是画线字符拼的表格、"- " 开头的列表、单独一行的小标题、
  // 以及被终端宽度硬折断的长句。这里把这些认回来变成真的格式；Markdown 写法
  // （**粗**、`代码`、# 标题、| 表格 |、``` 代码块）也一并认，那样就能完整还原。
  // 一样结构都没认出来就返回 null，照旧当普通文字粘贴。"猜小标题"只是锦上
  // 添花，单靠它不算认出了结构——否则粘一个 "hello" 都会变成标题。

  const escHTML = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const isWide = (ch) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch);
  const dispWidth = (s) => { let w = 0; for (const ch of s) w += isWide(ch) ? 2 : 1; return w; };
  // 两段拼起来时中间要不要空格：两边都是中文就直接接，否则补一个空格
  // （"新增" + "sanitizePastedHTML" 原文里中间本来就有空格）。
  const joinText = (a, b) => {
    if (!a) return b;
    if (!b) return a;
    return isWide(a[a.length - 1]) && isWide(b[0]) ? a + b : a + ' ' + b;
  };

  function inlineMD(s) {
    let h = escHTML(s);
    const codes = [];
    h = h.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    h = h.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/__([^_]+)__/g, '<b>$1</b>');
    h = h.replace(/~~([^~]+)~~/g, '<s>$1</s>');
    h = h.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\*)/g, '$1<i>$2</i>');
    return h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
  }

  const BOX_EDGE = /^[┌├└╭╰╞╘╒┏┣┗+][─━═┬┼┴╪╤╧┳╋┻+\-\s]*[┐┤┘╮╯╡╛╕┓┫┛+]?$/;
  const BOX_ROW = /^[│┃║|]/;

  // 画线表格：├───┼───┤ 分隔的每一组 │ 行算一行，组里多行（单元格内折行）按列拼起来。
  function boxTableHTML(lines) {
    const rows = [];
    let group = [];
    const flush = () => { if (group.length) rows.push(group); group = []; };
    for (const l of lines) {
      if (BOX_EDGE.test(l)) flush();
      else group.push(l);
    }
    flush();
    // 列边界从边框线上 ┬ ┼ ┴ 所在的显示列来定，而不是见 │ 就切——单元格内容
    // 里本身可能就有 │（比如写着"画线字符 ┌─┬─┐ │ ├─┼─┤"），按字符切会多出一列。
    // 终端是等宽网格，中文占两格，所以按"显示列"而不是字符下标比对。
    const edge = lines.find((l) => BOX_EDGE.test(l) && /[┬┼┴╤╪╧┳╋┻]/.test(l)) || lines.find((l) => BOX_EDGE.test(l));
    const bounds = new Set();
    if (edge) {
      let col = 0;
      for (const ch of edge) { if (/[┬┼┴╤╪╧┳╋┻]/.test(ch)) bounds.add(col); col += dispWidth(ch); }
    }
    const splitRow = (l) => {
      if (!bounds.size) return l.replace(/^[│┃║|]/, '').replace(/[│┃║|]\s*$/, '').split(/[│┃║]/);
      const parts = [];
      let cur = '';
      let col = 0;
      for (const ch of l) {
        // 允许差一列：个别符号（● 之类）在不同终端里宽度算法不一，偏一格不该切错。
        const onBound = bounds.has(col) || bounds.has(col - 1) || bounds.has(col + 1);
        if (/[│┃║]/.test(ch) && (col === 0 || onBound)) {
          if (col !== 0) parts.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
        col += dispWidth(ch);
      }
      // 行尾那根右边框之后剩下的只是空白；万一右边框被复制丢了，最后一格照样收进来。
      if (cur.replace(/[│┃║]\s*$/, '').trim()) parts.push(cur.replace(/[│┃║]\s*$/, ''));
      return parts;
    };
    const table = rows.map((g) => {
      const cells = [];
      for (const l of g) {
        splitRow(l).forEach((p, i) => { cells[i] = joinText(cells[i] || '', p.trim()); });
      }
      return cells;
    });
    return mdTableHTML(table, true);
  }

  function mdTableHTML(rows, firstIsHead) {
    const tr = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${inlineMD(c)}</${tag}>`).join('')}</tr>`;
    const body = rows.map((r, i) => tr(r, firstIsHead && i === 0 ? 'th' : 'td')).join('');
    return `<table><tbody>${body}</tbody></table>`;
  }

  const BLANK_LINE = '<div><br></div>';
  function structuredFromText(text) {
    let lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/\s+$/, ''));
    // 终端里回复开头那颗 ● / ⏺ 圆点去掉，整体统一缩进也去掉。
    const firstIdx = lines.findIndex((l) => l.trim());
    if (firstIdx < 0) return null;
    lines[firstIdx] = lines[firstIdx].replace(/^(\s*)[●⏺•]\s+/, (m, sp) => sp + '  ');
    const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
    const cut = Math.min(...indents);
    if (cut) lines = lines.map((l) => l.slice(cut));

    const hasMDHeading = lines.some((l) => /^#{1,6}\s/.test(l));
    const widths = lines.filter((l) => l.trim()).map(dispWidth);
    const maxW = Math.max(...widths);
    const out = [];
    let found = false;
    let para = null;
    const flushPara = () => { if (para) { out.push(`<div>${inlineMD(para)}</div>`); para = null; } };
    const isBlockStart = (l) => !l.trim() || /^(#{1,6}\s|[-*•]\s|\d+[.)]\s|>\s?|```|---+$)/.test(l)
      || BOX_EDGE.test(l.trim()) || BOX_ROW.test(l.trim());

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const l = raw.trim();
      // 空行原样留成一个空行：原文段落、标题、表格之间都隔着一行，丢了就挤成一团。
      // 连着好几个空行只留一个；开头和结尾的空行不要。
      if (!l) {
        flushPara();
        if (out.length && out[out.length - 1] !== BLANK_LINE) out.push(BLANK_LINE);
        continue;
      }

      // ``` 代码块 → 框
      if (/^```/.test(l)) {
        flushPara();
        const body = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
        out.push(`<pre class="code-box">${escHTML(body.join('\n'))}${body.length ? '' : '<br>'}</pre>`);
        found = true;
        continue;
      }
      // 画线表格
      if (BOX_EDGE.test(l) && /^[┌╭┏+]/.test(l)) {
        flushPara();
        const block = [];
        while (i < lines.length && (BOX_EDGE.test(lines[i].trim()) || BOX_ROW.test(lines[i].trim()))) block.push(lines[i++].trim());
        i--;
        out.push(boxTableHTML(block));
        found = true;
        continue;
      }
      // Markdown 表格：| a | b | 下一行是 |---|---|
      if (/^\|.*\|$/.test(l) && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1].trim())) {
        flushPara();
        const rows = [];
        for (; i < lines.length && /^\|/.test(lines[i].trim()); i++) {
          const t = lines[i].trim();
          if (/^\|?[\s:|-]+\|?$/.test(t)) continue;
          rows.push(t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
        }
        i--;
        out.push(mdTableHTML(rows, true));
        found = true;
        continue;
      }
      let m;
      if ((m = l.match(/^(#{1,6})\s+(.*)$/))) {
        flushPara();
        const lv = Math.min(3, m[1].length);
        out.push(`<h${lv}>${inlineMD(m[2])}</h${lv}>`);
        found = true;
        continue;
      }
      if (/^(-{3,}|\*{3,}|─{3,})$/.test(l)) { flushPara(); out.push('<hr>'); found = true; continue; }
      if (/^>\s?/.test(l)) {
        flushPara();
        const q = [];
        for (; i < lines.length && /^\s*>/.test(lines[i]); i++) q.push(lines[i].trim().replace(/^>\s?/, ''));
        i--;
        out.push(`<blockquote>${q.map(inlineMD).join('<br>')}</blockquote>`);
        found = true;
        continue;
      }
      // "- " 列表（含折到下一行、缩进对齐的续行）
      if (/^[-*•]\s+/.test(l)) {
        flushPara();
        const items = [];
        for (; i < lines.length; i++) {
          const t = lines[i];
          if (/^\s*[-*•]\s+/.test(t)) items.push(t.trim().replace(/^[-*•]\s+/, ''));
          else if (t.trim() && /^\s{2,}/.test(t) && !isBlockStart(t.trim())) items[items.length - 1] = joinText(items[items.length - 1], t.trim());
          else break;
        }
        i--;
        out.push(`<ul>${items.map((it) => `<li>${inlineMD(it)}</li>`).join('')}</ul>`);
        found = true;
        continue;
      }
      // 单独一行的短句（前后是空行或别的块、不以标点结尾）→ 小标题。
      // 文本里本来就有 # 标题时不猜，以写明的为准。
      const prevBlank = i === 0 || !lines[i - 1].trim();
      const next = i + 1 < lines.length ? lines[i + 1] : '';
      if (!hasMDHeading && prevBlank && (!next.trim() || isBlockStart(next.trim()))
          && dispWidth(l) <= 30 && !/[。，,.：:；;！!？?、）)」"'…]$/.test(l) && !/^\d+[.)]\s/.test(l)) {
        flushPara();
        out.push(`<h3>${inlineMD(l)}</h3>`);
        continue;
      }
      // 普通段落：被终端宽度折断的行（这一行几乎顶到最宽、下一行接着是正文）接回去。
      if (para !== null && /^\d+[.)]\s/.test(l)) flushPara();
      if (para === null) para = l;
      else para = joinText(para, l);
      const wrapped = maxW >= 50 && dispWidth(raw) >= maxW - 4 && next.trim() && !isBlockStart(next.trim());
      if (!wrapped) flushPara();
    }
    flushPara();
    while (out[out.length - 1] === BLANK_LINE) out.pop();
    if (/\*\*[^*]+\*\*|`[^`]+`/.test(text)) found = true;
    return found ? out.join('') : null;
  }

  // 把一份剪贴板内容插到当前光标处。clip = { text, html, image }。
  function insertClip(clip, plainOnly) {
    const sel = window.getSelection();
    const anchor = sel && sel.anchorNode && editor.contains(sel.anchorNode) ? sel.anchorNode : null;
    const inBox = anchor && (anchor.nodeType === 1 ? anchor : anchor.parentElement).closest('.code-box');
    // 光标在框里：只把纯文字插进这一个框，不要走后面的 insertText / insertHTML。
    if (inBox && editor.contains(inBox)) {
      if (clip.text) {
        insertTextInCodeBox(inBox, clip.text);
        handleEditorInput();
      }
      return;
    }
    const plain = plainOnly || !!inBox;
    // 只有纯文字（终端、记事本、Markdown 源码）时，先试着认出里面的结构。
    const fromText = !plain && !clip.html && clip.text ? structuredFromText(clip.text) : null;
    const srcHTML = clip.html || fromText;
    let html = !plain && srcHTML ? sanitizePastedHTML(srcHTML) : '';
    if (html) html = linkifyHtmlString(html);
    // 只有一张图、没有字的 HTML（从网页右键复制图片就是这样）走下面的图片分支，
    // 存成 dataURL，不依赖原网址以后还在不在。
    const htmlHasText = !!html && (!!html.replace(/<[^>]+>/g, '').trim() || !clip.image);
    if (htmlHasText && /class="[^"]*\b(txt-strike|chk-item|code-box)\b/.test(html)) {
      insertOwnFragment(html);
    } else if (htmlHasText) {
      document.execCommand('insertHTML', false, html);
    } else if (clip.image && !plain) {
      insertImageAtCaret(clip.image);
    } else if (clip.text) {
      const linked = !plain ? linkifyPlainTextToHTML(clip.text) : null;
      if (linked) document.execCommand('insertHTML', false, linked);
      else document.execCommand('insertText', false, clip.text);
    } else {
      return;
    }
    handleEditorInput();
  }

  // 带本软件自己结构（勾选项、框、划横线）的内容不能交给 insertHTML：Chromium
  // 会把 class 换算成一堆内联样式再把 class 扔掉，勾选项就成了一行带删除线的
  // 普通字。这里手动插 DOM——代价是这一次粘贴 Ctrl+Z 撤不掉。
  // 插的东西里有块级元素、光标又在某一行中间时，先把这一行从光标处劈开，
  // 块级内容放在两半之间，不往一行里硬塞一个段落。
  const BLOCK_SEL = 'div,p,h1,h2,h3,ul,ol,li,blockquote,pre,table,hr';
  function insertOwnFragment(html) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const frag = tpl.content;
    const nodes = [...frag.childNodes];
    if (!nodes.length) return;
    const hasBlock = nodes.some((n) => n.nodeType === 1 && n.matches(BLOCK_SEL));

    let line = range.startContainer;
    while (line && line.parentNode !== editor) line = line.parentNode;
    const lineIsBlock = line && line.nodeType === 1 && line.matches('div,p,h1,h2,h3');
    if (hasBlock && lineIsBlock) {
      const tail = document.createRange();
      tail.setStart(range.startContainer, range.startOffset);
      tail.setEnd(line, line.childNodes.length);
      const rest = tail.extractContents();
      line.after(frag);
      const lastNode = nodes[nodes.length - 1];
      if (rest.textContent.trim() || (rest.querySelector && rest.querySelector('img'))) {
        const restLine = line.cloneNode(false);
        restLine.appendChild(rest);
        lastNode.after(restLine);
      }
      if (!line.textContent.trim() && !line.querySelector('img')) line.remove();
    } else {
      range.insertNode(frag);
    }
    const last = nodes[nodes.length - 1];
    const after = document.createRange();
    after.setStartAfter(last);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
  }

  // Ctrl+Shift+V：Chromium 也会触发 paste 事件，事件里分不出按没按 Shift，
  // 在 keydown 时先记一笔。
  let plainPasteNext = false;
  editor.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'V' || e.key === 'v')) plainPasteNext = true;
  });

  editor.addEventListener('paste', (e) => {
    e.preventDefault();
    const plainOnly = plainPasteNext;
    plainPasteNext = false;
    const cd = e.clipboardData;
    if (!cd) return;
    let imageItem = null;
    for (const item of cd.items || []) {
      if (item.type && item.type.startsWith('image/')) { imageItem = item; break; }
    }
    const clip = { text: cd.getData('text/plain'), html: cd.getData('text/html'), image: null };
    if (imageItem && !plainOnly) {
      // 图片要异步读成 dataURL；读的这段时间里光标可能被挪走，先存下位置。
      const sel = window.getSelection();
      const saved = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
      const reader = new FileReader();
      reader.onload = () => {
        if (saved) { sel.removeAllRanges(); sel.addRange(saved); }
        insertClip({ ...clip, image: reader.result }, false);
      };
      reader.readAsDataURL(imageItem.getAsFile());
    } else {
      insertClip(clip, plainOnly);
    }
  });

  // 右键菜单的「粘贴 / 粘贴为纯文本」：先把选区或右键点到的位置放回去，再插。
  async function pasteFromMenu(range, plainOnly) {
    let clip;
    try { clip = await window.notesAPI.readClipboard(); } catch (err) { console.error('读取剪贴板失败', err); return; }
    if (!clip) return;
    editor.focus();
    if (range && editor.contains(range.startContainer)) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    insertClip(clip, plainOnly);
  }

  // 正文里的右键菜单，按点到的东西现拼：图片给"复制图片"；已经是勾选项/划了
  // 横线的地方给"取消"；其余情况看当下有没有选中文字，有就给"加勾选框"/
  // "划横线"。普通空白或没有选区就什么都不做，交回默认行为（Electron 本来
  // 也不会自己弹系统菜单，所以等于什么都不出现）。
  editor.addEventListener('contextmenu', (e) => {
    if (e.target.tagName === 'IMG') {
      e.preventDefault();
      e.stopPropagation();
      showCtxMenu(e.clientX, e.clientY, 'image', e.target);
      return;
    }
    const strikeEl = e.target.closest('.txt-strike');
    const sel = window.getSelection();
    const hasSelection = !!(sel && sel.rangeCount > 0 && !sel.isCollapsed
      && editor.contains(sel.anchorNode) && editor.contains(sel.focusNode));
    // 选区在右键这一刻就存成快照——菜单项本身的 mousedown 会把当前选区
    // 清掉，等真正点击处理函数跑起来时 window.getSelection() 早就是空的了。
    const range = hasSelection ? sel.getRangeAt(0).cloneRange() : null;
    // 选中好几行勾选项再右键，要一次全部取消，不能只认光标底下那一条：
    // 凡是跟选区有交集的 .chk-item 都算上，再并上光标直接点中的那条。
    const chkEls = range
      ? [...editor.querySelectorAll('.chk-item')].filter((el) => range.intersectsNode(el))
      : [];
    const hitChk = e.target.closest('.chk-item');
    if (hitChk && !chkEls.includes(hitChk)) chkEls.push(hitChk);
    const subEl = subLinkAt(e.target);
    const codeEl = e.target.closest('.code-box');
    const linkEl = e.target.closest('a.note-link, a[href]');
    // 没选中文字时也要出菜单（给"插入代码框"），插入点取右键点到的位置。
    let caret = null;
    if (!hasSelection) {
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (r && editor.contains(r.startContainer)) caret = r;
    }
    e.preventDefault();
    e.stopPropagation();
    showCtxMenu(e.clientX, e.clientY, 'text', { range, chkEls, strikeEl, subEl, codeEl, caret, linkEl });
  });

  // --- 添加子页面 / 进出子页面 ------------------------------------------------------

  // 选中的字原地换成一个子页面链接，同时建出一条空的子页面 note，标题默认就是
  // 这几个字。选区横跨好几行时只取纯文字压成一行——链接是行内的一小块，
  // 不该把几个段落吞进去。
  function addSubPage(range) {
    if (!range) return;
    const parent = getViewNote();
    if (!parent || depthOf(parent) >= MAX_SUB_DEPTH) return;
    const text = range.toString().replace(/\s+/g, ' ').trim();
    if (!text) return;
    const now = Date.now();
    const sub = {
      id: crypto.randomUUID(),
      parentId: parent.id,
      heading: text.slice(0, 200),
      content: '',
      createdAt: now,
      updatedAt: now,
    };
    state.notes.push(sub);

    const link = document.createElement('span');
    link.className = 'sub-link';
    link.dataset.sub = sub.id;
    link.textContent = text;
    range.deleteContents();
    range.insertNode(link);
    link.after(makeSubGo(sub.id));
    handleEditorInput();
    // 刚变成链接的那一下闪一次，让人看见它"活"了。只是动画类，不存盘
    // （handleEditorInput 已经在挂类之前把 HTML 存走了）。
    link.classList.add('sub-born');
    link.addEventListener('animationend', () => link.classList.remove('sub-born'), { once: true });
  }

  // 取消子页面：链接拆回普通文字。子页面里写过东西的话先问一句，因为子页面（连同
  // 它底下的子页面）会一起删掉；空子页面直接删，不打扰。
  async function removeSubLink(linkEl) {
    const id = linkEl.dataset.sub;
    const sub = state.notes.find((n) => n.id === id);
    const gone = sub ? descendantIds(id) : new Set();
    if (sub) {
      const hasStuff = (sub.content || '').trim() !== '' || gone.size > 0;
      if (hasStuff) {
        const ok = await askConfirm({
          title: '取消子页面',
          sub: `「${computeTitle(sub)}」里的内容${gone.size ? `和它下面的 ${gone.size} 个子页面` : ''}会被永久删除，链接文字保留为普通文字。`,
        });
        if (!ok) return;
      }
      gone.add(id);
      state.notes = state.notes.filter((n) => !gone.has(n.id));
    }
    // 回车把链接劈成过两半的话会有好几段同一个 id，全部拆回普通文字。
    editor.querySelectorAll(`.sub-link[data-sub="${id}"]`).forEach((l) => l.replaceWith(document.createTextNode(l.textContent)));
    editor.querySelectorAll(`.sub-go[data-sub="${id}"]`).forEach((g) => g.remove());
    editor.normalize();
    handleEditorInput();
  }

  // 链接文字本身是可以直接改的普通行内 span（光标能进去，在里面打字、删字，
  // 改出来的字都还是这个子页面的链接）；进入子页面靠紧跟在后面的 ↗ 小按钮——
  // 它是 contenteditable=false 的独立一块，点它不会放光标。
  function makeSubGo(id) {
    const go = document.createElement('span');
    go.className = 'sub-go';
    go.dataset.sub = id;
    go.contentEditable = 'false';
    go.title = '进入子页面（也可以 Ctrl+点链接文字）';
    return go;
  }

  // 点到链接文字或 ↗ 都算点中了这个链接，统一返回链接本体。
  function subLinkAt(target) {
    const link = target.closest && target.closest('.sub-link');
    if (link) return link;
    const go = target.closest && target.closest('.sub-go');
    if (!go) return null;
    const prev = go.previousSibling;
    return prev && prev.nodeType === 1 && prev.classList.contains('sub-link') ? prev : null;
  }

  // 编辑过程中浏览器会把链接结构弄乱：字删光了 span 跟着没了、回车把 span 劈成
  // 两段、↗ 被单独删掉……每次 input 后收拾一遍：空链接去掉，每段链接后面都
  // 跟一个 ↗，前面没有链接的落单 ↗ 删掉。老版本存下来的整块不可编辑链接也在这
  // 里转成新结构。返回有没有动过 DOM。
  function normalizeSubLinks() {
    if (!editor.querySelector('.sub-link, .sub-go')) return false;
    let changed = false;
    editor.querySelectorAll('.sub-link').forEach((l) => {
      if (l.hasAttribute('contenteditable')) { l.removeAttribute('contenteditable'); changed = true; }
      if (!l.textContent.replace(/\u200b/g, '').trim()) { l.remove(); changed = true; }
    });
    editor.querySelectorAll('.sub-link').forEach((l) => {
      const next = l.nextSibling;
      if (next && next.nodeType === 1 && next.classList.contains('sub-go') && next.dataset.sub === l.dataset.sub) return;
      // 劈成两段、两段还紧挨着的时候（中间没别的东西），只给后一段挂 ↗。
      if (next && next.nodeType === 1 && next.classList.contains('sub-link') && next.dataset.sub === l.dataset.sub) return;
      l.after(makeSubGo(l.dataset.sub));
      changed = true;
    });
    editor.querySelectorAll('.sub-go').forEach((g) => {
      if (subLinkAt(g) && subLinkAt(g).dataset.sub === g.dataset.sub) return;
      g.remove();
      changed = true;
    });
    return changed;
  }

  function enterSubPage(linkEl) {
    const id = linkEl.dataset.sub;
    if (!state.notes.some((n) => n.id === id)) {
      editorMeta.textContent = '这个子页面的内容已经找不到了（可能被删过），右键可以取消子页面';
      return;
    }
    navigateTo(id, 'in', linkEl);
  }

  function goBack() {
    const note = getViewNote();
    if (note && note.parentId) navigateTo(note.parentId, 'out');
  }

  // 点网页链接＝用系统默认浏览器打开。拖着用鼠标选字时不打开，免得刚划完就跳走。
  let noteLinkDown = null;
  editor.addEventListener('mousedown', (e) => {
    const a = e.target.closest && e.target.closest('a.note-link, a[href]');
    noteLinkDown = (e.button === 0 && a && editor.contains(a) && !a.closest('.code-box'))
      ? { x: e.clientX, y: e.clientY }
      : null;
  });
  editor.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a.note-link, a[href]');
    if (!a || !editor.contains(a) || a.closest('.code-box')) return;
    e.preventDefault();
    e.stopPropagation();
    if (noteLinkDown) {
      const dx = e.clientX - noteLinkDown.x;
      const dy = e.clientY - noteLinkDown.y;
      noteLinkDown = null;
      if (dx * dx + dy * dy > 25) return;
    }
    const href = normalizeHref(a.getAttribute('href') || '');
    if (href) window.notesAPI.openExternal(href);
  });

  // 点 ↗ ＝进子页面；点链接文字本身是放光标改字，按住 Ctrl 点文字也能进。
  editor.addEventListener('click', (e) => {
    if (e.button !== 0) return;
    const onGo = e.target.closest('.sub-go');
    const link = subLinkAt(e.target);
    if (!link || (!onGo && !e.ctrlKey)) return;
    e.preventDefault();
    enterSubPage(link);
  });

  // Alt+← 和鼠标侧键（后退键）都能退回上一层，跟浏览器的后退一个手感。
  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key === 'ArrowLeft' && state.viewId !== state.selectedId) {
      e.preventDefault();
      goBack();
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 3 && state.viewId !== state.selectedId) { e.preventDefault(); goBack(); }
  });

  // 翻页动画：进子页面像"钻进"链接里——一块发光的玻璃片从链接的位置撑开到
  // 整个编辑区，旧页面朝链接放大淡出，新页面从略小处浮上来；退回则整个反过来，
  // 玻璃片从整页缩回原来那个链接，链接再亮一下。用 WAAPI 而不是挂 CSS 类：
  // 起止矩形要现量，写死在样式表里做不到。
  const editorPane = document.getElementById('editorPane');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let navBusy = false;

  // 进出子页面的音效：Web Audio 现场合成，不带音频文件。要跟翻页动画一样
  // "缓慢、优雅"，所以不用短促的"叮"，而是一段慢慢浮起来的柔和和弦。
  // 整体压在低音区、音色偏闷，只当一声低沉的提示，不抢注意力：
  //   · 四个音（A 大调，低一个八度：A2 E3 A3 C#4）依次缓缓淡入，每个音两只
  //     略微走调的正弦波叠在一起，有一点合唱般的厚度；
  //   · 低通滤波器跟着动画方向慢慢打开（进入＝声音由闷变亮、像推开一扇门）
  //     或慢慢合上（返回＝由亮变暗、退回原处），和弦顺序也一上一下；
  //   · 一缕同样缓起缓落的"气息"噪声铺在底下；
  //   · 全部过一层自己生成的混响，尾巴拖长约一秒半，收得干净不突兀。
  // buildNavSound 只往给定的 ctx/dest 上搭音频图，实时播放和离线渲染共用。
  // BEGIN buildNavSound
  function buildNavSound(ctx, dest, dir, t) {
    const going = dir === 'in';
    const sr = ctx.sampleRate;

    // 混响：两声道、指数衰减的噪声当冲激响应。
    const irLen = Math.ceil(sr * 2.2);
    const ir = ctx.createBuffer(2, irLen, sr);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.2);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    const dry = ctx.createGain();
    dry.gain.value = 0.7;
    verb.connect(wet).connect(dest);
    dry.connect(dest);
    const bus = ctx.createGain();
    bus.connect(dry);
    bus.connect(verb);

    // 主音色：低通从闷到亮（进入）或从亮到闷（返回），整段 0.9 秒慢慢扫。
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(going ? 260 : 1300, t);
    lp.frequency.exponentialRampToValueAtTime(going ? 1300 : 240, t + 0.9);
    lp.connect(bus);

    const chord = [110, 164.81, 220, 277.18];
    const order = going ? chord : chord.slice().reverse();
    order.forEach((f, i) => {
      const st = t + i * 0.11;
      const peak = 0.16 - i * 0.025;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(peak, st + 0.28);   // 缓起
      g.gain.setTargetAtTime(0.0001, st + 0.38, 0.32);         // 缓落
      g.connect(lp);
      for (const cents of [-5, 5]) {
        const o = ctx.createOscillator();
        o.type = 'sine';
        o.frequency.value = f;
        o.detune.value = cents;
        // 进入时每个音轻轻往上滑一点、返回时往下，像在跟着画面移动。
        o.detune.linearRampToValueAtTime(cents + (going ? 12 : -12), st + 1.2);
        o.connect(g);
        o.start(st);
        o.stop(st + 2);
      }
    });

    // 气息：带通噪声，跟和弦一起缓起缓落，频率方向同滤波器。
    const nLen = 1.3;
    const nb = ctx.createBuffer(1, Math.ceil(sr * nLen), sr);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = nb;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    bp.frequency.setValueAtTime(going ? 300 : 900, t);
    bp.frequency.exponentialRampToValueAtTime(going ? 900 : 280, t + 1.0);
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.025, t + 0.35);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + nLen);
    noise.connect(bp).connect(ng).connect(bus);
    noise.start(t);
    noise.stop(t + nLen);

    return 3.2; // 连混响尾巴在内的总时长（秒）
  }
  // END buildNavSound

  let audioCtx = null;
  function playNavSound(dir) {
    try {
      if (!audioCtx) audioCtx = new AudioContext();
      const ctx = audioCtx;
      if (ctx.state === 'suspended') ctx.resume();
      const master = ctx.createGain();
      master.gain.value = dir === 'in' ? 0.6 : 0.5;
      master.connect(ctx.destination);
      const dur = buildNavSound(ctx, master, dir, ctx.currentTime + 0.01);
      // 全部播完把总线摘掉，不在音频图里越积越多。
      setTimeout(() => master.disconnect(), dur * 1000 + 200);
    } catch (err) {
      console.warn('音效播放失败', err);
    }
  }

  function setView(id) {
    const target = state.notes.find((n) => n.id === id);
    if (!target) return false;
    const root = rootOf(target);
    const rootChanged = root.id !== state.selectedId;
    state.selectedId = root.id;
    state.viewId = target.id;
    if (rootChanged) renderList(searchInput.value);
    renderEditor();
    return true;
  }

  function flyGhost(from, to, dir, lv) {
    const g = document.createElement('div');
    g.className = 'sub-ghost';
    paintLevel(g, lv);
    document.body.appendChild(g);
    const box = (r) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    const anim = g.animate(dir === 'in'
      ? [
        { ...box(from), opacity: 0.95, borderRadius: '6px' },
        { opacity: 0.7, offset: 0.6 },
        { ...box(to), opacity: 0, borderRadius: '14px' },
      ]
      : [
        { ...box(from), opacity: 0, borderRadius: '14px' },
        { opacity: 0.7, offset: 0.4 },
        { ...box(to), opacity: 0.9, borderRadius: '6px' },
      ], { duration: dir === 'in' ? 420 : 380, easing: 'cubic-bezier(.22,.8,.25,1)', fill: 'forwards' });
    anim.finished.finally(() => g.remove());
    return anim;
  }

  function flashLink(link) {
    if (!link) return;
    link.classList.remove('sub-born');
    void link.offsetWidth;
    link.classList.add('sub-born');
    link.addEventListener('animationend', () => link.classList.remove('sub-born'), { once: true });
  }

  async function navigateTo(id, dir, fromLink) {
    if (navBusy || id === state.viewId) return;
    const fromId = state.viewId;
    playNavSound(dir);
    if (reduceMotion.matches || editorWrap.style.display === 'none') { setView(id); return; }
    navBusy = true;
    try {
      const pane = editorPane.getBoundingClientRect();
      const paneBox = { left: pane.left + 8, top: pane.top + 8, width: pane.width - 16, height: pane.height - 16 };
      const originOf = (r) => `${r.left + r.width / 2 - pane.left}px ${r.top + r.height / 2 - pane.top}px`;

      const linkR = fromLink ? fromLink.getBoundingClientRect() : null;
      editorWrap.style.transformOrigin = linkR ? originOf(linkR) : '50% 30%';
      if (dir === 'in' && linkR) {
        fromLink.classList.add('sub-pressed');
        flyGhost(linkR, paneBox, 'in', depthOf(getViewNote()) + 1);
      }
      const out = editorWrap.animate([
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
        dir === 'in'
          ? { opacity: 0, transform: 'scale(1.06)', filter: 'blur(6px)' }
          : { opacity: 0, transform: 'scale(.95) translateY(10px)', filter: 'blur(6px)' },
      ], { duration: 190, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
      await out.finished;

      setView(id);

      // 退回时新（父）页面里找到刚才进去的那个链接，玻璃片缩回它身上。
      let backLink = null;
      if (dir === 'out') {
        backLink = editor.querySelector(`.sub-link[data-sub="${fromId}"]`);
        // 跳了好几层回来时，链接指向的是路径上的下一层，不一定是 fromId 本身。
        if (!backLink) {
          const chain = chainOf(state.notes.find((n) => n.id === fromId));
          const idx = chain.findIndex((n) => n.id === id);
          const next = idx >= 0 ? chain[idx + 1] : null;
          if (next) backLink = editor.querySelector(`.sub-link[data-sub="${next.id}"]`);
        }
      }
      const backR = backLink ? backLink.getBoundingClientRect() : null;
      const backVisible = backR && backR.bottom > pane.top && backR.top < pane.bottom;
      editorWrap.style.transformOrigin = backVisible ? originOf(backR) : '50% 30%';

      const inn = editorWrap.animate([
        dir === 'in'
          ? { opacity: 0, transform: 'scale(.94) translateY(14px)', filter: 'blur(6px)' }
          : { opacity: 0, transform: 'scale(1.05)', filter: 'blur(6px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0px)' },
      ], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
      // out 的 fill:forwards 必须在 inn 起跑的同一拍撤掉，否则 inn 播完后
      // 它又会把页面钉回透明。
      out.cancel();
      if (backVisible) {
        flyGhost(paneBox, backR, 'out', depthOf(getViewNote()) + 1).finished.then(() => flashLink(backLink));
      }
      await inn.finished;
    } finally {
      editorWrap.style.transformOrigin = '';
      navBusy = false;
    }
  }

  // 划横线是往选区外面套一层 <span>。大多数选区能直接 surroundContents；
  // 一旦选区横跨了元素边界（比如挑了半张图片外加一段文字），它会抛异常，
  // 退化成"整段挖出来塞进 span 再放回去"的写法。
  function wrapRangeWith(range, className) {
    if (!range) return;
    const span = document.createElement('span');
    span.className = className;
    try {
      range.surroundContents(span);
    } catch {
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
    }
    handleEditorInput();
  }

  // 取消划横线：把套着的 <span> 拆掉，孩子节点原地移出来。
  function unwrapEl(el) {
    if (!el || !el.parentNode) return;
    const parent = el.parentNode;
    while (el.firstChild) parent.insertBefore(el.firstChild, el);
    parent.removeChild(el);
    parent.normalize();
    handleEditorInput();
  }

  // --- 加勾选框：选区按行拆开，每一行套成一个可以打勾的清单项 -----------------
  // 选中好几行文字右键"加勾选框"，是每一行各自变成一个独立的勾选项（不是
  // 整段共用一个框）——跟待办清单的心智模型一致，可以逐条打勾。

  const CHK_BLOCK_TAGS = new Set(['DIV', 'P', 'H1', 'H2', 'H3', 'LI']);

  // 把一段 DocumentFragment 按"行"拆开：<br> 和块级元素（<div>/<p>/标题…）
  // 都是行的分界，块级元素本身就是完整的一行（把它的孩子搬出来揭掉外壳），
  // 纯行内内容（文字、图片、已有的 span）攒在一起算一行。
  function splitFragmentIntoLines(frag) {
    const lines = [];
    let current = document.createDocumentFragment();
    const flush = () => {
      if (current.childNodes.length) { lines.push(current); current = document.createDocumentFragment(); }
    };
    for (const node of Array.from(frag.childNodes)) {
      if (node.nodeType === 1 && node.tagName === 'BR') {
        flush();
      } else if (node.nodeType === 1 && CHK_BLOCK_TAGS.has(node.tagName)) {
        flush();
        const inner = document.createDocumentFragment();
        while (node.firstChild) inner.appendChild(node.firstChild);
        lines.push(inner);
      } else {
        current.appendChild(node);
      }
    }
    flush();
    // 选区两端常常带一段空白（比如从行首拖到行尾会多带一个分界的 <br>），
    // 这种空行不该单独变成一个勾选框。
    return lines.filter((l) => l.textContent.trim() !== '' || l.querySelector('img'));
  }

  function makeChecklistItem(content, checked) {
    const item = document.createElement('div');
    item.className = checked ? 'chk-item checked' : 'chk-item';
    const box = document.createElement('span');
    box.className = 'chk-box';
    box.contentEditable = 'false';
    const text = document.createElement('span');
    text.className = 'chk-text';
    if (content) text.appendChild(content);
    item.appendChild(box);
    item.appendChild(text);
    return item;
  }

  function buildChecklistFragment(lines) {
    const out = document.createDocumentFragment();
    for (const line of lines) out.appendChild(makeChecklistItem(line));
    return out;
  }

  function addChecklist(range) {
    if (!range) return;
    const frag = range.extractContents();
    const lines = splitFragmentIntoLines(frag);
    if (!lines.length) return; // 选的全是空白，不无中生有出一个空勾选框
    range.insertNode(buildChecklistFragment(lines));
    handleEditorInput();
  }

  // 取消勾选框：这一条清单项拆回一个不带方框的普通 <div>，保持它原来
  // 独占一行的样子，不会跟上下文混成一整段。
  function unwrapChecklistItem(item) {
    if (!item || !item.parentNode) return;
    const text = item.querySelector('.chk-text');
    const div = document.createElement('div');
    if (text) while (text.firstChild) div.appendChild(text.firstChild);
    item.replaceWith(div);
    handleEditorInput();
  }

  function placeCaretAtTextOffset(root, offset) {
    const sel = window.getSelection();
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let acc = 0;
    let node;
    while ((node = walker.nextNode())) {
      const next = acc + node.data.length;
      if (offset <= next) {
        range.setStart(node, offset - acc);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      acc = next;
    }
    range.selectNodeContents(root);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  // 勾选项是 display:flex，浏览器默认回车会把新块插在同一行里（方框右边），
  // 看起来就像换行失败。这里自己处理：回车在下面新建一条勾选项；空条目再
  // 回车则拆回普通空行，跟序号接龙收尾一样。Shift+Enter 只在本条里折行。
  editor.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    const sel = window.getSelection();
    if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return;
    const anchorEl = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
    const item = anchorEl && anchorEl.closest('.chk-item');
    if (!item || !editor.contains(item)) return;
    const textEl = item.querySelector('.chk-text');
    if (!textEl) return;
    e.preventDefault();

    if (e.shiftKey) {
      document.execCommand('insertLineBreak');
      handleEditorInput();
      return;
    }

    let range = sel.getRangeAt(0);
    const nodeIn = (n) => n === textEl || textEl.contains(n);
    if (!nodeIn(range.startContainer) || !nodeIn(range.endContainer)) {
      range = document.createRange();
      range.selectNodeContents(textEl);
      range.collapse(false);
    }
    if (!range.collapsed) range.deleteContents();

    const tailRange = document.createRange();
    tailRange.setStart(range.endContainer, range.endOffset);
    tailRange.setEnd(textEl, textEl.childNodes.length);
    const tail = tailRange.extractContents();

    const headText = textEl.textContent;
    const m = headText.match(NUM_RE);
    const headBody = m ? headText.slice(m[0].length) : headText;
    const tailEmpty = !tail.textContent.trim() && !tail.querySelector('img, .code-box');
    const headEmpty = !headBody.trim() && !textEl.querySelector('img, .code-box');

    if (headEmpty && tailEmpty) {
      const div = document.createElement('div');
      div.appendChild(document.createElement('br'));
      item.replaceWith(div);
      const caret = document.createRange();
      caret.setStart(div, 0);
      caret.collapse(true);
      sel.removeAllRanges();
      sel.addRange(caret);
      handleEditorInput();
      return;
    }

    const prefix = m ? `${Number(m[1]) + 1}.${m[2] || ' '}` : '';
    if (prefix) tail.insertBefore(document.createTextNode(prefix), tail.firstChild);
    const next = makeChecklistItem(tail);
    if (!next.querySelector('.chk-text').childNodes.length) {
      next.querySelector('.chk-text').appendChild(document.createElement('br'));
    }
    item.after(next);
    placeCaretAtTextOffset(next.querySelector('.chk-text'), prefix.length);
    renumberAroundCaret();
    handleEditorInput();
  });

  // 点方框本身＝打勾/取消打勾，跟右键菜单是两件事：右键管"变成/变回勾选项"，
  // 左键点方框管"勾还是不勾"。
  editor.addEventListener('click', (e) => {
    const box = e.target.closest('.chk-box');
    if (!box) return;
    e.preventDefault();
    const item = box.closest('.chk-item');
    if (!item) return;
    item.classList.toggle('checked');
    handleEditorInput();
    // 先存盘再挂动画类，存下去的 HTML 里就不会带着 chk-pop。
    box.classList.remove('chk-pop');
    void box.offsetWidth; // 连点时强制重排，动画才能从头再播
    box.classList.add('chk-pop');
    box.addEventListener('animationend', () => box.classList.remove('chk-pop'), { once: true });
  });

  // Ctrl+1/2/3（或设置面板里改过的组合键）套三档标题。只在正文本身有焦点时
  // 生效——搜索框、标题输入框、录制组合键弹窗开着的时候都不该被这个劫持。
  // 再按一次同一档要回到正文：不能靠 queryCommandValue + formatBlock('P')，
  // Chrome 里前者经常读不到当前是 H1/H2/H3，后者把标题改成 P 也常常不生效。
  function headingOf(node) {
    let el = node && (node.nodeType === 1 ? node : node.parentElement);
    while (el && el !== editor) {
      if (el.tagName === 'H1' || el.tagName === 'H2' || el.tagName === 'H3') return el;
      el = el.parentElement;
    }
    return null;
  }

  function retag(el, tagName) {
    const next = document.createElement(tagName);
    while (el.firstChild) next.appendChild(el.firstChild);
    el.replaceWith(next);
    return next;
  }

  // 用标题块里的字符偏移记选区，换标签后按同样位置还原，避免选中被丢掉。
  function selectionOffsetsIn(root, range) {
    const pre = document.createRange();
    pre.selectNodeContents(root);
    pre.setEnd(range.startContainer, range.startOffset);
    const start = pre.toString().length;
    pre.selectNodeContents(root);
    pre.setEnd(range.endContainer, range.endOffset);
    return { start, end: pre.toString().length };
  }

  function restoreOffsetsIn(root, start, end) {
    const range = document.createRange();
    const put = (offset, which) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let acc = 0;
      let node;
      while ((node = walker.nextNode())) {
        const next = acc + node.data.length;
        if (offset <= next) {
          range[which](node, offset - acc);
          return true;
        }
        acc = next;
      }
      range[which](root, root.childNodes.length);
      return false;
    };
    put(start, 'setStart');
    put(end, 'setEnd');
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function applyHeading(action) {
    const tag = HEADING_TAGS[action];
    const sel = window.getSelection();
    if (!sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const heading = headingOf(range.startContainer);
    if (heading && heading.contains(range.endContainer)) {
      const offsets = selectionOffsetsIn(heading, range);
      const next = retag(heading, heading.tagName === tag ? 'div' : tag.toLowerCase());
      restoreOffsetsIn(next, offsets.start, offsets.end);
    } else {
      // 第一次套标题走 formatBlock，不要事后改选区，否则会把原来的选中覆盖掉。
      document.execCommand('formatBlock', false, tag);
    }
    handleEditorInput();
  }

  document.addEventListener('keydown', (e) => {
    if (recordingAction) return; // 设置面板正在录制新组合键，不能被同名的旧键抢先触发
    if (document.activeElement !== editor) return;
    const combo = keyComboFromEvent(e);
    const action = Object.keys(state.settings.headingKeys)
      .find((k) => state.settings.headingKeys[k] === combo);
    if (!action) return;
    e.preventDefault();
    applyHeading(action);
  });

  async function copyImage(img) {
    let src = img.src;
    // 粘贴进来的都是 data URL；万一有别的来源（旧数据里的路径之类），
    // 先画到 canvas 上转成 PNG data URL 再交给主进程。
    if (!src.startsWith('data:')) {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      src = c.toDataURL('image/png');
    }
    await window.notesAPI.copyImage(src);
  }

  // 双击图片在缩略图和「尽量放大」之间切换。放大后的上限是当前笔记框
  //（#editor 可视区域）的宽高，按比例完整放下整张图，再大的原图也不会
  // 撑出笔记框。窗口或分栏改尺寸时 ResizeObserver 会更新这个上限。
  function updateNoteImgFullMax() {
    const cs = getComputedStyle(editor);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    // 图片本身还有 margin: 8px 0，不扣掉的话放大后会比框高出一截。
    const h = Math.max(0, editor.clientHeight - padY - 16);
    editor.style.setProperty('--note-img-full-max-h', h + 'px');
  }
  new ResizeObserver(updateNoteImgFullMax).observe(editor);
  updateNoteImgFullMax();

  editor.addEventListener('dblclick', (e) => {
    if (e.target.tagName === 'IMG') {
      e.target.classList.toggle('full');
    }
  });

  // --- note lifecycle -----------------------------------------------------------

  function selectNote(id) {
    // A no-op re-render here would tear down and rebuild every row on every
    // click of an already-selected note — including the very node a
    // double-click's second click is about to land on, which silently
    // breaks the dblclick-to-jump-to-heading gesture. Skip when nothing changes.
    if (id === state.selectedId) {
      // 人在这篇的子页面里时，再点左边这一行＝一路退回顶层。
      if (state.viewId !== id) navigateTo(id, 'out');
      return;
    }
    state.selectedId = id;
    state.viewId = id;
    renderList(searchInput.value);
    renderEditor();
  }

  // folderId 由文件夹板上的 ＋ 传进来：新文本直接落在那个文件夹里，
  // 文件夹收着的话顺手展开，不然新建完在列表里看不见它。
  // collapseDelay：只有从外面（桌面小家 / 任务栏右键「新建笔记」）进来才传，多久之后收起侧栏，
  // 要等窗口弹出落定，见 shell.js 的 collapseSide。软件里自己点 ＋ 新建不传，侧栏不动。
  function createNote(folderId, collapseDelay = null) {
    const now = Date.now();
    const note = {
      id: crypto.randomUUID(),
      heading: '',
      content: '',
      createdAt: now,
      updatedAt: now,
    };
    const folder = typeof folderId === 'string' ? state.folders.find((f) => f.id === folderId) : null;
    if (folder) {
      note.folderId = folder.id;
      if (folder.collapsed) folder.collapsed = false;
      touchFolder(folder.id);
    }
    state.notes.unshift(note);
    state.selectedId = note.id;
    state.viewId = note.id;
    scheduleSave();
    renderList(searchInput.value);
    if (!folderId) {
      if (sidebarPage !== 'unfiled') setSidebarPage('unfiled', true);
    } else if (sidebarPage !== 'projects') {
      setSidebarPage('projects', true);
    }
    renderEditor();
    editorHeading.focus();
    if (collapseDelay != null && window.shellAPI) window.shellAPI.collapseSide(collapseDelay);
  }

  btnNew.addEventListener('click', () => createNote());
  btnNewFolder.addEventListener('click', () => openFolderDlg({ mode: 'create' }));

  // 鼠标在行里的位置（百分比）写到那一行上，光斑就停在指针处、跟着滑。
  // 委托在列表上而不是每行各挂一个：renderList 随时整份重建。
  sbStage.addEventListener('mousemove', (e) => {
    const tile = e.target.closest('.note-row, .folder-row');
    if (!tile) return;
    const r = tile.getBoundingClientRect();
    tile.style.setProperty('--mx', `${((e.clientX - r.left) / r.width * 100).toFixed(1)}%`);
    tile.style.setProperty('--my', `${((e.clientY - r.top) / r.height * 100).toFixed(1)}%`);
  });

  if (typeof ResizeObserver === 'function' && sbStage) {
    new ResizeObserver(() => syncSidebarHalf()).observe(sbStage);
  }
  // 只在左侧栏里横滑翻页：向左滑进项目页，向右滑回未分组。
  // 位移至少 64px，且水平距离至少是垂直的 2 倍，避免滚动或点按误翻。
  let sidebarSwipe = null;
  const swipeIgnore = (el) => !!(el && el.closest && el.closest('input, textarea, button, .sb-add, .ctx-menu, .pdlg, .setpop'));
  sidebar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || swipeIgnore(e.target)) return;
    if (sidebar.getBoundingClientRect().width < 40) return;
    if (sidebarFlipping) {
      clearTimeout(sidebarFlipTimer);
      sidebarFlipping = false;
    }
    sidebarSwipe = { id: e.pointerId, x: e.clientX, y: e.clientY, armed: false, startPage: sidebarPage };
  });
  sidebar.addEventListener('pointermove', (e) => {
    if (!sidebarSwipe || e.pointerId !== sidebarSwipe.id) return;
    const dx = e.clientX - sidebarSwipe.x;
    const dy = e.clientY - sidebarSwipe.y;
    if (!sidebarSwipe.armed) {
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
      if (Math.abs(dx) < Math.abs(dy) * 2) { sidebarSwipe = null; return; }
      sidebarSwipe.armed = true;
      try { sidebar.setPointerCapture(e.pointerId); } catch (_) {}
      sbStage.classList.remove('flat');
      sbCube.style.transition = 'none';
    }
    const width = Math.max(sbStage.clientWidth, 1);
    const base = sidebarSwipe.startPage === 'projects' ? -90 : 0;
    const rot = Math.max(-90, Math.min(0, base + (dx / width) * 90));
    sbCube.style.setProperty('--sb-rot', rot + 'deg');
  });
  function endSidebarSwipe(e, cancelled) {
    if (!sidebarSwipe || (e && e.pointerId !== sidebarSwipe.id)) return;
    const dx = e ? (e.clientX - sidebarSwipe.x) : 0;
    const dy = e ? (e.clientY - sidebarSwipe.y) : 0;
    const armed = sidebarSwipe.armed;
    const startPage = sidebarSwipe.startPage;
    sidebarSwipe = null;
    sbCube.style.transition = '';
    if (!armed || cancelled) {
      applySidebarPage(false);
      return;
    }
    const goProjects = startPage === 'unfiled' && dx <= -SWIPE_MIN_DX && Math.abs(dx) >= 2 * Math.abs(dy);
    const goUnfiled = startPage === 'projects' && dx >= SWIPE_MIN_DX && Math.abs(dx) >= 2 * Math.abs(dy);
    if (goProjects) setSidebarPage('projects', true);
    else if (goUnfiled) setSidebarPage('unfiled', true);
    else applySidebarPage(false);
  }
  sidebar.addEventListener('pointerup', (e) => endSidebarSwipe(e, false));
  sidebar.addEventListener('pointercancel', (e) => endSidebarSwipe(e, true));
  sidebar.addEventListener('dragstart', (e) => {
    if (sidebarSwipe && sidebarSwipe.armed) e.preventDefault();
    else sidebarSwipe = null;
  });
  searchInput.addEventListener('input', () => renderList(searchInput.value));

  document.addEventListener('click', () => { ctxMenu.style.display = 'none'; });

  // --- boot -----------------------------------------------------------------

  // 快捷键存的是界面偏好，不用跟着笔记数据抢那份 400ms 防抖，独立读一次
  // 就够；读不到（还没存过、或者读失败）就留着上面已经填好的默认值。
  // 返回的 settings 也给下面恢复「上次看到哪」用，所以留着这个 promise。
  const settingsLoaded = window.settingsAPI.load().then((s) => {
    if (s && s.headingKeys && typeof s.headingKeys === 'object') {
      state.settings.headingKeys = { ...DEFAULT_HEADING_KEYS, ...s.headingKeys };
    }
    defaultTextManagerOn = !!(s && s.defaultTextManager);
    setAssocSwitch(defaultTextManagerOn, false);
    return s || {};
  }).catch((err) => { console.error('读取快捷键设置失败', err); return {}; });

  Promise.all([window.notesAPI.load(), settingsLoaded]).then(async ([data, settings]) => {
    state.notes = (data && data.notes) || [];
    state.folders = (data && data.folders) || [];
    // 旧版本标题存在 note.title/titleManual 上，标题栏拆成第一行输入框
    // 之后这两个字段就没用了——手动改过的标题先原样搬进 heading，
    // 不然用户之前认真起的标题会在这次改版里凭空消失。
    let migrated = false;
    for (const n of state.notes) {
      if (n.titleManual || 'title' in n) {
        if (n.titleManual && n.title && !n.heading) n.heading = n.title;
        delete n.title;
        delete n.titleManual;
        migrated = true;
      }
    }
    if (migrated) scheduleSave();
    // 默认选中最近改过的**未收纳**条目：收纳区是准备丢掉的东西，
    // 一开程序就停在那上面不合理。
    const first = state.notes.filter((n) => !n.archived && !n.parentId).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (first) state.selectedId = first.id;
    // 上次关掉时停在哪篇、每篇滚到哪，原样接上；那篇已经不在了就退回上面的默认。
    if (settings.scrollPos && typeof settings.scrollPos === 'object') {
      for (const [id, top] of Object.entries(settings.scrollPos)) {
        if (typeof top === 'number') scrollPos.set(id, top);
      }
    }
    // 上次停在子页面里的话也直接回到那个子页面，左边高亮它所属的顶层文本。
    const last = settings.lastNoteId && (state.notes.find((n) => n.id === settings.lastNoteId) || null);
    if (last) state.selectedId = rootOf(last).id;
    state.viewId = last ? last.id : state.selectedId;
    UNFILED.collapsed = !!settings.unfiledCollapsed;
    dayCounter.openDays = Number(settings.openDays) || 0;
    dayCounter.lastOpenDay = settings.lastOpenDay || '';
    archiveNotice = Array.isArray(settings.archiveNotice) ? settings.archiveNotice : [];
    if (settings.sidebarPage === 'projects') sidebarPage = 'projects';
    const rememberedFiles = Array.isArray(settings.openFilePaths) ? settings.openFilePaths : [];
    if (rememberedFiles.length) await openExternalFiles(rememberedFiles, false);
    if (settings.lastNoteId && findNote(settings.lastNoteId)) {
      const n = findNote(settings.lastNoteId);
      state.selectedId = isFileNote(n) ? n.id : rootOf(n).id;
      state.viewId = n.id;
    }
    const pendingFiles = (window.appAPI && window.appAPI.takePendingOpenFiles)
      ? await window.appAPI.takePendingOpenFiles()
      : [];
    if (pendingFiles && pendingFiles.length) await openExternalFiles(pendingFiles, true);
    renderList('');
    applySidebarPage(false);
    renderEditor();
    // 开机日 +1、收走闲置文件夹；上次弹窗没确认就关了的，这里补弹。
    sweepIdleFolders();
    setInterval(sweepIdleFolders, 3600000);
    // 带 --new-note 启动的：数据载好、列表画完再新建，不然会被后面的载入覆盖
    // 刚启动：窗口这时多半还没显示出来，等它可见了再多停一会儿才收侧栏
    window.appAPI.takePendingNewNote().then((p) => {
      if (!p) return;
      createNote(undefined, 99999);
      const go = () => window.shellAPI && window.shellAPI.collapseSide(EXTERNAL_COLLAPSE_DELAY);
      if (document.visibilityState === 'visible') go();
      else document.addEventListener('visibilitychange', function once() {
        if (document.visibilityState !== 'visible') return;
        document.removeEventListener('visibilitychange', once);
        go();
      });
    });
  });
  // 已经开着时从任务栏 / 桌面小家再点"新建笔记"：窗口先跳到前面，落定了再收侧栏
  const EXTERNAL_COLLAPSE_DELAY = 500;
  window.appAPI.onNewNote(() => createNote(undefined, EXTERNAL_COLLAPSE_DELAY));
  if (window.appAPI && window.appAPI.onOpenFiles) {
    window.appAPI.onOpenFiles((paths) => { openExternalFiles(paths, true); });
  }

  if (fileText) {
    fileText.addEventListener('input', () => scheduleFileSave(getViewNote()));
    fileText.addEventListener('scroll', syncFileScroll);
    fileText.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      const start = fileText.selectionStart, end = fileText.selectionEnd;
      const v = fileText.value;
      fileText.value = v.slice(0, start) + '\t' + v.slice(end);
      fileText.selectionStart = fileText.selectionEnd = start + 1;
      scheduleFileSave(getViewNote());
    });
  }
  window.addEventListener('blur', () => {
    const n = getViewNote();
    if (isFileNote(n)) flushFileSave(n).catch((err) => console.error('失焦保存失败', err));
  });
  window.addEventListener('beforeunload', () => {
    const n = getViewNote();
    if (isFileNote(n)) flushFileSave(n);
  });

  // 从资源管理器拖文件到窗口：跟命令行打开同一条路径。
  document.addEventListener('dragover', (e) => {
    if (draggingNoteId) return;
    const items = e.dataTransfer && e.dataTransfer.items;
    if (items && [...items].some((it) => it.kind === 'file')) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (draggingNoteId) return;
    const files = e.dataTransfer && e.dataTransfer.files;
    if (!files || !files.length) return;
    const paths = [...files].map((f) => f.path).filter(Boolean);
    if (!paths.length) return;
    e.preventDefault();
    openExternalFiles(paths, true);
  });
})();
