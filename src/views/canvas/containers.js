/* 从 canvas.js 拆出：containers */

import { moveGroup } from "./layout.js";
import { clampGroupDx } from "./page-width.js";
import { current, findItem, hideSingleToolbarForMove, isGridSnapEnabled, isGridVisible, itemBounds, itemEls, scheduleItemsSave, showToast, syncItemElement, ui, updateSelection, worldToStage } from "../canvas.js";
import { showMovePos, fadeMovePos } from "./resize-size.js";

/* 键盘移动没有拖动结束事件：对齐虚线画出来后短暂停留，再自动收掉 */
let nudgeGuideTimer = 0;
/* 同一次贴线后继续按键要能离开，否则单步增量一直在吸附阈值内会被反复吸回去 */
let nudgeEscapeKey = "";
function guidesKey(guides) {
  return guides.map((g) => `${g.axis}:${Math.round(g.at)}`).sort().join("|");
}
function snapForNudge(group, dx, dy, onlyAxis) {
  const snapped = snapOffset(group, dx, dy, onlyAxis);
  const key = guidesKey(snapped.guides);
  if (!key) {
    nudgeEscapeKey = "";
    return snapped;
  }
  if (key === nudgeEscapeKey) return { dx, dy, guides: [] };
  nudgeEscapeKey = key;
  return snapped;
}
function showNudgeGuides(guides) {
  if (nudgeGuideTimer) clearTimeout(nudgeGuideTimer);
  nudgeGuideTimer = 0;
  drawSnapGuides(guides);
  if (guides.length) {
    nudgeGuideTimer = window.setTimeout(() => {
      nudgeGuideTimer = 0;
      drawSnapGuides([]);
    }, 700);
  }
}

/* ---------- 分组容器 ----------
   矩形可以当「框」用。成员不单独存名字，按几何现算：整个块完全落在框里的才算成员。
   好处是拖出去就自动脱组、拖进来就自动入组，不用维护一份迟早会过期的名单。 */
export function isContainer(item) {
  return item.type === "rect" && item.container === true;
}

/* 框里装着的块。exclude 是已经算进去的（多选时别重复带上）。
   includeLocked 给复制用：锁定的子块也算容器的一部分，粘出去再统一解锁。 */
export function containedBlocks(container, exclude = new Set(), includeLocked = false) {
  const el = itemEls.get(container.id);
  if (!el || !current) return [];
  const box = itemBounds(container, el);
  const out = [];
  for (const item of current.items) {
    if (item.id === container.id || item.type === "connector") continue;
    if (!includeLocked && item.locked) continue;
    if (exclude.has(item.id)) continue;
    const childEl = itemEls.get(item.id);
    if (!childEl) continue;
    const b = itemBounds(item, childEl);
    const inside =
      b.x >= box.x - 1 &&
      b.y >= box.y - 1 &&
      b.x + b.w <= box.x + box.w + 1 &&
      b.y + b.h <= box.y + box.h + 1;
    if (inside) out.push(item);
  }
  return out;
}

export function applyContainerClass(item) {
  itemEls.get(item.id)?.classList.toggle("is-container", isContainer(item));
}

/* ---------- 容器成员归属 ----------
   重叠的两个框里几何判定分不清谁是谁，拖动时就会互相吸走子块。
   block.containerId 记住每块归哪个容器：粘贴容器时新容器立刻认领自己的子块，
   拖动后只重算动过的块，没主的老数据开画布时按容器顺序先到先得。 */
export function containerBoxOf(container) {
  const el = itemEls.get(container.id);
  if (!el) return null;
  return itemBounds(container, el);
}

/* 归属只看左上角落在容器框内：块大出容器一半也照样算它的人，
   整块完全装下已经不再是必要条件 */
export function insideBox(item, box) {
  const el = itemEls.get(item.id);
  if (!el) return false;
  const b = itemBounds(item, el);
  return (
    b.x >= box.x - 1 &&
    b.y >= box.y - 1 &&
    b.x <= box.x + box.w + 1 &&
    b.y <= box.y + box.h + 1
  );
}

/* 开画布：有主的、容器还在且仍框着它就算数；没主的按容器顺序先到先得 */
export function rebuildContainerOwners() {
  if (!current) return;
  const containers = current.items.filter((item) => isContainer(item));
  for (const item of current.items) {
    if (item.type === "connector" || !item.containerId) continue;
    const container = findItem(item.containerId);
    const box = container && container.id !== item.id ? containerBoxOf(container) : null;
    if (!box || !insideBox(item, box)) item.containerId = "";
  }
  for (const container of containers) {
    const box = containerBoxOf(container);
    if (!box) continue;
    for (const item of current.items) {
      if (item.id === container.id || item.type === "connector" || item.containerId) continue;
      if (insideBox(item, box)) item.containerId = container.id;
    }
  }
}

