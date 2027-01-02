/* 画布后端调用：每个画布都是数据文件夹下 spaces/ 里的一个文件夹。 */

const { invoke, convertFileSrc } = window.__TAURI__.core;

export const listCanvases = () => invoke("canvas_list");
/* 画布树：分组（真文件夹，可嵌套）+ 画布叶子；画布 id 是相对 spaces/ 的路径 */
export const canvasTree = () => invoke("canvas_tree");
export const createCanvas = (name, parent) => invoke("canvas_create", { name, parent: parent || null });
export const openCanvas = (id) => invoke("canvas_open", { id });
/* 只读取某个画布的面板摘要，给跳转目标选择器用；不会切走当前画布 */
export const panelIndex = (id) => invoke("canvas_panel_index", { id });
export const saveCanvasItems = (id, items) => invoke("canvas_save_items", { id, items });
/* 只改一块的几个字段：后台跑完的生图结果要落回「发起时那个画布」，
   而那画布可能已经不在前台了，不能走整份覆盖 */
export const patchCanvasItem = (id, block, patch) => invoke("canvas_patch_item", { id, block, patch });
export const saveCanvasCamera = (id, camera) => invoke("canvas_save_camera", { id, camera });
/* 固定页面宽度：传 null 退回无限画布 */
export const saveCanvasPageWidth = (id, pageWidth) => invoke("canvas_set_page_width", { id, pageWidth });
export const saveCanvasBackground = (id, background) => invoke("canvas_set_background", { id, background });
export const renameCanvas = (id, name) => invoke("canvas_rename", { id, name });
/* 复制整个画布到别的分组：独立副本新 id；不支持移动，打开中的画布路径不变 */
export const copyCanvas = (id, parent) => invoke("canvas_copy", { id, parent: parent || "" });
export const moveNode = (id, parent) => invoke("canvas_move", { id, parent: parent || "" });
export const deleteCanvas = (id) => invoke("canvas_delete", { id });
export const createGroup = (parent, name) => invoke("canvas_group_create", { parent: parent || null, name });
export const renameGroup = (id, name) => invoke("canvas_group_rename", { id, name });
export const deleteGroup = (id) => invoke("canvas_group_delete", { id });
export const revealGroup = (id) => invoke("canvas_group_reveal", { id });
/* .inspace 容器：标准 zip，导出画布或整个分组；不给 target/source 时后端弹系统文件框 */
export const exportSpace = (id, group, target) =>
  invoke("canvas_export", { id, group: Boolean(group), target: target || null });
export const importSpace = (parent, source) =>
  invoke("canvas_import", { parent: parent || "", source: source || null });
export const saveCanvasImage = (id, data, ext) => invoke("canvas_save_image", { id, data, ext });
/* 图片和音频都不走 base64：后端确认文件还在、开一次 asset 读权限，这里换成地址。
   拷贝态 src 是画布目录里的相对路径，引用态是原文件绝对路径。 */
export const pickCanvasImage = () => invoke("canvas_pick_image");
export const importCanvasImage = (id, path) => invoke("canvas_import_image", { id, path });
export const imageUrl = async (id, src, linked) =>
  convertFileSrc(await invoke("canvas_image_url", { id, src, linked: Boolean(linked) }));
/* 批量版：进画布时一次要问几百张图的地址，逐个 IPC 会把队列排爆。
   返回 Map<src, url>，没拿到地址的不在里面（当 null 处理）。 */
export const imageUrls = async (id, list) => {
  const asks = (list || []).map((one) => ({ src: one.src, linked: Boolean(one.linked) }));
  if (!asks.length) return new Map();
  const got = await invoke("canvas_image_urls", { id, srcs: asks });
  const out = new Map();
  for (const one of got || []) out.set(one.src, convertFileSrc(one.url));
  return out;
};
/* Markdown 正文里的相对路径图片：后端按几个基准目录找，找到就给能显示的地址。
   这块自己的文件路径也传过去 —— 刚摆上画布的块还没落进 items.json，
   后端光查 items.json 找不到它，引用态的图就找不着了。 */
export const markdownImageUrl = async (id, itemId, rel, src, linked) =>
  convertFileSrc(
    await invoke("canvas_markdown_image_url", {
      id,
      itemId,
      rel,
      src: src || "",
      linked: Boolean(linked),
    }),
  );
/* 双击看大图：交给系统默认的看图工具打开那块图。路径默认由后端从 items.json 算，
   前端只给块 id；生图面板里的参考图不是独立块，另外传 src（images/ 下的相对路径）。 */
