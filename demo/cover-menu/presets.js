/* 文件面板「设置封面」二级菜单 demo 的公共数据与渲染。
 * - 每种文件类型一套自己的预制封面（配色 / 装饰 / 图标不同）
 * - 每个类型各自记住当前选中的封面（含「自定义」）
 * - 页面上方切换文件类型，就能看到不同类型对应的预制封面
 */
(function () {
  "use strict";

  const TYPES = {
    text: {
      label: "文本文件",
      short: "文本",
      ext: "TXT",
      file: "1797354974417.md",
      meta: "0 B · MD",
      motif: "doc",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#2b6f85", "#0c2935"], ink: "#eaf7fb", acc: "#a7e7f5", decor: "band" },
        { name: "墨蓝稿纸", cat: "质感", bg: ["#163b52", "#08161f"], ink: "#e6f2f7", acc: "#7fd4ea", decor: "frame" },
        { name: "米白信笺", cat: "简约", bg: ["#f7f0e1", "#e3d5b8"], ink: "#3f3222", acc: "#b08a4f", decor: "lines" },
        { name: "樱粉随笔", cat: "清新", bg: ["#f8dfe7", "#e7b9c9"], ink: "#5a2a3d", acc: "#c25a83", decor: "dots" },
        { name: "森林手记", cat: "质感", bg: ["#245848", "#0c2a22"], ink: "#e5f5ee", acc: "#8fdcb9", decor: "rings" },
      ],
    },
    pdf: {
      label: "PDF 文档",
      short: "PDF",
      ext: "PDF",
      file: "年度报告.pdf",
      meta: "2.4 MB · PDF",
      motif: "pdf",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#9a3532", "#3a1215"], ink: "#fff1ea", acc: "#ffd6c5", decor: "band" },
        { name: "朱砂公文", cat: "质感", bg: ["#7c1f1e", "#2b0a0c"], ink: "#ffece6", acc: "#ffb199", decor: "rings" },
        { name: "学院蓝", cat: "质感", bg: ["#1f3560", "#0c1730"], ink: "#e8eefc", acc: "#a9c4ff", decor: "frame" },
        { name: "黑白论文", cat: "简约", bg: ["#f4f4f1", "#dcdcd6"], ink: "#1f2328", acc: "#4a5462", decor: "lines" },
        { name: "暮色画册", cat: "清新", bg: ["#4b3a72", "#1d1433"], ink: "#f1eaff", acc: "#d0b8ff", decor: "dots" },
      ],
    },
    docx: {
      label: "Word 文档",
      short: "文档",
      ext: "DOCX",
      file: "项目方案.docx",
      meta: "186 KB · DOCX",
      motif: "docx",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#3e62c4", "#182b60"], ink: "#f0f4ff", acc: "#ffe08a", decor: "band" },
        { name: "商务靛蓝", cat: "质感", bg: ["#1d2f6b", "#0a1330"], ink: "#eef2ff", acc: "#ffd166", decor: "frame" },
        { name: "琥珀备忘", cat: "清新", bg: ["#f3e3c3", "#d9bd8d"], ink: "#4a3418", acc: "#b07a2c", decor: "lines" },
        { name: "简洁白", cat: "简约", bg: ["#fbfbf9", "#e6e8ec"], ink: "#222a36", acc: "#3e62c4", decor: "frame" },
        { name: "墨绿合约", cat: "质感", bg: ["#1d4a3d", "#092019"], ink: "#e9f6f0", acc: "#93dfc0", decor: "rings" },
      ],
    },
    xlsx: {
      label: "Excel 表格",
      short: "表格",
      ext: "XLSX",
      file: "数据汇总.xlsx",
      meta: "64 KB · XLSX",
      motif: "sheet",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#117a5d", "#09362b"], ink: "#eafbf3", acc: "#a8f0ca", decor: "grid" },
        { name: "账本棕", cat: "质感", bg: ["#5d4326", "#241609"], ink: "#f6ead8", acc: "#e8b877", decor: "lines" },
        { name: "表格白", cat: "简约", bg: ["#f6f9f7", "#e0ebe5"], ink: "#1f3a2f", acc: "#1c8a68", decor: "grid" },
        { name: "天蓝清单", cat: "清新", bg: ["#dceefc", "#b7d8f3"], ink: "#17365a", acc: "#2f7fc4", decor: "dots" },
        { name: "炭黑数据", cat: "质感", bg: ["#22262b", "#0c0f12"], ink: "#e8eef2", acc: "#6fe0b4", decor: "rings" },
      ],
    },
    pptx: {
      label: "PPT 演示",
      short: "演示",
      ext: "PPTX",
      file: "产品发布.pptx",
      meta: "3.1 MB · PPTX",
      motif: "slides",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#b0532a", "#481912"], ink: "#fff2e6", acc: "#ffd28a", decor: "band" },
        { name: "演示橙", cat: "质感", bg: ["#c2410c", "#4a1503"], ink: "#fff5eb", acc: "#ffd08a", decor: "frame" },
        { name: "午夜蓝", cat: "质感", bg: ["#141b3c", "#060a1c"], ink: "#eaeeff", acc: "#8aa4ff", decor: "dots" },
        { name: "奶油黄", cat: "清新", bg: ["#fcf0cf", "#f0d795"], ink: "#4a3a12", acc: "#c28a1c", decor: "lines" },
        { name: "玫红舞台", cat: "清新", bg: ["#a32163", "#3d0a24"], ink: "#ffeaf4", acc: "#ff9ec7", decor: "rings" },
      ],
    },
    code: {
      label: "代码文件",
      short: "代码",
      ext: "JSON",
      file: "config.json",
      meta: "2 KB · JSON",
      motif: "code",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#24404f", "#091821"], ink: "#e7f8f0", acc: "#7ff0c1", decor: "band" },
        { name: "终端绿", cat: "质感", bg: ["#0b1b12", "#030a06"], ink: "#dcffe9", acc: "#5ef08e", decor: "none" },
        { name: "霓虹紫", cat: "质感", bg: ["#241240", "#0d0520"], ink: "#f1e6ff", acc: "#c79bff", decor: "dots" },
        { name: "极简灰", cat: "简约", bg: ["#f3f4f6", "#dcdfe4"], ink: "#1f2933", acc: "#3b82f6", decor: "lines" },
        { name: "深海青", cat: "清新", bg: ["#0b3540", "#041b21"], ink: "#e3f8fb", acc: "#5fd8e8", decor: "rings" },
      ],
    },
    epub: {
      label: "电子书",
      short: "电子书",
      ext: "EPUB",
      file: "长夜行.epub",
      meta: "1.2 MB · EPUB",
      motif: "book",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#147d74", "#0a3739"], ink: "#eafbf7", acc: "#aaf2e4", decor: "band" },
        { name: "墨绿书封", cat: "质感", bg: ["#153f33", "#071d16"], ink: "#f0f7ea", acc: "#d9c27a", decor: "frame" },
        { name: "羊皮纸", cat: "简约", bg: ["#f5ead2", "#e0cba4"], ink: "#463418", acc: "#9a743a", decor: "frame" },
        { name: "夜读蓝", cat: "质感", bg: ["#1b2a55", "#0a1230"], ink: "#e8eeff", acc: "#ffd88a", decor: "dots" },
        { name: "玫瑰书札", cat: "清新", bg: ["#f3d7dc", "#deb0bd"], ink: "#4c2030", acc: "#b34e6b", decor: "lines" },
      ],
    },
    media: {
      label: "音频文件",
      short: "音频",
      ext: "MP3",
      file: "夜航电台.mp3",
      meta: "8.6 MB · MP3",
      motif: "note",
      presets: [
        { name: "默认封面", cat: "简约", bg: ["#3d70b4", "#12284d"], ink: "#ebf4ff", acc: "#bcd9ff", decor: "band" },
        { name: "磁带蓝", cat: "质感", bg: ["#1e3a66", "#0a1730"], ink: "#eaf1ff", acc: "#ffb86b", decor: "frame" },
        { name: "黑胶黑", cat: "质感", bg: ["#1c1c1f", "#070708"], ink: "#f2f2f2", acc: "#ffcf6e", decor: "rings" },
        { name: "汽水粉", cat: "清新", bg: ["#f9dbe2", "#f0b6c6"], ink: "#562033", acc: "#d95b8a", decor: "dots" },
        { name: "夜行深蓝", cat: "质感", bg: ["#111f3b", "#050b1a"], ink: "#e6efff", acc: "#64e0d2", decor: "band" },
      ],
    },
  };

  const TYPE_ORDER = ["text", "pdf", "docx", "xlsx", "pptx", "code", "epub", "media"];

  const MOTIF = {
    doc: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M13 5.5h14.5L36 14v28.5H13z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M27.5 5.5V14H36" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M18.5 23h12M18.5 28.5h12M18.5 34h7.5" stroke="var(--acc)" stroke-width="1.9" stroke-linecap="round"/></svg>`,
    pdf: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M12 5.5h15.5L36 14v28.5H12z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M27.5 5.5V14H36" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M31 4h7v13l-3.5-2.6L31 17z" fill="var(--acc)"/><path d="M17.5 24h11M17.5 29.5h13M17.5 35h8" stroke="var(--acc)" stroke-width="1.9" stroke-linecap="round"/></svg>`,
    docx: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="10.5" y="5.5" width="27" height="37" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M16.5 14h10" stroke="var(--acc)" stroke-width="2.4" stroke-linecap="round"/><path d="M16.5 21h15M16.5 26h15M16.5 31h7.5M27 31h4.5M16.5 36h9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.75"/></svg>`,
    sheet: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="8.5" y="10" width="31" height="28" rx="3" stroke="currentColor" stroke-width="1.8"/><path d="M8.5 18.5h31" stroke="currentColor" stroke-width="1.6"/><path d="M18.5 18.5V38M28.5 18.5V38M8.5 28.5h31" stroke="currentColor" stroke-width="1.4" opacity="0.7"/><rect x="10.2" y="11.8" width="27.6" height="5.2" rx="1.5" fill="var(--acc)" opacity="0.85"/></svg>`,
    slides: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="7.5" y="10" width="33" height="23" rx="3.2" stroke="currentColor" stroke-width="1.8"/><path d="M19 38h10M24 33v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M15.5 25.5v-4M21.5 25.5V17M27.5 25.5v-6.5" stroke="var(--acc)" stroke-width="2.6" stroke-linecap="round"/></svg>`,
    code: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M17 15.5 7.5 24l9.5 8.5M31 15.5 40.5 24 31 32.5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M27 14l-6 20" stroke="var(--acc)" stroke-width="1.9" stroke-linecap="round"/></svg>`,
    book: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M11 9.5c4.5-1.5 9-1.4 13 1 4-2.4 8.5-2.5 13-1v26c-4.5-1.5-9-1.4-13 1-4-2.4-8.5-2.5-13-1z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M24 10.5v26" stroke="currentColor" stroke-width="1.8"/><path d="M15 17.5h5.5M15 23h5.5M15 28.5h4M27.5 17.5H33" stroke="var(--acc)" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    note: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M19 30.5V16l15-3.2v14.5" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="15.6" cy="31" r="3.6" stroke="var(--acc)" stroke-width="1.9"/><circle cx="30.6" cy="27.8" r="3.6" stroke="var(--acc)" stroke-width="1.9"/></svg>`,
  };

  /* 自定义封面的两张示例图 */
  const CUSTOM_ART = [
    {
      name: "霞光",
      c1: "#ffb36b",
      c2: "#3c1b55",
      ink: "#fff7ee",
      acc: "#ffd9a8",
      svg: `<svg viewBox="0 0 120 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="86" cy="44" r="24" fill="#ffe2b0" opacity="0.92"/><path d="M0 118c26-20 46-24 68-10 20 12 34 10 52-2v54H0z" fill="#5b2b5e" opacity="0.8"/><path d="M0 136c30-14 52-12 74-2 18 8 30 8 46 2v24H0z" fill="#2c1636" opacity="0.88"/><path d="M52 72c8-5 17-5 24 0M60 84c6-3 12-3 18 0" stroke="#fff3e0" stroke-width="1.5" fill="none" stroke-linecap="round" opacity="0.6"/></svg>`,
    },
    {
      name: "山海",
      c1: "#9be7dc",
      c2: "#12313f",
      ink: "#f2fffc",
      acc: "#b9fff1",
      svg: `<svg viewBox="0 0 120 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="34" cy="42" r="13" fill="#eafffb" opacity="0.85"/><path d="M0 122l34-44 24 28 22-36 40 52v38H0z" fill="#17505d" opacity="0.85"/><path d="M0 140c18-8 40-8 60 0s42 8 60 0v20H0z" fill="#0c2f3a" opacity="0.92"/><path d="M14 132c10-5 20-5 30 0M72 136c10-5 20-5 30 0" stroke="#c9fff4" stroke-width="1.6" fill="none" stroke-linecap="round" opacity="0.6"/></svg>`,
    },
  ];

  const CHECK_SVG =
    '<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true"><path d="M2.4 6.3 5 8.8l4.6-5.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function cover(typeId, idx, opts = {}) {
    const t = TYPES[typeId] || TYPES.text;
    const p = t.presets[idx] || t.presets[0];
    const tag = opts.tag === false ? "" : `<span class="cv-tag">${t.label}</span>`;
    const style = `--c1:${p.bg[0]};--c2:${p.bg[1]};--ink:${p.ink};--acc:${p.acc}`;
    const cls = opts.cls ? ` ${opts.cls}` : "";
    return (
      `<span class="cv${cls}" style="${style}" data-decor="${p.decor}" aria-hidden="true">` +
      `<span class="cv-decor"></span>${tag}` +
      `<span class="cv-motif">${MOTIF[t.motif] || ""}</span>` +
      `</span>`
    );
  }

  function customCover(sampleIdx) {
    const art = CUSTOM_ART[sampleIdx] || CUSTOM_ART[0];
    const style = `--c1:${art.c1};--c2:${art.c2};--ink:${art.ink};--acc:${art.acc};background:linear-gradient(165deg, ${art.c1}, ${art.c2})`;
    return `<span class="cv cv-custom" style="${style}" aria-hidden="true">${art.svg}<span class="cv-tag">自定义</span></span>`;
  }

  function styleVars(typeId, applied, customIdx) {
    if (applied === -1) {
      const art = CUSTOM_ART[customIdx] || CUSTOM_ART[0];
      return `--c1:${art.c1};--c2:${art.c2};--ink:${art.ink};--acc:${art.acc}`;
    }
    const p = (TYPES[typeId] || TYPES.text).presets[applied] || TYPES.text.presets[0];
    return `--c1:${p.bg[0]};--c2:${p.bg[1]};--ink:${p.ink};--acc:${p.acc}`;
  }

  function cardHTML(typeId, applied, customIdx, cls) {
    const t = TYPES[typeId] || TYPES.text;
    const art = applied === -1 ? customCover(customIdx) : cover(typeId, applied, { cls: "cv-card" });
    const title = t.file.replace(/\.[^.]+$/, "");
    return (
      `<div class="file-card${cls ? ` ${cls}` : ""}" style="${styleVars(typeId, applied, customIdx)}">` +
      art +
      `<span class="fc-shade"></span>` +
      `<span class="fc-title">${title}</span>` +
      `<span class="fc-sub">${t.meta}</span>` +
      `</div>`
    );
  }

  let toastEl = null;
  let toastTimer = 0;
  function toast(message) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "demo-toast";
      toastEl.setAttribute("role", "status");
      document.body.append(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-show"), 2400);
  }

  const MAIN_MENU = `
    <button class="m-btn" type="button"><span class="m-label">查看</span></button>
    <div class="m-sep"></div>
    <button class="m-btn" type="button"><span class="m-label">修改书名…</span></button>
    <button class="m-btn" type="button"><span class="m-label">修改作者…</span></button>
    <button class="m-btn has-sub" id="cover-row" type="button" aria-expanded="true">
      <span class="m-label">设置封面</span>
      <span class="m-now" id="menu-cover-now">默认封面</span>
      <span class="m-arrow" aria-hidden="true">›</span>
    </button>
    <button class="m-btn" type="button"><span class="m-label">修改文件名…</span></button>
    <button class="m-btn has-sub" type="button"><span class="m-label">圆角</span><span class="m-arrow" aria-hidden="true">›</span></button>
    <button class="m-btn has-sub" type="button"><span class="m-label">层级</span><span class="m-arrow" aria-hidden="true">›</span></button>
    <button class="m-btn" type="button"><span class="m-label">复制</span></button>
    <button class="m-btn" type="button"><span class="m-label">在文件夹中显示</span></button>
    <button class="m-btn" type="button"><span class="m-label">选择其他软件打开</span></button>
    <div class="m-sep"></div>
    <button class="m-btn" type="button"><span class="m-label">锁定</span></button>
    <button class="m-btn danger" type="button"><span class="m-label">删除</span></button>
    <button class="m-btn" type="button"><span class="m-label">属性</span></button>
  `;

  /* 自定义封面的弹层（示例图片） */
  function openCustomDialog(onPick) {
    const mask = document.createElement("div");
    mask.className = "demo-mask";
    const samples = CUSTOM_ART.map(
      (art, i) =>
        `<button class="sample-tile" type="button" data-sample="${i}">` +
        `<span class="sample-art">${customCover(i)}</span>` +
        `<span class="sample-name">${art.name}</span>` +
        `</button>`,
    ).join("");
    mask.innerHTML = `
      <div class="demo-dialog" role="dialog" aria-modal="true" aria-label="自定义封面">
        <div class="dlg-head">
          <span class="dlg-eyebrow">自定义封面</span>
          <h2 class="dlg-title">选一张图片作为封面</h2>
          <p class="dlg-desc">这是示例图片，实际使用时可以选本地任意图片。</p>
        </div>
        <div class="sample-grid">${samples}</div>
        <div class="dlg-foot">
          <button class="btn-ghost" type="button" data-cancel>取消</button>
          <button class="btn-primary" type="button" data-pick-file>从文件选择…</button>
        </div>
      </div>`;
    document.body.append(mask);

    const close = () => {
      document.removeEventListener("keydown", onKey, true);
      mask.remove();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);
    mask.addEventListener("click", (e) => {
      if (e.target === mask) {
        close();
        return;
      }
      const sample = e.target.closest("[data-sample]");
      if (sample) {
        const idx = Number(sample.dataset.sample) || 0;
        close();
        onPick(idx);
        return;
      }
      if (e.target.closest("[data-cancel]")) {
        close();
        return;
      }
      if (e.target.closest("[data-pick-file]")) {
        close();
        toast("打开系统图片选择器…");
      }
    });
  }

  function init(options = {}) {
    const onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;
    const corners = options.corners || ["docx", "pdf", "xlsx"];
    const state = { type: "text", submenuOpen: true, applied: {}, custom: {} };
    TYPE_ORDER.forEach((id) => {
      state.applied[id] = 0;
      state.custom[id] = 0;
    });

    const switchEl = document.getElementById("type-switch");
    const cardsEl = document.getElementById("cards");
    const menuEl = document.getElementById("main-menu");
    const slotEl = document.getElementById("submenu-slot");

    const pills = TYPE_ORDER.map(
      (id) =>
        `<button type="button" data-type="${id}" class="${id === state.type ? "is-active" : ""}">${TYPES[id].short}</button>`,
    ).join("");
    switchEl.className = "type-switch";
    switchEl.innerHTML = `<span class="ts-label">文件类型</span><div class="ts-pills">${pills}</div>`;
    menuEl.innerHTML = MAIN_MENU;

    function renderSwitch() {
      switchEl.querySelectorAll("[data-type]").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.type === state.type);
      });
    }

    function renderCards() {
      cardsEl.innerHTML =
        corners.map((id, i) => cardHTML(id, state.applied[id], state.custom[id], `fc-${i}`)).join("") +
        cardHTML(state.type, state.applied[state.type], state.custom[state.type], "fc-target is-target");
    }

    function renderMenu() {
      const applied = state.applied[state.type];
      const name =
        applied === -1
          ? "自定义"
          : TYPES[state.type].presets[applied]?.name || "默认封面";
      const nowEl = document.getElementById("menu-cover-now");
      if (nowEl) nowEl.textContent = name;
      const row = document.getElementById("cover-row");
      if (row) {
        row.classList.toggle("is-open", state.submenuOpen);
        row.setAttribute("aria-expanded", String(state.submenuOpen));
      }
      if (slotEl) slotEl.hidden = !state.submenuOpen;
    }

    function emit() {
      renderCards();
      renderSwitch();
      renderMenu();
      if (onUpdate) onUpdate(api);
    }

    function applyPreset(idx) {
      state.applied[state.type] = idx;
      emit();
      toast(`已应用「${TYPES[state.type].presets[idx]?.name || "封面"}」`);
    }

    function applyCustom(sampleIdx) {
      state.applied[state.type] = -1;
      state.custom[state.type] = sampleIdx || 0;
      emit();
      toast(`已应用自定义封面「${CUSTOM_ART[sampleIdx || 0].name}」`);
    }

    const api = {
      get type() {
        return state.type;
      },
      get applied() {
        return state.applied[state.type];
      },
      get customIdx() {
        return state.custom[state.type] || 0;
      },
      get presets() {
        return TYPES[state.type].presets;
      },
      get meta() {
        return TYPES[state.type];
      },
      get submenuOpen() {
        return state.submenuOpen;
      },
      checkSvg: CHECK_SVG,
      cover,
      customCover,
      applyPreset,
      applyCustom,
      openCustomDialog(onPick) {
        openCustomDialog(onPick || applyCustom);
      },
      toggleSubmenu() {
        state.submenuOpen = !state.submenuOpen;
        renderMenu();
      },
      toast,
    };

    switchEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-type]");
      if (!btn) return;
      const id = btn.dataset.type;
      if (!id || id === state.type || !TYPES[id]) return;
      state.type = id;
      emit();
    });

    menuEl.addEventListener("click", (e) => {
      if (e.target.closest("#cover-row")) {
        state.submenuOpen = !state.submenuOpen;
        renderMenu();
      }
    });

    renderCards();
    renderSwitch();
    renderMenu();
    if (onUpdate) onUpdate(api);

    return api;
  }

  window.CoverPresets = { TYPES, TYPE_ORDER, init };
})();