/* 拖完重算：还在原容器里就保持，换了框就换主，拖出去就脱组 */
export function reassignContainerOwners(items) {
  if (!current) return;
  const containers = current.items.filter((item) => isContainer(item));
  for (const item of items) {
    if (!item || item.type === "connector") continue;
    const owner = item.containerId;
    if (owner) {
      const container = findItem(owner);
      const box = container && container.id !== item.id ? containerBoxOf(container) : null;
      if (box && insideBox(item, box)) continue;
      item.containerId = "";
    }
    const host = containers.find((container) => {
      if (container.id === item.id) return false;
      const box = containerBoxOf(container);
      return box ? insideBox(item, box) : false;
    });
    if (host) item.containerId = host.id;
  }
}

/* 这块归不归 container 管：认的就是它 → 归它；认了别的容器、但那个容器本身在这个框里
   （嵌套）→ 也算它管。
   没主的（往框里新插的块、老数据）不能谁框着它就算谁的：两个容器重叠时会被
   新容器抢走。正主取「最小（最内层）、一样大就先建的」那个容器；外层拖动时靠
   「正主嵌在我里面」把内层的成员一起带走。拖动和树里的展开用同一套判定。 */
export function ownedByContainer(item, container, box) {
  const owner = item.containerId;
  if (owner === container.id) return true;
  const ownerItem = owner ? findItem(owner) : null;
  if (ownerItem) return insideBox(ownerItem, box);

  /* 没主、或者原来的容器已经不在了：从所有框着它的容器里挑正主 */
  let primary = null;
  let primaryBox = null;
  if (current) {
    for (const other of current.items) {
      if (!isContainer(other)) continue;
      const otherBox = containerBoxOf(other);
      if (!otherBox || !insideBox(item, otherBox)) continue;
      if (!primary || otherBox.w * otherBox.h < primaryBox.w * primaryBox.h) {
        primary = other;
        primaryBox = otherBox;
      }
    }
  }
  if (!primary || primary.id === container.id) return true;
  /* 正主嵌在我里面：拖外层时连内层的成员一起走 */
  return insideBox(primary, box);
}

/* 容器自己认的成员（几何在框里 + 归属不是别的容器）。拖动、复制、删除都用它；
   includeLocked 给复制/删除用：锁定的子块也带着走。 */
export function ownedMembers(container, exclude = new Set(), includeLocked = false) {
  const box = containerBoxOf(container);
  if (!box) return [];
  const out = [];
  for (const item of current.items) {
    if (item.id === container.id || item.type === "connector") continue;
    if (!includeLocked && item.locked) continue;
    if (exclude.has(item.id)) continue;
    if (!insideBox(item, box)) continue;
    if (!ownedByContainer(item, container, box)) continue;
    out.push(item);
  }
  return out;
}

/* 拖容器时跟走的成员：框里的块、且它认这个容器；认了别的容器、而那个容器
   不在这个框里的就不跟——重叠的两个容器各带走各的子块，互不串门。 */
/* 跟着容器走的是全部成员，锁定的也算：容器的坐标一挪，框里的东西一起挪 */
export function moveMembers(container, exclude = new Set()) {
  return ownedMembers(container, exclude, true);
}

/* 拖动容器开始的一次性归属补全：把此刻落在框里、还没主的块（含线/箭头）记下来。
   画布里的线常常是容器建好之后才画的，没走 rebuildContainerOwners，一直没有 containerId；
   不补的话容器一缩小它们就「脱组」，再放大被当外部面板推走、相对位置全乱。 */
export function claimContainerMembers(container) {
  if (!current || !isContainer(container)) return;
  const box = containerBoxOf(container);
  if (!box) return;
  let changed = false;
  for (const item of current.items) {
    if (item.id === container.id || item.containerId) continue;
    const el = itemEls.get(item.id);
    if (!el) continue;
    if (!insideBox(item, box)) continue;
    item.containerId = container.id;
    changed = true;
  }
  if (changed) scheduleItemsSave();
}

/* 右键「编为容器 / 取消容器」 */
export function toggleContainer(item) {
  if (item.type !== "rect") return;
  const next = !isContainer(item);
  if (next) {
    item.container = true;
    const kids = containedBlocks(item);
    /* 框要垫在它装的东西底下，否则选中的永远是框 */
    if (kids.length) {
      const lowest = Math.min(...kids.map((kid) => (Number.isFinite(kid.z) ? kid.z : 0)));
      item.z = lowest - 1;
      const el = itemEls.get(item.id);
      if (el) el.style.zIndex = String(item.z);
    }
    for (const kid of kids) {
      if (!kid.containerId) kid.containerId = item.id;
    }
    applyContainerClass(item);
    scheduleItemsSave();
    showToast("已切换为容器");
    return;
  }
  delete item.container;
  for (const it of current.items) {
    if (it.containerId === item.id) it.containerId = "";
  }
  applyContainerClass(item);
  scheduleItemsSave();
  showToast("已切换为矩形");
}