export const openCanvasImage = (id, itemId, src = "") =>
  invoke("canvas_open_image", { id, itemId, src });
/* 另存为：把这块的图复制到用户挑的目录，画布里那份不动。 */
export const saveCanvasImageAs = (id, itemId) =>
  invoke("canvas_image_save_as", { id, itemId });
/* 旧图原地去网格：不重出构图，直接清掉解码棋盘 */
/* 通用导出保存：弹保存框（或直接写 target），把前端生成的文件落盘 */
export const exportSaveFile = (fileName, dataBase64, target) =>
  invoke("canvas_export_file", {
    fileName,
    filterName: "GLB 模型",
    exts: ["glb"],
    target: target || null,
    data: dataBase64,
  });
/* 删图：文件当场进系统回收站，引用态的原图不碰。 */
export const deleteCanvasImage = (id, src, linked) =>
  invoke("canvas_delete_image", { id, src, linked: Boolean(linked) });
export const saveCanvasAudio = (id, data, ext) => invoke("canvas_save_audio", { id, data, ext });
export const pickCanvasAudio = () => invoke("canvas_pick_audio");
export const pickCanvasAudios = () => invoke("canvas_pick_audios");
export const importCanvasAudio = (id, path) => invoke("canvas_import_audio", { id, path });
export const audioUrl = async (id, src, linked) =>
  convertFileSrc(await invoke("canvas_audio_url", { id, src, linked: Boolean(linked) }));
export const audioPath = (id, src, linked) =>
  invoke("canvas_audio_url", { id, src, linked: Boolean(linked) });
export const deleteCanvasAudio = (id, src, linked) =>
  invoke("canvas_delete_audio", { id, src, linked: Boolean(linked) });
export const deleteCanvasAudioLyrics = (id, itemId) =>
  invoke("canvas_delete_audio_lyrics", { id, itemId });
/* 歌单面板：歌单自己存一份音频副本，和单曲面板互不引用 */
export const importPlaylistAudio = (id, playlistId, path) =>
  invoke("canvas_import_playlist_audio", { id, playlistId, path });
export const savePlaylistAudio = (id, playlistId, data, ext) =>
  invoke("canvas_save_playlist_audio", { id, playlistId, data, ext });
export const playlistAudioUrl = async (id, src) =>
  convertFileSrc(await invoke("canvas_playlist_audio_url", { id, src }));
export const playlistAudioPath = (id, src) => invoke("canvas_playlist_audio_url", { id, src });
export const deletePlaylistTrack = (id, playlistId, trackId, src) =>
  invoke("canvas_delete_playlist_track", { id, playlistId, trackId, src });
export const deleteCanvasPlaylist = (id, playlistId) =>
  invoke("canvas_delete_playlist", { id, playlistId });
export const duplicateCanvasPlaylist = (fromId, fromPlaylist, toId, toPlaylist) =>
  invoke("canvas_duplicate_playlist", { fromId, fromPlaylist, toId, toPlaylist });
export const playlistAudioLyrics = (params) =>
  invoke("canvas_playlist_audio_lyrics", params);
export const pickPlaylistAudioLyrics = (id, playlistId, trackId) =>
  invoke("canvas_pick_playlist_audio_lyrics", { id, playlistId, trackId });
export const savePlaylistAudioLyricCandidate = (params) =>
  invoke("canvas_save_playlist_audio_lyric_candidate", params);
/* 删掉一个音乐面板：队列和所有歌单里同一条一起清掉 */
export const forgetMusicPanel = (canvas, itemId) =>
  invoke("music_forget_panel", { canvas, itemId });
export const forgetMusicPlaylist = (canvas, playlistId) =>
  invoke("music_forget_playlist", { canvas, playlistId });
export const musicPlaySingle = (track) => invoke("music_play_single", { track });
export const musicPlayPlaylist = (playlistKey, name, tracks, startKey) =>
  invoke("music_play_playlist", {
    playlistKey,
    name,
    tracks,
    startKey: startKey || null,
  });
export const musicSelect = (key) => invoke("music_select", { key });
export const musicRemove = (key) => invoke("music_remove", { key });
export const musicSetMode = (mode) => invoke("music_set_mode", { mode });
/* 只打开播放器窗口，不投递曲目、不自动播放 */
export const openMusicPlayer = () => invoke("open_music_player");
export const musicPlaylists = () => invoke("music_playlists");
export const musicPlaylistCreate = (name, tracks) =>
  invoke("music_playlist_create", { name, tracks: tracks || [] });
