/* 右下角鸟瞰窗：整个画布的缩小版 + 当前视窗框。
 * 拖那个框，主画布跟着走；点框外的任意处，把那处拉到屏幕正中。
 * 点过一下之后框进入「选中」态，此时方向键能一格一格挪视野（Shift 大步）。
 * 画在一张 <canvas> 上而不是把块镜像成 DOM 节点：块数上百时每次改动重建节点会卡，
 * 而这里要的只是几百个矩形，一次绘制就够跟住相机。 */

const STORAGE_KEY = "workbench.canvas.minimap";
const EDGE_PAD = 6; /* 小窗里四周留的空白（CSS px） */
const FIT_PAD = 0.08; /* 取景范围按内容外扩的比例 */
const VIEWPORT_FIT = 1.6; /* 取景至少是视野这么大：框最多占小窗约三分之二，才看得出在挪 */
const MIN_FIT = 1200; /* 没有画布时的兜底取景边长（世界像素），别让缩小版糊成一个点 */
const MIN_DOT = 1.5; /* 块再小也至少画这么大，否则内容铺得远时看不见 */
const MINI_DETAIL_LIMIT = 1200; /* 超过这个块数就按屏幕栅格聚合成色块，不再逐块 roundRect */
const NUDGE = 0.05; /* 方向键一格挪视野的 5% */
const NUDGE_FAST = 0.25; /* 按住 Shift 一格挪 25% */
const PAGE_FIT_MARGIN = 100; /* 固定宽度画布：鸟瞰横向视野比页面宽出的总量，左右各留一半 */

/* 按类型分色，只求一眼分辨「找那张图还是找那段字」，不追求还原卡片外观。
   线、箭头、连线不在表里 —— 鸟瞰窗里不画它们。 */
const TYPE_COLORS = {
  image: "#6ea8fe",
  audio: "#8fd6a0",
  playlist: "#a8c8e8",
  video: "#c99af0",
  file: "#b9b3a4",
  ebook: "#e0b878",
  note: "#7fd4d0",
  text: "#a8b0bd",
  rect: "#9a9aa6",
  ellipse: "#9a9aa6",
  picture: "#f0a08c",
  gen: "#d8a8cf",
  product: "#c9a87c",
  quote: "#a8bf9a",
  plan: "#b7c4b2",
  page: "#e6ddc8",
};

/* 块多到几千时，逐个 roundRect 会把切画布的第一帧拖住。
   按屏幕栅格把相邻块并成一个色点；平移时换算参数不变，直接复用上一帧的聚合结果。
   选中块不聚合，最后单独描边，保证还能定位。 */
const MINI_AGG_CELL = 3; /* 屏幕像素；换算成世界单位后缓存，格子越小越贴近原排版 */
let aggCache = { at: 0, items: null, s: 0, dots: [] };

/* 聚合点存世界坐标，平移时只换 s/ox/oy 的换算，不再重扫所有块。
   每 600ms 允许重算一次，避免拖动块之后鸟瞰图长时间停在旧位置。 */