/* 整组一起偏移。直线/箭头连端点一起挪，否则只动起点、线会变形 */
function shiftMembers(list, dx, dy) {
  for (const { item, el } of list) {
    item.x += dx;
    item.y += dy;
    if (item.type === "line" || item.type === "arrow") {
      item.x2 += dx;
      item.y2 += dy;
    }
    syncItemElement(el, item);
  }
}

/* 方向键挪位：一次 1px，按住 Shift 走 10px。整组各加同样的偏移 */
export function nudgeSelected(dx, dy) {
  /* 方向和拖动一样：容器带着框里的块一起挪；边对齐也走拖拽同一套判定 */
  const group = moveGroup();
  const onlyAxis = dx !== 0 ? "x" : dy !== 0 ? "y" : undefined;
  const snapped = snapForNudge(group, dx, dy, onlyAxis);
  dx = clampGroupDx(group, snapped.dx);
  shiftMembers(group, dx, snapped.dy);
  showNudgeGuides(snapped.guides);
  const movedBounds = dragBounds(group, dx, snapped.dy);
  if (movedBounds) showMovePos(movedBounds);
  fadeMovePos();
  /* 和拖动一样：键盘一挪就把单选浮条收起来，别挡着看位置，下次点击面板再露出 */
  hideSingleToolbarForMove();
  updateSelection();
  scheduleItemsSave();
}

/* ---------- Ctrl+方向键：连带「挡在道上」的块一起推 ----------
   把某块临时改高改宽后，后面的面板要一个个手动腾位置。
   Ctrl+方向键把这活交回来：选中的块往哪边走，挡在那条道上、并且在另一根轴上
   和它同一列/同一行的块就跟着走同样的距离，等于整排让位。
   只认有交集的那一列：左边排文章、右边放参考图时，推文章不会顺手带走右边的图。 */

function overlapLength(a1, a2, b1, b2) {
  return Math.min(a1 + a2, b1 + b2) - Math.max(a1, b1);
}

/* 是不是在移动方向的前方：先看这一轴，再看另一轴有没有交集 */
function inPushPath(box, span, dirX, dirY) {
  if (dirY > 0) {
    return box.y >= span.y + span.h - 0.5 && overlapLength(box.x, box.w, span.x, span.w) > 0;
  }
  if (dirY < 0) {
    return box.y + box.h <= span.y + 0.5 && overlapLength(box.x, box.w, span.x, span.w) > 0;
  }
  if (dirX > 0) {
    return box.x >= span.x + span.w - 0.5 && overlapLength(box.y, box.h, span.y, span.h) > 0;
  }
  if (dirX < 0) {
    return box.x + box.w <= span.x + 0.5 && overlapLength(box.y, box.h, span.y, span.h) > 0;
  }
  return false;
}

/* 返回跟着走的块数（不含选中的那几块），调用方想提示就有数了 */
export function pushSelected(dx, dy) {
  const group = moveGroup();
  if (!group.length) return 0;
  const dirX = Math.sign(dx);
  const dirY = Math.sign(dy);
  const span = dragBounds(group, 0, 0);
  const moving = new Set(group.map((member) => member.item.id));
  const extra = [];
  if (span) {
    for (const item of current.items) {
      if (item.type === "connector" || item.locked || moving.has(item.id)) continue;
      const el = itemEls.get(item.id);
      if (!el) continue;
      if (!inPushPath(itemBounds(item, el), span, dirX, dirY)) continue;
      moving.add(item.id);
      extra.push({ item, el });
      /* 被推的是容器：框里装着的块跟着框一起走 */
      if (!isContainer(item)) continue;
      for (const child of moveMembers(item, moving)) {
        const childEl = itemEls.get(child.id);
        if (!childEl) continue;
        moving.add(child.id);
        extra.push({ item: child, el: childEl });
      }
    }
  }
  const all = extra.length ? [...group, ...extra] : group;
  /* 固定宽度时整排一起夹回页内，别推出页面；对齐判定和虚线跟拖动共用 */
  const onlyAxis = dx !== 0 ? "x" : dy !== 0 ? "y" : undefined;
  const snapped = snapForNudge(all, dx, dy, onlyAxis);
  dx = clampGroupDx(all, snapped.dx);
  shiftMembers(all, dx, snapped.dy);
  showNudgeGuides(snapped.guides);
  const movedBounds = dragBounds(group, dx, snapped.dy);
  if (movedBounds) showMovePos(movedBounds);
  fadeMovePos();
  hideSingleToolbarForMove();
  updateSelection();
  scheduleItemsSave();
  return extra.length;
}