export const musicPlaylistRename = (id, name) => invoke("music_playlist_rename", { id, name });
export const musicPlaylistDelete = (id) => invoke("music_playlist_delete", { id });
export const musicPlaylistAdd = (id, tracks) => invoke("music_playlist_add", { id, tracks });
export const musicPlaylistRemove = (id, key) => invoke("music_playlist_remove", { id, key });
export const musicPlaylistApply = (id) => invoke("music_playlist_apply", { id });
export const videoInfo = (path) => invoke("canvas_video_info", { path });
export const pickCanvasVideo = () => invoke("canvas_pick_video");
export const copyCanvasVideo = (id, path) => invoke("canvas_copy_video", { id, path });
export const cancelVideoCopy = (job) => invoke("canvas_cancel_video_copy", { job });
/* 视频不走 base64：后端只开读权限并给出绝对路径，这里换成 asset 地址，
   <video> 会按 Range 一段段要，20GB 的片子也不会整份进内存。 */
/* 只拿绝对路径（不转 asset URL）：视频卡片缺体积时用它问文件大小 */
export const videoPath = (id, src, linked) => invoke("canvas_video_url", { id, src, linked });
export const videoUrl = async (id, src, linked) =>
  convertFileSrc(await invoke("canvas_video_url", { id, src, linked }));
export const deleteCanvasVideo = (id, src, linked, audioRel) =>
  invoke("canvas_delete_video", { id, src, linked, audioRel: audioRel || null });
/* 文件块：图片/音频/视频之外的都算文件。插的时候问一句——
   拷贝态进画布 files/，引用态只记原文件绝对路径，打开都交给系统默认程序。 */
export const fileInfo = (path) => invoke("canvas_file_info", { path });
export const pickCanvasFile = () => invoke("canvas_pick_file");
export const importCanvasFile = (id, path) => invoke("canvas_import_file", { id, path });
/* 右键「创建文件」：在画布 files/ 下新建一个空文本文件，返回 {rel,name,size,ext,text,markdown} */
export const createCanvasFile = (id, ext) => invoke("canvas_create_file", { id, ext });
export const canvasFileTypes = () => invoke("canvas_file_types");

export const copyCanvasFile = (id, path) => invoke("canvas_copy_file", { id, path });
/* 清单导入：选一份 CSV、按 UTF-8/GB18030 自动解码读回原文 */
export const pickCsv = () => invoke("canvas_pick_csv");
export const readTextFile = (path) => invoke("canvas_read_text_file", { path });
export const previewCanvasFile = (id, rel, linked) =>
  invoke("canvas_file_preview", { id, rel, linked: Boolean(linked) });
/* 全屏阅读分块读文本：offset 字节位置，length 本次最多读多少 */
export const readFileChunk = (id, rel, linked, offset, length) =>
  invoke("canvas_file_text_chunk", { id, rel, linked: Boolean(linked), offset, length });
/* PDF 块：整份不进内存，后端开一次 asset 读权限给出地址，pdf.js 按 Range 一段段要 */
export const fileUrl = async (id, src, linked) =>
  convertFileSrc(await invoke("canvas_file_url", { id, src, linked: Boolean(linked) }));
/* 块内编辑文本文件：读整份、写回整份。路径后端自己从 items.json 那块查，
   这里只给块 id；stamp 是编辑前那份文件的 mtime+大小，写回时拿它判断有没有被外部改过。 */
export const readFileBody = (id, itemId) => invoke("canvas_file_body", { id, itemId });
/* 公众号文章链接导入：跨域和图片防盗链都由主进程处理，前端只拿回 HTML / data URL */
/* 公众号文章正文：JSON 存 wxasset:// 图片占位，图片本体在同画布 wx-assets/<块id>/ 下。
   读：返回带占位的小 JSON；assets：占位 -> data URL；save：小 JSON + 本次新增图片。 */
export const wxArticleRead = (id, itemId) => invoke("wx_article_read", { id, itemId });
export const wxArticleAssets = (id, itemId) => invoke("wx_article_assets", { id, itemId });
/* 导出文章文件夹：源码 HTML + 原图（GIF 保持原样），图片手动上传公众号 */
/* 删除公众号文章块时，把外置在 wx-assets/<块id>/ 的图片一起收掉 */
export const wxArticleDeleteAssets = (id, itemId) =>
  invoke("wx_article_delete_assets", { id, itemId });
