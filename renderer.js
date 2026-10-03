(() => {
  const btnNew = document.getElementById('btnNew');
  const searchInput = document.getElementById('searchInput');
  const noteList = document.getElementById('noteList');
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

  const state = {
    notes: [], folders: [], selectedId: null,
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

  const DAY_MS = 24 * 3600 * 1000;
  // 收纳区的保留期。计时从**收纳那一刻**（archivedAt）开始，而不是从最后一次
  // 编辑开始——否则一条三个月前写的笔记今天刚收进去，下一次扫描就没了。
  const ARCHIVE_KEEP_MS = 7 * DAY_MS;
  // 收纳区是否折叠。只存在于运行期、不落盘：每次打开都从收起状态开始，
  // 收纳区本来就不该抢主列表的注意力。
  let archiveCollapsed = true;
  // 点 toggle 展开的那一次要放"铺开"动画，其余触发 renderList 的场景
  // （搜索打字、autosave 定时重渲染）不用——一次性标记位，renderList
  // 读完就自己清掉。收起动画在点开始时就播完了，不需要类似标记。
  let dealArchive = false;
  // 收起动画播放期间锁住 toggle，防止连点导致两轮动画和两次 setTimeout
  // 打架。
  let archiveAnimating = false;

  // 还能待几天。用向上取整，这样刚收进去显示的是"还剩 7 天"而不是 6 天。
  function daysLeft(note) {
    if (typeof note.archivedAt !== 'number') return 7;
    return Math.max(0, Math.ceil((ARCHIVE_KEEP_MS - (Date.now() - note.archivedAt)) / DAY_MS));
  }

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
    return deriveTitleFromText(plainTextFromHTML(note.content));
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

  function getSelectedNote() {
    return state.notes.find((n) => n.id === state.selectedId) || null;
  }

  // --- sidebar list ---------------------------------------------------------

  function attachTooltip(el, getText) {
    el.addEventListener('mouseenter', () => {
      if (el.scrollWidth <= el.clientWidth) return;
      tipHead.textContent = getText();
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
      const note = state.notes.find((n) => n.id === id);
      if (!note) return;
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
      const { range, chkEls, strikeEl } = id;
      if (chkEls.length) addItem('取消勾选框', () => chkEls.forEach(unwrapChecklistItem));
      if (strikeEl) addItem('取消划横线', () => unwrapEl(strikeEl));
      if (range) {
        if (chkEls.length || strikeEl) addSep();
        addItem('加勾选框', () => addChecklist(range));
        addItem('划横线', () => wrapRangeWith(range, 'txt-strike'));
      }
    } else if (type === 'folder') {
      addItem('在此新建文本', () => createNote(id));
      addItem('重命名…', () => openFolderDlg({ mode: 'rename', folderId: id }));
      addSep();
      addItem('删除文件夹', () => deleteFolder(id), true);
    }

    ctxMenu.style.display = 'block';
    ctxMenu.style.left = `${x}px`;
    ctxMenu.style.top = `${y}px`;
  }

  function buildRow(note, isArchived) {
    const row = document.createElement('div');
    row.className = 'note-row'
      + (note.id === state.selectedId ? ' on' : '')
      + (isArchived ? ' archived' : '');
    row.dataset.id = note.id;
    row.draggable = true;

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

    // 到期是静默删除的，所以剩余天数必须一直摆在明面上，
    // 否则东西哪天没的用户完全无从察觉。
    if (isArchived) {
      const left = daysLeft(note);
      const leftEl = document.createElement('span');
      leftEl.className = 'note-left' + (left <= 1 ? ' soon' : '');
      leftEl.textContent = `· 还剩 ${left} 天`;
      timeEl.appendChild(leftEl);
    }

    main.appendChild(titleEl);
    main.appendChild(timeEl);

    const btns = document.createElement('div');
    btns.className = 'note-btns';
    const btnX = document.createElement('button');
    btnX.className = 'note-x';
    btnX.textContent = '✕';
    btnX.title = '删除';
    const btnPin = document.createElement('button');
    btnPin.className = 'note-pin';
    btnPin.textContent = '✓';
    btnPin.title = isArchived ? '移出收纳' : '收纳';
    btns.appendChild(btnX);
    btns.appendChild(btnPin);

    row.appendChild(dot);
    row.appendChild(main);
    row.appendChild(btns);

    row.addEventListener('click', () => selectNote(note.id));
    // 按钮上的点击不能冒泡成"选中这一行"：删掉之后再去选它没有意义，
    // 收纳后行会换个位置，选中态跟着跳也很怪。
    btnX.addEventListener('click', (e) => { e.stopPropagation(); removeNote(note.id); });
    btnPin.addEventListener('click', (e) => { e.stopPropagation(); toggleArchive(note.id); });
    // 标题现在活在编辑器面板的第一行输入框里，双击这里就是跳过去改，
    // 不再就地弹一个输入框出来。
    titleEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      selectNote(note.id);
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

  function renderList(filter) {
    noteList.innerHTML = '';
    const q = (filter || '').trim().toLowerCase();
    const match = (n) => {
      if (!q) return true;
      const plain = ((n.heading || '') + ' ' + n.content.replace(/<[^>]+>/g, ' ')).toLowerCase();
      return plain.includes(q);
    };

    const sorted = state.notes.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    const active = sorted.filter((n) => !n.archived && match(n));
    const archived = sorted.filter((n) => n.archived && match(n));

    if (active.length === 0 && archived.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sb-empty';
      empty.textContent = state.notes.length === 0 ? '还没有文本' : '没有匹配的结果';
      noteList.appendChild(empty);
      return;
    }

    // 收纳区块摆在列表最底下——排在"未分类"之后，翻到底才碰得到，
    // 不占常驻区上面的位置。
    const shouldDeal = dealArchive;
    dealArchive = false;
    function renderArchiveBlock() {
      if (!archived.length) return;
      // 搜索有命中就强制展开：搜了半天却因为收纳区收着而看不到结果，
      // 用户只会以为没搜到。
      const collapsed = archiveCollapsed && !q;
      const toggle = document.createElement('div');
      toggle.className = 'arch-toggle' + (collapsed ? '' : ' open');
      toggle.innerHTML = collapsed
        ? `<span class="arch-dots">•••</span><span class="arch-count">还有 ${archived.length} 个</span>`
        : `<span class="arch-dots">▴</span><span class="arch-count">收起</span>`;
      toggle.addEventListener('click', () => {
        if (archiveAnimating) return;
        if (archiveCollapsed) {
          archiveCollapsed = false;
          dealArchive = true;
          renderList(searchInput.value);
          return;
        }
        // 收起：先让已经铺在页面上的收纳行自己卷回去，动画播完了再收窄
        // 重渲染——不是瞬间把整块从 DOM 里拔掉。
        const rows = [...noteList.querySelectorAll('.note-row.archived')];
        if (!rows.length) {
          archiveCollapsed = true;
          renderList(searchInput.value);
          return;
        }
        archiveAnimating = true;
        collapseRows(rows, () => {
          archiveAnimating = false;
          archiveCollapsed = true;
          renderList(searchInput.value);
        });
      });
      noteList.appendChild(toggle);

      if (!collapsed) {
        const divide = document.createElement('div');
        divide.className = 'arch-divide';
        divide.textContent = '收纳区 · 到期自动清理';
        noteList.appendChild(divide);
        const rows = archived.map((note) => buildRow(note, true));
        noteList.appendChild(buildGroup(rows));
        if (shouldDeal) dealRows(rows);
      }
    }

    // 没建过文件夹的人完全看不出这里多了什么——照旧铺平列表。
    // 建了文件夹之后才分组：每个文件夹一块，剩下没归类的排在
    // "未分类" 分隔线下面。
    if (!state.folders.length) {
      noteList.appendChild(buildGroup(active.map((note) => buildRow(note, false))));
      renderArchiveBlock();
      return;
    }

    const byFolder = new Map(state.folders.map((f) => [f.id, []]));
    const unfiled = [];
    for (const note of active) {
      const bucket = note.folderId && byFolder.has(note.folderId) ? byFolder.get(note.folderId) : null;
      if (bucket) bucket.push(note);
      else unfiled.push(note);
    }

    const folders = state.folders.slice().sort((a, b) => a.createdAt - b.createdAt);
    for (const folder of folders) {
      noteList.appendChild(buildFolderGroup(folder, byFolder.get(folder.id) || [], q));
    }

    const unfiledDivide = document.createElement('div');
    unfiledDivide.className = 'unfiled-divide';
    unfiledDivide.textContent = '未分类';
    unfiledDivide.addEventListener('dragover', (e) => {
      if (!draggingNoteId) return;
      e.preventDefault();
      unfiledDivide.classList.add('drop-target');
    });
    unfiledDivide.addEventListener('dragleave', () => unfiledDivide.classList.remove('drop-target'));
    unfiledDivide.addEventListener('drop', (e) => {
      e.preventDefault();
      unfiledDivide.classList.remove('drop-target');
      if (draggingNoteId) moveNoteToFolder(draggingNoteId, null);
    });
    noteList.appendChild(unfiledDivide);
    noteList.appendChild(buildGroup(unfiled.map((note) => buildRow(note, false))));
    renderArchiveBlock();
  }

  // 一串文本行装进同一个容器，:first-child 才能把第一行顶上的细线去掉。
  function buildGroup(rows) {
    const group = document.createElement('div');
    group.className = 'note-group';
    rows.forEach((row) => group.appendChild(row));
    return group;
  }

  // 单个文件夹：上面一块玻璃板（箭头 · 名字 · 折叠时的数量小片 · hover 的 ＋），
  // 下面是这个文件夹里的文本行。结构照抄 Dock 的 .project > .proj-row + .convs。
  function buildFolderGroup(folder, notes, q) {
    // 搜索有命中时强制展开，跟收纳区一个道理：收着的文件夹会让用户
    // 以为搜索没搜到。
    const collapsed = !!folder.collapsed && !q;

    const wrap = document.createElement('div');
    wrap.className = 'folder-group'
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

    const countEl = document.createElement('span');
    countEl.className = 'folder-count';
    countEl.textContent = notes.length ? String(notes.length) : '';

    const plus = document.createElement('button');
    plus.className = 'folder-plus';
    plus.textContent = '＋';
    plus.title = '在这个文件夹里新建文本';

    row.appendChild(caret);
    row.appendChild(nameEl);
    row.appendChild(countEl);
    row.appendChild(plus);

    row.addEventListener('click', (e) => {
      if (e.target.closest('.folder-plus')) return;
      toggleFolder(folder.id);
    });
    plus.addEventListener('click', (e) => {
      e.stopPropagation();
      createNote(folder.id);
    });
    row.addEventListener('dblclick', (e) => {
      if (e.target.closest('.folder-plus')) return;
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
      if (draggingNoteId) moveNoteToFolder(draggingNoteId, folder.id);
    });
    attachTooltip(nameEl, () => folder.name || '未命名文件夹');

    wrap.appendChild(row);

    const group = buildGroup(collapsed ? [] : notes.map((note) => buildRow(note, false)));
    if (!collapsed && !notes.length) {
      const empty = document.createElement('div');
      empty.className = 'folder-empty';
      empty.textContent = '空文件夹 · 把文本拖到上面放进来';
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

    return wrap;
  }

  // 收起时照 Dock 的 foldProject：**最后一行先走**，整串从底下往上卷进
  // 文件夹板里，而不是从板子底下塌掉。箭头在点下去那一刻就转（.folding），
  // collapsed 等最后一行走完才翻。动画中途再点一次＝撤销这次收起。
  function toggleFolder(id) {
    const folder = state.folders.find((f) => f.id === id);
    if (!folder) return;
    const wrap = noteList.querySelector(`.folder-group[data-id="${id}"]`);

    if (folderAnimating.has(id)) {
      clearTimeout(folderAnimating.get(id));
      folderAnimating.delete(id);
      renderList(searchInput.value);
      return;
    }

    if (folder.collapsed) {
      folder.collapsed = false;
      dealFolders.add(id);
      scheduleSave();
      renderList(searchInput.value);
      return;
    }

    const rows = wrap ? [...wrap.querySelectorAll('.note-row')] : [];
    if (!rows.length) {
      folder.collapsed = true;
      scheduleSave();
      renderList(searchInput.value);
      return;
    }
    wrap.classList.add('folding');
    const t = collapseRows(rows.slice().reverse(), () => {
      folderAnimating.delete(id);
      folder.collapsed = true;
      scheduleSave();
      renderList(searchInput.value);
    });
    folderAnimating.set(id, t);
  }

  function createFolder(name) {
    const folder = { id: crypto.randomUUID(), name, createdAt: Date.now(), collapsed: false };
    state.folders.push(folder);
    justAddedFolder = folder.id;
    scheduleSave();
    renderList(searchInput.value);
    justAddedFolder = null;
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
  const stgMenu = document.getElementById('stgMenu');
  const stgBack = document.getElementById('stgBack');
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
  const SETTINGS_MENU = [
    { label: '快捷键设置', onOpen: openKbPage },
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
    if (stgPageKb.style.display !== 'none') showSettingsPage(stgPageMenu);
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

  function toggleArchive(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const archiving = !note.archived;

    const commit = () => {
      if (archiving) {
        note.archived = true;
        note.archivedAt = Date.now();
      } else {
        delete note.archived;
        delete note.archivedAt;
      }
      // 刻意不动 updatedAt：收纳是整理动作而不是编辑，改了会把这条顶到列表最前面。
      scheduleSave();
      renderList(searchInput.value);
      renderEditor();
    };

    // 只有"收进折叠着的收纳区"这一种情况才需要播放离场动画——那一行会
    // 从常驻区消失、缩进"还有 N 个"里；收纳区已展开、或者是移出收纳，
    // 行本来就还在看得见的地方，直接重渲染就行，不用假装它飞走了。
    const row = archiving && archiveCollapsed
      ? noteList.querySelector(`.note-row[data-id="${id}"]`)
      : null;
    if (row) collapseRows([row], commit);
    else commit();
  }

  async function removeNote(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const ok = await askConfirm({
      title: '删除文本',
      sub: `「${computeTitle(note)}」会被永久删除，此操作不可撤销。`,
    });
    // 弹窗开着的这段时间里，收纳区到期清理可能已经把它删掉了。
    if (!ok || !state.notes.some((n) => n.id === id)) return;
    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.selectedId === id) {
      const rest = state.notes.filter((n) => !n.archived).sort((a, b) => b.updatedAt - a.updatedAt);
      state.selectedId = rest[0] ? rest[0].id : null;
    }
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
  }

  // 清掉收纳超过 7 天的条目。开机跑一次 + 每小时跑一次，
  // 7 天的粒度不需要比这更密。
  function sweepArchived() {
    const now = Date.now();
    const before = state.notes.length;
    const survivors = state.notes.filter((n) => {
      if (!n.archived) return true;
      // 没有时间戳的（手工改过数据、或旧版本存下来的）当场补一个起点，
      // 而不是按"已经过期"直接删掉——那等于凭一个缺失字段销毁用户数据。
      if (typeof n.archivedAt !== 'number') { n.archivedAt = now; return true; }
      return now - n.archivedAt < ARCHIVE_KEEP_MS;
    });
    if (survivors.length === before) return false;
    state.notes = survivors;
    if (!state.notes.some((n) => n.id === state.selectedId)) {
      const rest = state.notes.filter((n) => !n.archived).sort((a, b) => b.updatedAt - a.updatedAt);
      state.selectedId = rest[0] ? rest[0].id : null;
    }
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
    return true;
  }
  setInterval(sweepArchived, 3600000);

  // --- editor -----------------------------------------------------------------

  function renderEditorMeta() {
    const note = getSelectedNote();
    if (!note) return;
    editorMeta.textContent = `创建于 ${formatTime(note.createdAt)} · 更新于 ${formatTime(note.updatedAt)}`;
  }

  // 每篇文本各自的阅读位置（编辑器 scrollTop）+ 最后看的是哪篇。
  // 存进 settings.json 而不是 notes.json：这是界面状态，滚一下就要写，
  // 不该每次都去碰带备份/原子写的用户数据文件。
  const scrollPos = new Map();
  let viewSaveTimer = null;

  function saveViewState() {
    if (viewSaveTimer) { clearTimeout(viewSaveTimer); viewSaveTimer = null; }
    // 顺手丢掉已删除文本的位置，不让 settings.json 越攒越大。
    const alive = new Set(state.notes.map((n) => n.id));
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
      scrollPos.set(renderedNoteId, editor.scrollTop);
    }
    const note = getSelectedNote();
    if (!note) {
      editorEmpty.style.display = 'flex';
      editorWrap.style.display = 'none';
      renderedNoteId = null;
      return;
    }
    editorEmpty.style.display = 'none';
    editorWrap.style.display = 'flex';
    editorHeading.value = note.heading || '';
    editor.innerHTML = note.content || '';
    if (renderedNoteId !== note.id) scheduleViewSave();
    renderedNoteId = note.id;
    renderEditorMeta();
    restoreEditorScroll(note.id);
  }

  function handleHeadingInput() {
    const note = getSelectedNote();
    if (!note) return;
    note.heading = editorHeading.value;
    note.updatedAt = Date.now();
    renderList(searchInput.value);
    renderEditorMeta();
    scheduleSave();
  }

  function handleEditorInput() {
    const note = getSelectedNote();
    if (!note) return;
    // Chromium's contenteditable often leaves a stray <br> behind after the
    // last character is deleted, which breaks the :empty placeholder and
    // stores a non-empty "blank" note. Normalize back to a true empty string.
    if (!editor.textContent.trim() && !editor.querySelector('img') && editor.innerHTML !== '') {
      editor.innerHTML = '';
    }
    note.content = editor.innerHTML;
    note.updatedAt = Date.now();
    renderList(searchInput.value);
    renderEditorMeta();
    scheduleSave();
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

  editor.addEventListener('input', handleEditorInput);

  editor.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    let imageItem = null;
    if (items) {
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) { imageItem = item; break; }
      }
    }
    e.preventDefault();
    if (imageItem) {
      const file = imageItem.getAsFile();
      const reader = new FileReader();
      reader.onload = () => {
        insertImageAtCaret(reader.result);
        handleEditorInput();
      };
      reader.readAsDataURL(file);
    } else {
      const text = e.clipboardData.getData('text/plain');
      document.execCommand('insertText', false, text);
      handleEditorInput();
    }
  });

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
    if (!chkEls.length && !strikeEl && !hasSelection) return;
    e.preventDefault();
    e.stopPropagation();
    showCtxMenu(e.clientX, e.clientY, 'text', { range, chkEls, strikeEl });
  });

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

  function buildChecklistFragment(lines) {
    const out = document.createDocumentFragment();
    for (const line of lines) {
      const item = document.createElement('div');
      item.className = 'chk-item';
      const box = document.createElement('span');
      box.className = 'chk-box';
      box.contentEditable = 'false';
      const text = document.createElement('span');
      text.className = 'chk-text';
      text.appendChild(line);
      item.appendChild(box);
      item.appendChild(text);
      out.appendChild(item);
    }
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
  function applyHeading(action) {
    const tag = HEADING_TAGS[action];
    const current = (document.queryCommandValue('formatBlock') || '').replace(/[<>]/g, '').toUpperCase();
    document.execCommand('formatBlock', false, current === tag ? 'P' : tag);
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
    if (id === state.selectedId) return;
    state.selectedId = id;
    renderList(searchInput.value);
    renderEditor();
  }

  // folderId 由文件夹板上的 ＋ 传进来：新文本直接落在那个文件夹里，
  // 文件夹收着的话顺手展开，不然新建完在列表里看不见它。
  function createNote(folderId) {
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
    }
    state.notes.unshift(note);
    state.selectedId = note.id;
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
    editorHeading.focus();
  }

  btnNew.addEventListener('click', () => createNote());
  btnNewFolder.addEventListener('click', () => openFolderDlg({ mode: 'create' }));

  // 鼠标在行里的位置（百分比）写到那一行上，光斑就停在指针处、跟着滑。
  // 委托在列表上而不是每行各挂一个：renderList 随时整份重建。
  noteList.addEventListener('mousemove', (e) => {
    const tile = e.target.closest('.note-row, .folder-row');
    if (!tile) return;
    const r = tile.getBoundingClientRect();
    tile.style.setProperty('--mx', `${((e.clientX - r.left) / r.width * 100).toFixed(1)}%`);
    tile.style.setProperty('--my', `${((e.clientY - r.top) / r.height * 100).toFixed(1)}%`);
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
    return s || {};
  }).catch((err) => { console.error('读取快捷键设置失败', err); return {}; });

  Promise.all([window.notesAPI.load(), settingsLoaded]).then(([data, settings]) => {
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
    const first = state.notes.filter((n) => !n.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (first) state.selectedId = first.id;
    // 上次关掉时停在哪篇、每篇滚到哪，原样接上；那篇已经不在了就退回上面的默认。
    if (settings.scrollPos && typeof settings.scrollPos === 'object') {
      for (const [id, top] of Object.entries(settings.scrollPos)) {
        if (typeof top === 'number') scrollPos.set(id, top);
      }
    }
    if (settings.lastNoteId && state.notes.some((n) => n.id === settings.lastNoteId)) {
      state.selectedId = settings.lastNoteId;
    }
    renderList('');
    renderEditor();
    // 开机扫一次过期的收纳条目。放在首次渲染之后，这样即便清理动作
    // 触发了重绘，用户看到的也是已经清理干净的列表。
    sweepArchived();
  });
})();
