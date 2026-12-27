/* 从 canvas.js 拆出：alt-measure */

import { hideResizeSize, fadeResizeSize, showResizeSize, showMovePos, fadeMovePos, hideMovePos } from "./resize-size.js";
import { CONNECTOR_MAX_POINTS, GEN_MIN_HEIGHT, GEN_MIN_WIDTH, PICTURE_MIN_HEIGHT, PICTURE_MIN_WIDTH, RESIZE_MIN, TEXT_DEFAULT_WIDTH, active, addItemElement, applyCamera, assignMeasureHeld, bendInsertIndex, boundsOfItem, capturePagePin, claimContainerMembers, clientToWorld, connectHit, connectorGeometry, current, drag, dragBounds, drawConnectPreview, drawSnapGuides, dropTool, editingId, findItem, finishConnect, finishConnectEnd, finishMarquee, finishPaint, fitGenPrompt, followLink, hideSingleToolbarForMove, isContainer, itemBounds, itemEls, loneSelected, makeBox, makeLine, makePicture, makeText, measureFrame, measureHeld, nearestPathPoint, onPaintPointerMove, pinEbookPage, placeBlock, pushAroundMove, pushAroundResize, reassignContainerOwners, refreshConnectors, refreshMinimap, releaseEbookPage, removeItemFromDom, scheduleCameraSave, scheduleItemsSave, select, setConnectTarget, setDrag, setHoverId, setMeasureFrame, setTool, snapLineAngle, snapOffset, snapPointToGrid, snapResize, startTextEdit, stretchEbookPage, syncConnector, syncItemElement, syncLineEndpointVisuals, tool, ui, updateMarquee, updatePorts, updateSelection, worldToStage } from "../canvas.js";
import { clampGroupDx, clampXToPage } from "./page-width.js";
import { copyAudioPanelsToPlaylist, playlistDropTargetAt, syncPlaylistDropHover } from "./playlist-panel.js";

/* ---------- Alt 测距 ---------- */

/* 整块拖动要走出这么多个屏幕像素才算「真的在拖」，按缩放折成世界坐标。
   点块、按住块头部时手抖的那一两像素不算数。 */
const MOVE_SLOP_PX = 3;
/* 平移画布（点空白、按锁定块）同理：客户端像素，不用折缩放 */
const PAN_SLOP_PX = 3;

export function setMeasureHeld(on) {
  if (measureHeld === on) return;
  assignMeasureHeld(on);
  if (on) scheduleMeasurements();
  else clearMeasurements();
  /* 四个连线点只在按住 Alt 时出现，这里跟着开关即时重画 */
  updatePorts();
}

export function clearMeasurements() {
  if (measureFrame) {
    cancelAnimationFrame(measureFrame);
    setMeasureFrame(0);
  }
  if (ui?.measureLayer) ui.measureLayer.textContent = "";
}

export function scheduleMeasurements() {
  if (!measureHeld || measureFrame) return;
  setMeasureFrame(requestAnimationFrame(() => {
    setMeasureFrame(0);
    drawMeasurements();
  }));
}

/* 选中的块到四周最近面板的空隙：左右要求竖向有投影重叠，上下要求横向有重叠，
   只量真正“挨着的那一排/那一列”，不给斜对角硬拉一条线 */