export const wxArticleExport = (id, itemId, target) =>
  invoke("wx_article_export", { id, itemId, target: target || "" });
export const wxArticleSave = (id, itemId, text, assets, body, force) =>
  invoke("wx_article_save", {
    id,
    itemId,
    text,
    assets: assets || {},
    format: body?.format || "utf8",
    crlf: Boolean(body?.crlf),
    stamp: body?.stamp || "",
    force: Boolean(force),
  });
/* 头条文章：同一套「正文 JSON + 外置图片」，命令挂 tt_article_* */
export const ttArticleRead = (id, itemId) => invoke("tt_article_read", { id, itemId });
export const ttArticleAssets = (id, itemId) => invoke("tt_article_assets", { id, itemId });
export const ttArticleDeleteAssets = (id, itemId) => invoke("tt_article_delete_assets", { id, itemId });
export const ttArticleExport = (id, itemId, doc, covers, target) =>
  invoke("tt_article_export_docx", { id, itemId, doc: doc || { blocks: [] }, covers: Array.isArray(covers) ? covers : [], target: target || "" });
export const ttArticleSave = (id, itemId, text, assets, body, force) =>
  invoke("tt_article_save", {
    id,
    itemId,
    text,
    assets: assets || {},
    format: body?.format || "utf8",
    crlf: Boolean(body?.crlf),
    stamp: body?.stamp || "",
    force: Boolean(force),
  });
/* 导出后把清洗好的正文写进系统剪贴板（Windows CF_HTML + 纯文本）。
   WebView2 的 execCommand('copy') 可能返回 true 但剪贴板实际为空，改走后端直写最稳。 */
export const clipboardWriteHtml = (html, text) =>
  invoke("clipboard_write_html", { html, text });
/* 复制正文前把主窗口拉到前台，WebView2 需要焦点才允许写剪贴板 */
export const focusWxWindow = () => invoke("wx_focus_window");
export const fetchWxArticle = (url) => invoke("wx_article_fetch_link", { url });
export const fetchWxImage = (url) => invoke("wx_article_fetch_image", { url });
/* 公众号「我的元素」：本地文件存储（数据根 wx-elements/），后端负责拆 / 拼内联图片 */
export const wxElementsList = () => invoke("wx_elements_list");
export const wxElementsSave = (item) => invoke("wx_elements_save", { item });
export const wxElementsUpdate = (id, name, category) =>
  invoke("wx_elements_update", { id, name, category: category || "" });
export const wxElementsDelete = (id) => invoke("wx_elements_delete", { id });
/* 头条文章「我的模板」：存数据根 tt-templates/（index.json + 每模板一目录，图片拆成文件） */
export const ttTemplateList = () => invoke("tt_template_list");
export const ttTemplateRead = (id) => invoke("tt_template_read", { id });
export const ttTemplateSave = (item) => invoke("tt_template_save", { item });
export const ttTemplateDelete = (id) => invoke("tt_template_delete", { id });
/* 公众号文章「我的模板」：存数据根 wx-templates/（index.json + 每模板一目录，图片拆成文件） */
export const wxTemplateList = () => invoke("wx_template_list");
export const wxTemplateRead = (id) => invoke("wx_template_read", { id });
export const wxTemplateSave = (item) => invoke("wx_template_save", { item });
export const wxTemplateDelete = (id) => invoke("wx_template_delete", { id });
export const writeBackCanvasFile = (id, itemId, text, body, force) =>
  invoke("canvas_file_write_back", {
    id,
    itemId,
    text,
    format: body.format,
    crlf: Boolean(body.crlf),
    stamp: body.stamp || "",
    force: Boolean(force),
  });
export const revealCanvasFile = (id, rel, linked) =>
  invoke("canvas_reveal_file", { id, rel, linked: Boolean(linked) });
/* 用系统默认关联程序打开画布里的文件副本 / 引用块的原文件 */
export const openCanvasFile = (id, rel, linked) =>
  invoke("canvas_open_file", { id, rel, linked: Boolean(linked) });
export const deleteCanvasFile = (id, rel, linked) =>
  invoke("canvas_delete_file", { id, rel, linked: Boolean(linked) });
export const canvasFileExists = (id, rel, linked) =>
  invoke("canvas_file_exists", { id, rel, linked: Boolean(linked) });
