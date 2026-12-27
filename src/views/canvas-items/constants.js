/* canvas-items/constants.js —— 从 canvas-items.js 拆出（导出名不变，入口统一 re-export）。 */

export const DEFAULT_BORDER = "#9a9a9a";
/* 矩形/椭圆的边框宽度，跟样式表里 .canvas-item-rect/.canvas-item-ellipse 的 2px 对齐 */
export const BORDER_DEFAULT_WIDTH = 2;
export const BORDER_MAX_WIDTH = 40;
/* 卡片型面板（文件/图片等）的边框和圆角，跟样式表里的 1px 实线、10px 圆角对齐 */
export const CARD_DEFAULT_BORDER_WIDTH = 1;
export const CARD_DEFAULT_RADIUS = 10;
/* 直线 / 箭头：线宽和箭头头部大小（箭头大小是 marker 的用户空间像素，和线宽独立调） */
export const LINE_WIDTH_DEFAULT = 2;
export const LINE_WIDTH_MIN = 1;
export const LINE_WIDTH_MAX = 12;
export const ARROW_SIZE_DEFAULT = 12;
export const ARROW_SIZE_MIN = 6;
export const ARROW_SIZE_MAX = 30;
export const TEXT_DEFAULT_WIDTH = 320;
/* 文字块默认的圆角，跟样式表里 .canvas-item-text 的 border-radius 保持一致 */
export const TEXT_DEFAULT_RADIUS = 10;
/* 文字块行高（倍数）：默认 1.5 对齐样式表；滑条范围和步进也以这里为准 */
export const TEXT_LINE_HEIGHT_DEFAULT = 1.5;
export const TEXT_LINE_HEIGHT_MIN = 1;
export const TEXT_LINE_HEIGHT_MAX = 3;
export const TEXT_LINE_HEIGHT_STEP = 0.1;
export const IMAGE_MAX_SIDE = 520;
export const AUDIO_DEFAULT_WIDTH = 520;
export const AUDIO_DEFAULT_HEIGHT = 70;
/* 下限压到 120：缩略图面板只有 136 宽，160 的旧下限会把它顶大 */
export const VIDEO_MIN_WIDTH = 120;
export const VIDEO_MIN_HEIGHT = 120;
export const VIDEO_DEFAULT_WIDTH = 480;
export const VIDEO_DEFAULT_HEIGHT = 300;
/* 底部控制条占掉的高度：自动按视频比例定块高时要把这条算进去 */
export const VIDEO_ROW_HEIGHT = 34;
export const VIDEO_MAX_SIDE = 640;
/* 图表块：源码是 Mermaid，卡片里放渲出来的 SVG。默认给一屏能看清流程图的大小 */
export const CHART_DEFAULT_WIDTH = 520;
export const CHART_DEFAULT_HEIGHT = 380;
export const CHART_MIN_WIDTH = 160;
export const CHART_MIN_HEIGHT = 120;
/* 源码上限：再长就不是「画布上一块图」而是整篇文档了，Mermaid 自己也要几秒钟才渲得完 */
export const CHART_SOURCE_MAX = 20000;
/* 跳转面板：一块画布内的轻量文字超链接，点文字把镜头带到目标块（本画布或别的画布） */
export const LINK_DEFAULT_WIDTH = 220;
export const LINK_DEFAULT_HEIGHT = 44;
export const LINK_MIN_WIDTH = 64;
export const LINK_MIN_HEIGHT = 28;
/* 自动贴合文字时的宽度上限：超长文案封顶后让文字在块内折行，不把块拉到一屏宽 */
export const LINK_AUTO_MAX_WIDTH = 360;
/* 目标名只是显示缓存：目标块被删了，链接上还能看出当初指向谁 */
export const LINK_LABEL_MAX = 120;
/* 链接显示文字可以自定义，和 targetLabel 分开存；留空时回退显示目标名 */
export const LINK_TEXT_MAX = 200;
/* 缩略图面板的统一尺寸：PDF / 文本 / 电子书 / 音频 / 视频 / md 都用这个，
   和书封阵列里那套 160×253 比例接近，但更小一点，密排时不挤 */
export const FILE_THUMB_WIDTH = 168;
export const FILE_THUMB_HEIGHT = 212;
/* 文件卡片按附件条来做：宽度默认够长名字省略号收尾 */
export const FILE_DEFAULT_WIDTH = 320;
export const FILE_DEFAULT_HEIGHT = 84;
/* PDF 页按 A4 比例：420 宽时一页约 594 高，块给 560 就基本是一屏 */
export const PDF_DEFAULT_WIDTH = 420;
export const PDF_DEFAULT_HEIGHT = 560;
/* 文本类文件在卡片里直接给只读预览：折叠只露几行，展开后才允许自己拉大小 */
export const FILE_TEXT_WIDTH = 420;
export const FILE_TEXT_EXPANDED_HEIGHT = 320;
/* 电子书进画布是「果冻书签」卡（上面分类和体积 + 中间书封 + 下方书名作者）：
   168×300 正好让封面保持 0.74 的竖版书比例，和文件便签 168 宽保持同一列宽。
   真要读正文走「查看」整屏。 */