/* ---------- 容器 resize：把四周同一行/列的面板推开或拉回 ----------
   拖容器下边拉高，下面那排跟着下移；缩小则跟着上移。四边同理。
   每帧拿到的是「相对起点的总位移」，用 pushed 记已推量，只补差额，避免越推越远。 */

/* 块是否坐落在容器某条边的外侧。
   只看推动方向那一轴的位置，不要求另一轴和容器有交集——
   下边外侧那一整排面板（不管横向落在哪）都要跟着让位，不能只推正下方那一列。 */
function outsideEdge(box, origin, side) {
  const gap = 1;
  if (side === "s") return box.y >= origin.y + origin.h - gap;
  if (side === "n") return box.y + box.h <= origin.y + gap;
  if (side === "e") return box.x >= origin.x + origin.w - gap;
  return box.x + box.w <= origin.x + gap;
}

/**
 * 推挤四周邻居的公共实现（resize 和 Shift 移动共用）。
 * @param lead 正在拖的面板（resize 的容器、或 Shift 移动组的代表块）
 * @param edges [{side, axis, total}] 每条边相对起点应推的总量
 * @param origin 起始框
 * @param pushed Map<id, {dx,dy}> 上一帧已推量，会被就地更新
 * @param skipIds 已在移动组里的块 id，不重复推
 * 返回本帧实际推动的块数。
 */
function pushAround(lead, edges, origin, pushed, skipIds) {
  if (!current || !pushed || !edges.length) return 0;

  /* 块整体偏移：直线/箭头的两端都要挪，否则只动起点、线会变形。
     和 shiftMembers 同一口径。 */
  const shiftOne = (target, tel, dx, dy) => {
    target.x += dx;
    target.y += dy;
    if (target.type === "line" || target.type === "arrow") {
      target.x2 += dx;
      target.y2 += dy;
    }
    syncItemElement(tel, target);
  };

  /* 被拖块自己的成员：完全不推（它们是内容，跟着被拖块走）。
     两条判定都要：
       1) containerId 显式归属；
       2) 拖动开始时左上角落在框内——很多块是先画好再套容器，没有 containerId，
          只靠 containerId 会在缩小把线/箭头「露出去」后再放大时误推它们。
          用 origin（起始框）判定并锁进 pushed，整个拖动期间不随尺寸变化。 */
  const ownMembers = new Set([lead.id, ...skipIds]);
  for (const it of current.items) {
    if (it.containerId === lead.id) ownMembers.add(it.id);
  }
  const insideOrigin = (b) =>
    b.x >= origin.x - 1 && b.x <= origin.x + origin.w + 1 &&
    b.y >= origin.y - 1 && b.y <= origin.y + origin.h + 1;

  /* 本帧已经推动过的块：一个块只推一次。
     容器 B 推它的成员 C 时记进这里，外循环再遇到 C 就跳过——
     否则 C 既被当外部邻居推、又作为 B 的成员被推，位移翻倍（相对位置全乱）。 */
  const touched = new Set();

  const shiftWithMembers = (item, el, dx, dy) => {
    if (touched.has(item.id)) return false;
    touched.add(item.id);
    shiftOne(item, el, dx, dy);
    if (isContainer(item)) {
      for (const child of moveMembers(item, new Set([item.id]), true)) {
        if (touched.has(child.id) || ownMembers.has(child.id)) continue;
        const cel = itemEls.get(child.id);
        if (cel) shiftWithMembers(child, cel, dx, dy);
      }
    }
    return true;
  };

  let movedCount = 0;
  for (const { side, axis, total } of edges) {
    for (const item of current.items) {
      if (item.locked || ownMembers.has(item.id) || touched.has(item.id)) continue;
      const el = itemEls.get(item.id);
      if (!el) continue;
      let prev = pushed.get(item.id);
      if (!prev) {
        const startBox = itemBounds(item, el);
        /* 起始时在框内的块 = 被拖块的内容，锁为成员，整个拖动都不推。
           即使中途缩小把它们露到框外，放大时也不会被当邻居推走。 */
        if (insideOrigin(startBox)) {
          pushed.set(item.id, { skip: true });
          continue;
        }
        prev = { dx: 0, dy: 0, startBox };
        pushed.set(item.id, prev);
      }
      if (prev.skip || !outsideEdge(prev.startBox, origin, side)) continue;

      const key = axis === "x" ? "dx" : "dy";
      const inc = total - prev[key];
      if (!Number.isFinite(inc) || Math.abs(inc) < 0.01) continue;
      const dx = axis === "x" ? inc : 0;
      const dy = axis === "y" ? inc : 0;
      if (!shiftWithMembers(item, el, dx, dy)) continue;
      prev[key] += inc;
      movedCount += 1;
    }
  }
  return movedCount;
}