export function drawMeasurements() {
  const layer = ui?.measureLayer;
  if (!layer) return;
  layer.textContent = "";
  if (!measureHeld || !active || !current || editingId) return;
  const id = loneSelected();
  if (!id) return;
  const item = findItem(id);
  const el = itemEls.get(id);
  if (!item || !el || item.type === "connector" || item.type === "line" || item.type === "arrow") return;
  const sel = itemBounds(item, el);
  const nearest = { left: null, right: null, top: null, bottom: null };
  for (const other of current.items) {
    if (other.id === id || other.type === "connector" || other.type === "line" || other.type === "arrow") continue;
    const otherEl = itemEls.get(other.id);
    if (!otherEl) continue;
    const b = itemBounds(other, otherEl);
    const overY = Math.min(sel.y + sel.h, b.y + b.h) - Math.max(sel.y, b.y);
    const overX = Math.min(sel.x + sel.w, b.x + b.w) - Math.max(sel.x, b.x);
    if (overY > 1) {
      const at = (Math.max(sel.y, b.y) + Math.min(sel.y + sel.h, b.y + b.h)) / 2;
      const leftGap = sel.x - (b.x + b.w);
      if (leftGap >= 0 && (!nearest.left || leftGap < nearest.left.gap)) {
        nearest.left = { gap: leftGap, b, at };
      }
      const rightGap = b.x - (sel.x + sel.w);
      if (rightGap >= 0 && (!nearest.right || rightGap < nearest.right.gap)) {
        nearest.right = { gap: rightGap, b, at };
      }
    }
    if (overX > 1) {
      const at = (Math.max(sel.x, b.x) + Math.min(sel.x + sel.w, b.x + b.w)) / 2;
      const topGap = sel.y - (b.y + b.h);
      if (topGap >= 0 && (!nearest.top || topGap < nearest.top.gap)) {
        nearest.top = { gap: topGap, b, at };
      }
      const bottomGap = b.y - (sel.y + sel.h);
      if (bottomGap >= 0 && (!nearest.bottom || bottomGap < nearest.bottom.gap)) {
        nearest.bottom = { gap: bottomGap, b, at };
      }
    }
  }

  /* 世界坐标换成屏幕坐标再画；两头的刻度由 CSS 伪元素补 */
  const ruler = (kind, from, to, gap) => {
    const a = worldToStage(from.x, from.y);
    const c = worldToStage(to.x, to.y);
    const line = document.createElement("div");
    line.className = `canvas-measure-line canvas-measure-${kind}`;
    if (kind === "h") {
      line.style.left = `${Math.min(a.x, c.x)}px`;
      line.style.top = `${a.y}px`;
      line.style.width = `${Math.abs(c.x - a.x)}px`;
    } else {
      line.style.left = `${a.x}px`;
      line.style.top = `${Math.min(a.y, c.y)}px`;
      line.style.height = `${Math.abs(c.y - a.y)}px`;
    }
    const label = document.createElement("span");
    label.className = "canvas-measure-label";
    label.textContent = String(Math.round(gap));
    label.style.left = `${(a.x + c.x) / 2}px`;
    label.style.top = `${(a.y + c.y) / 2}px`;
    layer.append(line, label);
  };

  if (nearest.left) {
    ruler(
      "h",
      { x: nearest.left.b.x + nearest.left.b.w, y: nearest.left.at },
      { x: sel.x, y: nearest.left.at },
      nearest.left.gap,
    );
  }
  if (nearest.right) {
    ruler(
      "h",
      { x: sel.x + sel.w, y: nearest.right.at },
      { x: nearest.right.b.x, y: nearest.right.at },
      nearest.right.gap,
    );
  }
  if (nearest.top) {
    ruler(
      "v",
      { x: nearest.top.at, y: nearest.top.b.y + nearest.top.b.h },
      { x: nearest.top.at, y: sel.y },
      nearest.top.gap,
    );
  }
  if (nearest.bottom) {
    ruler(
      "v",
      { x: nearest.bottom.at, y: sel.y + sel.h },
      { x: nearest.bottom.at, y: nearest.bottom.b.y },
      nearest.bottom.gap,
    );
  }
}

/* 工具单击落块的默认尺寸：矩形/圆形 100×100、直线/箭头长 100、文字面板 150×100。 */
const TOOL_SHAPE_WIDTH = 100;
const TOOL_SHAPE_HEIGHT = 100;
const TOOL_LINE_LENGTH = 100;
const TOOL_TEXT_WIDTH = 150;
const TOOL_TEXT_HEIGHT = 100;