function getMinimapAggregates(items, s) {
  const now = performance.now();
  if (aggCache.items === items && aggCache.s === s && now - aggCache.at < 600) {
    return aggCache.dots;
  }
  const cell = MINI_AGG_CELL / s;
  const rows = new Map();
  for (const item of items) {
    const color = TYPE_COLORS[item.type];
    if (!color || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
    const w = Number(item.w) || 0;
    const h = Number(item.h) || 24;
    const cx = item.x + w / 2;
    const cy = item.y + h / 2;
    const gx = Math.floor(cx / cell);
    const gy = Math.floor(cy / cell);
    let col = rows.get(gx);
    if (!col) {
      col = new Map();
      rows.set(gx, col);
    }
    let bin = col.get(gy);
    if (!bin) {
      bin = {
        minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity,
        n: 0, colors: new Map(),
      };
      col.set(gy, bin);
    }
    /* 用这一格里的真实覆盖范围，不再用固定大小的点。
       越出格子的部分裁掉，大容器不会拖出一条横贯鸟瞰图的巨框。 */
    const x0 = Math.max(item.x, gx * cell);
    const x1 = Math.min(item.x + w, (gx + 1) * cell);
    const y0 = Math.max(item.y, gy * cell);
    const y1 = Math.min(item.y + h, (gy + 1) * cell);
    bin.minX = Math.min(bin.minX, x0);
    bin.maxX = Math.max(bin.maxX, x1);
    bin.minY = Math.min(bin.minY, y0);
    bin.maxY = Math.max(bin.maxY, y1);
    bin.n += 1;
    /* 格子里按数量取主色：混着几种块时不再被第一个块的颜色带偏 */
    bin.colors.set(color, (bin.colors.get(color) || 0) + 1);
  }

  const dots = [];
  for (const col of rows.values()) {
    for (const bin of col.values()) {
      let color = "";
      let best = 0;
      for (const [c, n] of bin.colors) {
        if (n > best) { best = n; color = c; }
      }
      dots.push({
        x0: bin.minX, x1: bin.maxX,
        y0: bin.minY, y1: bin.maxY,
        n: bin.n, color,
      });
    }
  }
  aggCache = { at: now, items, s, dots };
  return dots;
}

let hooks = null;
let ui = null;
let ctx = null;
let view = null; /* 上一次绘制的换算参数，命中测试要用 */
let minimized = false;
let queued = false;
let drag = null;
let focused = false; /* 点过一次视窗框之后，方向键归它 */

export function initMinimap(options) {
  hooks = options;
  ui = {
    root: document.getElementById("canvas-minimap"),
    canvas: document.getElementById("canvas-minimap-canvas"),
    min: document.getElementById("canvas-minimap-min"),
    key: document.getElementById("canvas-minimap-key"),
  };
  ctx = ui.canvas.getContext("2d");
  ui.min.addEventListener("click", () => setMinimized(true));
  ui.key.addEventListener("click", () => setMinimized(false));
  ui.canvas.addEventListener("pointerdown", onPointerDown);
  ui.canvas.addEventListener("pointermove", onPointerMove);
  ui.canvas.addEventListener("pointerup", onPointerUp);
  ui.canvas.addEventListener("pointercancel", onPointerUp);
  /* 右键别漏给画布：在那上面弹块菜单没有意义 */
  ui.canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  new ResizeObserver(() => redraw()).observe(ui.canvas);
  document.addEventListener("keydown", onKeyDown);
  setMinimized(localStorage.getItem(STORAGE_KEY) === "min");
}

/* 取消「方向键归鸟瞰窗」；返回 true 表示刚才确实是选中态、这个按键事件已被用掉 */
export function blurMinimapFocus() {
  if (!focused) return false;
  focused = false;
  redraw();
  return true;
}

/* 方向键此刻归谁：鸟瞰窗拿着的时候，画布就别用方向键挪块 */
export function isMinimapFocused() {
  return focused;
}

export function refreshMinimap() {
  if (!ui || queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    if (!minimized) redraw();
  });
}

function setMinimized(on) {
  if (!ui) return;
  minimized = on;
  /* 面板都看不见了还吃方向键，会让人以为画布自己乱走 */
  if (on) focused = false;
  ui.root.hidden = on;
  ui.key.hidden = !on;
  localStorage.setItem(STORAGE_KEY, on ? "min" : "open");
  if (!on) redraw();
}

function mapToWorld(mx, my) {
  return { x: (mx - view.ox) / view.s, y: (my - view.oy) / view.s };
}

/* 把某个世界点摆到屏幕正中 */
function centerOn(wx, wy) {
  const camera = hooks.getCamera();
  const size = hooks.getStageSize();
  hooks.setCamera(size.w / 2 - wx * camera.scale, size.h / 2 - wy * camera.scale);
}

function panBy(dx, dy) {
  const camera = hooks.getCamera();
  hooks.setCamera(camera.x - dx * camera.scale, camera.y - dy * camera.scale);
}