/**
 * resize 时推挤四周面板：被拖那条边外侧的同一行/列跟着让位，缩小则跟回来。
 * 容器默认推；普通面板由调用方用 pushed 开关（Shift）决定。
 */
export function pushAroundResize(container, dir, now, origin, pushed) {
  if (!current || !pushed) return 0;
  const edges = [];
  if (dir.includes("s")) edges.push({ side: "s", axis: "y", total: now.y + now.h - (origin.y + origin.h) });
  if (dir.includes("n")) edges.push({ side: "n", axis: "y", total: now.y - origin.y });
  if (dir.includes("e")) edges.push({ side: "e", axis: "x", total: now.x + now.w - (origin.x + origin.w) });
  if (dir.includes("w")) edges.push({ side: "w", axis: "x", total: now.x - origin.x });
  return pushAround(container, edges, origin, pushed, []);
}

/**
 * Shift 移动时推挤同方向的所有面板：往右移就推右边那一列、往下移就推下面那一排，
 * 保持相对位置不变。dx/dy 是相对起点的总位移，origin 是整组起始外接框。
 */
export function pushAroundMove(group, dx, dy, origin, pushed) {
  if (!current || !pushed || !group.length) return 0;
  const edges = [];
  if (Math.abs(dx) >= 0.01) edges.push({ side: dx > 0 ? "e" : "w", axis: "x", total: dx });
  if (Math.abs(dy) >= 0.01) edges.push({ side: dy > 0 ? "s" : "n", axis: "y", total: dy });
  return pushAround(group[0].item, edges, origin, pushed, group.map((m) => m.item.id));
}

/* 吸附阈值按屏幕像素给：缩放多少倍手感都一样（6px 在 50% 缩放下等于 12 个世界像素） */
export const SNAP_PX = 6;
/* 辅助线比参与对齐的那两块各多画出去一截，好让眼睛找得到 */
export const GUIDE_OVERHANG_PX = 24;

/* ---------- 网格吸附（方案 B：24px 点阵 + 每 4 格一颗主点） ----------
   世界坐标里点阵每 24px 一颗（画布格网 CSS 也按这个步长对齐），
   拖动/改尺寸时如果没吸上别的面板，就把正在动的边吸到最近的网格线上。
   阈值、缩放门限都按屏幕像素算：缩得太小（一格不足 10 屏幕像素）时点太密，
   直接跳过网格吸附，免得拖起来一路粘死。 */
export const GRID_STEP = 24;
export const GRID_SNAP_MIN_PX = 10;

export function gridSnapAvailable() {
  if (!current) return false;
  /* 网格点藏起来时不吸：看不见的约束等于埋坑；用户也能在画布菜单里单独关掉吸附 */
  if (!isGridVisible() || !isGridSnapEnabled()) return false;
  return GRID_STEP * current.camera.scale >= GRID_SNAP_MIN_PX;
}

/* 从几个候选坐标里挑离网格线最近、且在阈值内的那个 */
function nearestGridDelta(values, threshold) {
  let best = null;
  for (const value of values) {
    const at = Math.round(value / GRID_STEP) * GRID_STEP;
    const delta = at - value;
    if (Math.abs(delta) > threshold) continue;
    if (best && Math.abs(best.delta) <= Math.abs(delta)) continue;
    best = { delta, at };
  }
  return best;
}

/* 线/箭头端点拖拽：角度没咬住 45° 时，各自轴向上吸到临近的网格点（两轴独立） */
export function snapPointToGrid(point) {
  if (!gridSnapAvailable()) return null;
  const threshold = SNAP_PX / Math.max(0.01, current.camera.scale);
  const gx = Math.round(point.x / GRID_STEP) * GRID_STEP;
  const gy = Math.round(point.y / GRID_STEP) * GRID_STEP;
  const snapX = Math.abs(gx - point.x) <= threshold;
  const snapY = Math.abs(gy - point.y) <= threshold;
  if (!snapX && !snapY) return null;
  const next = { x: snapX ? gx : point.x, y: snapY ? gy : point.y };
  return { point: next, guide: { axis: "point", at: next } };
}

/* 拖着的这一组此刻的外接框：位置按各自起点 + 这一帧的偏移算，尺寸取真实渲染值
   （文字块的高度是内容撑出来的，item.h 会过期） */