export function startDraw(e) {
  const start = clientToWorld(e.clientX, e.clientY);
  /* 矩形/圆形/直线/箭头/文字：选中工具后在画布上单击一次就落一块默认大小的面板，
     位置以鼠标点击点为中心，不用拖。落完工具自动交回选择态，新块保持选中，
     马上就能继续挪、拉手柄、调样式；文字直接进入输入。 */
  if (tool === "rect" || tool === "ellipse" || tool === "line" || tool === "arrow" || tool === "text") {
    e.preventDefault();
    let item = null;
    if (tool === "rect" || tool === "ellipse") {
      item = makeBox(
        tool,
        start.x - TOOL_SHAPE_WIDTH / 2,
        start.y - TOOL_SHAPE_HEIGHT / 2,
        start.x + TOOL_SHAPE_WIDTH / 2,
        start.y + TOOL_SHAPE_HEIGHT / 2,
      );
    } else if (tool === "line" || tool === "arrow") {
      item = makeLine(tool, start.x - TOOL_LINE_LENGTH / 2, start.y, start.x + TOOL_LINE_LENGTH / 2, start.y);
    } else {
      item = makeText(
        start.x - TOOL_TEXT_WIDTH / 2,
        start.y - TOOL_TEXT_HEIGHT / 2,
        TOOL_TEXT_WIDTH,
        TOOL_TEXT_HEIGHT,
      );
    }
    const placed = placeBlock(item);
    if (!placed) return;
    setTool("select", true);
    if (placed.type === "text") startTextEdit(placed.id);
    return;
  }

  /* 画图工具仍按拖出的区域定画面大小 */
  let item = null;
  if (tool === "picture") item = makePicture(start.x, start.y, 0, 0);
  if (!item) {
    dropTool();
    return;
  }

  e.preventDefault();
  select(null);
  /* text 块不走 placeBlock，创建这一下自己夹 */
  clampXToPage(item);
  current.items.push(item);
  addItemElement(item);
  setDrag({
    kind: "draw",
    id: item.id,
    start,
    moved: false,
  });
}

export function startResize(handle, e) {
  /* 手柄只在单选时才画出来，所以这里拿到的必然是那一个 */
  const item = findItem(loneSelected());
  if (!item) return;
  const start = clientToWorld(e.clientX, e.clientY);
  if (handle.dataset.handle === "bend") {
    setDrag({
      kind: "bend",
      id: item.id,
      index: Number(handle.dataset.index),
      start,
      moved: false,
    });
    return;
  }
  if (handle.dataset.handle === "connect-end") {
    setDrag({
      kind: "connect-end",
      id: item.id,
      end: handle.dataset.end,
      fixedId: handle.dataset.end === "from" ? item.to.item : item.from.item,
      point: start,
      targetId: null,
    });
    ui.stage.classList.add("is-connecting");
    updatePorts();
    drawConnectPreview();
    return;
  }
  if (handle.dataset.handle === "endpoint") {
    setDrag({
      kind: "endpoint",
      id: item.id,
      end: handle.dataset.end,
      start,
      origin: { ...item },
      moved: false,
    });
    return;
  }
  /* 文字高度由内容撑开，item.h 可能过期；以当前渲染高度为缩放基准 */
  const el = itemEls.get(item.id);
  if (item.type === "text" && el) item.h = el.offsetHeight;
  /* 容器开始拖：先把此刻框内的块（含线/箭头）补上归属，resize 全程不再脱组误推 */
  if (isContainer(item)) claimContainerMembers(item);
  setDrag({
    kind: "resize",
    id: item.id,
    dir: handle.dataset.dir,
    start,
    origin: { ...item },
    aspect: item.w / Math.max(1, item.h),
    page: capturePagePin(item, el),
    /* 推挤四周面板：容器默认就推，普通面板按住 Shift 也推。
       Map 记每个邻居已推的偏移，每帧只补差额——拖动全程相对位置不变。 */
    pushed: isContainer(item) || e.shiftKey ? new Map() : null,
    moved: false,
  });
  ui.stage.classList.add("is-resizing");
}

