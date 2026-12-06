/* 阅读态的朗读（听书）。
 *
 * 引擎在 Rust 侧（sherpa-onnx 离线 TTS），这里只做三件事：
 * 把正文切成句子、按需向引擎要音频、边播边高亮当前这句。
 *
 * 句子切分靠文本节点偏移量拼出全文再切，切完把每句映射回 DOM Range，
 * 所以高亮用的是 CSS Highlight API——不改动正文 DOM，退出时没有任何残留。 */

/* 这个项目的页面直接以 ES 模块方式加载（没有打包器，也没有 import map），
 * 所以不能写裸模块名，统一从 window.__TAURI__ 上取。 */
const { invoke, convertFileSrc } = window.__TAURI__.core;

const CN_END = /[。！？!?…；;]/;
const CLOSERS = "”’）)』」】》\"'";
const SENTENCE_MAX = 90; /* 太长的一句读起来会来不及预取，超过就在逗号处断开 */
const PAUSE_GAP = 120; /* 句间留一口气，别像机关枪 */

let provider = null; /* 由 reader.js 注入：怎么拿正文、怎么续读 */
let panel = null;
let audio = null;
let state = null; /* { sentences, index, playing, rate, voice, doc, el } */
let clips = new Map(); /* 文字 → Promise<音频地址> */
let clipParts = new Map(); /* 句子下标 → Promise<音频地址[]> */
/* 合成请求串成一条线：引擎进程很重，同时跑几个会互相拖垮 */
let synthQueue = Promise.resolve();
let statusCache = null;
let busy = false;

/* ---------- 书页帧（沙箱）里的朗读接口 ---------- *
   书页 iframe 是 sandbox="allow-scripts"、没有同源，父文档碰不到它的 DOM。
   所以正文、视口位置、高亮都在帧里算（见 ebook.rs 的 READER_SHIM），
   这里只负责发消息、等回话。 */
let askSeq = 0;
const waiting = new Map();
let listening = false;

function listenOnce() {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (!data || data.type !== "workbench:ebook") return;
    if (data.kind !== "tts-text" && data.kind !== "tts-offset" && data.kind !== "tts-mark") return;
    const slot = waiting.get(data.id);
    if (!slot) return;
    waiting.delete(data.id);
    slot(data);
  });
}

function askFrame(cmd, extra) {
  const win = provider?.frame?.()?.contentWindow;
  if (!win) return Promise.resolve(null);
  listenOnce();
  const id = `tts${(askSeq += 1)}`;
  return new Promise((resolve) => {
    /* 帧里的脚本还没跑起来（刚换章）时不能干等：4 秒没回话就当没有 */
    const timer = window.setTimeout(() => {
      waiting.delete(id);
      resolve(null);
    }, 4000);
    waiting.set(id, (data) => {
      window.clearTimeout(timer);
      resolve(data);
    });
    win.postMessage(Object.assign({ type: "workbench:ebook-tts", cmd, id }, extra || {}), "*");
  });
}

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

/* ---------- 句子切分 ---------- */

/* 把元素里的文字拼成一整串，同时记住每个文本节点的起止位置。
   块级元素之间补一个换行，免得两段粘成一句。 */
function flattenText(el) {
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest(".reader-tts, script, style")) return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const spans = [];
  let text = "";
  let lastBlock = null;
  let node = walker.nextNode();
  while (node) {
    const block = node.parentElement.closest("p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, div, td, th") || node.parentElement;
    if (lastBlock && block !== lastBlock) text += "\n";
    lastBlock = block;
    const value = node.nodeValue || "";
    spans.push({ node, start: text.length, end: text.length + value.length });
    text += value;
    node = walker.nextNode();
  }
  return { text, spans };
}

/* 按句末标点切；顺带把紧随其后的右引号/右括号算进这一句。 */
function splitSentences(text) {
  const out = [];
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!CN_END.test(ch) && ch !== "\n") continue;
    let end = i + 1;
    while (end < text.length && CLOSERS.includes(text[end])) end += 1;
    pushSentence(out, text, from, end);
    from = end;
    i = end - 1;
  }
  if (from < text.length) pushSentence(out, text, from, text.length);
  return out;
}