/* 电子书：放上画布前先整本读一遍目录，读不了的（DRM/KF8）当场说清楚 */
export const ebookInfo = (path) => invoke("canvas_ebook_info", { path });
/* 封面缓存：EPUB 由后端解包取图并缩成缩略图，PDF/文字封面由前端画好后写盘。
   key 是 covers/ 下的平坦文件名，落盘时就带在 items.json 的块上。 */
export const coverEpub = (id, rel, linked) =>
  invoke("canvas_cover_epub", { id, rel, linked: Boolean(linked) });
export const coverPut = (id, key, data) => invoke("canvas_cover_put", { id, key, data });
export const coverRemove = (id, key) => invoke("canvas_cover_remove", { id, key });
/* 视频缩略图：后端用 ffmpeg 从片子里抽一帧存进 covers/ */
export const videoCover = (id, src, linked, key, at) =>
  invoke("canvas_video_cover", { id, src, linked, key, at: at ?? null });
/* 自定义封面：传本地图片路径，后端读图缩图落到 covers/，返回 key */
export const coverFromPath = (id, path, item) => invoke("canvas_cover_from_path", { id, path, item });
/* 从画布自己的 images/<名> 缩封面：外部图先 importCanvasImage 拷进画布再走这条 */
export const coverFromImage = (id, item, src) =>
  invoke("canvas_cover_from_image", { id, item, src });
export const coverPath = async (id, key) =>
  convertFileSrc(await invoke("canvas_cover_path", { id, key }));
/* 导出用：封面直接读成 data URL。covers/ 不在 images/ 那条通道上，
   asset 地址又是跨源的，不内联的话导出图里视频卡会变黑块 */
export const coverData = (id, key) => invoke("canvas_cover_data", { id, key });
export const coverPrune = (id, keep) => invoke("canvas_cover_prune", { id, keep });
export const ebookToc = (id, rel, linked) =>
  invoke("canvas_ebook_toc", { id, rel, linked: Boolean(linked) });
export const ebookChapter = (id, rel, linked, index) =>
  invoke("canvas_ebook_chapter", { id, rel, linked: Boolean(linked), index });
/* Markdown 文件块的正文图片副本存在 <画布>/notes/<块id>/ */
export const saveCanvasNoteImage = (id, itemId, data, ext) =>
  invoke("canvas_save_note_image", { id, itemId, data, ext });
/* 复制 Markdown 文件块：图床 notes/<块id>/ 搬一份、正文里旧块路径换成新块 */
export const duplicateFileAssets = (id, itemId, toId, toItemId, toSrc) =>
  invoke("canvas_duplicate_file_assets", { id, itemId, toId, toItemId, toSrc });
/* 清理 Markdown 文件块的 notes/<块id>/ 图床目录 */
export const deleteNoteAssets = (id, itemId) => invoke("canvas_delete_note_assets", { id, itemId });
/* 退出 Markdown 编辑时清掉本块图床里正文已不再引用的图片，返回清理数量 */
export const pruneNoteAssets = (id, itemId, text) =>
  invoke("canvas_prune_note_assets", { id, itemId, text });
/* 画面块的绘制指令和素材表一块一份，住在 <画布>/pictures/<块id>.json：
   手绘一笔就上百个点，塞进 items.json 会把整个画布的读写一起拖慢。 */
export const readPicture = (id, itemId) => invoke("canvas_read_picture", { id, itemId });
export const writePicture = (id, itemId, cmds, symbols) =>
  invoke("canvas_write_picture", { id, itemId, cmds, symbols: symbols || {} });
export const deletePicture = (id, itemId) => invoke("canvas_delete_picture", { id, itemId });
/* 生图面板的提示词和参数，一块一份，住在 <画布>/genpanels/<块id>.json。
   出的那张图不在这里——它落在 images/ 里，路径记在块上，和图片块同一套规矩。 */
export const readGen = (id, itemId) => invoke("canvas_read_gen", { id, itemId });
export const writeGen = (id, itemId, content) => invoke("canvas_write_gen", { id, itemId, content });
export const deleteGen = (id, itemId) => invoke("canvas_delete_gen", { id, itemId });
/* 出图引擎：一次只出一张，进度和成品走事件（gen-progress / gen-preview / gen-done / gen-failed） */
export const genStatus = () => invoke("gen_status");
export const genDefaults = (family) => invoke("gen_defaults", { family: family || null });
export const genDefaultsSet = (defaults, family) =>
  invoke("gen_defaults_set", { defaults, family: family || null });
