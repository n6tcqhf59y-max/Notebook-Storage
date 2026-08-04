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

  function renderList(filter) {
    noteList.innerHTML = '';
    const q = (filter || '').trim().toLowerCase();
    let list = state.notes.slice().sort((a, b) => b.updatedAt - a.updatedAt);
    if (q) {
      list = list.filter((n) => {
        const plain = (n.title + ' ' + n.content.replace(/<[^>]+>/g, ' ')).toLowerCase();
        return plain.includes(q);
      });
    }
    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sb-empty';
      empty.textContent = state.notes.length === 0 ? '还没有文本' : '没有匹配的结果';
      noteList.appendChild(empty);
      return;
    }
    for (const note of list) {
      const row = document.createElement('div');
      row.className = 'note-row' + (note.id === state.selectedId ? ' on' : '');
      row.dataset.id = note.id;

      const titleEl = document.createElement('div');
      titleEl.className = 'note-title';
      titleEl.textContent = note.title;

      const timeEl = document.createElement('div');
      timeEl.className = 'note-time';
      timeEl.textContent = formatTime(note.updatedAt);

      row.appendChild(titleEl);
      row.appendChild(timeEl);

      row.addEventListener('click', () => selectNote(note.id));
      titleEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startRename(note, titleEl);
      });
      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showCtxMenu(e.clientX, e.clientY, note.id);
      });
      attachTooltip(titleEl, () => note.title);

      noteList.appendChild(row);
    }
  }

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
    const note = state.notes.find((n) => n.id === id);
    if (!note) return;
    const ok = confirm(`确定删除「${note.title}」吗？此操作不可撤销。`);
    if (!ok) return;
    state.notes = state.notes.filter((n) => n.id !== id);
    if (state.selectedId === id) {
      const rest = state.notes.slice().sort((a, b) => b.updatedAt - a.updatedAt);
      state.selectedId = rest[0] ? rest[0].id : null;
    }
    scheduleSave();
    renderList(searchInput.value);
    renderEditor();
  });

  // --- boot -----------------------------------------------------------------

  window.notesAPI.load().then((data) => {
    state.notes = (data && data.notes) || [];
    if (state.notes.length) {
      state.selectedId = state.notes.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
    }
    renderList('');
    renderEditor();
  });
})();