export function onWindowPointerMove(e) {
  if (!active || !drag || !current) return;

  /* 平移用的是屏幕坐标，没有世界坐标起点；先处理，别去读 drag.start */
  if (drag.kind === "marquee") {
    const dx = e.clientX - drag.startClient.x;
    const dy = e.clientY - drag.startClient.y;
    if (!drag.moved && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
    drag.moved = true;
    /* 真拖起来才捕获指针：按下即捕获会把这次点击的 click / dblclick 改派到画布上，
       Ctrl+双击锁面板就认不到块。拖出窗口边界仍要收 move，所以在这里补一次。 */
    if (!drag.captured) {
      drag.captured = true;
      ui.stage.setPointerCapture?.(e.pointerId);
    }
    updateMarquee(drag, e.clientX, e.clientY);
    return;
  }

  if (drag.kind === "pan") {
    const dx = e.clientX - drag.startClient.x;
    const dy = e.clientY - drag.startClient.y;
    /* 点一下（手抖一两像素）不算拖视野：没走出死区就一帧都不挪。
       锁定的块按住是拖画布，所以这条在「点锁定面板」时最容易被看到——
       以前按一下就整屏偏几像素，看着像画面在晃。 */
    if (!drag.moved && Math.abs(dx) <= PAN_SLOP_PX && Math.abs(dy) <= PAN_SLOP_PX) return;
    drag.moved = true;
    /* 真拖起来才提升合成层：光按一下不动，提升会触发一次重栅格化，整屏抖一下 */
    ui.stage.classList.add("is-panning");
    /* 走增量：固定宽度下 applyCamera 会把 x 夹在页面附近，若用 origin + 总位移，
       夹住后下一帧又从旧 origin 重算，会把夹掉的部分吐回来（边界处回弹）。
       每帧以「当前已夹过的相机」为基准推进，y 无约束、同样处理无妨。 */
    const stepX = e.clientX - (drag.lastClient ? drag.lastClient.x : drag.startClient.x);
    const stepY = e.clientY - (drag.lastClient ? drag.lastClient.y : drag.startClient.y);
    drag.lastClient = { x: e.clientX, y: e.clientY };
    current.camera.x += stepX;
    current.camera.y += stepY;
    applyCamera();
    return;
  }

  if (drag.kind === "paint") {
    onPaintPointerMove(e);
    return;
  }

  if (drag.kind === "connect" || drag.kind === "connect-end") {
    drag.point = clientToWorld(e.clientX, e.clientY);
    const exclude = drag.kind === "connect" ? [drag.from.item] : [drag.fixedId];
    const hit = connectHit(e, exclude);
    drag.targetSide = hit ? hit.side : null;
    if (setConnectTarget(hit ? hit.id : null)) updatePorts();
    drawConnectPreview();
    return;
  }

  const point = clientToWorld(e.clientX, e.clientY);
  /* resize 的吸附线留到 updateSelection() 之后再画，免得选中框刷新把它盖掉/清掉 */
  let snapGuides = null;
  let dx = point.x - drag.start.x;
  let dy = point.y - drag.start.y;
  /* 整块拖动要先走出一点死区才算「真的在拖」：手按下去那零点几像素的抖动
     不能算数，否则按下瞬间就会触发吸附，把块吸到别块边上又弹回来。 */
  const moveSlop = drag.kind === "move" ? MOVE_SLOP_PX / Math.max(0.01, current.camera.scale) : 0.5;
  if (!drag.moved && (Math.abs(dx) > moveSlop || Math.abs(dy) > moveSlop)) {
    drag.moved = true;
    /* 面板真的被挪动/改尺寸了：收起单选浮条，拖动期间不再追着面板跑 */
    if (drag.kind === "move" || drag.kind === "resize" || drag.kind === "endpoint" || drag.kind === "bend") {
      hideSingleToolbarForMove();
    }
  }

  /* 整组挪位：单选就一个成员，多选把选中的都按各自起点平移同样的距离 */
  if (drag.kind === "move") {
    /* 还没走出死区：原地不动，既不吸附也不位移（松手时也就没有「跳一下」可看） */
    if (!drag.moved) {
      drawSnapGuides([]);
      return;
    }
    /* 同上：走出死区才把块提到合成层 */
    ui.stage.classList.add("is-moving");
    let offsetX = dx;
    let offsetY = dy;
    /* Shift 起拖 = 推动同方向的所有面板，不再锁轴；没按 Shift 才是锁一个轴 */
    let onlyAxis = null;
    if (!drag.push && e.shiftKey) {
      onlyAxis = Math.abs(offsetX) >= Math.abs(offsetY) ? "x" : "y";
      if (onlyAxis === "x") offsetY = 0;
      else offsetX = 0;
    }
    /* 拖拽整组：先咬别的面板，没咬上再吸 24px 网格（键盘微调不走网格） */
    const snapped = snapOffset(drag.group, offsetX, offsetY, onlyAxis, true);
    /* 固定宽度：整组按外接框夹回页内，再落到各成员的坐标上 */
    snapped.dx = clampGroupDx(drag.group, snapped.dx, true);
    for (const member of drag.group) {
      member.item.x = member.origin.x + snapped.dx;
      member.item.y = member.origin.y + snapped.dy;
      if (member.item.type === "line" || member.item.type === "arrow") {
        member.item.x2 = member.origin.x2 + snapped.dx;
        member.item.y2 = member.origin.y2 + snapped.dy;
      }
      /* 拖动期间不写 left/top（那会重排、重绘整块内容，画面块几万条 SVG 时每帧都在重新栅格化），
         用 transform 平移——只走合成层；松手时再落回 left/top */
      member.el.style.transform = `translate3d(${snapped.dx}px, ${snapped.dy}px, 0)`;
    }
    /* Shift 推动：移动方向前方的整列/整排面板跟着走同样的距离，
       每帧只补「相对起点总位移 - 已推量」的差额，全程保持相对位置不变。 */
    if (drag.push) {
      const origin = dragBounds(drag.group, 0, 0);
      if (origin) pushAroundMove(drag.group, snapped.dx, snapped.dy, origin, drag.push);
    }
    drawSnapGuides(snapped.guides);
    /* 挪位时的左上角坐标角标：以这组面板此刻的实际外接框为准（单选即该面板自身） */
    const movedBounds = dragBounds(drag.group, snapped.dx, snapped.dy);
    if (movedBounds) showMovePos(movedBounds);
    /* 选中框和端口本来就长在块自己身上，跟着块一起走；可见的线/箭头端点圈在 stage
       独立图层里，得单独补一步位置。走完整 updateSelection 会拆建所有选中框，太卡。 */
    refreshConnectors();
    updatePorts();
    syncLineEndpointVisuals(drag.group.map((member) => member.item));
    refreshMinimap();
    scheduleMeasurements();
    /* 拖着单曲面板经过歌单面板时，给歌单面板一圈落点提示 */
    if (drag.group?.length && drag.group.every((member) => member.item.type === "audio")) {
      const ignore = new Set(drag.group.map((member) => member.item.id));
      syncPlaylistDropHover(e, true, ignore);
    } else {
      syncPlaylistDropHover(e, false);
    }
    return;
  }

  const item = findItem(drag.id);
  if (!item) return;
  const el = itemEls.get(item.id);
  if (!el) return;

  if (drag.kind === "bend-insert") {
    /* 手一抖不算拖：超过 3px 才真插折点 */
    if (Math.hypot(dx, dy) < 3) return;
    const anchor = nearestPathPoint(el, point);
    const geometry = connectorGeometry(item, boundsOfItem);
    if (!anchor || !geometry) return;
    /* 第一次拖线身：先把当前自动折线的拐点原样收下，插折点那一刻形状不跳；
       曲线没有现成拐点，只能从头排 */
    const points = item.points?.length
      ? [...item.points]
      : item.shape === "curve"
        ? []
        : (geometry.vertices || []).slice(1, -1);
    if (points.length >= CONNECTOR_MAX_POINTS) return;
    const index = bendInsertIndex([geometry.a, ...points, geometry.b], anchor);
    points.splice(index, 0, anchor);
    item.points = points;
    drag.moved = true;
    drag.kind = "bend";
    drag.index = index;
    drag.start = { ...anchor };
    hideSingleToolbarForMove();
    syncConnector(item);
    updateSelection();
    return;
  }

  if (drag.kind === "bend") {
    if (!item.points?.[drag.index]) return;
    item.points[drag.index] = { x: point.x, y: point.y };
    syncConnector(item);
    updateSelection();
    return;
  }

  if (drag.kind === "endpoint") {
    /* 拖的是哪一头，另一端就是吸角度的原点；角度没咬住时再试网格点 */
    const origin = drag.end === "a" ? { x: item.x2, y: item.y2 } : { x: item.x, y: item.y };
    const snapped = snapLineAngle(origin, point);
    const gridSnap = snapped ? null : snapPointToGrid(point);
    const target = snapped ? snapped.point : gridSnap ? gridSnap.point : point;
    if (drag.end === "a") {
      item.x = target.x;
      item.y = target.y;
    } else {
      item.x2 = target.x;
      item.y2 = target.y;
    }
    drawSnapGuides(snapped ? [snapped.guide] : gridSnap ? [gridSnap.guide] : []);
  } else if (drag.kind === "draw") {
    if (
      item.type === "rect" ||
      item.type === "ellipse" ||
      item.type === "picture"
    ) {
      item.x = Math.min(drag.start.x, point.x);
      item.y = Math.min(drag.start.y, point.y);
      item.w = Math.max(1, Math.abs(dx));
      item.h = Math.max(1, Math.abs(dy));
    } else if (item.type === "line" || item.type === "arrow") {
      /* 画的时候也吸：起点在按下处，鼠标离 45° 的倍数足够近就咬住 */
      const snapped = snapLineAngle({ x: item.x, y: item.y }, point);
      const target = snapped ? snapped.point : point;
      item.x2 = target.x;
      item.y2 = target.y;
      drawSnapGuides(snapped ? [snapped.guide] : []);
    } else if (item.type === "text") {
      /* 文字块拖出矩形：按下处是起点，往右下方拖出宽高 */
      item.x = Math.min(drag.start.x, point.x);
      item.y = Math.min(drag.start.y, point.y);
      item.w = Math.max(40, Math.abs(dx));
      item.minH = Math.max(32, Math.abs(dy));
    }
    /* 从页面外起笔画、或拖出右边界：都把这块收回页内 */
    clampXToPage(item);
  } else if (drag.kind === "resize") {
    const origin = drag.origin;
    const snapped = snapResize(drag, dx, dy);
    dx = snapped.dx;
    dy = snapped.dy;
    if (item.type === "image") {
      if (drag.dir === "n" || drag.dir === "s") {
        /* 上下边拖：以高度为准等比缩放，水平居中，免得图被拉变形 */
        const h = Math.max(8, drag.dir === "n" ? origin.h - dy : origin.h + dy);
        const w = h * drag.aspect;
        item.w = w;
        item.h = h;
        item.x = origin.x + (origin.w - w) / 2;
        item.y = drag.dir === "n" ? origin.y + origin.h - h : origin.y;
      } else {
        const width =
          drag.dir.includes("e") ? origin.w + dx : origin.w - dx;
        const w = Math.max(8, width);
        const h = w / drag.aspect;
        item.w = w;
        item.h = h;
        item.x = drag.dir.includes("w") ? origin.x + origin.w - w : origin.x;
        item.y = drag.dir.includes("n") ? origin.y + origin.h - h : origin.y;
      }
    } else if (item.type === "text") {
      /* 拖角：左右改宽度，上下改块高（固定高度，内容超出在块内滚）。
         高度起算用 minH —— 它现在就是文字块的显示高度。 */
      let w = origin.w;
      if (drag.dir.includes("e")) w = Math.max(40, origin.w + dx);
      if (drag.dir.includes("w")) w = Math.max(40, origin.w - dx);
      item.w = w;
      item.x = drag.dir.includes("w") ? origin.x + origin.w - w : origin.x;

      const baseH = origin.minH > 0 ? origin.minH : origin.h;
      let h = baseH;
      if (drag.dir.includes("s")) h = Math.max(32, baseH + dy);
      if (drag.dir.includes("n")) h = Math.max(32, baseH - dy);
      item.minH = h;
      item.h = h;
      item.y = drag.dir.includes("n") ? origin.y + baseH - h : origin.y;
    } else {
      /* 每类面板拖角的地板：拉到这块自己的最小尺寸就不动了 */
      const min = RESIZE_MIN[item.type] || { w: 8, h: 8 };
      if (drag.dir.includes("e")) item.w = Math.max(min.w, origin.w + dx);
      if (drag.dir.includes("w")) {
        const w = Math.max(min.w, origin.w - dx);
        item.x = origin.x + origin.w - w;
        item.w = w;
      }
      if (drag.dir.includes("s")) item.h = Math.max(min.h, origin.h + dy);
      if (drag.dir.includes("n")) {
        const h = Math.max(min.h, origin.h - dy);
        item.y = origin.y + origin.h - h;
        item.h = h;
      }
      /* 手动拉过就别再自动按视频比例改了（自动改只在第一次拿到元数据时发生） */
      if (item.type === "video") item.sized = true;
      /* 跳转面板默认宽度跟着文字走；只拖上下高度时继续自适应，拖到左右边才记为手动宽度 */
      if (item.type === "link" && (drag.dir.includes("e") || drag.dir.includes("w"))) {
        item.manualWidth = true;
      }
    }
    /* 往左拉出页面时把块整体推回来，宽度保持用户拖出来的值 */
    clampXToPage(item);
    /* 拖到最小尺寸后继续缩，面板已经卡住不动了，但吸附仍按鼠标位置算，
       会把虚线吸到面板里面去；只保留和面板真实边缘/真实尺寸对得上的辅助线 */
    if (snapped.guides.length) {
      const tolerance = 0.6;
      snapGuides = snapped.guides.filter((guide) => {
        if (guide.axis === "angle" || guide.axis === "point") return true;
        if (guide.tight) {
          /* 等宽/等高尺子：横线量的是参照块宽度，竖线量的是参照块高度 */
          const measured = Math.abs(guide.to - guide.from);
          const actual = guide.axis === "y" ? item.w : item.h;
          return Math.abs(measured - actual) <= tolerance;
        }
        if (guide.axis === "x") {
          const edge = drag.dir.includes("w")
            ? item.x
            : drag.dir.includes("e")
              ? item.x + item.w
              : null;
          return edge !== null && Math.abs(edge - guide.at) <= tolerance;
        }
        if (guide.axis === "y") {
          const edge = drag.dir.includes("n")
            ? item.y
            : drag.dir.includes("s")
              ? item.y + item.h
              : null;
          return edge !== null && Math.abs(edge - guide.at) <= tolerance;
        }
        return false;
      });
    }
  }

  /* 书页钉在起始尺寸上，容器的真实尺寸才不会把它撑到掉帧；拉满靠 transform */
  if (drag.page) pinEbookPage(drag.page);
  syncItemElement(el, item);
  /* 容器 resize：被拖那条边外侧的同一行/列面板跟着让位，缩小则跟回来。
     放在 sync 之后，moveMembers 量容器框才拿到新尺寸。 */
  if (drag.kind === "resize" && drag.pushed) {
    pushAroundResize(
      item,
      drag.dir,
      { x: item.x, y: item.y, w: item.w, h: item.h },
      drag.origin,
      drag.pushed,
    );
  }
  /* 生图面板拉过高度：记住这是手动尺寸，提示词超出时在框里滚，不再自动长高。
     这个标记要跟着块存进画布文件——只放 dataset 的话重开画布就丢，面板又会被撑高 */
  if (item.type === "gen") {
    el.dataset.userResized = "1";
    item.manualSize = true;
    fitGenPrompt(item.id, el.querySelector(".canvas-gen-prompt"), false);
  }
  if (drag.page) stretchEbookPage(drag.page);
  if (item.type === "text") {
    item.h = el.offsetHeight;
    /* 内容把块撑得比目标高时，拖上边要贴住底边重算 y */
    if (drag.kind === "resize" && drag.dir.includes("n")) {
      item.y = drag.origin.y + drag.origin.h - item.h;
      syncItemElement(el, item);
    }
  }
  updateSelection();
  /* 缩放尺寸角标最后跟：宽高以这一帧面板实际落下的值为准 */
  if (drag.kind === "resize") showResizeSize(item, drag.dir);
  /* 吸附提示线最后画：选中框/端口/连接线刷新都在它之前，线不会被顺手清掉 */
  if (snapGuides) drawSnapGuides(snapGuides);
}

export function onWindowPointerUp(e) {
  settlePointerUp(e);
}

export function settlePointerUp(e) {
  if (!drag || !current) return;
  const finished = drag;
  setDrag(null);
  ui.stage.classList.remove("is-panning", "is-moving", "is-resizing");
  drawSnapGuides([]);
  /* 松手后尺寸角标/挪位坐标多停一会儿再淡出；其它手势收尾时直接把角标收掉 */
  if (finished.kind === "resize") fadeResizeSize();
  else hideResizeSize();
  if (finished.kind === "move" && finished.moved) fadeMovePos();
  else hideMovePos();
  if (finished.kind === "paint") {
    finishPaint(finished);
    return;
  }
  if (e) {
    const hit = connectHit(e, []);
    if (hit) setHoverId(hit.id);
    /* 以松手瞬间的位置为准，避免最后一次移动事件之后又挪到端口上 */
    if (hit && (finished.kind === "connect" || finished.kind === "connect-end")) {
      const exclude = finished.kind === "connect" ? finished.from.item : finished.fixedId;
      if (hit.id !== exclude) {
        finished.targetId = hit.id;
        finished.targetSide = hit.side;
      }
    }
  }
  updatePorts();
  const item = finished.id ? findItem(finished.id) : null;
  if (finished.page && item) {
    /* 拖拽期间书页只是被「画」成目标大小，松手这一下才真给它换尺寸，正文重新排版 */
    const el = itemEls.get(item.id);
    releaseEbookPage(finished.page);
    if (el) syncItemElement(el, item);
  }

  if (finished.kind === "marquee") {
    finishMarquee(finished);
    return;
  }
  if (finished.kind === "pan") {
    if (finished.moved) scheduleCameraSave();
    else if (finished.linkJump) void followLink(finished.linkJump);
    return;
  }
  if (finished.kind === "connect") {
    finishConnect(finished);
    return;
  }
  if (finished.kind === "connect-end") {
    finishConnectEnd(finished);
    return;
  }
  if (!item) {
    /* 拖到一半这块没了（切画布/被别处删掉）：手势没有收尾，工具也得自己退回去 */
    dropTool();
    return;
  }

  if (finished.kind === "draw") {
    if (item.type === "text") {
      if (!finished.moved) {
        item.x = finished.start.x;
        item.y = finished.start.y;
        item.w = TEXT_DEFAULT_WIDTH;
        item.minH = TEXT_DEFAULT_WIDTH;
      }
      syncItemElement(itemEls.get(item.id), item);
      setTool("select", true);
      select(item.id);
      scheduleItemsSave();
      startTextEdit(item.id);
      return;
    }
    const tooSmall =
      item.type === "line" || item.type === "arrow"
        ? Math.hypot(item.x2 - item.x, item.y2 - item.y) < 3
        : item.type === "picture"
          ? item.w < PICTURE_MIN_WIDTH || item.h < PICTURE_MIN_HEIGHT
          : item.w < 4 || item.h < 4;
    if (!finished.moved || tooSmall) {
      removeItemFromDom(item.id);
      const index = current.items.indexOf(item);
      if (index >= 0) current.items.splice(index, 1);
      select(null);
      setTool("select");
      return;
    }
    setTool("select", true);
    select(item.id);
    /* 画面块拖得太小不回收，给个能画的地板：它是拿来画东西的，不是装饰 */
    if (item.type === "picture") {
      item.w = Math.max(PICTURE_MIN_WIDTH, item.w);
      item.h = Math.max(PICTURE_MIN_HEIGHT, item.h);
      syncItemElement(itemEls.get(item.id), item);
    }
    /* 生图面板同理：地板是给上面那块取景窗留的，再小就没法看正在长的图 */
    if (item.type === "gen") {
      item.w = Math.max(GEN_MIN_WIDTH, item.w);
      item.h = Math.max(GEN_MIN_HEIGHT, item.h);
      syncItemElement(itemEls.get(item.id), item);
    }
    scheduleItemsSave();
    return;
  }

  /* 只是点了一下（没走出死区）：把可能残留的拖影一起擦掉，块留在原地；
     跳转面板这一下就是超链接的单击，擦完拖影再走跳转 */
  if (!finished.moved && finished.kind === "move" && finished.group) {
    for (const member of finished.group) {
      if (member.el) member.el.style.transform = "";
    }
  }
  if (!finished.moved && finished.linkJump) {
    void followLink(finished.linkJump);
    return;
  }
  if (!finished.moved) return;
  /* 把单曲面板拖到歌单面板上松手 = 复制一首进歌单，原单曲面板留在原地不动 */
  if (finished.kind === "move" && finished.group && e) {
    const onlyAudio =
      finished.group.length > 0 && finished.group.every((member) => member.item.type === "audio");
    if (onlyAudio) {
      const ignore = new Set(finished.group.map((member) => member.item.id));
      const target = playlistDropTargetAt(e.clientX, e.clientY, ignore);
      syncPlaylistDropHover(e, false);
      if (target) {
        for (const member of finished.group) {
          member.item.x = member.origin.x;
          member.item.y = member.origin.y;
          if (member.el) {
            member.el.style.transform = "";
            syncItemElement(member.el, member.item);
          }
        }
        syncLineEndpointVisuals(finished.group.map((member) => member.item));
        scheduleItemsSave();
        void copyAudioPanelsToPlaylist(
          target.item,
          finished.group.map((member) => member.item),
        );
        return;
      }
    }
  }
  /* 拖动期间的 transform 偏移在这里落回 left/top */
  if (finished.kind === "move" && finished.group) {
    for (const member of finished.group) {
      if (!member.el) continue;
      member.el.style.transform = "";
      syncItemElement(member.el, member.item);
    }
    /* 松手后把独立图层的端点圈也落到最终位置，别停在拖动前的旧坐标 */
    syncLineEndpointVisuals(finished.group.map((member) => member.item));
  }
  /* 拖完重算这几块的容器归属：拖出就脱组、拖进就入组，重叠区各认各的 */
  if (finished.kind === "move" && finished.group) {
    reassignContainerOwners(finished.group.map((member) => member.item));
  } else if (finished.kind === "resize") {
    reassignContainerOwners([item]);
  }
  scheduleItemsSave();
}