export function dragBounds(group, offsetX, offsetY) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const member of group) {
    const size = itemBounds(member.item, member.el);
    const x = member.origin.x + offsetX;
    const y = member.origin.y + offsetY;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + size.w);
    bottom = Math.max(bottom, y + size.h);
  }
  if (!Number.isFinite(left)) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/* 参照线的来源：别的面板的三条竖线（左边/中线/右边）和三条横线（上边/中线/下边）；
   外加每块的宽高，改尺寸时用来咬「和它一样宽 / 一样高」 */
export function snapTargets(exclude) {
  const verticals = [];
  const horizontals = [];
  const widths = [];
  const heights = [];
  for (const item of current.items) {
    if (item.type === "connector" || exclude.has(item.id)) continue;
    const el = itemEls.get(item.id);
    if (!el) continue;
    const b = itemBounds(item, el);
    verticals.push({ at: b.x, from: b.y, to: b.y + b.h });
    verticals.push({ at: b.x + b.w / 2, from: b.y, to: b.y + b.h });
    verticals.push({ at: b.x + b.w, from: b.y, to: b.y + b.h });
    horizontals.push({ at: b.y, from: b.x, to: b.x + b.w });
    horizontals.push({ at: b.y + b.h / 2, from: b.x, to: b.x + b.w });
    horizontals.push({ at: b.y + b.h, from: b.x, to: b.x + b.w });
    widths.push({ w: b.w, x: b.x, y: b.y, h: b.h });
    heights.push({ h: b.h, x: b.x, y: b.y, w: b.w });
  }
  return { verticals, horizontals, widths, heights };
}

/* 各轴独立咬合：X 吸住了 Y 还能自由走。只沿一个轴拖时另一轴不咬。
   优先级：别的面板的边/中线 > 24px 网格线（网格只在拖拽时参与，键盘微调传 grid=false）。 */
export function snapOffset(group, offsetX, offsetY, onlyAxis, grid = false) {
  const bounds = dragBounds(group, offsetX, offsetY);
  if (!bounds) return { dx: offsetX, dy: offsetY, guides: [] };
  const threshold = SNAP_PX / Math.max(0.01, current.camera.scale);
  const exclude = new Set(group.map((member) => member.item.id));
  const targets = snapTargets(exclude);
  const guides = [];

  const pick = (values, lines) => {
    let best = null;
    for (const value of values) {
      for (const line of lines) {
        const delta = line.at - value;
        if (Math.abs(delta) > threshold) continue;
        if (best && Math.abs(best.delta) <= Math.abs(delta)) continue;
        best = { delta, line, edge: value };
      }
    }
    return best;
  };

  let dx = offsetX;
  let dy = offsetY;
  if (onlyAxis !== "y") {
    const best = pick(
      [bounds.x, bounds.x + bounds.w / 2, bounds.x + bounds.w],
      targets.verticals,
    );
    if (best) {
      dx += best.delta;
      guides.push({
        axis: "x",
        at: best.line.at,
        from: Math.min(best.line.from, bounds.y),
        to: Math.max(best.line.to, bounds.y + bounds.h),
      });
    } else if (grid && gridSnapAvailable()) {
      /* 面板边缘吸网格：只看左右两条边，不拿中线去凑（宽度不是 24 整数倍时中线吸上反而两头都不在点上） */
      const fit = nearestGridDelta([bounds.x, bounds.x + bounds.w], threshold);
      if (fit) {
        dx += fit.delta;
        guides.push({
          axis: "x",
          at: fit.at,
          from: bounds.y,
          to: bounds.y + bounds.h,
          grid: true,
        });
      }
    }
  }
  if (onlyAxis !== "x") {
    const best = pick(
      [bounds.y, bounds.y + bounds.h / 2, bounds.y + bounds.h],
      targets.horizontals,
    );
    if (best) {
      dy += best.delta;
      guides.push({
        axis: "y",
        at: best.line.at,
        from: Math.min(best.line.from, bounds.x),
        to: Math.max(best.line.to, bounds.x + bounds.w),
      });
    } else if (grid && gridSnapAvailable()) {
      const fit = nearestGridDelta([bounds.y, bounds.y + bounds.h], threshold);
      if (fit) {
        dy += fit.delta;
        guides.push({
          axis: "y",
          at: fit.at,
          from: bounds.x,
          to: bounds.x + bounds.w,
          grid: true,
        });
      }
    }
  }
  return { dx, dy, guides };
}

/* 改尺寸时只咬正在拖的那条边，规则和整块拖动一样：差一点就吸上去，并拉一根虚线。
   边没咬上时再看尺寸：拖到和别的面板一样宽 / 一样高也吸住，并在那块上标出它的宽高。
   图片永远等比：角/左右拖时高度是由宽度算出来的，只咬水平那条边；纯上下拖才咬垂直边。
   文字高度虽由内容撑开，但上下边仍按 startResize 时记下的真实渲染高度参与吸附和画虚线。 */