function localPoint(e) {
  const rect = ui.canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

/* 手按在框上才算「拖框」；框跑到小窗外面时按贴边的那截也算 */
function onBox(p) {
  const b = view.box;
  return p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
}

function onPointerDown(e) {
  if (e.button !== 0 || !view) return;
  e.preventDefault();
  e.stopPropagation();
  const p = localPoint(e);
  focused = true;
  if (onBox(p)) {
    /* 拖框走增量，并把当时的比例 s 一起记下来：
       相机越界后取景会跟着变，不锁住 s 的话同一个鼠标位移换算出的世界距离越来越大 */
    drag = { x: p.x, y: p.y, s: view.s };
  } else {
    drag = { jump: true };
    const hit = mapToWorld(p.x, p.y);
    centerOn(hit.x, hit.y);
  }
  ui.canvas.classList.add("is-grabbing");
  ui.canvas.setPointerCapture(e.pointerId);
}

function onPointerMove(e) {
  const p = localPoint(e);
  if (!drag) {
    if (view) ui.canvas.style.cursor = onBox(p) ? "grab" : "pointer";
    return;
  }
  if (drag.jump) {
    const hit = mapToWorld(p.x, p.y);
    centerOn(hit.x, hit.y);
    return;
  }
  panBy((p.x - drag.x) / (drag.s || view.s), (p.y - drag.y) / (drag.s || view.s));
  drag.x = p.x;
  drag.y = p.y;
}

function onPointerUp(e) {
  if (!drag) return;
  drag = null;
  ui.canvas.classList.remove("is-grabbing");
  ui.canvas.releasePointerCapture?.(e.pointerId);
  hooks.commitCamera();
  /* 拖框期间没人重画（相机变化只改主画布的 transform），松手补一次，
     顺手把选中态画出来 */
  redraw();
}

/* 选中之后方向键挪视野：一格是视野的 5%，按住 Shift 是 25% */
function onKeyDown(e) {
  if (!focused || minimized || !view) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  const dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
  if (!dx && !dy) return;
  const camera = hooks.getCamera();
  const size = hooks.getStageSize();
  if (!camera || !size.w || !size.h) return;
  const focusedEl = document.activeElement;
  if (
    focusedEl &&
    (focusedEl.tagName === "INPUT" ||
      focusedEl.tagName === "TEXTAREA" ||
      focusedEl.isContentEditable)
  ) {
    return;
  }
  e.preventDefault();
  const ratio = e.shiftKey ? NUDGE_FAST : NUDGE;
  /* panBy 收的是世界像素，视野本身在世界里就是 stage 尺寸 / scale */
  panBy(dx * ratio * (size.w / camera.scale), dy * ratio * (size.h / camera.scale));
  hooks.commitCamera();
  redraw();
}

function contentBounds(items) {
  let box = null;
  for (const item of items) {
    if (!TYPE_COLORS[item.type]) continue;
    const x = Number(item.x);
    const y = Number(item.y);
    const w = Number(item.w) || 0;
    const h = Number(item.h) || 0;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (!box) box = { x1: x, y1: y, x2: x + w, y2: y + h };
    else {
      box.x1 = Math.min(box.x1, x);
      box.y1 = Math.min(box.y1, y);
      box.x2 = Math.max(box.x2, x + w);
      box.y2 = Math.max(box.y2, y + h);
    }
  }
  return box ? { x1: box.x1, y1: box.y1, x2: box.x2, y2: box.y2 } : null;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/* 选中态要把框线往前景色压暗一档。主题变量可能写成 hsl() 或 color-mix()，
   画布不见得认得，所以借一个隐藏节点让浏览器自己解析成 rgb。 */
let probe = null;

function toRgb(color) {
  if (!color) return null;
  if (!probe) {
    probe = document.createElement("span");
    probe.style.display = "none";
    document.body.appendChild(probe);
  }
  probe.style.color = "";
  probe.style.color = color;
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(getComputedStyle(probe).color);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function shade(color, amount) {
  const base = toRgb(color);
  const dark = toRgb(getComputedStyle(document.documentElement).getPropertyValue("--fg").trim());
  if (!base || !dark) return color;
  const mixed = base.map((v, i) => Math.round(v + (dark[i] - v) * amount));
  return `rgb(${mixed.join(",")})`;
}

function redraw() {
  if (!ui || !ctx) return;
  const rect = ui.canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(rect.width));
  const h = Math.max(1, Math.round(rect.height));
  const dpr = window.devicePixelRatio || 1;
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (ui.canvas.width !== bw || ui.canvas.height !== bh) {
    ui.canvas.width = bw;
    ui.canvas.height = bh;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  /* 没有画布可看时（删到最后一个、停在空白页），上面那次擦除就是全部工作：
     早退要退在擦除之后，否则上一个画布的块和框会一直留在玻璃上。
     view 一并清空，面板从此不再吃鼠标。 */
  if (!hooks.getCamera()) {
    view = null;
    return;
  }

  const camera = hooks.getCamera();
  const size = hooks.getStageSize();
  const items = hooks.getItems();
  const selectedIds = hooks.getSelectedIds();
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  const viewport = {
    x: -camera.x / camera.scale,
    y: -camera.y / camera.scale,
    w: size.w / camera.scale,
    h: size.h / camera.scale,
  };

  /* 取景只跟内容走：把视窗也算进来会自我放大 —— 往外拖一点 → 取景变大 → 缩小比变小
     → 同一格鼠标对应的世界距离更远 → 拖得更远，实测 60px 鼠标能甩出 5000px 相机。
     代价是跑到内容外面时框会顶出小窗，所以下面把它贴到边上画，至少看得出「偏哪一边」。
     地板按视窗的「大小」放（不看相机在哪儿），所以拖框喂不出正反馈：
     内容只有两块时，光靠 MIN_FIT 兜底会窄于视野，框一画就铺满小窗、贴边钉死，怎么挪都不动。 */
  let content =
    contentBounds(items) ||
    (() => {
      /* 空的画布钉一块以原点为中心的死区域，否则缩小版跟着视窗一起滑，看不出自己在动 */
      const half = MIN_FIT / 2;
      return { x1: -half, y1: -half, x2: half, y2: half };
    })();
  const pageWidth = hooks.getPageWidth?.() || 0;
  /* 无限画布上相机可以拖到任何地方。相机越出内容范围时不能再只按内容取景：
     那样视口框只能贴着边画，看不出「内容在我的哪个方向、有多远」。
     这时改按「内容 ∪ 视口」取景，两边都按真实位置出现，
     一眼就能判断该往哪边挪回去。 */
  /* 只有「视野里一块都看不到」才算越界：和内容沾一点边时视野本身就有东西，
     再多画一个引导反而乱。完全离开内容才切全景模式。 */
  const outside =
    viewport.x + viewport.w < content.x1 ||
    viewport.x > content.x2 ||
    viewport.y + viewport.h < content.y1 ||
    viewport.y > content.y2;
  const bound = outside
    ? {
        x1: Math.min(content.x1, viewport.x),
        y1: Math.min(content.y1, viewport.y),
        x2: Math.max(content.x2, viewport.x + viewport.w),
        y2: Math.max(content.y2, viewport.y + viewport.h),
      }
    : content;

  const cy = (bound.y1 + bound.y2) / 2;
  const halfH = Math.max(
    (bound.y2 - bound.y1) / 2 + Math.max((bound.y2 - bound.y1) * FIT_PAD, MIN_FIT * FIT_PAD),
    (viewport.h * VIEWPORT_FIT) / 2,
  );
  const fitH = halfH * 2;
  /* 固定宽度：横向视野钉死在 [−PAGE_FIT_MARGIN/2, W+PAGE_FIT_MARGIN/2]，缩放优先由横向定
     —— 页面正常比例时纵向内容再长也不把 s 拉小，免得横向露出页面外一大片灰底。
     但内容比小窗高得多时（整面 2 万像素高的图鉴墙），横向定出的 s 会让纵向下半截永远
     看不见。这时按纵向也收一次（取两者更小的那个），宁可横向多露一点灰，也要把全部内容
     框进小窗——「鸟瞰图看不全」比「两侧有灰边」难用得多。 */
  const fitW =
    pageWidth > 0 && !outside
      ? pageWidth + PAGE_FIT_MARGIN
      : Math.max(
          (bound.x2 - bound.x1) + 2 * Math.max((bound.x2 - bound.x1) * FIT_PAD, MIN_FIT * FIT_PAD),
          viewport.w * VIEWPORT_FIT,
        );
  const cx = pageWidth > 0 && !outside ? pageWidth / 2 : (bound.x1 + bound.x2) / 2;
  const s = Math.min((w - EDGE_PAD * 2) / fitW, (h - EDGE_PAD * 2) / fitH);
  const ox = (w - fitW * s) / 2 - (cx - fitW / 2) * s;
  const oy = (h - fitH * s) / 2 - (cy - fitH / 2) * s;

  /* 视口框按真实坐标画，只裁到小窗边界：相机跑到内容外面时，
     框会顶在边上，靠哪条边就说明内容在相反方向 */
  const bx1 = clamp(viewport.x * s + ox, 0, w);
  const by1 = clamp(viewport.y * s + oy, 0, h);
  const bx2 = clamp((viewport.x + viewport.w) * s + ox, 0, w);
  const by2 = clamp((viewport.y + viewport.h) * s + oy, 0, h);
  const box = {
    x: bx1,
    y: by1,
    w: Math.max(bx2 - bx1, 6),
    h: Math.max(by2 - by1, 6),
  };
  view = { s, ox, oy, box };

  /* 视窗内填一点强调色，块压在上面画；框线最后描，压在一切之上。
     相机越出内容时再压淡一档，把注意力让给「内容在哪一块」 */
  ctx.globalAlpha = outside ? 0.07 : 0.12;
  ctx.fillStyle = accent;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.globalAlpha = 1;

  /* 不在当前视野里的块压淡：一眼能看出哪些正看得见。
     淡到 0.3 在浅色主题下几乎看不见，实测过，留到 0.45。
     块数上千时按屏幕栅格聚合，避免一次画几千个 roundRect。 */
  const detailed = items.length <= MINI_DETAIL_LIMIT;
  if (detailed) {
    for (const item of items) {
      const color = TYPE_COLORS[item.type];
      if (!color || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      const x = item.x * s + ox;
      const y = item.y * s + oy;
      const rw = Math.max((Number(item.w) || 0) * s, MIN_DOT);
      const rh = Math.max((Number(item.h) || 0) * s, MIN_DOT);
      const visible = x + rw >= box.x && x <= box.x + box.w && y + rh >= box.y && y <= box.y + box.h;
      ctx.globalAlpha = selectedIds.has(item.id) ? 1 : visible ? 0.95 : 0.45;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, rw, rh, Math.min(2, rw / 2, rh / 2));
      ctx.fill();
      if (selectedIds.has(item.id)) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  } else {
    /* 聚合块在世界坐标里缓存，平移只重算屏幕位置，不重扫几千个块。
       画的是这一格的真实覆盖范围，长列表仍是一条带，不会变成几个孤立大点。 */
    for (const dot of getMinimapAggregates(items, s)) {
      const x = dot.x0 * s + ox;
      const y = dot.y0 * s + oy;
      const rw = Math.max((dot.x1 - dot.x0) * s, MIN_DOT);
      const rh = Math.max((dot.y1 - dot.y0) * s, MIN_DOT);
      if (x + rw < 0 || x > w || y + rh < 0 || y > h) continue;
      const visible = x + rw >= box.x && x <= box.x + box.w && y + rh >= box.y && y <= box.y + box.h;
      ctx.globalAlpha = Math.min(0.95, (visible ? 0.5 : 0.36) + Math.log2(dot.n + 1) * 0.09);
      ctx.fillStyle = dot.color;
      ctx.beginPath();
      ctx.roundRect(x, y, rw, rh, Math.min(2, rw / 2, rh / 2));
      ctx.fill();
    }
  }
  /* 聚合模式下选中块仍要能定位：只遍历选中项，不再扫全部几千个块 */
  if (!detailed && selectedIds.size) {
    for (const id of selectedIds) {
      const item = items.find((one) => one.id === id);
      if (!item || !TYPE_COLORS[item.type]) continue;
      const x = item.x * s + ox;
      const y = item.y * s + oy;
      const rw = Math.max((Number(item.w) || 0) * s, MIN_DOT);
      const rh = Math.max((Number(item.h) || 0) * s, MIN_DOT);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, rw, rh);
    }
  }
  ctx.globalAlpha = 1;

  /* 选中态：框线加粗并压暗一档（2px 是偶数，不半边对齐） */
  ctx.strokeStyle = focused ? shade(accent, 0.45) : accent;
  ctx.lineWidth = focused ? 2 : 1;
  const inset = focused ? 0 : 0.5;
  ctx.strokeRect(box.x + inset, box.y + inset, Math.max(box.w - 1, 1), Math.max(box.h - 1, 1));

  /* 相机在内容之外：内容区高亮 + 一条指向它的虚线引导。
     无限画布上拖到空旷处，最想知道的是「东西在哪个方向、有多远」，
     两个框同框出现、中间还有条线连着，往哪边挪就是看一眼的事。 */
  if (outside) {
    const rx1 = content.x1 * s + ox;
    const ry1 = content.y1 * s + oy;
    const rw = Math.max((content.x2 - content.x1) * s, 9);
    const rh = Math.max((content.y2 - content.y1) * s, 9);

    ctx.save();
    /* 内容区：实心提亮 + 加粗描边，比视口框更重 */
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = accent;
    ctx.fillRect(rx1, ry1, rw, rh);
    ctx.globalAlpha = 0.95;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rx1 + 0.75, ry1 + 0.75, Math.max(rw - 1.5, 1), Math.max(rh - 1.5, 1));

    /* 引导线：视口中心指向内容中心，两头留出框的空隙 */
    const fromX = box.x + box.w / 2;
    const fromY = box.y + box.h / 2;
    const toX = rx1 + rw / 2;
    const toY = ry1 + rh / 2;
    const dx = toX - fromX;
    const dy = toY - fromY;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;
    const startGap = Math.max(box.w, box.h) / 2 + 2;
    const endGap = Math.max(rw, rh) / 2 + 3;
    const sx = fromX + ux * startGap;
    const sy = fromY + uy * startGap;
    const ex = toX - ux * endGap;
    const ey = toY - uy * endGap;

    if (Math.hypot(ex - sx, ey - sy) > 5) {
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);

      /* 末端一个小箭头，明确「往这边」 */
      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(Math.atan2(uy, ux));
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(4, 0);
      ctx.lineTo(-3, -3);
      ctx.lineTo(-3, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}
