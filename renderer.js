(() => {
  const btnNew = document.getElementById('btnNew');
  const searchInput = document.getElementById('searchInput');
  const noteList = document.getElementById('noteList');
  const editorEmpty = document.getElementById('editorEmpty');
  const editorWrap = document.getElementById('editorWrap');
  const editorMeta = document.getElementById('editorMeta');
  const editor = document.getElementById('editor');
  const hovertip = document.getElementById('hovertip');
  const tipHead = document.getElementById('tipHead');
  const ctxMenu = document.getElementById('ctxMenu');
  const ctxDelete = document.getElementById('ctxDelete');

  const state = { notes: [], selectedId: null };
  let saveTimer = null;

  const DAY_MS = 24 * 3600 * 1000;
  // 收纳区的保留期。计时从**收纳那一刻**（archivedAt）开始，而不是从最后一次
  // 编辑开始——否则一条三个月前写的笔记今天刚收进去，下一次扫描就没了。
  const ARCHIVE_KEEP_MS = 7 * DAY_MS;
  // 收纳区是否折叠。只存在于运行期、不落盘：每次打开都从收起状态开始，
  // 收纳区本来就不该抢主列表的注意力。
  let archiveCollapsed = true;

  // 还能待几天。用向上取整，这样刚收进去显示的是"还剩 7 天"而不是 6 天。
  function daysLeft(note) {
    if (typeof note.archivedAt !== 'number') return 7;
    return Math.max(0, Math.ceil((ARCHIVE_KEEP_MS - (Date.now() - note.archivedAt)) / DAY_MS));
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      window.notesAPI.save({ notes: state.notes }).catch((err) => {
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

  function plainTextFromHTML(html) {
    const tmp = document.createElement('div');
    tmp.style.position = 'fixed';
    tmp.style.visibility = 'hidden';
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

  function startRename(note, titleEl) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'note-title-input';
    input.value = note.title;
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    const commit = () => {
      const val = input.value.trim();
      if (val) {
        note.title = val;
        note.titleManual = true;
      } else {
        note.titleManual = false;
        note.title = deriveTitleFromText(plainTextFromHTML(note.content));
      }
      note.updatedAt = Date.now();
      scheduleSave();
      renderList(searchInput.value);
      renderEditorMeta();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      if (e.key === 'Escape') { input.value = note.title; input.blur(); }
    });
    input.addEventListener('blur', commit, { once: true });
  }

  function showCtxMenu(x, y, id) {
    ctxMenu.style.display = 'block';
    ctxMenu.style.left = `${x}px`;
    ctxMenu.style.top = `${y}px`;
    ctxMenu.dataset.id = id;
  }

  function buildRow(note, isArchived) {
    const row = document.createElement('div');
    row.className = 'note-row'
      + (note.id === state.selectedId ? ' on' : '')
      + (isArchived ? ' archived' : '');
    row.dataset.id = note.id;

    const main = document.createElement('div');
    main.className = 'note-main';

    const titleEl = document.createElement('div');
    titleEl.className = 'note-title';
    titleEl.textContent = note.title;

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

    row.appendChild(main);
    row.appendChild(btns);

    row.addEventListener('click', () => selectNote(note.id));
    // 按钮上的点击不能冒泡成"选中这一行"：删掉之后再去选它没有意义，
    // 收纳后行会换个位置，选中态跟着跳也很怪。
    btnX.addEventListener('click', (e) => { e.stopPropagation(); removeNote(note.id); });
    btnPin.addEventListener('click', (e) => { e.stopPropagation(); toggleArchive(note.id); });
    titleEl.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(note, titleEl);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showCtxMenu(e.clientX, e.clientY, note.id);
    });
    attachTooltip(titleEl, () => note.title);

    return row;
  }

  function renderList(filter) {
    noteList.innerHTML = '';
    const q = (filter || '').trim().toLowerCase();
    const match = (n) => {
      if (!q) return true;
      const plain = (n.title + ' ' + n.content.replace(/<[^>]+>/g, ' ')).toLowerCase();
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

    for (const note of active) noteList.appendChild(buildRow(note, false));

    if (archived.length) {
      // 搜索有命中就强制展开：搜了半天却因为收纳区收着而看不到结果，
      // 用户只会以为没搜到。
      const collapsed = archiveCollapsed && !q;
      const toggle = document.createElement('div');
      toggle.className = 'arch-toggle' + (collapsed ? ' collapsed' : '');
      toggle.innerHTML = '<span class="arch-caret">▾</span>';
      const label = document.createElement('span');
      label.textContent = `收纳（${archived.length}）`;
      toggle.appendChild(label);
      toggle.addEventListener('click', () => {
        archiveCollapsed = !archiveCollapsed;
        renderList(searchInput.value);
      });
      noteList.appendChild(toggle);

      if (!collapsed) {
        for (const note of archived) noteList.appendChild(buildRow(note, true));
      }
    }
  }

  // --- 收纳 / 删除 ------------------------------------------------------------

  function toggleArchive(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    if (note.archived) {
      delete note.archived;
      delete note.archivedAt;
    } else {
      note.archived = true;
      note.archivedAt = Date.now();
    }
    // 刻意不动 updatedAt：收纳是整理动作而不是编辑，改了会把这条顶到列表最前面。
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
  }

  function removeNote(id) {
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const ok = confirm(`确定删除「${note.title}」吗？此操作不可撤销。`);
    if (!ok) return;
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

  function renderEditor() {
    const note = getSelectedNote();
    if (!note) {
      editorEmpty.style.display = 'flex';
      editorWrap.style.display = 'none';
      return;
    }
    editorEmpty.style.display = 'none';
    editorWrap.style.display = 'flex';
    editor.innerHTML = note.content || '';
    renderEditorMeta();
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
    if (!note.titleManual) {
      note.title = deriveTitleFromText(editor.innerText);
    }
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
    // breaks the dblclick-to-rename gesture. Skip when nothing changes.
    if (id === state.selectedId) return;
    state.selectedId = id;
    renderList(searchInput.value);
    renderEditor();
  }

  function createNote() {
    const now = Date.now();
    const note = {
      id: crypto.randomUUID(),
      title: '新文本',
      titleManual: false,
      content: '',
      createdAt: now,
      updatedAt: now,
    };
    state.notes.unshift(note);
    state.selectedId = note.id;
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
    editor.focus();
  }

  btnNew.addEventListener('click', createNote);
  searchInput.addEventListener('input', () => renderList(searchInput.value));

  document.addEventListener('click', () => { ctxMenu.style.display = 'none'; });
  ctxDelete.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = ctxMenu.dataset.id;
    ctxMenu.style.display = 'none';
    removeNote(id);
  });

  // --- boot -----------------------------------------------------------------

  window.notesAPI.load().then((data) => {
    state.notes = (data && data.notes) || [];
    // 默认选中最近改过的**未收纳**条目：收纳区是准备丢掉的东西，
    // 一开程序就停在那上面不合理。
    const first = state.notes.filter((n) => !n.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (first) state.selectedId = first.id;
    renderList('');
    renderEditor();
    // 开机扫一次过期的收纳条目。放在首次渲染之后，这样即便清理动作
    // 触发了重绘，用户看到的也是已经清理干净的列表。
    sweepArchived();
  });
})();