export const genDefaultsReset = (family) => invoke("gen_defaults_reset", { family: family || null });
export const genStart = (req) => invoke("gen_start", { req });
export const genCancel = (block) => invoke("gen_cancel", block ? { block } : {});
/* 视频生成：一次一条，进度和成品走事件（video-progress / video-done / video-failed），
   成品是缓存文件的绝对路径，落图时再拷进画布 video/。 */
export const genVideoStart = (req) => invoke("gen_video_start", { req });
export const genVideoCancel = (block) => invoke("gen_video_cancel", block ? { block } : {});
export const genVideoStatus = () => invoke("gen_video_status");
export const genVideoApiGet = () => invoke("gen_video_api_get");
export const genVideoModels = (config) => invoke("gen_video_models", { config });
/* 复制块时把源块那份文件再拷一份进目标画布，返回新的相对路径；
   引用态那块也照样收：从它记的原文件路径拷，粘出来的块从此自己带一份 */
export const duplicateMedia = (id, itemId, toId, toItemId) =>
  invoke("canvas_duplicate_media", { id, itemId, toId, toItemId });
/* 画面块垫的位图：items.json 里没有它的记录，src 只能由前端从指令里读出来直给，
   后端仍旧只认源画布 images/ 以内（或引用态那个原文件绝对路径）。 */
export const duplicatePictureImage = (id, src, linked, toId) =>
  invoke("canvas_duplicate_picture_image", { id, src, linked: Boolean(linked), toId });
export const revealCanvas = (id) => invoke("canvas_reveal", { id });
/* 导出：图片块先读成 data URL 再进导出图（asset 协议是另一个源，直接画会污染画布）；
   拼好的 PNG / PDF 交给后端弹保存框写盘，取消返回 null。 */
export const imageData = (id, src, linked) =>
  invoke("canvas_image_data", { id, src, linked: Boolean(linked) });
export const exportSave = (name, ext, data) => invoke("canvas_export_save", { name, ext, data });
/* agent 导出：不弹框，直接写数据根下的 exports/ */
export const exportAuto = (name, ext, data) => invoke("canvas_export_auto", { name, ext, data });

export const openExport = (path) => invoke("canvas_open_export", { path });
/* 落图抓屏：抓窗口客户区当前画面，返回 PNG data URL；和屏幕像素一致 */
export const captureViewport = () => invoke("webview_capture");
/* 分段导出：先选一次文件夹，之后一张一张写进去，不弹 N 个保存框 */
export const exportPickDir = () => invoke("canvas_export_pick_dir");
export const exportWrite = (dir, name, ext, data) =>
  invoke("canvas_export_write", { dir, name, ext, data });
/* 跨画布搜索：后端把所有画布的 items.json 扫一遍，只认块里的文字 */
export const searchSpace = (query) => invoke("canvas_search", { query });
/* 公众号「从画布插入面板」：一次扫全部画布，列出所有可转图插入的图片/图表块 */
export const wxPanels = () => invoke("canvas_wx_panels");
/* 客户版网页是一整个目录：按相对路径写文件（父目录自动建），写完可以打开那个文件夹 */
export const exportWritePath = (dir, rel, data) =>
  invoke("canvas_export_write_path", { dir, rel, data });
export const exportReveal = (path) => invoke("canvas_export_reveal", { path });

/* 数据库工作台：把画布上的 .db / .sqlite 文件当 SQLite 打开。
   路径只从画布 id + rel + linked 解析，前端开不出画布目录以外的东西。 */
export const dbInspect = (id, rel, linked) =>
  invoke("canvas_db_inspect", { id, rel, linked: Boolean(linked) });
export const dbTableRows = (id, rel, linked, table, offset, limit) =>
  invoke("canvas_db_table_rows", { id, rel, linked: Boolean(linked), table, offset, limit });
export const dbQuery = (id, rel, linked, sql) =>
  invoke("canvas_db_query", { id, rel, linked: Boolean(linked), sql });
export const dbSaveTable = (id, rel, linked, table, columns, rows) =>
  invoke("canvas_db_save_table", { id, rel, linked: Boolean(linked), table, columns, rows });
export const dbCreateTable = (id, rel, linked, table, columns) =>
  invoke("canvas_db_create_table", { id, rel, linked: Boolean(linked), table, columns });
export const dbAlterTable = (id, rel, linked, oldTable, newTable, columns) =>
  invoke("canvas_db_alter_table", { id, rel, linked: Boolean(linked), oldTable, newTable, columns });
export const dbDropTable = (id, rel, linked, table) =>
  invoke("canvas_db_drop_table", { id, rel, linked: Boolean(linked), table });