export const EBOOK_DEFAULT_WIDTH = 168;
export const EBOOK_DEFAULT_HEIGHT = 300;
/* 电子书目前只有一款果冻书签风格；字段先留着，后续加风格不用改数据结构 */
export const EBOOK_PANEL_STYLE_ID = "jelly-bookmark";
export const EBOOK_PANEL_RADIUS = 10;
/* 电子书大多数时候也只露出一张书封；下限跟普通文件卡对齐，
   允许用户把它压成很小的索引封面，不再被 160px 的旧下限卡住。 */
export const EBOOK_MIN_WIDTH = 24;
export const EBOOK_MIN_HEIGHT = 24;
/* DOCX 块：把 Word 文档转成 HTML 在卡片里只读预览，默认给到能读几段的尺寸 */
export const DOCX_DEFAULT_WIDTH = 420;
export const DOCX_DEFAULT_HEIGHT = 360;
export const DOCX_MIN_WIDTH = 220;
export const DOCX_MIN_HEIGHT = 160;
/* XLSX 块：表格预览，行比文字高，默认给到能看见表头加几行的尺寸 */
export const XLSX_DEFAULT_WIDTH = 460;
export const XLSX_DEFAULT_HEIGHT = 360;
export const XLSX_MIN_WIDTH = 240;
export const XLSX_MIN_HEIGHT = 180;
/* PPTX 块：把每一页拆成绝对定位的文本框/图片/表格，按原始版面比例还原。
   默认给到能看清单页的高度，用户还能接着拉大 */
export const PPTX_DEFAULT_WIDTH = 460;
export const PPTX_DEFAULT_HEIGHT = 300;
export const PPTX_MIN_WIDTH = 240;
export const PPTX_MIN_HEIGHT = 180;
/* 画面块：一块矢量画面。块自身的宽高就是裁剪框，画进去的坐标可以无限往外延伸，
   框外的浏览器直接裁掉——所以「往画外继续画」不需要改块的大小，挪裁剪框就行。 */
export const PICTURE_MIN_WIDTH = 160;
export const PICTURE_MIN_HEIGHT = 120;
export const PICTURE_DEFAULT_WIDTH = 560;
export const PICTURE_DEFAULT_HEIGHT = 420;
/* 指令条数与单条点数：画面是 svg 节点，堆到几万个浏览器会直接卡死。
   到了上限就丢掉多出来的部分，宁可少画几笔也不整块不动。 */
export const PICTURE_MAX_CMDS = 4000;
export const PICTURE_MAX_POINTS = 4000;
/* 素材表：一条 use 顶一整组指令，所以光卡顶层条数不够——
   真把浏览器压死的是展开后的节点数。软上限，超了这次就不落笔并说明白。 */
export const PICTURE_MAX_SYMBOLS = 200;
export const PICTURE_MAX_SYMBOL_CMDS = 300;
export const PICTURE_MAX_EXPANDED = 20000;
export const PICTURE_TEXT_FONTS = ["sans", "serif", "mono", "cjk"];
/* 手绘的两种笔：pen 一路等宽，brush 沿笔程提按（走得快细、停住粗）。
   宽度记的是画面单位而不是屏幕像素——块放大笔画跟着变粗，跟在纸上画是一回事。 */
export const PICTURE_STROKE_KINDS = ["pen", "brush"];
export const PICTURE_STROKE_WIDTH_MIN = 0.5;
export const PICTURE_STROKE_WIDTH_MAX = 120;
export const PICTURE_STROKE_DEFAULT_WIDTH = 6;
/* 落点抽稀：比这个间距还近的点不收。手一抖在原地蹭一下会堆出一坨完全重合的点，
   除了把笔画栈和文件撑大没有任何用处。 */
export const PICTURE_STROKE_MIN_STEP = 1.2;
/* 橡皮判定再往外让这么多：笔迹细的时候指着它旁边一点也该擦得掉 */
export const PICTURE_ERASER_TOLERANCE = 4;
/* 生图面板：三个独立面板（文生图 / 图生图 / 局部重绘），提示词、参考图和底图都装在面板里。
   默认尺寸按「左提示词 + 右参考图」并排给足宽度，用户仍可自由拖拽缩放。 */
export const GEN_MIN_WIDTH = 340;
export const GEN_MIN_HEIGHT = 240;