function pushSentence(out, text, from, to) {
  let start = from;
  let end = to;
  while (start < end && /\s/.test(text[start])) start += 1;
  while (end > start && /\s/.test(text[end - 1])) end -= 1;
  if (end - start === 0) return;
  const piece = text.slice(start, end);
  /* 超长的一句在逗号处再劈一刀，读起来才跟得上 */
  if (piece.length > SENTENCE_MAX) {
    let cut = -1;
    for (let i = 0; i < piece.length - 1; i += 1) {
      if ("，,、：: ".includes(piece[i]) && i >= 12) cut = i + 1;
      if (i >= SENTENCE_MAX) break;
    }
    if (cut > 0) {
      pushSentence(out, text, start, start + cut);
      pushSentence(out, text, start + cut, end);
      return;
    }
  }
  out.push({ text: piece, start, end });
}

function rangeOf(sentence) {
  const { spans, doc } = state;
  const first = spans.find((span) => span.end > sentence.start);
  const last = [...spans].reverse().find((span) => span.start < sentence.end);
  if (!first || !last) return null;
  const range = doc.createRange();
  range.setStart(first.node, Math.max(0, sentence.start - first.start));
  range.setEnd(last.node, Math.min(last.node.nodeValue.length, sentence.end - last.start));
  return range;
}

/* ---------- 高亮 ---------- */

/* ::highlight 的样式是「文档内」的，书页在 iframe 里就得往那份文档也塞一份 */
function ensureHighlightStyle(doc) {
  if (!doc || doc.__ttsStyle) return;
  try {
    const style = doc.createElement("style");
    style.textContent = "::highlight(reader-tts){background-color:rgba(122,162,255,.32);}";
    (doc.head || doc.documentElement).append(style);
    doc.__ttsStyle = true;
  } catch {}
}