export function snapResize(state, dx, dy) {
  const origin = state.origin;
  const dir = state.dir;
  const type = findItem(state.id)?.type;
  if (!type || type === "connector") return { dx, dy, guides: [] };
  const targets = snapTargets(new Set([state.id]));
  const threshold = SNAP_PX / Math.max(0.01, current.camera.scale);
  const guides = [];
  const nearest = (value, lines) => {
    let best = null;
    for (const line of lines) {
      const delta = line.at - value;
      if (Math.abs(delta) > threshold) continue;
      if (best && Math.abs(best.delta) <= Math.abs(delta)) continue;
      best = { delta, line };
    }
    return best;
  };

  let nextDx = dx;
  let nextDy = dy;

  /* 拖右边咬 x+w，拖左边咬 x */
  const edgeX = dir.includes("e")
    ? origin.x + origin.w + dx
    : dir.includes("w")
      ? origin.x + dx
      : null;
  if (edgeX !== null) {
    const best = nearest(edgeX, targets.verticals);
    if (best) {
      nextDx += best.delta;
      guides.push({
        axis: "x",
        at: best.line.at,
        from: Math.min(best.line.from, origin.y),
        to: Math.max(best.line.to, origin.y + origin.h),
      });
    } else {
      /* 宽度拖到和某块一样：吸住，并在那块顶上标一条它的宽 */
      const widthNow = dir.includes("e") ? origin.w + dx : origin.w - dx;
      let fit = null;
      for (const entry of targets.widths) {
        const delta = entry.w - widthNow;
        if (Math.abs(delta) > threshold) continue;
        if (fit && Math.abs(fit.delta) <= Math.abs(delta)) continue;
        fit = { delta, entry };
      }
      if (fit) {
        nextDx += dir.includes("e") ? fit.delta : -fit.delta;
        guides.push({
          axis: "y",
          at: fit.entry.y - 6 / Math.max(0.01, current.camera.scale),
          from: fit.entry.x,
          to: fit.entry.x + fit.entry.w,
          tight: true,
        });
      } else if (gridSnapAvailable()) {
        /* 都没撞上：正在拖的这条边吸到最近的网格线 */
        const gridFit = nearestGridDelta([edgeX], threshold);
        if (gridFit) {
          nextDx += gridFit.delta;
          guides.push({
            axis: "x",
            at: gridFit.at,
            from: origin.y,
            to: origin.y + origin.h,
            grid: true,
          });
        }
      }
    }
  }

  const byHeight = type !== "image" || dir === "n" || dir === "s";
  if (byHeight) {
    const edgeY = dir.includes("s")
      ? origin.y + origin.h + dy
      : dir.includes("n")
        ? origin.y + dy
        : null;
    if (edgeY !== null) {
      const best = nearest(edgeY, targets.horizontals);
      if (best) {
        nextDy += best.delta;
        guides.push({
          axis: "y",
          at: best.line.at,
          from: Math.min(best.line.from, origin.x),
          to: Math.max(best.line.to, origin.x + origin.w),
        });
      } else {
        /* 高度拖到和某块一样：吸住，并在那块左边标一条它的高 */
        const heightNow = dir.includes("s") ? origin.h + dy : origin.h - dy;
        let fit = null;
        for (const entry of targets.heights) {
          const delta = entry.h - heightNow;
          if (Math.abs(delta) > threshold) continue;
          if (fit && Math.abs(fit.delta) <= Math.abs(delta)) continue;
          fit = { delta, entry };
        }
        if (fit) {
          nextDy += dir.includes("s") ? fit.delta : -fit.delta;
          guides.push({
            axis: "x",
            at: fit.entry.x - 6 / Math.max(0.01, current.camera.scale),
            from: fit.entry.y,
            to: fit.entry.y + fit.entry.h,
            tight: true,
          });
        } else if (gridSnapAvailable()) {
          const gridFit = nearestGridDelta([edgeY], threshold);
          if (gridFit) {
            nextDy += gridFit.delta;
            guides.push({
              axis: "y",
              at: gridFit.at,
              from: origin.x,
              to: origin.x + origin.w,
              grid: true,
            });
          }
        }
      }
    }
  }

  return { dx: nextDx, dy: nextDy, guides };
}

/* 直线/箭头吸到 45° 的倍数：水平、垂直和两条对角线。
   判据和块对齐同一口径——离目标方向的垂距不超过 6 个屏幕像素就咬住。 */
