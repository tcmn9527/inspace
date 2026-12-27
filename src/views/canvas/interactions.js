/* 从 canvas.js 拆出：interactions */

import { moveGroup } from "./layout.js";
import { blurFieldOutside } from "./field-focus.js";
import { active, beginMarquee, blurMinimapFocus, clientToWorld, commitEditing, current, drag, dropTool, edgeLabelEditor, editingId, fileEditor, findItem, isContainer, select, selectedIds, setDrag, startDraw, suppressSingleToolbarFor, toggleSingleToolbarFor, tool } from "../canvas.js";

/* ---------- 指针交互 ---------- */

/* 命中优先级：块层压在连线层上面，容器矩形的填充会把框里的线盖住，
   点线永远落在容器上。命中容器时再翻一遍命中栈找底下的连线，有就按命中线算。 */
export function stageTargetAt(e) {
  const target = e.target.closest?.(".canvas-item, .canvas-connector");
  if (!target || !target.classList.contains("canvas-item")) return target;
  const item = findItem(target.dataset.id);
  if (!item || !isContainer(item)) return target;
  const edge = document
    .elementsFromPoint(e.clientX, e.clientY)
    .map((el) => el.closest?.(".canvas-connector"))
    .find(Boolean);
  return edge || target;
}

export function onStagePointerDown(e) {
  if (!active || !current) return;
  /* 右键/中键起不成画，武装着的工具也一并退回默认 */
  if (e.button !== 0) {
    dropTool();
    return;
  }
  /* 文件卡右上角的「编辑/浏览」开关：点它是切换，不选中、不拖块 */
  if (e.target.closest?.(".canvas-file-toggle")) {
    e.preventDefault();
    return;
  }
  /* 跳转面板右上角的编辑柄：只选中出浮条，不交给画布起拖，也不触发单击跳转 */
  if (e.target.closest?.(".canvas-link-edit")) {
    e.preventDefault();
    return;
  }
  /* 全屏时画面还挂在原来那个块上，事件会顺着 DOM 冒泡回画布：
     这时点的是影片，不是画布，别去挪那块的位置 */
  if (document.fullscreenElement) {
    dropTool();
    return;
  }
  /* 右下角鸟瞰窗自己管自己的按下（拖视窗/点跳/收起），别当成画布平移 */
  if (e.target.closest?.(".canvas-minimap, .canvas-minimap-key")) {
    dropTool();
    return;
  }
  /* 回到画布上操作，方向键就不再是挪视野 */
  blurMinimapFocus();
  /* 连线文字的输入框自己收指针：选字、挪光标，不是平移画布 */
  if (edgeLabelEditor && e.target === edgeLabelEditor.input) {
    dropTool();
    return;
  }
  const target = stageTargetAt(e);

  /* 文本块的编辑框里按下是给输入框的：选字、拖滚动条，不该顺手把这块拖走 */
  if (fileEditor && target?.dataset.id === fileEditor.itemId) {
    /* 标题行、缩放手柄这些「卡片自己的壳」按下时别抢焦点：
       正文一失焦就会被当成离开编辑。正文区不拦，拦了就没法放光标选字。 */
    if (e.target.closest?.(".canvas-file-head, .canvas-handle")) e.preventDefault();
    dropTool();
    return;
  }

  /* 文件卡里能选中文字的预览区（DOCX 正文、文本/Markdown/CSV 预览）：
     在正文上按住是选字、复制，不是挪卡片；移动交给卡片头部（.canvas-file-head）。
     PDF 是位图、本来就选不了字，照旧整块可拖。这里提前 return、不碰
     e.preventDefault()，好让浏览器的原生文字选区正常生效。 */
  if (target && e.target.closest?.(".canvas-file-docx, .canvas-file-preview, .canvas-file-xlsx, .canvas-file-pptx")) {
    const id = target.dataset.id;
    const alreadySelected = Boolean(id) && selectedIds.has(id);
    if (id && !alreadySelected) select(id);
    if (alreadySelected && selectedIds.size === 1) toggleSingleToolbarFor(id);
    return;
  }

  if (editingId) {
    if (target && target.dataset.id === editingId) {
      dropTool();
      return;
    }
    commitEditing();
  }

  /* Ctrl/⌘ 按住时进入框选：起点在块上或空白都一样，拖动拉框；不拖仍是 Ctrl 点击加选 */
  if ((e.ctrlKey || e.metaKey) && !e.altKey && tool === "select") {
    e.preventDefault();
    blurFieldOutside(e.target);
    /* 指针捕获要等真的拖起来再做（见 alt-measure 的 marquee 分支）：按下就捕获的话，
       后面那次 click / dblclick 会被改派到画布上，Ctrl+双击锁面板就落不到块上了 */
    setDrag(beginMarquee(e, target?.dataset.id || null));
    return;
  }

  if (!target) {
    /* 点在空白处也算离开输入框：提示词框还亮着、光标还在里面，不合常理 */
    blurFieldOutside(e.target);
    if (tool === "select") {
      select(null);
      setDrag({
        kind: "pan",
        startClient: { x: e.clientX, y: e.clientY },
        origin: { x: current.camera.x, y: current.camera.y },
        moved: false,
      });
    } else {
      startDraw(e);
    }
    return;
  }

  e.preventDefault();
  /* preventDefault 连「按下即失焦」一起掐掉了，按别的块时手动收掉输入框 */
  blurFieldOutside(e.target);
  const item = findItem(target.dataset.id);
  if (!item) {
    dropTool();
    return;
  }
  /* Ctrl/⌘ 点只做加减选，不顺手起拖：手一抖整组就跑了 */
  if (e.ctrlKey || e.metaKey) {
    select(item.id, true);
    dropTool();
    return;
  }
  /* 点集合里的块保持多选（整组就是这么拖走的），点集合外的块才换成单选它 */
  const alreadySelected = selectedIds.has(item.id);
  /* 跳转面板走超链接语义：未选中时也允许一下单击直接跳，所以按下先把浮条压住、
     真正拖起来再按移动处理；单击没拖动时由 settlePointerUp 调 followLink。
     其它面板维持「再点已选面板保持浮条显示」的规则。 */
  const plainLinkClick =
    item.type === "link" && tool === "select" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
  if (plainLinkClick) {
    if (!alreadySelected) {
      select(item.id);
      suppressSingleToolbarFor(item.id);
    }
  } else {
    if (!alreadySelected) select(item.id);
    /* 单选着同一块再按下去：浮条保持显示，不因再次单击收起；刚换选的块照常露出 */
    if (alreadySelected && selectedIds.size === 1) toggleSingleToolbarFor(item.id);
  }

  if (tool !== "select") {
    startDraw(e);
    return;
  }
  /* 锁住的块拖不动它自己（能点选、能右键）。按住它拖分两种：
     - 它在一个没锁的容器里：拖的是整个容器，容器和里面的块一起走；
     - 否则挪视野：锁的是块，不是画布，铺满画面的锁定面板就成了可抓的一整张底。
     点一下（没拖动）仍然只是选中，不产生位移。 */
  if (item.locked) {
    const owner = item.containerId ? findItem(item.containerId) : null;
    if (owner && isContainer(owner) && !owner.locked) {
      if (!selectedIds.has(owner.id)) select(owner.id);
      setDrag({
        kind: "move",
        id: owner.id,
        group: moveGroup(),
        start: clientToWorld(e.clientX, e.clientY),
        /* 按住 Shift 起拖：同方向的所有面板跟着走、保持相对位置 */
        push: e.shiftKey ? new Map() : null,
        moved: false,
        linkJump: plainLinkClick ? item.id : "",
      });
      return;
    }
    setDrag({
      kind: "pan",
      startClient: { x: e.clientX, y: e.clientY },
      origin: { x: current.camera.x, y: current.camera.y },
      moved: false,
      linkJump: plainLinkClick ? item.id : "",
    });
    return;
  }
  /* 连线没有整条拖动；打开折点后，拖线身才会插一个折点跟着走 */
  if (item.type === "connector") {
    if (!item.bend) return;
    setDrag({
      kind: "bend-insert",
      id: item.id,
      start: clientToWorld(e.clientX, e.clientY),
      moved: false,
    });
    return;
  }
  if (editingId === item.id) return;

  const start = clientToWorld(e.clientX, e.clientY);
  setDrag({
    kind: "move",
    id: item.id,
    group: moveGroup(),
    start,
    /* 按住 Shift 起拖：同方向的所有面板跟着走、保持相对位置 */
    push: e.shiftKey ? new Map() : null,
    moved: false,
    linkJump: plainLinkClick ? item.id : "",
  });
}
