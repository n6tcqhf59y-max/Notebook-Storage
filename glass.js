// ===========================================================================
// 玻璃：把主进程截来的桌面画成一块可折射的玻璃
// ===========================================================================
// 为什么非要自己截屏再画：transparent:true 的窗口，其背后的桌面根本不在
// Chromium 的合成树里，CSS 的 backdrop-filter 没有任何东西可以模糊——它在
// 这种窗口上是完全空转的。只有先把桌面画进页面，模糊才有对象。
//
// 分工（沿用 ClaudeZy 验证过的那套）：
//   - 这个 shader 负责「折射」：边缘弯曲、色散、镜面高光。整窗那层刻意不做
//     模糊（uBlur=0），保持像素级清晰，玻璃才有"厚"而不是"脏"的观感。
//   - 两个模块（列表 / 编辑区）走 uCards：在同一次采样里叠加二次弯曲和
//     磨砂，这样它们看起来是同一块玻璃上凸起的一层，而不是贴上去的贴纸。
(() => {
  const canvas = document.getElementById('glass');
  if (!canvas) return;

  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,  // 输出的是直通 alpha，不是预乘
    antialias: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    // 没有 WebGL 就退回纯 CSS：模块还是半透明色块，不好看但能用。
    document.body.classList.add('no-glass');
    return;
  }

  // --- 参数 ---------------------------------------------------------------
  // 单位是 CSS 像素，上传前统一乘 dpr 换成物理像素。
  // 整窗玻璃：照抄 ClaudeZy 的 S。**刻意 blur 0 / tint 0** —— 这层只负责
  // 折射（边缘弯曲、色散、镜面高光），背景本身保持像素级清晰。
  // 磨砂是模块自己的事，见文件末尾的 autoDarken 和 CSS 里的 backdrop-filter。
  const WIN = {
    radius: 14,
    thick: 40,
    refract: 85,
    ca: 0.35,
    blur: 0,
    tint: 0,
    inset: 0,
  };
  // shader 的"卡片玻璃"能力保留着（uCardCount 为 0 时不产生任何开销），
  // 但两个模块**不**走它：卡片那套会在模块四周做二次弯曲和边缘高光，
  // 看起来像一圈鼓起来的气泡边。ClaudeZy 的模块从来不是这么做的——
  // 它的面板就是普通的 CSS 磨砂玻璃，平整、只有一条 1px 内描边。
  // 参数留在这里，是为了以后真要给某个小控件做折射玻璃时有个起点。
  const CARD = { radius: 16, thick: 16, refract: 26, blur: 7, tint: 0.10 };
  const MAX_CARDS = 8;

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

  const FRAG = `
precision highp float;

uniform sampler2D uBg;
uniform vec2  uTexSize;     // 截图纹理的实际像素尺寸
uniform vec2  uWinPos;      // 窗口客户区左上角在该屏的物理像素偏移
uniform vec2  uRes;         // 画布物理像素尺寸
uniform float uHaveBg;      // 0 = 背景不可信（刚跨屏、还没截到新图）

uniform vec2  uCenter;
uniform vec2  uHalf;
uniform float uRadius;
uniform float uThick;
uniform float uRefract;
uniform float uCA;
uniform float uBlur;
uniform float uTint;

#define MAX_CARDS 8
uniform vec4  uCards[MAX_CARDS];   // xy = 中心, zw = 半宽半高（物理像素）
uniform int   uCardCount;
uniform float uCardRadius;
uniform float uCardThick;
uniform float uCardRefract;
uniform float uCardBlur;
uniform float uCardTint;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

// 把一个片元映射到它压着的那个屏幕像素。gl_FragCoord 原点在左下，
// 而截图和屏幕坐标原点都在左上，所以 y 要翻过来。
vec3 bg(vec2 frag) {
  vec2 sp = uWinPos + vec2(frag.x, uRes.y - frag.y);
  return texture2D(uBg, sp / uTexSize).rgb;
}

// 泊松盘取样的近似：采样点按黄金角螺旋散开，比同样代价的方形核少很多条纹。
// ClaudeZy 用 12 个点，因为它只糊小卡片、半径很小。这里的模块几乎占满整窗，
// 半径大了 12 个点就散成"重影"而不是"模糊"了，所以加到 28。
// 代价可以接受：背景是一张静态截图，只在窗口移动/缩放/换图时才重画一帧。
#define TAPS 28
vec3 bgBlur(vec2 frag, float r) {
  if (r < 0.5) return bg(frag);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < TAPS; i++) {
    float a = float(i) * 2.39996;
    float rr = r * sqrt((float(i) + 0.5) / float(TAPS));
    acc += bg(frag + vec2(cos(a), sin(a)) * rr);
  }
  return acc / float(TAPS);
}

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 p = frag - uCenter;
  float d = sdRoundBox(p, uHalf, uRadius);

  // 玻璃之外让窗口真透明，而不是画一份桌面的拷贝——拷贝永远慢一帧，
  // 叠在真桌面上会看出重影。
  if (d > 1.5) { gl_FragColor = vec4(0.0); return; }

  // 背景暂时不可信时（窗口刚跨到另一块屏，新截图还没到），
  // 退化成一层素净的深色玻璃，总比采样一张尺寸对不上的图强。
  if (uHaveBg < 0.5) {
    gl_FragColor = vec4(0.07, 0.08, 0.11, 0.72 * smoothstep(1.5, -1.5, d));
    return;
  }

  // SDF 的梯度就是边缘的法线方向，折射沿着它把背景往外推。
  float e = 1.0;
  vec2 g = normalize(vec2(
    sdRoundBox(p + vec2(e, 0.0), uHalf, uRadius) - sdRoundBox(p - vec2(e, 0.0), uHalf, uRadius),
    sdRoundBox(p + vec2(0.0, e), uHalf, uRadius) - sdRoundBox(p - vec2(0.0, e), uHalf, uRadius)
  ) + 1e-6);

  float t = clamp(-d / uThick, 0.0, 1.0);
  float bend = pow(1.0 - t, 3.0);
  vec2 off = g * bend * uRefract;

  float blur = uBlur * (0.35 + 0.65 * t);
  float tint = uTint;

  // 找出压在这个片元下面的模块卡片（按 SDF 取最近的一个），
  // 把它的玻璃"加"到窗口的玻璃上：多一次弯曲、多一层磨砂、多一层压暗。
  // 是在最终采样前把 off/blur/tint 累加，而不是采样两次再合成——
  // 这才让卡片看起来是同一块玻璃鼓起来的一块，而不是浮在上面的贴纸。
  float cardBend = 0.0;
  vec2 cardN = vec2(0.0);
  if (uCardCount > 0) {
    float dc = 1e9;
    vec2 cCenter = vec2(0.0), cHalf = vec2(0.0);
    for (int i = 0; i < MAX_CARDS; i++) {
      if (i < uCardCount) {
        float di = sdRoundBox(frag - uCards[i].xy, uCards[i].zw, uCardRadius);
        if (di < dc) { dc = di; cCenter = uCards[i].xy; cHalf = uCards[i].zw; }
      }
    }
    if (dc < 0.0) {
      vec2 cp = frag - cCenter;
      vec2 gc = normalize(vec2(
        sdRoundBox(cp + vec2(e, 0.0), cHalf, uCardRadius) - sdRoundBox(cp - vec2(e, 0.0), cHalf, uCardRadius),
        sdRoundBox(cp + vec2(0.0, e), cHalf, uCardRadius) - sdRoundBox(cp - vec2(0.0, e), cHalf, uCardRadius)
      ) + 1e-6);
      float ct = clamp(-dc / uCardThick, 0.0, 1.0);
      cardBend = pow(1.0 - ct, 3.0);
      cardN = gc;
      off  += gc * cardBend * uCardRefract;
      blur += uCardBlur * (0.45 + 0.55 * ct);
      tint += uCardTint;
    }
  }

  // 三个通道走略微不同的偏移量，这就是玻璃边缘那圈彩边（色散）。
  vec3 col;
  col.r = bgBlur(frag + off * (1.0 + uCA), blur).r;
  col.g = bgBlur(frag + off,               blur).g;
  col.b = bgBlur(frag + off * (1.0 - uCA), blur).b;

  col = mix(col, vec3(0.0), clamp(tint, 0.0, 1.0));

  // 边缘的镜面高光：法线从平面翘起，正对光源的那一圈就亮起来。
  vec3 L = normalize(vec3(-0.45, 0.75, 0.62));
  vec3 N = normalize(vec3(g * bend * 1.7, 1.0));
  col += pow(max(dot(N, L), 0.0), 22.0) * 0.5 * bend;
  col += bend * 0.09;

  // 卡片自己那圈高光。就是这条线让每个模块读起来像一块独立的玻璃。
  vec3 cN = normalize(vec3(cardN * cardBend * 1.7, 1.0));
  col += pow(max(dot(cN, L), 0.0), 22.0) * 0.42 * cardBend;
  col += cardBend * 0.07;

  gl_FragColor = vec4(col, smoothstep(1.5, -1.5, d));
}
`;

  // --- GL 对象 ------------------------------------------------------------
  // 全部集中在 buildGL 里，是为了能整体重建：切换显示器或 GPU 会触发
  // webglcontextlost，把 program/buffer/texture 一次性作废。能重建，
  // "换个屏幕玻璃就永远黑了"这种问题才不会发生。
  let prog = null, quad = null, tex = null;
  const uloc = {};

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(s));
    }
    return s;
  }

  function buildGL() {
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog));
    }
    gl.useProgram(prog);

    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    // CLAMP_TO_EDGE 是必须的：折射会把采样点推到纹理外，REPEAT 会让
    // 窗口贴着屏幕边缘时，另一侧的画面从边上渗进来。
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    uloc.cache = {};
    if (bgImage.complete && bgImage.naturalWidth) uploadTexture();
  }

  function U(name) {
    if (!(name in uloc.cache)) uloc.cache[name] = gl.getUniformLocation(prog, name);
    return uloc.cache[name];
  }

  // --- 状态 ---------------------------------------------------------------
  const bgImage = new Image();
  let haveBg = false;
  let snapDisplayId = null;
  let texSize = [1, 1];
  let geom = null;              // 主进程推来的最新几何信息
  let needsRedraw = true;
  // 拖动窗口时窗口位置在变，但背景是一张静态截图，逐帧重画纯属浪费。
  // 不过 uWinPos 变了玻璃里的画面确实要跟着挪，所以移动时仍然要重画——
  // 真正能省的是缩放中途，那时画布尺寸每帧都变，必须重画，反而省不掉。
  // 这里保留标志位，供以后确有卡顿时再收紧。

  function uploadTexture() {
    if (!gl || !tex || !bgImage.naturalWidth) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bgImage);
    haveBg = true;
    buildLumaMap();
    needsRedraw = true;
  }

  bgImage.onload = uploadTexture;

  // --- 模块自动压暗（autoDarken）-------------------------------------------
  // 模块的磨砂是 CSS 的 backdrop-filter 做的，它糊的是这张画布上已经画好的
  // 背景——所以它有 background-color 可以调。背景越亮就把这层底色调得越不
  // 透明，否则窗口挪到一张白色网页上，浅色的正文会直接消失。
  // 逐个模块单独量自己底下那块，而不是量整窗取一个值：侧栏压着深色、
  // 编辑区压着白色是常有的事，一个平均值会让两边都不对。
  const LUMA_W = 160, LUMA_H = 90;   // 采样画布，几百个像素读起来不心疼
  const L0 = 0.35;      // 低于这个亮度完全不动，暗背景本来就够读
  const SMOOTH = 0.15;  // EMA 系数。压低是为了滤掉输入法候选框这种一闪而过的东西
  const EPS = 0.012;    // 死区：抖动小于这个就不重绘，免得模块一直在自我重排
  const TXT_MAX = 0.6;  // 最亮时给文字加的描边阴影强度
  const TICK_MS = 200;

  let lumaCanvas = null, lumaCtx = null;
  const panes = [];   // { el, r, g, b, a, boost, sm, lastA }

  function registerPane(el, spec) {
    if (el) panes.push({ el, sm: undefined, lastA: undefined, ...spec });
  }

  function buildLumaMap() {
    if (!bgImage.naturalWidth) return;
    if (!lumaCanvas) {
      lumaCanvas = document.createElement('canvas');
      lumaCanvas.width = LUMA_W;
      lumaCanvas.height = LUMA_H;
      lumaCtx = lumaCanvas.getContext('2d', { willReadFrequently: true });
    }
    // 直接拉伸到固定尺寸，不保纵横比——后面的坐标换算走的是比例，不受影响。
    lumaCtx.drawImage(bgImage, 0, 0, LUMA_W, LUMA_H);
  }

  function avgLuma(d, x0, y0, x1, y1) {
    const ax = Math.max(0, Math.min(LUMA_W - 1, Math.floor(x0)));
    const ay = Math.max(0, Math.min(LUMA_H - 1, Math.floor(y0)));
    const bx = Math.max(ax + 1, Math.min(LUMA_W, Math.ceil(x1)));
    const by = Math.max(ay + 1, Math.min(LUMA_H, Math.ceil(y1)));
    let sum = 0, n = 0;
    for (let y = ay; y < by; y++) {
      let i = (y * LUMA_W + ax) * 4;
      for (let x = ax; x < bx; x++, i += 4) {
        // Rec.709 亮度：要的是"人眼觉得多亮"，不是三通道均值。
        sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        n++;
      }
    }
    return n ? (sum / n) / 255 : 0;
  }

  // 窗口按钮的墨色。它们坐在光秃秃的窗口边上，背后没有磨砂板托着，
  // 所以调底色（模块那招）帮不上忙——要动的是**描边颜色**。
  // 而且是硬翻转不是渐变：白经过灰过渡到黑，最不清楚的恰恰是中等亮度的
  // 背景，而那正是最需要帮忙的时候。带迟滞，免得背景卡在阈值上时闪烁。
  const CTL_ON = 0.62, CTL_OFF = 0.50;
  const CTL_INK = {
    light: { ink: 'rgba(255,255,255,0.92)', shadow: 'drop-shadow(0 1px 2px rgba(0,0,0,0.5)) drop-shadow(0 0 3px rgba(0,0,0,0.3))' },
    dark: { ink: 'rgba(16,18,24,0.90)', shadow: 'drop-shadow(0 1px 2px rgba(255,255,255,0.5)) drop-shadow(0 0 3px rgba(255,255,255,0.4))' },
  };
  // 右上角的窗口按钮和左上角新加的设置按钮是同一类东西（光秃秃坐在
  // 窗口边上，背后没有磨砂板），所以按同一套规则各自量各自的墨色——
  // 状态按 id 分开存，两块的亮暗互不干扰。
  const CTL_IDS = ['controls', 'menuBtn'];
  const ctlState = {};

  function updateControlInk(d, dpr) {
    for (const id of CTL_IDS) {
      const el = document.getElementById(id);
      if (!el) continue;
      const rc = el.getBoundingClientRect();
      if (rc.width < 2 || rc.height < 2) continue;
      const st = ctlState[id] || (ctlState[id] = { sm: undefined, dark: false });
      const L = avgLuma(d,
        (geom.winPos[0] + rc.left * dpr) / texSize[0] * LUMA_W,
        (geom.winPos[1] + rc.top * dpr) / texSize[1] * LUMA_H,
        (geom.winPos[0] + rc.right * dpr) / texSize[0] * LUMA_W,
        (geom.winPos[1] + rc.bottom * dpr) / texSize[1] * LUMA_H);
      st.sm = (st.sm === undefined) ? L : st.sm + (L - st.sm) * SMOOTH;
      const next = st.dark ? st.sm > CTL_OFF : st.sm > CTL_ON;
      if (next === st.dark) continue;
      st.dark = next;
      const c = next ? CTL_INK.dark : CTL_INK.light;
      el.classList.toggle('dark-ink', next);
      el.style.setProperty('--ink', c.ink);
      el.style.setProperty('--ink-shadow', c.shadow);
    }
  }

  function autoDarkenTick() {
    if (!lumaCtx || !geom || !haveBg || !texSize[0] || !texSize[1]) return;
    // 省流模式下手上这张图只会越来越旧，拿它调底色等于按一张过期的画面配色。
    if (geom.remote) return;
    let d;
    try {
      d = lumaCtx.getImageData(0, 0, LUMA_W, LUMA_H).data;
    } catch {
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const winX = geom.winPos[0], winY = geom.winPos[1];
    for (const m of panes) {
      if (!m.el.isConnected) { m.sm = m.lastA = undefined; continue; }
      const rc = m.el.getBoundingClientRect();
      if (rc.width < 2 || rc.height < 2) { m.sm = m.lastA = undefined; continue; }
      // 模块矩形（窗口内 CSS 像素）→ 屏幕物理像素 → 采样画布像素。
      // 用的是跟 shader 同一套 geom，所以量到的正好是它底下画出来的那块。
      const L = avgLuma(d,
        (winX + rc.left * dpr) / texSize[0] * LUMA_W,
        (winY + rc.top * dpr) / texSize[1] * LUMA_H,
        (winX + rc.right * dpr) / texSize[0] * LUMA_W,
        (winY + rc.bottom * dpr) / texSize[1] * LUMA_H);
      m.sm = (m.sm === undefined) ? L : m.sm + (L - m.sm) * SMOOTH;
      const t = Math.max(0, Math.min(1, (m.sm - L0) / (1 - L0)));
      const a = m.a + t * m.boost;
      if (m.lastA === undefined || Math.abs(a - m.lastA) > EPS) {
        m.lastA = a;
        m.el.style.backgroundColor = `rgba(${m.r},${m.g},${m.b},${a.toFixed(3)})`;
        m.el.style.textShadow = t > 0.01 ? `0 1px 3px rgba(0,0,0,${(t * TXT_MAX).toFixed(3)})` : '';
      }
    }
    updateControlInk(d, dpr);
  }
  setInterval(autoDarkenTick, TICK_MS);

  window.glassAPI.onSnapshot((snap) => {
    if (!snap || !snap.dataURL) return;
    snapDisplayId = snap.displayId;
    texSize = [snap.texW, snap.texH];
    bgImage.src = snap.dataURL;
  });

  // null = 主进程那边窗口正最小化/隐藏着，保留上一份几何，不要清空——清空会让
  // trustBg 变假、玻璃降级成纯色。
  window.glassAPI.onGeometry((g) => {
    if (!g) return;
    geom = g;
    needsRedraw = true;
  });
  // 页面重新可见 / 窗口拿到焦点时主动拉一次几何，不只等主进程推：
  // 从最小化、托盘还原回来的那一刻，玻璃必须立刻对上窗口的真实位置。
  const pullGeometry = () => {
    window.glassAPI.geometry().then((g) => { if (g) { geom = g; needsRedraw = true; } }).catch(() => {});
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullGeometry(); });
  window.addEventListener('focus', pullGeometry);

  // --- 模块矩形 -----------------------------------------------------------
  // 每次重画时现测，而不是缓存：侧栏宽度是可拖的，收起/展开还有动画，
  // 现测才能让玻璃跟着动，而不是动画结束才"啪"地跳到位。
  const cardEls = [];
  function registerCard(el) { if (el) cardEls.push(el); }

  function collectCards(dpr, canvasH) {
    const out = [];
    for (const el of cardEls) {
      if (!el.isConnected) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // DOM 原点在左上、gl_FragCoord 原点在左下，y 要翻。
      const cx = (r.left + r.width / 2) * dpr;
      const cy = canvasH - (r.top + r.height / 2) * dpr;
      out.push([cx, cy, (r.width / 2) * dpr, (r.height / 2) * dpr]);
      if (out.length >= MAX_CARDS) break;
    }
    return out;
  }

  // --- 绘制 ---------------------------------------------------------------
  function draw() {
    if (!prog) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog);

    // 背景可信的条件：截到过图，且这张图属于窗口当前所在的那块屏。
    // 跨屏后新图到达前的那几十毫秒，宁可画降级玻璃也不要用尺寸对不上的图。
    // 省流模式下主进程根本不截图，手上这张只会越来越旧，同样按不可信处理。
    const trustBg = haveBg && geom && !geom.remote
      && String(geom.displayId) === String(snapDisplayId);

    gl.uniform1f(U('uHaveBg'), trustBg ? 1 : 0);
    gl.uniform2f(U('uRes'), w, h);
    gl.uniform2f(U('uTexSize'), texSize[0] || 1, texSize[1] || 1);
    gl.uniform2f(U('uWinPos'), geom ? geom.winPos[0] : 0, geom ? geom.winPos[1] : 0);

    // 最大化时不留圆角也不内缩：系统此时也不给窗口画圆角，
    // 留着会在屏幕边缘露出一条桌面。
    const maximized = geom && geom.maximized;
    const inset = maximized ? 0 : WIN.inset * dpr;
    gl.uniform2f(U('uCenter'), w / 2, h / 2);
    gl.uniform2f(U('uHalf'), w / 2 - inset, h / 2 - inset);
    gl.uniform1f(U('uRadius'), maximized ? 0 : WIN.radius * dpr);
    gl.uniform1f(U('uThick'), WIN.thick * dpr);
    gl.uniform1f(U('uRefract'), WIN.refract * dpr);
    gl.uniform1f(U('uCA'), WIN.ca);
    gl.uniform1f(U('uBlur'), WIN.blur * dpr);
    gl.uniform1f(U('uTint'), WIN.tint);

    const cards = collectCards(dpr, h);
    gl.uniform1i(U('uCardCount'), cards.length);
    if (cards.length) {
      const flat = new Float32Array(MAX_CARDS * 4);
      cards.forEach((c, i) => flat.set(c, i * 4));
      gl.uniform4fv(U('uCards'), flat);
      gl.uniform1f(U('uCardRadius'), CARD.radius * dpr);
      gl.uniform1f(U('uCardThick'), CARD.thick * dpr);
      gl.uniform1f(U('uCardRefract'), CARD.refract * dpr);
      gl.uniform1f(U('uCardBlur'), CARD.blur * dpr);
      gl.uniform1f(U('uCardTint'), CARD.tint);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(U('uBg'), 0);

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function tick() {
    if (needsRedraw) { needsRedraw = false; draw(); }
    requestAnimationFrame(tick);
  }

  // --- 生命周期 -----------------------------------------------------------
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    prog = null;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try { buildGL(); needsRedraw = true; } catch (err) { console.error('[glass] rebuild failed', err); }
  });

  window.addEventListener('resize', () => { needsRedraw = true; });

  // 对外：布局变了（拖分隔条、收起侧栏、字体缩放）就叫一声，玻璃跟着重画。
  window.glass = {
    invalidate: () => { needsRedraw = true; },
    // 走 shader 折射玻璃（气泡边那种）。模块不用它，见文件上方 CARD 的注释。
    registerCard,
    // 走 CSS 磨砂玻璃 + 自动压暗。两个模块用的是这个。
    registerPane,
    // 把采样用的那几个量原样吐出来。玻璃糊成一片的时候，肉眼根本判断不了
    // "背景对没对上"——尤其在高 DPI 屏上模糊半径翻倍之后。能核的只有数值：
    // uWinPos + 画布尺寸 是否落在 texSize 之内、dpr 与所在屏是否一致。
    debug: () => ({
      dpr: window.devicePixelRatio,
      canvas: [canvas.width, canvas.height],
      canvasCss: [canvas.clientWidth, canvas.clientHeight],
      texSize: texSize.slice(),
      snapDisplayId: snapDisplayId,
      geom: geom,
      haveBg,
      paneAlpha: panes.map((p) => [p.el.id || p.el.className, p.lastA]),
      // 采样右下角会落在纹理的什么位置。>1 就是采到界外被 clamp 了。
      sampleMaxUV: geom && texSize[0] ? [
        (geom.winPos[0] + canvas.width) / texSize[0],
        (geom.winPos[1] + canvas.height) / texSize[1],
      ] : null,
    }),
  };

  try {
    buildGL();
  } catch (err) {
    console.error('[glass] init failed', err);
    document.body.classList.add('no-glass');
    return;
  }

  window.glassAPI.geometry().then((g) => { if (g) { geom = g; needsRedraw = true; } });
  tick();
})();