export const LINE_SNAP_STEP = Math.PI / 4;
export function snapLineAngle(origin, point) {
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  const len = Math.hypot(dx, dy);
  /* 贴着起点时不吸：方向还没定型，硬吸会让线头乱跳 */
  if (len * current.camera.scale < SNAP_PX) return null;
  const angle = Math.atan2(dy, dx);
  const target = Math.round(angle / LINE_SNAP_STEP) * LINE_SNAP_STEP;
  const miss = len * Math.abs(Math.sin(angle - target)) * current.camera.scale;
  if (miss > SNAP_PX) return null;
  /* 终点沿目标方向摆到同样的投影长度上：只微调，不跳 */
  const along = dx * Math.cos(target) + dy * Math.sin(target);
  return {
    point: {
      x: origin.x + Math.cos(target) * along,
      y: origin.y + Math.sin(target) * along,
    },
    guide: { axis: "angle", at: origin, angle: target },
  };
}

/* 网格吸附时把吸附边经过的网格点逐颗点亮：与画布点阵同一套世界坐标（每 24px 一颗），
   点亮的点正好盖在原本的格网点上，一眼看出「吸到哪条线上了」。 */
function appendGridGuideDots(guide) {
  if (!ui?.guideLayer) return;
  const from = Math.min(guide.from, guide.to);
  const to = Math.max(guide.from, guide.to);
  const start = Math.ceil(from / GRID_STEP - 1e-6) * GRID_STEP;
  let count = 0;
  for (let v = start; v <= to + 1e-6 && count < 80; v += GRID_STEP, count += 1) {
    const p = guide.axis === "x" ? worldToStage(guide.at, v) : worldToStage(v, guide.at);
    const dot = document.createElement("span");
    dot.className = "canvas-guide-dot";
    dot.style.left = `${p.x}px`;
    dot.style.top = `${p.y}px`;
    ui.guideLayer.append(dot);
  }
}

/* 辅助线画在屏幕坐标的顶层：它是拖拽这一下的临时提示，不属于任何一块，
   所以不参与面板之间的层级（同连线端点手柄那个口径）。松手即清。 */
export function drawSnapGuides(guides) {
  if (!ui?.guideLayer) return;
  ui.guideLayer.textContent = "";
  for (const guide of guides) {
    if (guide.axis === "point") {
      /* 端点吸到网格点：就在那个点上点一颗高亮圆点 */
      const p = worldToStage(guide.at.x, guide.at.y);
      const dot = document.createElement("span");
      dot.className = "canvas-guide-dot";
      dot.style.left = `${p.x}px`;
      dot.style.top = `${p.y}px`;
      ui.guideLayer.append(dot);
      continue;
    }
    const line = document.createElement("div");
    /* 对齐线要伸出两头，好让眼睛找得到；等宽/等高那条是量在参照块身上的尺子，不伸；
       网格吸附线只是沿面板边缘亮一下，伸短一点 */
    const overhang = guide.tight ? 0 : guide.grid ? 12 : GUIDE_OVERHANG_PX;
    if (guide.axis === "x") {
      const top = worldToStage(guide.at, guide.from);
      const bottom = worldToStage(guide.at, guide.to);
      line.className = `canvas-guide canvas-guide-vertical${guide.grid ? " is-grid" : ""}`;
      line.style.left = `${top.x}px`;
      line.style.top = `${Math.min(top.y, bottom.y) - overhang}px`;
      line.style.height = `${Math.abs(bottom.y - top.y) + overhang * 2}px`;
    } else if (guide.axis === "angle") {
      /* 吸附角度的那条参考线：以起点为中心，沿咬住的方向拉长到盖住整个画布 */
      const origin = worldToStage(guide.at.x, guide.at.y);
      const reach = Math.hypot(ui.stage.clientWidth, ui.stage.clientHeight);
      const cos = Math.cos(guide.angle);
      const sin = Math.sin(guide.angle);
      line.className = "canvas-guide canvas-guide-angle";
      line.style.left = `${origin.x - cos * reach}px`;
      line.style.top = `${origin.y - sin * reach}px`;
      line.style.width = `${reach * 2}px`;
      line.style.transform = `rotate(${guide.angle}rad)`;
    } else {
      const start = worldToStage(guide.from, guide.at);
      const end = worldToStage(guide.to, guide.at);
      line.className = `canvas-guide canvas-guide-horizontal${guide.grid ? " is-grid" : ""}`;
      line.style.top = `${start.y}px`;
      line.style.left = `${Math.min(start.x, end.x) - overhang}px`;
      line.style.width = `${Math.abs(end.x - start.x) + overhang * 2}px`;
    }
    ui.guideLayer.append(line);
    if (guide.grid) appendGridGuideDots(guide);
  }
}