function highlight(index) {
  const { doc } = state;
  const sentence = state.sentences[index];
  if (!sentence) return;
  if (state.remote) {
    /* 高亮画在帧里：把这句话发过去，它自己找位置、自己画，再把几何位置报回来。
       报回来的 top 是帧里的绝对纵坐标，外层滚动条直接用这个数对齐。 */
    void askFrame("hl", { text: sentence.text, from: sentence.start }).then((reply) => {
      /* 面板已经关掉（state 变空）就别再动滚动条 */
      if (!state?.remote) return;
      const top = Number(reply?.top);
      const scroller = state?.scroller;
      if (!Number.isFinite(top) || top < 0 || !scroller) return;
      const view = scroller.clientHeight || 0;
      if (!view) return;
      /* top 是帧里的纵坐标，再叠上帧在滚动内容里的起点，才换算成滚动条自己的坐标 */
      let base = 0;
      try {
        const frame = provider?.frame?.() || null;
        if (frame) {
          const fb = frame.getBoundingClientRect();
          const sb = scroller.getBoundingClientRect();
          base = fb.top - sb.top + Number(scroller.scrollTop || 0);
        }
      } catch {
        base = 0;
      }
      const abs = base + top;
      const rel = abs - Number(scroller.scrollTop || 0);
      if (rel < 40 || rel > view - 80) {
        scroller.scrollTop = Math.max(0, abs - view * 0.35);
      }
    });
    return;
  }
  if (!doc) return;
  const range = rangeOf(sentence);
  if (!range) return;
  try {
    ensureHighlightStyle(doc);
    const highlight = new doc.defaultView.Highlight(range);
    doc.defaultView.CSS.highlights.set("reader-tts", highlight);
    const box = range.getBoundingClientRect();
    const scroller = state.scroller;
    if (scroller && box.height > 0) {
      const frameBox = scroller.getBoundingClientRect();
      const near = box.top >= frameBox.top + 40 && box.bottom <= frameBox.bottom - 40;
      if (!near) range.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  } catch {
    /* 老引擎没有 Highlight API 就只播不高亮 */
  }
}

function clearHighlight() {
  if (state?.remote) {
    void askFrame("hlclear");
    return;
  }
  const win = state?.doc?.defaultView;
  try {
    win?.CSS?.highlights?.delete("reader-tts");
  } catch {}
}

/* ---------- 音频 ---------- */

/* 引擎偶尔会对着某些字符“合成失败”：第一次原样读，
   第二次把生僻符号/控制字符剔掉、太长就截短，还是不行就跳过这句继续往下读 */
function cleanForTts(text, attempt) {
  const base = String(text || "").replace(/\s+/g, " ").trim();
  if (!attempt) return base;
  let out = base
    /* 只留汉字、英数、常用中文标点和少数西文标点 */
    .replace(/[^\p{Script=Han}\p{Script=Latin}\p{Nd}，。、；：！？“”‘’（）《》…—·,.;:!?"'()\-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (out.length > 140) {
    const cut = Math.max(out.lastIndexOf("。", 140), out.lastIndexOf("，", 140), out.lastIndexOf("、", 140));
    out = out.slice(0, cut > 40 ? cut + 1 : 140);
  }
  return out || base;
}

/* 合成一段文字 → 音频地址。同一段文字只合成一次（缓存按文字本身记） */
async function clipText(text) {
  const cached = clips.get(text);
  if (cached) return cached;
  const task = (async () => {
    /* 引擎每启动一次都要把整套模型塞进内存：一次只放一个进程进去跑，别互相抢 */
    const job = synthQueue.then(() =>
      invoke("tts_speak", {
        text,
        model: state.voice?.model || null,
        sid: state.voice?.sid ?? 0,
        speed: 1,
      }),
    );
    synthQueue = job.then(
      () => {},
      () => {},
    );
    const clip = await job;
    await invoke("tts_allow", { path: clip.path });
    return convertFileSrc(clip.path);
  })();
  clips.set(text, task);
  task.catch(() => clips.delete(text));
  return task;
}

/* 引擎认不得的字（生僻字、怪符号）会让整句罢工，而且同一个字会反复出现。
   会话内记下来，后面直接剔掉，别每次都撞一遍。
   第一次遇到时用二分法把那个字找出来：短前缀试几次就够，最多 6 次。 */
const badChars = new Set();

async function findBadChar(text) {
  let lo = 1;
  let hi = Math.min(text.length, 90);
  try {
    await clipText(text.slice(0, 1));
  } catch {
    return text.slice(0, 1);
  }
  let tries = 0;
  while (lo < hi && tries < 6) {
    tries += 1;
    const mid = (lo + hi) >> 1;
    try {
      await clipText(text.slice(0, mid));
      lo = mid + 1; /* 前 mid 个字能读，坏字在后面 */
    } catch {
      hi = mid; /* 坏字在 mid 之前（含） */
    }
  }
  return text.slice(Math.max(0, lo - 1), lo) || "";
}

/* 一句话 → 若干段音频。引擎遇到个别生僻字会整句罢工
   （报 “Failed to convert … to token IDs”），所以失败就往后退：
   原样 → 洗掉怪符号 → 揪出坏字剔掉再读 → 还不行就跳过这句。 */
async function srcsFor(text, attempt = 0, depth = 0) {
  let clean = cleanForTts(text, attempt);
  if (badChars.size) {
    clean = [...clean].filter((ch) => !badChars.has(ch)).join("");
  }
  if (!clean.trim()) return [];
  try {
    return [await clipText(clean)];
  } catch (error) {
    if (depth >= 2 || clean.length < 4) throw error;
    try {
      const bad = await findBadChar(clean);
      if (bad) {
        badChars.add(bad);
        const rest = [...clean].filter((ch) => !badChars.has(ch)).join("");
        if (rest.trim()) return [await clipText(rest)];
      }
    } catch {
      /* 找不准就往下走，交给上一层跳过 */
    }
    throw error;
  }
}

async function srcsAt(index) {
  const sentence = state?.sentences?.[index];
  if (!sentence) return [];
  const cached = clipParts.get(index);
  if (cached) return cached;
  const task = srcsFor(sentence.text);
  clipParts.set(index, task);
  task.catch(() => clipParts.delete(index));
  return task;
}

function prefetch(from) {
  /* 只预取两句：再多就是同时开几个引擎进程，机器吃不消反而更容易失败 */
  for (let i = from; i < from + 2 && i < state.sentences.length; i += 1) {
    void srcsAt(i).catch(() => {});
  }
}

function playSrc(src) {
  return new Promise((resolve) => {
    const player = ensureAudio();
    /* ended/error 是正常收尾；pause 是被我们自己叫停的，也要把 await 放出来，
       否则旧的播放循环会永远挂在这个 Promise 上 */
    const done = () => {
      player.removeEventListener("ended", done);
      player.removeEventListener("error", done);
      player.removeEventListener("pause", done);
      window.setTimeout(resolve, PAUSE_GAP);
    };
    player.addEventListener("ended", done);
    player.addEventListener("error", done);
    player.addEventListener("pause", done);
    player.src = src;
    player.playbackRate = state.rate;
    player.play().catch(done);
  });
}

/* 每次停下/跳句/换音色都换一代，旧循环看到代号变了就自己退出 */
function stopPlayback() {
  if (state) state.gen += 1;
  if (audio) audio.pause();
  if (state) state.playing = false;
}

async function run() {
  /* 记住这一次循环属于哪一场朗读：面板关掉后 state 会变 null，
     循环里只能认 session，不能再去碰全局 state */
  const session = state;
  const gen = session.gen;
  session.playing = true;
  paint();
  /* 连着几句都合不出来才算这炉朗读结束：单独一句坏掉就跳过 */
  let misses = 0;
  while (session.playing && session.gen === gen) {
    const index = session.index;
    if (index >= session.sentences.length) {
      /* 纯文本是分块加载的：读到当前块的末尾就续一块 */
      const more = await provider?.more?.();
      if (session.gen !== gen) return;
      if (more) {
        rebuildSentences();
        if (index < session.sentences.length) continue;
      }
      /* 书是按章给的：这一章读完接着读下一章，不然长书听到章末就断了 */
      const next = await provider?.nextChapter?.();
      if (session.gen !== gen) return;
      if (!next) break;
      /* 换章后帧要重新排一遍字，等它把新的正文交出来再接着读 */
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const reply = await askFrame("text");
        if (session.gen !== gen) return;
        if (String(reply?.text || "").trim().length > 20) break;
        await sleep(100);
      }
      await rebuildSentences();
      if (session.gen !== gen) return;
      session.index = 0;
      if (!session.sentences.length) break;
      continue;
    }
    highlight(index);
    prefetch(index + 1);
    let srcs = [];
    let lastError = null;
    try {
      paint(`正在合成第 ${index + 1} 句`);
      srcs = await srcsAt(index);
    } catch (error) {
      lastError = error;
    }
    if (session.gen !== gen) return;
    if (!srcs.length) {
      misses += 1;
      if (misses >= 5) {
        session.playing = false;
        paint();
        provider?.onError?.(String(lastError?.message || lastError || "语音合成失败"));
        return;
      }
      /* 跳过这一句：面板上说明一下，别让人以为卡住了 */
      paint(`第 ${index + 1} 句读不了，已跳过`);
      session.index += 1;
      continue;
    }
    misses = 0;
    paint();
    for (const one of srcs) {
      if (session.gen !== gen) return;
      await playSrc(one);
    }
    if (session.gen !== gen) return;
    session.index += 1;
  }
  if (session.gen !== gen) return;
  session.playing = false;
  clearHighlight();
  paint();
}

/* ---------- 面板 ---------- */

function ensureAudio() {
  if (!audio) {
    audio = new Audio();
    audio.preservesPitch = true;
  }
  return audio;
}

function fmtVoice(voice) {
  return voice.label || `${voice.model} #${voice.sid}`;
}

function paint(hint) {
  if (!panel) return;
  const play = panel.querySelector('[data-tts="play"]');
  play.innerHTML = state?.playing
    ? '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="5.4" y="4.4" width="3.2" height="11.2" rx="1" fill="currentColor"/><rect x="11.4" y="4.4" width="3.2" height="11.2" rx="1" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.4 4.6 15 10l-8.6 5.4Z" fill="currentColor"/></svg>';
  play.title = state?.playing ? "暂停朗读" : "开始朗读";
  const total = state?.sentences?.length || 0;
  const at = total ? Math.min(state.index + 1, total) : 0;
  panel.querySelector(".reader-tts-pos").textContent = total ? `${at} / ${total}` : "";
  panel.querySelector(".reader-tts-note").textContent = hint || "";
  panel.classList.toggle("is-playing", Boolean(state?.playing));
}

/* 从当前看到的地方开始读：找出视口里第一句还露在屏幕上的话。
   书页正文在 iframe 里滚动，range 的矩形是相对 iframe 视口的，
   所以统一减去滚动容器自己的顶边再比，两种文档都对得上。 */
function firstVisibleIndex() {
  const { sentences, scroller } = state || {};
  if (!sentences || !scroller) return 0;
  let base = 0;
  try {
    base = scroller.getBoundingClientRect().top;
  } catch {
    base = 0;
  }
  for (let i = 0; i < sentences.length; i += 1) {
    let box = null;
    try {
      box = rangeOf(sentences[i])?.getBoundingClientRect() || null;
    } catch {
      box = null;
    }
    if (!box || box.height <= 0) continue;
    if (box.bottom - base > 4) return i;
  }
  return 0;
}

export async function openTts(getSource) {
  provider = getSource;
  if (panel) return toggleTts();
  statusCache = await invoke("tts_status").catch(() => null);
  if (!statusCache?.ready) {
    provider?.onError?.(statusCache?.problem || "本地朗读还没准备好");
    return false;
  }
  const remote = Boolean(provider?.frame?.()?.contentWindow);
  let el = provider.body();
  if (!remote && !el) {
    provider?.onError?.("这一页没有可以朗读的文字");
    return false;
  }
  /* 正文有两种来路：
     - 普通文档（txt / markdown / pdf 文字层）：父文档直接遍历；
     - 书页（沙箱帧）：问帧要，帧里排完版才有字，刚换章时要等一下。 */
  let flat = { text: "", spans: [] };
  if (remote) {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const reply = await askFrame("text");
      if (String(reply?.text || "").trim().length > 20) {
        flat = { text: String(reply.text), spans: [] };
        break;
      }
      await sleep(100);
    }
  } else {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      el = provider.body() || el;
      flat = flattenText(el);
      if (flat.text.trim().length > 20) break;
      await sleep(100);
    }
    el = provider.body() || el;
  }
  const sentences = splitSentences(flat.text);
  if (!sentences.length) {
    provider?.onError?.(remote ? "这一章还在排版，等一下再试" : "这一页没有可以朗读的文字");
    return false;
  }
  state = {
    el,
    doc: el?.ownerDocument || null,
    scroller: provider.scroller?.() || el,
    spans: flat.spans,
    sentences,
    remote,
    index: 0,
    playing: false,
    gen: 0,
    rate: 1,
    voice: statusCache.voices[0],
  };
  buildPanel();
  await rebuildSentences();
  /* 排在重建之后：等待期间句子表可能变过，位置要按最新的算 */
  state.index = remote ? await firstVisibleIndexInFrame() : firstVisibleIndex();
  paint();
  void run();
  return true;
}