/* 生图面板上直接铺出来的五档常用尺寸（都是 32 的倍数，走 API 也合法） */
export const GEN_QUICK_SIZES = [
  { label: "1:1", w: 1024, h: 1024 },
  { label: "4:3", w: 1280, h: 960 },
  { label: "3:4", w: 960, h: 1280 },
  { label: "16:9", w: 1344, h: 768 },
  { label: "9:16", w: 768, h: 1344 },
];
/* 新面板默认宽一点，让提示词和参考图并排不挤；太小会被 GEN_MIN 兜住 */
export const GEN_DEFAULT_WIDTH = 560;
export const GEN_DEFAULT_HEIGHT = 300;
/* 提示词给到 4000 字：够写一整段画面描述，又不至于把这份内容文件当笔记使 */
export const GEN_TEXT_MAX = 4000;
export const GEN_IMAGE_MIN = 256;
/* H3-Image 能出到 4096（16MP）；Qwen 那侧后端再压回 2048 */
export const GEN_IMAGE_MAX = 4096;
/* 引擎要 32 的倍数，差一个就整条调度错位 */
export const GEN_IMAGE_STEP = 32;
export const GEN_IMAGE_DEFAULT = 1024;
export const GEN_STEPS_MIN = 1;
export const GEN_STEPS_MAX = 100;
export const GEN_STEPS_DEFAULT = 30;
export const GEN_CFG_MIN = 1.0;
export const GEN_CFG_MAX = 20.0;
export const GEN_CFG_DEFAULT = 6.0;
/* 0 = 跟着当前模型走：Qwen 30 步 / cfg 6，H3-Image 6 步 / cfg 1。
   块上没显式设过就是它，面板点「开始」不吃死某一族的默认。 */
export const GEN_STEPS_AUTO = 0;
export const GEN_CFG_AUTO = 0;
/* 视频面板：一块远端出片的取景窗。参数比生图少——时长和画幅就够，
   步数/种子这些本地引擎参数在视频 API 上不存在。 */
export const GEN_VIDEO_MIN_WIDTH = 320;
export const GEN_VIDEO_MIN_HEIGHT = 360;
export const GEN_VIDEO_DEFAULT_WIDTH = GEN_VIDEO_MIN_WIDTH;
export const GEN_VIDEO_DEFAULT_HEIGHT = GEN_VIDEO_MIN_HEIGHT;
export const GEN_VIDEO_SECONDS_DEFAULT = 6;

/* 出图那一档：auto 是「看连线自己定」——没接图就文生图，接一张当底图，接多张当参考。
   明写 t2i / i2i / edit 才能盖掉这个推断（画风锚点那种「只有一张但它是参考图」就得明写）。
   本地高清放大（upscale）已随本地引擎移除，不再是一个可选的档。 */
export const GEN_MODES = ["auto", "t2i", "i2i", "edit", "inpaint"];
export const GEN_MODE_DEFAULT = "auto";
export const GEN_MODE_LABELS = {
  auto: "自动",
  t2i: "文生图",
  i2i: "图生图",
  edit: "参考图编辑",
  inpaint: "局部重绘",
};
/* 图生图改多少：0 原样、1 全改。默认跟上游 sd_img_gen_params_init 的 0.75 一致 */
export const GEN_STRENGTH_MIN = 0;
export const GEN_STRENGTH_MAX = 1;
export const GEN_STRENGTH_DEFAULT = 0.75;
/* 面板上的尺寸：常用比例、手机、电脑、证件照各给几档。
   像素一律取引擎要求的 32 倍数、不超过 2048，所以常见分辨率都取最接近的合法值
   （1080→1088 这种）；证件照给的是比例和出图尺寸，打印前再缩到具体毫米对应像素。 */
/* 每类面板拖角缩放的地板：拉到这里就不动了，免得块缩成看不见内容的一小坨 */
/* 同上：缩略图面板 136 宽，下限得让得开 */
export const AUDIO_MIN_WIDTH = 120;
export const AUDIO_MIN_HEIGHT = 64;

/* 歌单面板：自己的音频目录 + 自己的曲目列表，果冻便签卡片 */
export const PLAYLIST_DEFAULT_WIDTH = 620;
export const PLAYLIST_DEFAULT_HEIGHT = 460;
export const PLAYLIST_MIN_WIDTH = 380;
export const PLAYLIST_MIN_HEIGHT = 240;
/* 缩略图可以缩得很小：小到装不下书名时，卡面只留封面（见 cover.css 的 is-tiny）。
   以前卡 160 宽，想摆一排小图标都做不到 */
export const FILE_MIN_WIDTH = 24;
export const FILE_MIN_HEIGHT = 24;
/* 提案页框：一块就是一张客户要看的页。尺寸按 96dpi 的纸面给，导出时整页抓图 */
export const PAGE_RATIOS = {
  a4: { label: "A4 竖", w: 794, h: 1123 },
  a4l: { label: "A4 横", w: 1123, h: 794 },
  "16:9": { label: "16:9", w: 1280, h: 720 },
  "4:3": { label: "4:3", w: 1024, h: 768 },
};
