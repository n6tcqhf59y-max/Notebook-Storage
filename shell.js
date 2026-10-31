// ===========================================================================
// 外壳：窗口按钮、分隔条、侧栏收起、字体缩放
// ===========================================================================
// 跟笔记内容无关的界面骨架都放这里，renderer.js 只管数据和列表/编辑器。
(() => {
  const root = document.documentElement;
  const sidebar = document.getElementById('sidebar');
  const editorPane = document.getElementById('editorPane');
  const splitter = document.getElementById('splitter');

  // 布局偏好只影响这台机器上的观感，没必要走主进程的 settings.json，
  // localStorage 在 Electron 里同样是持久化的。
  const LS = {
    get(key, fallback) {
      const v = localStorage.getItem(key);
      if (v === null) return fallback;
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : fallback;
    },
    set(key, v) { try { localStorage.setItem(key, String(v)); } catch {} },
  };

  const SIDE_MIN = 180;
  const SIDE_MAX = 520;
  const SIDE_DEFAULT = 260;
  const FONT_MIN = 0.8;
  const FONT_MAX = 1.6;

  // 玻璃是照着 DOM 的实际矩形画的，所以任何改变模块尺寸的操作都要叫一声。
  const invalidateGlass = () => window.glass && window.glass.invalidate();

  // --- 模块注册到 autoDarken ------------------------------------------------
  // 数值照抄 ClaudeZy 的 MODULES 表：alpha 基准值 + 满亮度时额外加的量。
  // 注册的是 CSS 磨砂面板，不是 shader 的折射卡片——后者会给模块镶一圈
  // 鼓起来的气泡边，不是这个东西该有的样子。
  if (window.glass) {
    window.glass.registerPane(sidebar,    { r: 12, g: 14, b: 20, a: 0.30, boost: 0.42 });
    window.glass.registerPane(editorPane, { r: 10, g: 12, b: 18, a: 0.22, boost: 0.44 });
    // 悬浮气泡和右键菜单本来就比模块厚，基准 alpha 高、加的量就少。
    window.glass.registerPane(document.getElementById('hovertip'), { r: 20, g: 24, b: 34, a: 0.55, boost: 0.30 });
    window.glass.registerPane(document.getElementById('ctxMenu'),  { r: 24, g: 26, b: 32, a: 0.72, boost: 0.20 });
    // 设置面板：数值照抄 Claude Code 的 MODULES 表里 #settingsPop 那一行。
    window.glass.registerPane(document.getElementById('settingsPop'), { r: 18, g: 22, b: 32, a: 0.60, boost: 0.30 });
    // 左上角 ☰ 胶囊走 shader 折射玻璃（跟 Claude Code 的顶栏 chip 同一套），
    // 不是 CSS 磨砂——它本身没有 background，没注册就是一行裸字浮在桌面上。
    window.glass.registerCard(document.getElementById('btnSettings'));
  }

  // 模块尺寸变了（拖分隔条、窗口缩放、字体缩放引起的重排）就重画玻璃。
  // 用 ResizeObserver 而不是在每个操作里手动调用，是因为动画和内容撑开
  // 这类变化没有对应的事件可挂。
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(invalidateGlass);
    ro.observe(sidebar);
    ro.observe(editorPane);
  }

  // 标题栏的拖动、双击最大化、拖到边缘吸附，全部由 CSS 的
  // `-webkit-app-region: drag` 交给系统处理，这里一行都不用写。
  // 特别注意**不要**再挂一个 dblclick → toggleMaximize：系统已经处理了
  // 双击，再来一次等于连切两下，效果是什么都没发生。

  // --- 窗口按钮 -----------------------------------------------------------
  document.getElementById('btnMin').addEventListener('click', () => window.winAPI.minimize());
  document.getElementById('btnMax').addEventListener('click', () => window.winAPI.toggleMaximize());
  document.getElementById('btnClose').addEventListener('click', () => window.winAPI.close());

  // 最大化状态由主进程推的 geometry 带过来。不在这里自己判断窗口大小——
  // 贴边分屏后的窗口也很大，但它不是最大化，图标不该变成"还原"。
  window.glassAPI.onGeometry((g) => {
    document.body.classList.toggle('win-max', !!(g && g.maximized));
  });
  window.glassAPI.geometry().then((g) => {
    document.body.classList.toggle('win-max', !!(g && g.maximized));
  });

  // --- 侧栏宽度 / 收起 -----------------------------------------------------
  let sideW = Math.min(SIDE_MAX, Math.max(SIDE_MIN, LS.get('sideW', SIDE_DEFAULT)));
  let collapsed = LS.get('sideCollapsed', 0) === 1;

  // 折叠时宽度变量直接置 0（而不是给 .sidebar 加 display:none），
  // 这样 CSS 里的 width 过渡才有真实的起止值可以插值。
  function applySide() {
    root.style.setProperty('--sideW', collapsed ? '0px' : `${sideW}px`);
    document.body.classList.toggle('side-collapsed', collapsed);
    invalidateGlass();
  }
  applySide();

  // 单击拽动条折叠/展开的缓动时长，要跟 index.html 里 .sidebar 的
  // width 过渡时长对上，动效和文字淡入才能同时落地。
  const SPLIT_FOLD_MS = 300;

  let drag = null;
  splitter.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = { x: e.clientX, startW: collapsed ? 0 : sideW, moved: false };
    splitter.classList.add('dragging');
    // splitting 负责让两侧文字瞬间隐去；dragging 额外摘掉宽度过渡，
    // 拖动时宽度才能跟手，不会追着缓动曲线慢半拍。
    document.body.classList.add('splitting', 'dragging');
  });

  window.addEventListener('mousemove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    // 3px 的死区：把"手抖了一下的单击"和"真的在拖"分开，
    // 否则单击收起这个手势几乎按不出来。
    if (!drag.moved && Math.abs(dx) < 3) return;
    drag.moved = true;
    const w = drag.startW + dx;
    if (w < SIDE_MIN * 0.6) {
      // 拖到明显小于最小宽度就当作要收起，松手时定格。
      collapsed = true;
    } else {
      collapsed = false;
      sideW = Math.min(SIDE_MAX, Math.max(SIDE_MIN, w));
    }
    applySide();
  });

  window.addEventListener('mouseup', () => {
    if (!drag) return;
    splitter.classList.remove('dragging');
    document.body.classList.remove('dragging');
    if (!drag.moved) {
      // 单击：先摘掉 dragging 让宽度过渡重新生效，splitting 留到过渡
      // 跑完再撤——文字要等宽度落定了才淡回来，不能跟着一起抖。
      collapsed = !collapsed;
      applySide();
      setTimeout(() => document.body.classList.remove('splitting'), SPLIT_FOLD_MS);
    } else {
      // 真拖动：位置已经跟手落定，不用再等过渡，直接放文字回来。
      document.body.classList.remove('splitting');
    }
    LS.set('sideW', sideW);
    LS.set('sideCollapsed', collapsed ? 1 : 0);
    drag = null;
  });

  // 新建文本时自动收起侧栏（renderer.js 的 createNote 调），收起状态照样记下来；要再看列表就单击拽动条展开。
  // 比单击拽动条收起慢一些（body.side-slow 把宽度过渡拉长），delay 毫秒后才开始：
  // 从外面「新建笔记」进来时窗口还在弹出，两个动作叠在一起看着一闪一顿，要等窗口落定了再收。
  const SIDE_SLOW_MS = 650;
  let collapseTimer = null;
  window.shellAPI = {
    collapseSide(delay = 0) {
      clearTimeout(collapseTimer);
      collapseTimer = setTimeout(() => {
        if (collapsed) return;
        collapsed = true;
        document.body.classList.add('splitting', 'side-slow');
        applySide();
        setTimeout(() => document.body.classList.remove('splitting', 'side-slow'), SIDE_SLOW_MS);
        LS.set('sideCollapsed', 1);
      }, delay);
    },
  };

  // --- 字体缩放 -----------------------------------------------------------
  let fontScale = Math.min(FONT_MAX, Math.max(FONT_MIN, LS.get('fontScale', 1)));
  function applyFont() {
    root.style.setProperty('--fontScale', String(fontScale));
    invalidateGlass();
  }
  applyFont();

  window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    // 不拦下来的话 Chromium 会同时执行它自带的页面缩放，两套缩放叠在一起，
    // 而且它那套会把窗口的物理像素比也改掉，玻璃的采样就跟着歪。
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.05 : -0.05;
    const next = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round((fontScale + step) * 100) / 100));
    if (next === fontScale) return;
    fontScale = next;
    applyFont();
    LS.set('fontScale', fontScale);
  }, { passive: false });

  // Ctrl+0 恢复默认字号——滚轮调过头以后，用户需要一个确定的回归点。
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === '0')) {
      e.preventDefault();
      fontScale = 1;
      applyFont();
      LS.set('fontScale', 1);
    }
  });
})();