/* 帧是撑满整章高度的、真正滚动的是外层容器：外层可见的那一条在帧里有多深，
   等于「滚动容器顶边到帧顶边的距离」——帧自己的滚动位置由帧里补上，这里只给这一段。 */
async function firstVisibleIndexInFrame() {
  const frame = provider?.frame?.() || null;
  const scroller = state?.scroller || null;
  let y = 0;
  try {
    if (frame && scroller) {
      const fb = frame.getBoundingClientRect();
      const sb = scroller.getBoundingClientRect();
      y = Math.max(0, sb.top - fb.top);
    }
  } catch {
    y = 0;
  }
  const reply = await askFrame("offset", { y });
  const offset = Number(reply?.offset) || 0;
  const list = state?.sentences || [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].end > offset) return i;
  }
  /* 已经滚到这一章的末尾：就接着读最后一句，不要从头再来 */
  return Math.max(0, list.length - 1);
}

async function rebuildSentences() {
  if (!state) return;
  /* 重排之后句子下标全变了，旧的“第几句→音频”对不上号 */
  clipParts.clear();
  if (state.remote) {
    const reply = await askFrame("text");
    const text = String(reply?.text || "");
    if (!text.trim()) return;
    state.sentences = splitSentences(text);
    if (state.index >= state.sentences.length) state.index = Math.max(0, state.sentences.length - 1);
    paint();
    return;
  }
  const el = provider.body();
  if (!el) return;
  const { text, spans } = flattenText(el);
  state.el = el;
  state.spans = spans;
  state.sentences = splitSentences(text);
  if (state.index >= state.sentences.length) state.index = Math.max(0, state.sentences.length - 1);
  paint();
}

function buildPanel() {
  panel = document.createElement("div");
  panel.className = "reader-tts";
  panel.innerHTML = `
    <button type="button" class="reader-tts-btn" data-tts="play" title="开始朗读"></button>
    <button type="button" class="reader-tts-btn" data-tts="prev" title="上一句"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 12.2 10 7l5 5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <button type="button" class="reader-tts-btn" data-tts="next" title="下一句"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 7.8 10 13l5-5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <span class="reader-tts-pos"></span>
    <span class="reader-tts-note"></span>
    <span class="reader-tts-gap"></span>
    <select class="reader-tts-select" data-tts="rate" title="语速">
      <option value="0.8">0.8×</option>
      <option value="1" selected>1.0×</option>
      <option value="1.2">1.2×</option>
      <option value="1.5">1.5×</option>
      <option value="2">2.0×</option>
    </select>
    <select class="reader-tts-select" data-tts="voice" title="音色"></select>
    <button type="button" class="reader-tts-btn reader-tts-close" data-tts="close" title="退出朗读"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.4 5.4 14.6 14.6M14.6 5.4 5.4 14.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;

  const voice = panel.querySelector('[data-tts="voice"]');
  for (const item of statusCache.voices) {
    const option = document.createElement("option");
    option.value = `${item.model}|${item.sid}`;
    option.textContent = fmtVoice(item);
    voice.append(option);
  }
  voice.value = `${state.voice.model}|${state.voice.sid}`;

  panel.querySelector('[data-tts="play"]').addEventListener("click", () => toggleTts());
  panel.querySelector('[data-tts="prev"]').addEventListener("click", () => jump(-1));
  panel.querySelector('[data-tts="next"]').addEventListener("click", () => jump(1));
  panel.querySelector('[data-tts="close"]').addEventListener("click", () => closeTts());
  panel.querySelector('[data-tts="rate"]').addEventListener("change", (event) => {
    state.rate = Number(event.target.value) || 1;
    ensureAudio().playbackRate = state.rate;
    paint();
  });
  voice.addEventListener("change", (event) => {
    const [model, sid] = String(event.target.value).split("|");
    state.voice = statusCache.voices.find((item) => item.model === model && String(item.sid) === sid) || state.voice;
    clips.clear();
    clipParts.clear();
    if (state.playing) {
      stopPlayback();
      void run();
    }
  });

  const host = document.querySelector("#reader-root") || document.querySelector(".reader-main") || document.body;
  host.append(panel);
  paint();
}

/* ---------- 对外 ---------- */

export function toggleTts() {
  if (!state || !panel) return;
  if (state.playing) {
    stopPlayback();
    clearHighlight();
    paint();
    return;
  }
  void run();
}

function jump(delta) {
  if (!state) return;
  const next = Math.min(state.sentences.length - 1, Math.max(0, state.index + delta));
  state.index = next;
  if (state.playing) {
    stopPlayback();
    void run();
  } else {
    highlight(next);
    paint();
  }
}

export function closeTts() {
  if (state) {
    state.gen += 1; /* 让还在跑的循环看到代号变了就退场 */
    state.playing = false;
  }
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
  }
  clips.clear();
  clipParts.clear();
  clearHighlight();
  panel?.remove();
  panel = null;
  state = null;
}

export function ttsActive() {
  return Boolean(panel);
}