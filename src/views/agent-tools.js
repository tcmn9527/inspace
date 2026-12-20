/* MCP 工具表：给 agent 看的名字、说明和参数，以及把一次调用派给动作层的分发。
 *
 * 这里只做「参数翻译 + 切页 + 演示节奏」；真正改数据的是 canvas.js
 * 里那套和菜单、拖拽共用的动作函数，所以 agent 和用户手工操作不会写出两种状态。
 *
 * 所有会改界面的工具都默认先切到对应页面，用户能当场看见；返回前留一小拍高亮，
 * 传 pace: "instant" 可以跳过这一拍。 */

import { GUIDE_TOPICS, guideText } from "./agent-guide.js";
import { canvasAgent, current } from "./canvas.js";
import { articleExport, articleGenerate, articleTemplateApply, articleTemplateExtract, articleTemplateList } from "./canvas/article-templates.js";
import { wxArticleAgent } from "./wx-article.js";
import { ttArticleAgent } from "./tt-article.js";
import { outsideCount, pageWidth, setPageWidth } from "./canvas/page-width.js";
import { THEME_LIST, currentTheme, setTheme } from "./theme.js";

const { invoke } = window.__TAURI__.core;
const { emitTo, listen } = window.__TAURI__.event;
/* 播放器窗口回报的诊断数据（MCP 自查用） */
window.__musicDiag = null;
listen("inspace:music-diag", (event) => {
  window.__musicDiag = event.payload;
}).catch(() => {});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PACE = {
  type: "string",
  enum: ["normal", "instant"],
  description: "演示节奏。normal（默认）会滚动镜头、给目标加一圈光带；instant 只改结果不演示。",
};

const ID = { type: "string", description: "块的 id（从 space_scene / block_create 的返回里拿）" };
const IDS = { type: "array", items: { type: "string" }, description: "一组块的 id" };
const COLOR = { type: "string", description: "颜色，CSS 色值如 #ff8800；空字符串表示无" };
const POINTS = {
  type: "array",
  description:
    "手动折点：世界坐标 {x,y} 数组，线按 from → 折点依次 → to 走；最多 40 个，传 [] 清空回到自动走线",
  items: {
    type: "object",
    properties: { x: { type: "number" }, y: { type: "number" } },
    required: ["x", "y"],
  },
};
const BEND = {
  type: "boolean",
  description: "折点模式：true 打开，之后可以拖线身加折点；false 关闭并清除所有折点。连线默认关闭",
};
const X = { type: "number", description: "块左上角的世界坐标 x（画布坐标，原点在画布左上角）" };
const Y = { type: "number", description: "块左上角的世界坐标 y" };
const W = { type: "number", description: "宽度（像素）" };
const H = { type: "number", description: "高度（像素）" };

/* 画面块的绘制指令。坐标是块内画面坐标：块左上角就是原点，可以出现负数——
   画到框外面数据还在，把块拉大或挪裁剪框就露出来。 */
const PICTURE_CMDS = {
  type: "array",
  description: "一组绘制指令，按给的顺序叠放（后面的盖前面的）",
  items: {
    type: "object",
    properties: {
      i: { type: "number", description: "指令号：不传就自动编号；删改某一条要靠它" },
      op: { type: "string", enum: ["rect", "poly", "line", "stroke", "text", "group", "use", "image"], description: "矩形 / 闭合多边形 / 折线 / 一笔墨迹 / 文字 / 分组 / 摆一份素材 / 垫一张位图" },
      x: { type: "number", description: "rect / image 的左上角、text 的基线起点、group 的平移 x" },
      y: { type: "number", description: "rect / image 的左上角、text 的基线起点、group 的平移 y" },
      w: { type: "number", description: "rect 宽；image 是垫进去的框宽（不给就照原图量，picture_draw 可以省掉这两个数）" },
      h: { type: "number", description: "rect 高；image 是框高" },
      radius: { type: "number", description: "rect 圆角（px）" },
      fill: {
        type: ["string", "object"],
        description: "填充：颜色 #rgb / #rrggbb / #rrggbbaa，或渐变对象 {type:\"linear\",x1,y1,x2,y2,stops:[{at,color}]} / {type:\"radial\",cx,cy,r,stops}（坐标默认按这块形状的包围盒比例 0~1，要按块内画面像素就加 units:\"user\" 并把四个数写全），或图案对象 {pattern:\"hatch\"|\"grid\"|\"dots\",gap,angle,color,width,background} / {pattern:\"tile\",ref:素材名,dx,dy,angle,background}——图案是按块内画面像素反复铺的漆，瓦、砖、鳞片靠 tile。background 是铺在纹样底下的那层底色（瓦缝里的木色、布纹里的布本），有了它就不必把同一条形状画两遍：一遍底色一遍纹样",
      },
      stroke: {
        type: ["string", "object"],
        description: "描边：同 fill，颜色、渐变、图案都行",
      },
      strokeWidth: { type: "number", description: "描边宽度（px）" },
      opacity: { type: "number", description: "整条透明度 0–1，默认 1" },
      filter: {
        type: ["object", "array"],
        description:
          '柔边、投影、发光、调色，任何一种 op 都能带：{type:"blur",r} 化开边缘（远景、水汽、焦外）、{type:"shadow",dx,dy,r,color,h} 落在纸上的投影（color 不给是半透的黑）、{type:"glow",r,color} 自己发亮（不给是暖黄，正好是灯笼的颜色）、{type:"gray"|"bright"|"contrast",k} 去色 / 提亮 / 加对比（k 是倍数，1 就是原样）。r 是化开的半径（块内画面像素 0.5~200，跟着块缩放一起缩放）。shadow 还可以写 h：这东西在画里立起多高（块内画面像素）——写了 h 的不是把剪影挪一份，是从这条指令的脚底拖出一片真正的落影，影长 = h / tan(太阳高度)，太阳压得越低影子越长，越往末梢越淡（那道渐变不用你自己叠），方向由块上那套光给（没打光就一片都不画）；默认硬边，r 不给就是 0，要羽化再自己写。h 别照抄画面上看到的高度：散点俯视里那条立面已经把俯视压掉的比例算进去了，给它的一半上下，先给短了再往上加。挂在 group 上时组里每一笔各挤自己那一片，不是整组挤一大片；素材（use）算一笔，整个素材按外接框挤一片，不会素材里每一笔各拖一道。明确写了 dx / dy 的那一头照旧一个字不动。要几样一起用就写成数组，按序生效，比如压一张参考图用 [{type:"gray"},{type:"contrast",k:1.4}]。一条 css 滤镜是一次离屏合成，别每条都挂；写了 h 的那片落影是个多边形，不占合成',
      },
      blend: {
        type: "string",
        enum: [
          "multiply",
          "screen",
          "overlay",
          "darken",
          "lighten",
          "color-dodge",
          "color-burn",
          "hard-light",
          "soft-light",
          "difference",
          "exclusion",
          "hue",
          "saturation",
          "color",
          "luminosity",
        ],
        description:
          "混合模式：和已经画在它下面的内容叠色。叠墨用 multiply（淡彩一层层压深）、叠光用 screen、压明暗用 overlay / soft-light；不写就是正常盖上去。只在这块画面里互相影响，不会把画纸底色和块外的东西搅黑",
      },
      cap: { type: "string", enum: ["round", "square", "butt"], description: "折线端头，默认 round" },
      clip: {
        type: "object",
        description:
          '剪刀：只画得出这个形状里面的部分，任何一种 op 都能带。写成形状对象本身：{op:"rect",x,y,w,h,radius}、{op:"poly"|"line",points}（点还能带 c1/c2 让边是曲线）、或 {ref:"素材名",x,y,rotate,scale} 拿一份现成素材当剪刀——一百个窗共用一把，别把同一个形重算一百遍。坐标是块内画面像素，和这条指令自己在同一套坐标系；group / use 自带位移旋转时，剪刀留在这一层不动（窗在墙上转，纸不会跟着挪）。裁剪永远再和这块的画框相交，越不出块。剪掉的那部分看不见，橡皮也擦不到。剪不出任何形状（ref 的素材里没有面）就不挂剪刀，画面照出',
      },
      mask: {
        type: "object",
        description:
          '软边遮罩，形状写法同 clip，多两样：fill 是拿什么当透明度——白=留着、黑=没了，不给是纯白（等价于硬边剪刀）；写成渐变就是渐隐，比如 {type:"linear",y2:1,stops:[{at:0,color:"#fff"},{at:1,color:"#000"}]} 自上而下淡出，图案漆也行（hatch 就是隔着百叶窗看）。soft 是羽化半径 0~200（块内画面像素），给边缘化开一点。遮罩的生效区域按整块画区算，一条长渐变不会被齐根截断。一条遮罩是一次离屏合成，别每条都挂。mask 不参与橡皮判定——渐变没有硬边界，擦得到的界在这儿划不出来',
      },
      close: { type: "boolean", description: "line 想围成闭合面时给 true（等价于 op=poly）；描边的线就用 line，闭合的形就用 poly" },
      kind: { type: "string", enum: ["pen", "brush"], description: "op=stroke 的笔：pen 一路等宽，brush 按每个点的 w 提按" },
      grain: {
        type: "number",
        description:
          "op=stroke 的枯笔程度 0~1，不写就是 0（实墨一杆，和现在一样）。墨少了笔幅会撕开：一笔被拆成几根各自长短不齐的细丝，中间露纸、末端分叉。0.4~0.7 是常用的枯，0.9 以上只剩几根丝。股数和断口的位子由这条点串自己算出来——同样的点永远画成同样的形，重开、重发都不会变样；想换个枯法就改点。只作用于 stroke，poly / line 不认这个字段；橡皮擦的还是这一整条，不是一根根丝",
      },
      points: {
        type: "array",
        description: "poly / line / stroke 的顶点，{x,y} 或直接 [x,y]；最多 4000 个点。poly / line 的点还能带 c1、c2 两个控制点（{x,y}），带上这一段就是三次贝塞尔曲线，不带还是直线。stroke 的点另可各带一个 w（那一点的笔宽），用来做毛笔的提按",
        items: {
          type: "object",
          properties: {
            x: { type: "number" },
            y: { type: "number" },
            c1: { type: "object", description: "poly / line：进入这一点的第一个控制点 {x,y}，不写就直线段" },
            c2: { type: "object", description: "poly / line：进入这一点的第二个控制点 {x,y}" },
            w: { type: "number", description: "op=stroke：这一点的笔宽（px），不给就用这条的 size" },
          },
          required: ["x", "y"],
        },
      },
      text: { type: "string", description: "op=text 要写的字，最多 500 字" },
      size: { type: "number", description: "text 的字号 / stroke 的笔宽（px）" },
      color: { type: "string", description: "op=text 的字色 / op=stroke 的墨色" },
      weight: { type: "string", enum: ["normal", "bold"], description: "字重" },
      font: { type: "string", enum: ["sans", "serif", "mono", "cjk"], description: "字体族；cjk 走系统中文黑体，题字用这个" },
      rotate: { type: "number", description: "旋转的度数：group / use 绕自己的落点，image 绕那张图的框中心" },
      scale: { type: "number", description: "缩放倍数（group / use），默认 1" },
      cmds: { type: "array", description: "group 的子指令，写法同外层" },
      name: {
        type: "string",
        description:
          "图层名，任何一种 op 都能带，两处都用它：素材里给要单独开关的那几笔起名，use 靠 hide / variant 挑；块上把同名指令算成一层（group 里单独起了名的那笔也算，关它只从组里摘那一笔），用 picture_layers 的 hide / show（或 picture_draw 的 hidden）整层开关——关掉的层真不画，指令和数据都还在，条数与展开额度照样占着。几笔要一起开关就包一层 group 起同名",
      },
      variants: {
        type: "array",
        items: { type: "string" },
        description: "这一层属于哪几个变体：素材里同一个图层想要好几种样子时标它，use 的 variant 挑中谁就只画谁那一套。标了 variants 的层是「某一副样子才出现的那一笔」——use 没给同名 variant 时它不画，所以一份素材的几副样子不会同时糊在图上；常驻的那几笔别标",
      },
      face: {
        type: "string",
        enum: ["up", "down", "left", "right", "front", "back"],
        description:
          "这一面的朝向，任何一种 op 都能带，只有这块打了光（picture_light）才有用：吃多少光由光来的方位角和这个朝向的夹角算出来，不用你心算明暗。front 正对观者（受光只看光源抬高多少，和方位角无关）、back 背对观者。没写 face 的指令不吃光，保持固有色——所以光是一点点加上去的，先给该受光的几组写 face。group 写一次，组里没自己写的每一笔都跟着这个面；use 写的朝向传给素材里的每一笔（同一份瓦摆在朝左的坡和朝右的墙上会各自变色）。只有漆跟着明暗走：fill（颜色 / 渐变 / 图案连同它的底色）才吃光，墨不吃——描边 stroke、一条 line、毛笔一笔、题字都守住固有色，那是贴在面上的黑，不是受光的立面。词写错整条丢掉并报回 dropped",
      },
      ref: { type: "string", description: "use 用哪个素材名 / tile 图案铺哪个素材，得是这块 symbols 里已经定义好的" },
      variant: { type: "string", description: "use：挑素材的哪一个变体（图层上 variants 标过的名字）。不挑就只画没标 variants 的那些常驻笔；标了变体的层只有挑中它才出现" },
      hide: { type: "array", items: { type: "string" }, description: "use：关掉素材里这几个名字的图层，其余照画" },
      src: { type: "string", description: 'image 垫的那张图：images/xxx.png（这个画布里的，拷贝态）或本机绝对路径 C:\\某处\\参考图.png（引用原图，不拷字节）。联网地址和 data: 内联一律不认——这应用要离线也画得出来，一串 base64 还会把 pictures/<块id>.json 撑爆' },
      path: { type: "string", description: 'image 简写：图还在本机某个位置就直接写 path，应用会把它拷进这个画布、回填 src，顺手量好 w / h；和 src 同时给以 path 为准。文件读不出来就整次报错，不会悄悄少一张' },
      fit: { type: "string", enum: ["meet", "fill"], description: 'image 的框和图片本身比例不一致时怎么办：meet（默认）等比缩到整张都在框内、居中留边；fill 硬拉成正好铺满框，会变形' },
    },
    required: ["op"],
  },
};

/* 素材表：{"名字":{cmds:[...]}}。一条 use 顶一整个素材，几百个小人、几万片瓦
   才不至于把浏览器压死；也是 agent 别再一条条重算同一栋房子的唯一办法。 */
const PICTURE_SYMBOLS = {
  type: "object",
  description:
    '这块画面的素材表 {"名字":{cmds:[...],ox,oy,w,h}}：名字自己起（1~32 字），cmds 写法同外层指令。ox/oy 是落点（use 的 x,y 就对准它，默认 0,0），w/h 是声明的框，只有拿它当 tile 平铺单元时非要不可。素材内部不能再嵌 use，也不能再点别的素材当剪刀。值写成 null 是删掉这个素材，还有 use 在用它、拿它当剪刀（clip / mask 的 ref）、或用它的 tile 平铺都不让删。和 cmds 在同一个请求里发来才认得新名字',
  additionalProperties: {
    type: ["object", "null"],
    properties: {
      cmds: { type: "array", items: PICTURE_CMDS.items, description: "素材自己的指令串，坐标是素材本地坐标" },
      ox: { type: "number", description: "落点在素材坐标里的 x" },
      oy: { type: "number", description: "落点在素材坐标里的 y" },
      w: { type: "number", description: "素材声明的框宽，tile 平铺一格多大照它" },
      h: { type: "number", description: "素材声明的框高" },
    },
  },
};

/* 一套光：整块只认一个光源，逐条指令只声明自己那面朝哪儿，明暗由这儿算。
   挂在块上，不写进任何一条指令——改一次光要重写上千条的话，幂等和性能都顶不住。 */
const PICTURE_LIGHT = {
  type: ["object", "null"],
  description:
    "这块的一套光；写成 null 就是关掉。整块只认一个光源，每条指令只声明自己那面朝哪儿（face），明暗由夹角算出来，不用你心算",
  properties: {
    angle: { type: "number", description: "光从哪个方位来：0 是正上方、顺时针数、315 就是左上方（必填）" },
    elev: { type: "number", description: "光源抬高 0~90，默认 45：0 贴着画面侧打（明暗差最大）、90 和观者同侧（只剩 front / back 有差别，投影也短到没有）" },
    lit: { type: "string", description: "受光端往哪个颜色拉，默认 #fff4de（暖阳光）" },
    dark: { type: "string", description: "背光端往哪个颜色拉，默认 #2f3a52（天光兜底的冷影）" },
    k: { type: "number", description: "拉伸强度 0~1，默认 0.3：越大越把颜色往光色 / 影色那两端拉。别一上来就拉满——吃一半光的那类面（朝天的屋顶、地面）在 k 大时算出来就是 (光色+影色)/2，固有色被吃干、整幅像蒙了张灰纸；0.3 是「看得出朝向差、颜色还是自己的」那一档，要浓再往 0.5 走" },
  },
};

/* 生图面板那七个字段：面板上只摆提示词框和一颗按钮，尺寸/步数/贴合度/种子没有控件，
   只有这条通道能改——和画面块的光是同一个约定。
   建块和改块共用一份，漏一个不报错、那块会安静地建成默认值。 */
const GEN_PROPS = {
  prompt: { type: "string", description: "生图面板的提示词（这一张要什么）" },
  imageW: { type: "number", description: "出图宽，256~4096，自己贴到 32 的倍数，默认 1024" },
  imageH: { type: "number", description: "出图高，同上" },
  mode: {
    type: "string",
    enum: ["auto", "t2i", "i2i", "edit", "inpaint"],
    description:
      "出图那一档。auto（默认）看连线自己定：没接图=文生图，接一张=图生图，接多张=参考图编辑。" +
      "只有「一张参考图而不是底图」这种要明写 edit（画风锚点就是这种）；一张也不接却想文生图，明写 t2i 盖掉连线。" +
      "inpaint 是局部重绘：连一张底图、再带 mask，白的地方按 prompt 重画。",
  },
};

const GEN_KEYS = Object.keys(GEN_PROPS);

/* waitSeconds：这条命令最长可能占住总线多久，只给 Rust 那头的等待上限用，
   注册时会被摘掉，不进 tools/list。没写的走默认 120 秒。 */
const def = (name, description, properties = {}, required = [], waitSeconds = 0) => ({
  name,
  description,
  ...(waitSeconds ? { waitSeconds } : {}),
  inputSchema: {
    type: "object",
    properties: { ...properties, pace: PACE },
    required,
  },
});

const TOOL_DEFS = [
  def("guide", "速查手册：所有工具怎么配合用、每种块怎么建、坐标与颜色约定、常用配方和易错点。第一次接手先调它；不传 topic 返回整本手册。", {
    topic: { type: "string", enum: GUIDE_TOPICS, description: "只看一章；不传返回整本" },
  }),
  def("app_state", "看当前应用状态：正在哪一页、数据文件夹、当前主题、当前画布和相机、MCP 服务端口。"),
  def("theme_list", "列出所有主题（id、名字、深色/浅色），并标出当前用的那套。"),
  def("theme_set", "切换应用主题。", {
    theme: { type: "string", description: "主题 id，从 theme_list 拿" },
  }, ["theme"]),
  def("space_list", "列出所有画布（id、名字、文件夹路径），并标出当前打开的是哪个。画布住在分组里时 id 是相对 spaces/ 的路径（如 手绘/神仙卡）。"),
  def("space_tree", "看画布树：分组（磁盘上的真文件夹，可嵌套）套画布，返回 {current, tree}。节点 {type: group|canvas, id, name, children}，分组和画布的 id 都是相对 spaces/ 的路径。整理画布前先看它。"),
  def("space_open", "切换到指定画布，等它读完再返回。space 传画布 id 或画布名。", {
    space: { type: "string", description: "画布 id 或名字" },
  }, ["space"]),
  def("space_create", "新建一个画布并切过去。parent 给分组 id 或名字就落在那个分组里，不给落在根级。", {
    name: { type: "string", description: "画布名" },
    parent: { type: "string", description: "分组 id 或名字，可省" },
  }, ["name"]),
  def("space_copy", "复制整个画布到别的分组：素材和内容整棵拷一份，独立副本新 id，并切过去。不支持移动画布。parent 为空复制到根级。", {
    space: { type: "string", description: "源画布 id 或名字" },
    parent: { type: "string", description: "目标分组 id 或名字，空为根级" },
  }, ["space"]),
  def("space_rename", "给画布改名（磁盘文件夹跟着改，留在原分组）。", {
    space: { type: "string", description: "画布 id 或名字" },
    name: { type: "string", description: "新名字" },
  }, ["space", "name"]),
  def("space_delete", "删除画布：整个画布文件夹进系统回收站。", {
    space: { type: "string", description: "画布 id 或名字" },
  }, ["space"]),
  def("space_export", "把画布或整个分组打包导出成 .inspace 容器（标准 zip，包根带 inspace.json 清单）。group=true 时导出整个分组（含子分组和里面所有画布）。out 必须给绝对路径，已存在会被覆盖。返回写出的文件路径。", {
    id: { type: "string", description: "画布 id 或分组 id（相对 spaces/ 的路径，来自 space_tree）" },
    group: { type: "boolean", description: "true=导出整个分组；省略=当画布导出" },
    out: { type: "string", description: "保存到的绝对路径，以 .inspace 结尾" },
  }, ["id", "out"], 120),
  def("space_import", "把 .inspace 容器解压导入到指定分组：画布包变成一个画布目录，分组件包变成一个子分组；重名自动加后缀不覆盖。返回 {kind,id,name}。导入画布不会自动切过去，需要的话再 space_open。", {
    parent: { type: "string", description: "目标分组 id，空串=根目录" },
    path: { type: "string", description: ".inspace 文件的绝对路径" },
  }, ["path"], 120),
  def("group_create", "新建分组（spaces/ 下的真文件夹）。parent 给分组 id 或名字就建在它里面，不给建在根级。返回 {id}。", {
    name: { type: "string", description: "分组名" },
    parent: { type: "string", description: "父分组 id 或名字，可省" },
  }, ["name"]),
  def("group_rename", "给分组改名：真文件夹跟着改，里面所有画布的 id 前缀都变，返回新 id。", {
    group: { type: "string", description: "分组 id 或名字（同名分组必须给 id）" },
    name: { type: "string", description: "新名字" },
  }, ["group", "name"]),
  def("group_delete", "删除空分组，文件夹进系统回收站。里面还有画布或子分组会报错——先把它们删掉或复制走，画布不能被分组连坐。", {
    group: { type: "string", description: "分组 id 或名字（同名分组必须给 id）" },
  }, ["group"]),
  def("space_get_meta", "看当前画布的尺寸状态：pageWidth（null=无限画布）、越界面板数、画布 id/名字。"),
  def("space_set_page_width", "设置/取消画布固定宽度。只限宽度，高度无限；pageWidth 给 null 退回无限。已有越界的面板会被夹回页内。", {
    pageWidth: { type: "number", description: "固定宽度（200–10000），不传或 null 表示无限画布" },
  }),
  def("space_scene", "看当前画布里所有块的摘要：id、类型、位置尺寸、层级、各类型的关键字段。做任何块操作前先调这个拿 id。", {
    type: { type: "string", description: "只看某一类块（text/rect/ellipse/line/arrow/note/picture/file/image/audio/video/ebook/link/connector），不传就全部" },
  }),
  def(
    "space_snapshot",
    "看一眼画布现在长什么样——返回一张 PNG 图片，你能直接看到画面。space_scene 给的是坐标，这个是「眼睛」：用它检查块有没有重叠、文字有没有溢出边框、连线有没有从标题中间穿过去、整张图的重心是不是歪了。画完一批东西之后调一次自查，比心算坐标可靠得多。图上的像素位置可以按返回里的 region 换算成世界坐标。",
    {
      region: {
        type: "string",
        enum: ["all", "viewport"],
        description: "all 整张画布（默认，适合看整体构图）；viewport 用户此刻看到的这一屏（适合凑近看某处细节）",
      },
      rect: {
        type: "object",
        description: "自定义矩形 {x,y,w,h}（世界坐标）；给了就忽略 region，适合精确检查某一块附近",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          w: { type: "number" },
          h: { type: "number" },
        },
        required: ["x", "y", "w", "h"],
      },
      maxSide: { type: "number", description: "长边像素上限，默认 1600（范围 320–4096）。凑近看细节时调大，看整体时可调小省时间" },
      scale: { type: "number", description: "直接指定倍数（0.05–4），给了就忽略 maxSide。要读清小字时用它，比如 scale: 1.5 就是「屏幕上 150% 的样子」" },
    },
  ),
  def(
    "block_export",
    "把一块矩形面板的范围导成一张 PNG：框里所有块按层级合成，框外裁掉，装饰可以故意出血。transparent 为 true 时连面板自己的底色都不画，只留框里的内容。返回图片本身，能直接看。",
    {
      id: ID,
      quality: { type: "string", enum: ["normal", "high", "ultra"], description: "清晰度 ×1 / ×2 / ×3，默认 high" },
      transparent: { type: "boolean", description: "true = 透明背景，不画面板底色" },
    },
    ["id"],
  ),
  def(
    "ui_color_picker",
    "调试用：直接在指定块上打开颜色面板，不经过鼠标——面板位置按块在屏幕上的位置算。打开后配合 ui_inspect 读元素样式验证布局，再用 ui_close 收起。",
    {
      id: ID,
      prop: {
        type: "string",
        enum: ["borderColor", "fillColor"],
        description: "要改哪一个颜色，默认 borderColor",
      },
    },
    ["id"],
  ),
  def(
    "ui_select",
    "调试用：直接设置选中的块 id 列表（不模拟鼠标点击），用于验证多选相关菜单和交互；传空数组清空选择。",
    {
      ids: {
        type: "array",
        items: { type: "string" },
        description: "要选中的块 id 列表；空数组清空选择",
      },
    },
    ["ids"],
  ),
  def(
    "ui_menu",
    "调试用：按块 id 打开右键菜单（不展开子菜单），配合 ui_click 逐级点菜单项做验证。",
    { id: ID },
    ["id"],
  ),
  def(
    "ui_menu_color",
    "调试用：按块 id 打开右键菜单，并程序化展开「边框 → 颜色」三级色盘（不经过鼠标）。打开后用 ui_inspect 读 .color-menu .color-pop-preset 验证样式，再用 ui_close 收起。",
    { id: ID },
    ["id"],
  ),
  def(
    "ui_click",
    "调试用：按 CSS 选择器点一下元素（可再用 text 筛内容），走 DOM click、不模拟鼠标。focus 为 true 时先让元素拿到焦点再点，模拟真实鼠标点击的焦点副作用。适合验证按钮和菜单项的效果，点完用 ui_inspect 读结果。",
    {
      selector: { type: "string", description: "CSS 选择器，例如 .canvas-gen-prompt" },
      text: { type: "string", description: "多个匹配时，挑文字里包含这一段的那个" },
      focus: { type: "boolean", description: "先 focus 再 click，默认 false" },
      detail: {
        type: "number",
        description: "点击事件的 detail；真实鼠标点击一般是 1，默认 0（DOM click）",
      },
      right: { type: "boolean", description: "true 时派发 contextmenu（右键菜单），坐标取元素左上角内侧" },
    },
    ["selector"],
  ),
  def(
    "ui_key",
    "调试用：向页面派发一次按键（不模拟鼠标、不抢系统焦点）。key 如 f、Escape、Enter；ctrl 为 true 就是 Ctrl+组合键，例如 key:f + ctrl:true 开搜索。",
    {
      key: { type: "string", description: "按键名，如 f、Escape、Enter" },
      action: {
        type: "string",
        enum: ["press", "down", "up"],
        description: "press 按下并松开（默认）；down/up 只发一半，用来模拟按住修饰键",
      },
      ctrl: { type: "boolean", description: "按住 Ctrl，默认 false" },
      shift: { type: "boolean", description: "按住 Shift，默认 false" },
      alt: { type: "boolean", description: "按住 Alt，默认 false" },
      meta: { type: "boolean", description: "按住 Meta/Win，默认 false" },
    },
    ["key"],
  ),
  def(
    "ui_input",
    "调试用：把文字写进输入框并触发 input 事件（不模拟键盘），等实时逻辑跑完再回话。搜索框的 #N 定位就用它。",
    {
      selector: { type: "string", description: "CSS 选择器，例如 #canvas-search-input" },
      text: { type: "string", description: "要写入的文字" },
    },
    ["selector", "text"],
  ),
  def(
    "ui_hover",
    "调试用：把指针悬停到视口坐标 (x,y) 上（只派发移动事件，不按下、不选中），用来验证悬停样式。给 selector 时直接悬停到该元素中心。",
    {
      x: { type: "number", description: "视口坐标 x（给了 selector 可省略）" },
      y: { type: "number", description: "视口坐标 y（给了 selector 可省略）" },
      selector: { type: "string", description: "CSS 选择器；给了就悬停到它的中心" },
      text: { type: "string", description: "按文字筛元素：同一选择器命中多个时用" },
      last: { type: "boolean", description: "命中多个时取最后一个（深几级的子菜单）" },
    },
    [],
  ),
  def(
    "ui_wheel",
    "调试用：向视口某个点派发一次滚轮（不模拟鼠标），验证块内滚动或缩放映像。",
    {
      x: { type: "number", description: "客户端 x" },
      y: { type: "number", description: "客户端 y" },
      deltaY: { type: "number", description: "滚轮量，正数往下，默认 120" },
    },
    ["x", "y"],
  ),
  def(
    "ui_scroll",
    "调试用：把匹配到的元素滚动到视野里（scrollIntoView），不模拟滚轮。",
    {
      selector: { type: "string", description: "CSS 选择器" },
      align: {
        type: "string",
        enum: ["start", "center", "end", "nearest"],
        description: "滚到视野的哪个位置，默认 center",
      },
    },
    ["selector"],
  ),
  def(
    "ui_dblclick",
    "调试用：按 CSS 选择器双击一下元素（可再用 text 筛内容），走 DOM dblclick、不模拟鼠标。ctrl=true 时带 Ctrl 双击，用来验证「Ctrl+双击」这类手势。",
    {
      selector: { type: "string", description: "CSS 选择器" },
      text: { type: "string", description: "多个匹配时，挑文字里包含这一段的那个" },
      ctrl: { type: "boolean", description: "按住 Ctrl 一起双击，默认 false" },
    },
    ["selector"],
  ),
  def(
    "ui_select_text",
    "调试用：给元素设置真实的 window.getSelection()（合成键鼠造不出浏览器原生选区，Range 可以，且会触发 selectionchange）。用来验证「选中文字后工具栏按钮点亮」这类依赖选区的交互。三种定位：给 start/end 字符偏移；给 text 子串取第一次出现；all=true 全选元素正文。返回选中的文字。",
    {
      selector: { type: "string", description: "文本所在元素，例如 .canvas-file-rich" },
      start: { type: "number", description: "起始字符偏移（跨 span/br 按可见文字算），与 end 一起用" },
      end: { type: "number", description: "结束字符偏移，与 start 一起用" },
      text: { type: "string", description: "按子串选中第一次出现的位置，优先于 start/end" },
      all: { type: "boolean", description: "true 时全选元素正文，优先于其它定位" },
    },
    ["selector"],
  ),
  def(
    "ui_drag",
    "调试用：从视口坐标 (x,y) 拖到 (x+dx, y+dy)，走 DOM 的 pointer 事件、不模拟鼠标。用来验证拖块、拖遮罩这类交互。",
    {
      x: { type: "number", description: "起点 x（视口坐标）" },
      y: { type: "number", description: "起点 y" },
      dx: { type: "number", description: "横向拖多少" },
      dy: { type: "number", description: "纵向拖多少" },
      ctrl: { type: "boolean", description: "按住 Ctrl 拖动" },
      shift: { type: "boolean", description: "按住 Shift 拖动" },
    },
    ["x", "y"],
  ),
  def(
    "ui_drag_path",
    "调试用：一次按下 + 多段连续 pointermove + 抬起，复现「按住来回晃」的拖动。points 是相对起点的一系列位移。",
    {
      x: { type: "number", description: "起点 x（视口坐标）" },
      y: { type: "number", description: "起点 y" },
      points: {
        type: "array",
        description: "连续的位移序列，每项 {dx,dy} 相对起点",
        items: {
          type: "object",
          properties: { dx: { type: "number" }, dy: { type: "number" } },
        },
      },
    },
    ["x", "y", "points"],
  ),
  def(
    "ui_inspect",
    "调试用：读页面上匹配元素的标签、位置和计算样式（display/宽高/边框/背景/网格列/间距），最多返回 40 个。验证 CSS 布局时用它，不用靠截图猜；pseudo 传 ::after 这类伪元素时读的是伪元素的样式。",
    {
      selector: { type: "string", description: "CSS 选择器，例如 .color-pop-preset" },
      pseudo: { type: "string", description: "可选：要读的伪元素，如 ::after / ::before" },
      view: {
        type: "string",
        enum: ["canvas", "current"],
        description: "量之前先切到哪个页面；默认 canvas，current 表示保持当前页面不动。设置是独立窗口，这里的 DOM 量不到",
      },
    },
    ["selector"],
  ),
  def(
    "ui_reader_debug",
    "调试用：读阅读态此刻的批注状态。正文在跨进程 iframe 里，ui_inspect 查不到里面的 DOM，所以由阅读器自己报：批注条数、职责区记下的锚点、父层认为「已画上」了哪几条（painted，null 表示还没收到帧回执）、被判「原文已变」的是哪几条、以及书页帧是否装载完成。查「列表有、正文没高亮」这类问题用它。",
  ),
  def(
    "ui_reader_note",
    "调试用：在当前的电子书阅读态里直接加一条批注（跳过划词，但走的是和真实操作完全同一条写入路径：内存 item、排存盘、推给书页帧重画）。quote 是要标的那段原文，必须在正文里逐字出现；color 取 red/yellow/blue/green。加完用 ui_reader_debug 看 painted 里有没有它。",
    {
      quote: { type: "string", description: "要标记的原文片段，逐字取自正文" },
      text: { type: "string", description: "批注正文，可以留空" },
      color: { type: "string", description: "red / yellow / blue / green，默认 yellow" },
      pos: { type: "number", description: "可选：这段字在正文里的起始偏移，多处重复时帮助选对地方" },
    },
    ["quote"],
  ),
  def(
    "ui_hit",
    "调试用：给屏幕坐标，返回该点从顶层到底层的元素（标签、class、z-index、背景），用来查「谁盖住了谁」。",
    {
      x: { type: "number", description: "客户端 x" },
      y: { type: "number", description: "客户端 y" },
    },
    ["x", "y"],
  ),
  def("ui_close", "调试用：收起当前打开的取色板和菜单。"),
  def(
    "ui_reload",
    "调试用：重新加载前端页面，改完 JS/CSS 后让新代码生效（等同 Ctrl+R），不重启应用进程。",
  ),
  def(
    "space_batch",
    "一次提交一串操作，期间不会每个块都运镜打光，只在最后把整批框进视野。铺一整块区域、批量改样式、批量连线，都该用它，别一个一个调：既快，画面也不会被一串镜头跳动搅乱。每项 {tool, args}；某项失败不会中断后面的，返回里逐项标 ok。",
    {
      operations: {
        type: "array",
        description: "按顺序执行的操作，最多 200 项",
        items: {
          type: "object",
          properties: {
            tool: { type: "string", description: "工具名，如 block_create / block_update / connector_create" },
            args: { type: "object", description: "那个工具的参数，和单独调用时一样" },
          },
          required: ["tool"],
        },
      },
      stopOnError: { type: "boolean", description: "某一项失败就停下，默认 false（继续跑完）" },
    },
    ["operations"],
  ),
  def("block_get", "看单个块的摘要。", { id: ID }, ["id"]),
  def("block_create", "在画布里新建一块。坐标不给就落在视野中央、连续创建自动错开。", {
    type: { type: "string", description: "text/rect/ellipse/line/arrow/note/picture/gen/genvideo/product/quote/plan/page/link/image/audio/video/file/ebook/connector" },
    x: X, y: Y, w: W, h: H,
    seconds: { type: "number", description: "视频面板：时长（秒，1~60），默认 6" },
    width: { type: "number", description: "视频面板：出片宽（64~4096，偶数）" },
    height: { type: "number", description: "视频面板：出片高，同宽" },
    text: { type: "string", description: "文字块的正文" },
    markdown: { type: "string", description: "笔记块的 Markdown 正文" },
    name: { type: "string", description: "笔记块的名字；产品卡也用它当名称" },
    brand: { type: "string", description: "产品卡：品牌" },
    sku: { type: "string", description: "产品卡：SKU / 货号" },
    spec: { type: "string", description: "产品卡：规格描述" },
    price: { type: "number", description: "产品卡：单价（元）" },
    qty: { type: "number", description: "产品卡：数量，默认 1" },
    source: { type: "string", description: "产品卡：来源链接或出处" },
    note: { type: "string", description: "产品卡：内部备注" },
    model: { type: "string", description: "产品卡：本机 GLB 模型路径（P2 用）" },
    dims: {
      type: "object",
      description: "产品卡：真实尺寸（毫米，宽×深×高），给户型脚印用",
      properties: { w: { type: "number" }, d: { type: "number" }, h: { type: "number" } },
    },
    internal: { type: "boolean", description: "客户版隐藏，默认 true；设为 false 才包含在客户版导出中（提案页也需设为 false）" },
    title: { type: "string", description: "清单块的标题；提案页也用它当页名" },
    targetId: { type: "string", description: "跳转面板的目标块 id" },
    targetSpace: { type: "string", description: "跳转面板的目标画布 id；留空表示本画布" },
    targetLabel: { type: "string", description: "跳转面板上显示的目标名字，只是显示缓存" },
    ratio: { type: "string", enum: ["a4", "a4l", "16:9", "4:3"], description: "提案页比例，默认 a4（竖）" },
    order: { type: "number", description: "提案页的页序，从 1 开始" },
    path: { type: "string", description: "image/audio/video/file/ebook 块要的本机文件绝对路径；product 块用它当产品图，plan 块用它当户型图" },
    mode: { type: "string", enum: ["copy", "link"], description: "文件拷进画布还是只引用原文件，默认 copy" },
    as: { type: "string", enum: ["image", "audio", "video", "file", "ebook"], description: "按指定类型落图，覆盖按扩展名的自动判断" },
    fontSize: { type: "number", description: "文字块字号" },
    align: {
      type: "string",
      enum: ["left", "center", "right"],
      description: "文字块水平对齐，默认 left",
    },
    vAlign: {
      type: "string",
      enum: ["top", "middle", "bottom"],
      description: "文字块垂直对齐，默认 top；块被拉高后才看得出来",
    },
    radius: { type: "number", description: "圆角像素（px）：矩形/文字/图片/笔记/文件都认，椭圆没有圆角" },
    container: {
      type: "boolean",
      description: "rect 专用：建成容器——框里已有的块会认它当爹，拖容器就连块一起走，左侧树也归到它名下",
    },
    borderWidth: { type: "number", description: "边框宽度（px，0 为无边框）：矩形/椭圆/文字/图片默认 2，笔记/文件默认 1" },
    locked: { type: "boolean", description: "建好就锁住（锁住的块不能移动、缩放、改内容、删除，要先解锁）" },
    color: COLOR,
    textColor: { type: "string", description: "文字颜色" },
    borderColor: COLOR,
    fillColor: COLOR,
    paperColor: { type: "string", description: "画面块的画纸底色，如 #f5efdf；空串是透明" },
    cmds: PICTURE_CMDS,
    symbols: PICTURE_SYMBOLS,
    light: PICTURE_LIGHT,
    ...GEN_PROPS,
    x2: { type: "number", description: "线段终点的世界 x" },
    y2: { type: "number", description: "线段终点的世界 y" },
    shape: { type: "string", enum: ["curve", "elbow"], description: "连线的走线方式" },
    arrow: { type: "string", enum: ["none", "end", "both"], description: "连线的箭头" },
    label: { type: "string", description: "连线中点的文字" },
    points: POINTS,
    bend: BEND,
    from: { type: "string", description: "连线的起点块 id" },
    to: { type: "string", description: "连线的终点块 id" },
    fromSide: { type: "string", enum: ["auto", "top", "right", "bottom", "left"], description: "连线从起点的哪条边出去" },
  }, ["type"]),
  def(
    "product_import_csv",
    "把一份 CSV 表格批量变成产品/材料卡：表头认中文（名称、品牌、SKU、规格、单价、数量、来源、备注、图片、模型）也认英文。图片列写相对路径时按 CSV 所在目录找，拷进画布。返回导入了几项、跳过几行、几张图没找到。",
    {
      path: { type: "string", description: "CSV 文件的绝对路径" },
      x: X,
      y: Y,
    },
    ["path"],
  ),
  def("block_update", "改一块的位置、尺寸、颜色或正文。只传要改的字段。画面块也能在这儿整幅换指令（cmds），但改几条不如用 picture_draw 按号追加、删。生图面板的提示词和出图参数也能在这儿改，但那只是改块上的字，要真出一张得用 gen_run。", {
    id: ID, x: X, y: Y, w: W, h: H,
    x2: { type: "number", description: "线段终点 x" },
    y2: { type: "number", description: "线段终点 y" },
    fontSize: { type: "number", description: "文字块字号" },
    align: {
      type: "string",
      enum: ["left", "center", "right"],
      description: "文字块水平对齐",
    },
    vAlign: {
      type: "string",
      enum: ["top", "middle", "bottom"],
      description: "文字块垂直对齐；块被拉高后才看得出来",
    },
    radius: { type: "number", description: "圆角像素（px）：所有带边框的块都认，椭圆没有圆角" },
    borderWidth: { type: "number", description: "边框宽度（px，0 为无边框）：所有带边框的块都认" },
    locked: { type: "boolean", description: "锁定/解锁这块；锁住的块要先传 locked:false 才能改其他字段" },
    borderColor: COLOR,
    fillColor: COLOR,
    color: { type: "string", description: "文字色" },
    textColor: { type: "string", description: "文字色" },
    text: { type: "string", description: "文字块正文" },
    treeName: {
      type: "string",
      description: "左侧面板树上的名字（留空恢复成「#序号 + 类型」）。成百上千块按编号命名时用它，比一个个右键改名快",
    },
    markdown: { type: "string", description: "画布内笔记块的 Markdown 正文（引用外部 .md 的块用 note_write）" },
    name: { type: "string", description: "产品卡：名称" },
    brand: { type: "string", description: "产品卡：品牌" },
    sku: { type: "string", description: "产品卡：SKU / 货号" },
    spec: { type: "string", description: "产品卡：规格描述" },
    price: { type: "number", description: "产品卡：单价（元）" },
    qty: { type: "number", description: "产品卡：数量" },
    source: { type: "string", description: "产品卡：来源链接或出处" },
    note: { type: "string", description: "产品卡：内部备注" },
    model: { type: "string", description: "产品卡：本机 GLB 模型路径（P2 用）" },
    dims: {
      type: "object",
      description: "产品卡：真实尺寸（毫米，宽×深×高）",
      properties: { w: { type: "number" }, d: { type: "number" }, h: { type: "number" } },
    },
    internal: { type: "boolean", description: "客户版隐藏，默认 true；false 为明确包含在客户版导出中" },
    title: { type: "string", description: "音乐块歌名；清单块标题；提案页页名" },
    artist: { type: "string", description: "音乐块歌手" },
    category: { type: "string", description: "音乐块分类" },
    targetId: { type: "string", description: "跳转面板改目标块 id；传空串清除目标" },
    targetSpace: { type: "string", description: "跳转面板改目标画布 id；留空表示本画布" },
    targetLabel: { type: "string", description: "跳转面板上显示的目标名字" },
    ratio: { type: "string", enum: ["a4", "a4l", "16:9", "4:3"], description: "提案页比例（改它会按比例重设页框大小）" },
    order: { type: "number", description: "提案页的页序，从 1 开始" },
    shape: { type: "string", enum: ["curve", "elbow"], description: "连线走线" },
    arrow: { type: "string", enum: ["none", "end", "both"], description: "连线箭头" },
    label: { type: "string", description: "连线文字" },
    points: POINTS,
    bend: BEND,
    from: { type: "string", description: "连线改起点块" },
    to: { type: "string", description: "连线改终点块" },
    fromSide: { type: "string", enum: ["auto", "top", "right", "bottom", "left"] },
    paperColor: { type: "string", description: "画面块的画纸底色，如 #f5efdf；空串是透明" },
    hidden: {
      type: "array",
      items: { type: "string" },
      description: "画面块关着的图层名（整幅替换这份开关，空数组是全开）；只想动开关用 picture_layers",
    },
    light: PICTURE_LIGHT,
    cmds: PICTURE_CMDS,
    symbols: PICTURE_SYMBOLS,
    ...GEN_PROPS,
  }, ["id"]),
  def("block_delete", "删除一块；挂在它身上的连线一起删。", { id: ID }, ["id"]),
  def("block_duplicate", "复制一块（媒体文件会真拷一份副本），默认落在原块右下 24px。给 space 就复制到那个画布（会切过去），垫在画面里的位图也一并拷进那个画布。", {
    id: ID,
    dx: { type: "number", description: "横向偏移，默认 24；给了 space 时不作数" },
    dy: { type: "number", description: "纵向偏移，默认 24；给了 space 时不作数" },
    space: { type: "string", description: "复制到哪个画布：id 或名字。不给就在本画布复制" },
    x: { type: "number", description: "跨画布复制时的落点世界 x（不给就摆在镜头正中）" },
    y: { type: "number", description: "跨画布复制时的落点世界 y" },
  }, ["id"]),
  def("block_select", "选中一块或一组块；additive 为 true 时加入现有多选。", {
    ids: IDS,
    additive: { type: "boolean", description: "是否加到现有多选上" },
  }, ["ids"]),
  def("block_layer", "调块的层级。", {
    id: ID,
    direction: { type: "string", enum: ["up", "down", "top", "bottom"], description: "上一层/下一层/最顶层/最底层" },
  }, ["id", "direction"]),
  def("block_reveal", "把镜头带到某一块；本来就在眼前就不动。", { id: ID }, ["id"]),
  def("block_highlight", "只给块加一圈演示光带，不改任何数据。", { ids: IDS }, ["ids"]),
  def("space_panels", "只读列出某个画布里能当跳转目标的面板摘要 {id,seq,type,label}；不传 space 就看当前画布。设 link 块的 targetId 前先调这个。", {
    space: { type: "string", description: "画布 id 或名字；省略为当前画布" },
  }),
  def("link_follow", "跟着一块跳转面板走：目标在本画布就移动镜头，在别的画布会先落盘再切过去并定位。", { id: ID }, ["id"]),
  def("link_back", "回到上一次跳转前的位置和缩放；跨画布也跟着回去。"),
  def("connector_create", "连两块：从 from 块的某条边接到 to 块，可以给手动折点。", {
    from: ID,
    to: ID,
    fromSide: { type: "string", enum: ["auto", "top", "right", "bottom", "left"] },
    shape: { type: "string", enum: ["curve", "elbow"] },
    arrow: { type: "string", enum: ["none", "end", "both"] },
    color: COLOR,
    label: { type: "string" },
    points: POINTS,
    bend: BEND,
  }, ["from", "to"]),
  def("connector_update", "改一条连线的走线、箭头、颜色、文字、折点或两端。", {
    id: ID,
    from: { type: "string" },
    to: { type: "string" },
    fromSide: { type: "string", enum: ["auto", "top", "right", "bottom", "left"] },
    shape: { type: "string", enum: ["curve", "elbow"] },
    arrow: { type: "string", enum: ["none", "end", "both"] },
    color: COLOR,
    label: { type: "string" },
    points: POINTS,
    bend: BEND,
  }, ["id"]),
  def("camera_get", "看当前相机位置和缩放。"),
  def("camera_set", "把相机移到指定位置/缩放。", {
    x: { type: "number", description: "相机偏移 x" },
    y: { type: "number", description: "相机偏移 y" },
    scale: { type: "number", description: "缩放，0.25 到 4" },
    instant: { type: "boolean", description: "true 时直接跳过去，不缓动" },
  }),
  def("camera_focus", "镜头对准某一块，可同时给缩放。", {
    id: ID,
    zoom: { type: "number", description: "目标缩放" },
  }, ["id"]),
  def("camera_fit", "缩放到刚好看见画布里所有块。"),
  def("camera_reset", "回到 100% 缩放，视野中心不动。"),
  def("picture_get", "读一块画面的全部绘制指令和素材表：每条带号 i、类型和几何，symbols 是这块已经定义过的素材。改某一条之前先调它拿号，picture_screenshot 上看到的东西在这里都能按号对上。", {
    id: ID,
  }, ["id"]),
  def("picture_draw", "往画面块里画矢量指令。mode=replace（默认）整幅换掉、append 追加、delete 按 ids 删掉那几条。画歪了别整幅重画：picture_screenshot 看一眼，再 delete 那几条重新 append。字段写坏（颜色、半径、朝向词）不会报错、那一条整条丢掉并在返回的 dropped 里给出 at 和 why，条数对不上就是被丢了；但名字写错是致命的——素材名、变体名、图层名、tile / 剪刀点的素材名，只要一个对不上，这一笔请求整个失败并把这块现有的名字列回来，别指望少几条还能悄悄画完。用户自己在右键菜单「画笔」里手绘的笔迹也是 op:stroke 的点串，要洗画就按号 delete 掉那几笔、换成精确指令。要重复摆同一个东西（人、船、瓦）就先用 symbols 定义一次、再摆 use，别把同一段几何重算几十遍。要照着已有的画就垫一张位图当底：{op:\"image\",path:\"C:\\\\某处\\\\参考图.png\"}，应用会把它拷进这个画布、照原图量好尺寸，再配 opacity 压淡、filter 去色；参考图也是一条指令，橡皮擦和按号 delete 都删得掉。笔画想带飞白就给那条 stroke 加 grain（0~1，0.5 上下最像写干了）：一笔会自己散成几根丝，中间露纸、末端分叉，不用你算丝。要遮、要裁就给那条加 clip（剪刀，形状里面才画得出来）或 mask（拿渐变当透镜子，做渐隐）；一百个窗就定义一个素材当剪刀，每个窗只写 ref 和落点。要把一幅画分开管就给指令起同一个 name 分层（远 / 中 / 近、城楼 / 河面），开关用 hidden 或 picture_layers，别为关一层把整幅 replace 一遍。明暗别自己心算：给块上挂一套光（picture_light），指令只声明那面朝哪个方向 face。", {
    id: ID,
    mode: { type: "string", enum: ["replace", "append", "delete"], description: "默认 replace" },
    cmds: PICTURE_CMDS,
    symbols: PICTURE_SYMBOLS,
    ids: { type: "array", items: { type: "number" }, description: "delete 要删的指令号" },
    hidden: {
      type: "array",
      items: { type: "string" },
      description: "这块关着的图层名（整幅替换这个开关，空数组是全开）。只想动开关用 picture_layers 更省，不用把指令重发一遍",
    },
    paperColor: { type: "string", description: "顺手改画纸底色，如 #f5efdf；空串是透明" },
    light: PICTURE_LIGHT,
  }, ["id"]),
  def("picture_screenshot", "只看这一块画面，返回一张 PNG：比 space_snapshot 近得多，用来检查刚画进去的那几条对不对。maxSide 给大一点才看得清字。", {
    id: ID,
    maxSide: { type: "number", description: "长边像素，默认 1200，最大 4096" },
  }, ["id"]),
  def("plan_calibrate", "给户型块定标：x1/y1/x2/y2 是图片上两个点的相对位置（0~1，左上角是 0,0），mm 是这两点的真实长度（毫米）。定标后家具脚印、面积和机位才有真实比例。可以先 space_snapshot 看户型图再估点。", {
    id: ID,
    x1: { type: "number", description: "第一点的横向比例 0~1" },
    y1: { type: "number", description: "第一点的纵向比例 0~1" },
    x2: { type: "number", description: "第二点的横向比例 0~1" },
    y2: { type: "number", description: "第二点的纵向比例 0~1" },
    mm: { type: "number", description: "这两点的真实长度（毫米）" },
  }, ["id", "x1", "y1", "x2", "y2", "mm"]),
  def("plan_place_product", "把产品卡放上户型图：脚印尺寸取卡上的 dims（毫米），x/y 是户型图上的毫米坐标（左上角原点，不给就放图中心），rotate 绕脚印中心转。返回 footprint（以后移动/删除用它的 id）。", {
    plan: ID,
    product: ID,
    x: X,
    y: Y,
    rotate: { type: "number", description: "脚印旋转角度，0~360" },
  }, ["plan", "product"]),
  def("plan_area", "在户型图上量一块面积：points 是毫米坐标 [{x,y},…]（至少 3 个点，按顺序围一圈），返回 squareMeters。", {
    plan: ID,
    points: { type: "array", items: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } }, required: ["x", "y"] } },
  }, ["plan", "points"]),
  def("plan_remove", "删掉户型图上的一个脚印 / 机位 / 面积区域：kind 是 footprint / camera / area，item 是它们的 id（block_get 能拿到）。", {
    plan: ID,
    kind: { type: "string", enum: ["footprint", "camera", "area"] },
    item: { type: "string", description: "要删的那一项 id" },
  }, ["plan", "kind", "item"]),
  def("page_screenshot", "看一张提案页按客户版规则导出的样子：去掉内部块、摘掉页名和描边，整页渲染成 PNG。maxSide 越大越清楚（320~4096，默认 1400）。", {
    id: ID,
    maxSide: { type: "number", description: "长边像素，默认 1400，最大 4096" },
  }, ["id"]),
  def("page_duplicate", "复制一张提案页和页里的内容，新页排在原页右边（媒体各拷一份独立副本），用来快速做风格变体。连线不复制。", {
    id: ID,
  }, ["id"]),
  def("client_web_export", "把客户版网页导出到指定文件夹：在 dir 下新开一个 name 子文件夹，写 index.html 和每页一张 PNG，客户双击 index.html 就能看；内部块、页名、页框描边都不进成品。dir 必须已经存在。", {
    dir: { type: "string", description: "目标文件夹的绝对路径（必须已存在）" },
    name: { type: "string", description: "子文件夹名，默认「画布名 客户版 时间」" },
  }, ["dir"]),
  def("client_pdf_export", "把提案按页导出成多页 PDF，写到 dir 下的 <name>.pdf。内部块和页名不会进 PDF。", {
    dir: { type: "string", description: "目标文件夹的绝对路径（必须已存在）" },
    name: { type: "string", description: "PDF 文件名（不带扩展名），默认「画布名 客户版」" },
  }, ["dir"]),
  def(
    "picture_export",
    "把一块画面落成一张独立的图片块：只渲染这一块、存成 PNG 进画布 images/，摆在原块右边。之后它就是普通图片，能拖、能双击看大图、也能单独导出。",
    { id: ID },
    ["id"],
  ),
  def("picture_layers", "看这块画面有哪些图层（同名指令算一层，group 里单独起了名的那笔也算一层；报每层几条、关没关着，另外给还没起名的条数），带 hide / show 就按层名整层开关。关掉的层真不画（截图和导出里都没有它），但指令、条数和展开额度都还在，重新打开就回来；关着的层橡皮也擦不到。名字不在 hide 和 show 里同时给才有意义：同名两边都给按 show 算（开着）。素材内部那套 name / variants 是给 use 的 hide / variant 挑的，和这块的层开关是两回事。", {
    id: ID,
    hide: { type: "array", items: { type: "string" }, description: "要关掉的层名" },
    show: { type: "array", items: { type: "string" }, description: "要打开的层名" },
  }, ["id"]),
  def("picture_light", "给一块画面打一套光，或问它现在怎么打的光。只传 id 就是读；带哪个字段就改哪个字段，没带的沿用块上现值——挪五度方位角不该把光色、影色、强度重发一遍。off:true 关掉光。指令里存的永远是固有色：明暗是渲染时按每条的 face 和这套光的夹角算出来的，所以改一次光整幅跟着变、一条指令都不动。没写 face 的笔保持固有色，一块里一条 face 都没有时打光看不出效果（返回里的 faced 告你几条吃了光）。位图（image）不吃光；缺 dx/dy 的投影会跟着这套光倒向背光那边。", {
    id: ID,
    ...(PICTURE_LIGHT.properties || {}),
    off: { type: "boolean", description: "true 就是关掉这块的光，回到没有光的原样" },
  }, ["id"]),
  def("gen_status", "问出图这条路现在什么状况：provider 是 api 或 comfyui，apiModel 是设置里的模型名或 ComfyUI 工作流名，apiProblem 非空说明接口地址 / 模型名 / Key / 工作流还缺东西、出图会直接报错，parallel 是同时最多跑几张，running 是正在跑的块 id。顺带把这块画布里每一面生图面板的摘要都列出来（提示词、尺寸、那一档 mode、进料 feed={mode,label,count} 说清这次真会走哪档、接了几张输入图、相位、最近那张的相对路径）。"),
  def("gen_run", "让一块生图面板出一张图（走设置里配好的云端 API 或本地 ComfyUI）。默认这一次调用会等到出完为止，别把 timeout 压太小。并行上限由设置里的并行数决定（1–10）：满了会直接报回，先 gen_cancel 或等一个跑完。图出好自动存进这个画布的 images/，路径写在返回的 src 上；面板上那张不会自己变成图片块，要另摆一块用 gen_place。想改词重出就带着 prompt 再调一次。输入图靠连线：谁用 connector 连到这块，谁就是进料——接一张是图生图，接多张是参考图编辑，一根不接就是文生图。ComfyUI 工作流可用 {{prompt}} / {{width}} / {{height}} / {{seed}} / {{image}} / {{mask}} 占位符。高清放大（upscale）依赖专门工作流，这一版会直接报错。", {
    id: ID,
    prompt: { type: "string", description: "这一张要什么，一句话到一段话" },
    imageW: { type: "number", description: "出图宽，256~4096，自己贴到 32 的倍数，默认 1024" },
    imageH: { type: "number", description: "出图高，同上" },
    mode: {
      type: "string",
      enum: ["auto", "t2i", "i2i", "edit", "inpaint"],
      description:
        "出图那一档，写在块上会留着。auto 按连线定：没图=文生图、一张=图生图、多张=参考图编辑。inpaint 是局部重绘：连一张底图、再带 mask，白的地方按 prompt 重画。",
    },
    mask: {
      type: "string",
      description: "局部重绘（mode=inpaint）的遮罩：PNG 的 base64（data: 前缀也吃），白=重绘、黑=保留，尺寸会自动缩到底图",
    },
    wait: { type: "boolean", description: "false 只起一轮就返回（马上拿 phase 判断），默认 true 等到出完" },
    timeout: { type: "number", description: "等多少秒，默认 300，最大 600。到点返回 timedOut:true，图还在后台跑，用 gen_status 接着问" },
  }, ["id"], 630),
  def("gen_cancel", "掐掉正在出的那一张。id 点名一块（并行时各停各的），不给就停当前在跑的第一块。没有图在跑返回 canceled:false。网络那头掐不断：界面立刻显示已取消，请求回来那张会作废丢弃。", {
    id: { type: "string", description: "生图面板块 id；不给就停正在跑的那一块" },
  }),
  def("gen_place", "把一块生图面板最近出的那张落成一块独立图片块，落在面板右边。落出去的是复制：面板接着显示它那张、也接着能改词重出，图片块自己带一份文件，删哪一块都不影响另一块。", { id: ID }, ["id"]),
  def("gen_video", "生成一条视频（文生视频 / 图生视频），走设置里配好的远端 API 协议（没有本地模型这一档）。并行条数在设置 → AI 视频里配（1–10）；平台是异步任务，通常 1-5 分钟。firstFrame 给画布块 id（图片块、画面块、已出图的生图面板）或直接给 PNG 的 base64/data URL，给了就是图生视频；DashScope 协议（万相/百炼可灵）只收公网图片 URL，本地首帧会被拒。给了 block（genvideo 面板 id）就按面板走：提示词/秒数/尺寸/首帧优先用面板上的，状态和结果也写回面板，出完可 gen_video_place 落图。返回视频缓存文件的绝对路径（gen/videos/ 下）。等太久到 timeout 返回 timedOut:true，任务还在平台那边跑，用 gen_video_status 接着看。", {
    prompt: { type: "string", description: "视频要什么：画面、动作、镜头；挂面板时可省略，用面板上的提示词" },
    block: { type: "string", description: "genvideo 面板块 id：给了就按面板的参数和首帧跑，状态/结果写回面板" },
    firstFrame: { type: "string", description: "首帧图：画布块 id，或 PNG 的 base64 / data URL；不给就是文生视频" },
    seconds: { type: "number", description: "秒数，默认 6；OpenAI 4-12、海螺 6/10、DashScope 3-15" },
    ratio: { type: "string", enum: ["16:9", "9:16", "1:1"], description: "没给宽高时按画幅推默认尺寸" },
    imageW: { type: "number", description: "出片宽（32 对齐）" },
    imageH: { type: "number", description: "出片高" },
    model: { type: "string", description: "覆盖设置里的模型名（可选）" },
    timeout: { type: "number", description: "等多少秒，默认 600，最大 1800" },
  }, ["prompt"]),
  def("gen_video_status", "问视频任务现在什么状况：busy、jobs 数组（每条在跑的任务：块号、状态、等了多久、平台任务号；并行时可能多条）、job 为第一条（兼容旧调用）。"),
  def("gen_video_cancel", "取消正在等的一条视频任务。id 点名一块（并行时各停各的），不给就停正在跑的第一条。注意：任务提交后平台停不掉，费用照算，这里只是本地不再等。", {
    id: { type: "string", description: "genvideo 面板块 id；不给就停正在跑的那一条" },
  }),
  def("open_settings", "打开设置窗口，可以指定页面：theme 主题、data 数据文件夹、gen AI 图片、video AI 视频、mcp Agent 连接、shortcuts 快捷键。", {
    page: {
      type: "string",
      enum: ["theme", "data", "gen", "video", "mcp", "shortcuts"],
      description: "要打开的那一页；不给就是主题页",
    },
  }),
  def(
    "article_template_list",
    "列出左侧画布树「文章模板」分组里的模板画布。模板就是普通画布，分组不存在时这条工具会自动建一个。返回每张模板的 id、名字和块数。",
  ),
  def(
    "article_template_extract",
    "提取模板的配色、布局和元素类型：传 name 就取「文章模板」分组里的那张画布，不传就用当前画布。只返回结构，不落盘。配色取 color / fillColor / borderColor / paperColor，布局取坐标尺寸，元素类型取 item.type，字号取文字块最大和中位。",
    {
      name: { type: "string", description: "模板画布的名字或 id；不传给当前画布" },
    },
  ),
  def(
    "article_template_apply",
    "按「文章模板」分组里的某张模板画布生成一张新画布：先提取它的配色、布局和元素类型，再按原位置和样式落骨架块，文字先放占位符，随后由 AI 填内容。",
    {
      name: { type: "string", description: "模板画布的名字或 id" },
      spaceName: { type: "string", description: "可选：新画布名字，默认「模板名 · 新画布」" },
    },
    ["name"],
  ),
  def(
    "article_generate",
    "一条调用排好整篇文章：新建画布，按标题 / 小标题 / 正文落文字块，位置、宽度和块高按字数自动算，不会互相压字。给了 template 就沿用那张模板画布的标题与正文字号、颜色，否则用内置版式。返回每个块的 id 和角色，想改哪块再用 block_update。排完用 article_export 导出。",
    {
      title: { type: "string", description: "文章标题，同时作为新画布的名字" },
      parent: { type: "string", description: "可选：把这篇文章建在哪个分组里（分组名或 id）" },
      template: { type: "string", description: "可选：文章模板画布的名字或 id" },
      platform: {
        type: "string",
        enum: ["wechat", "toutiao", "xiaohongshu"],
        description: "排版目标平台，决定栏宽（wechat / toutiao 780，xiaohongshu 720），默认 wechat",
      },
      sections: {
        type: "array",
        description: "正文分段，每项 { heading?, body }：body 必填，heading 是这一段的小标题",
        items: {
          type: "object",
          properties: {
            heading: { type: "string", description: "小标题，可省略" },
            body: { type: "string", description: "这一段正文" },
          },
          required: ["body"],
        },
      },
    },
    ["title", "sections"],
  ),
  def(
    "article_export",
    "按平台导出文章成品到数据根 exports/：wechat 是公众号 HTML，toutiao 是 Word，xiaohongshu 是图文 HTML，另有 html / png / pdf。",
    {
      format: {
        type: "string",
        enum: ["wechat", "toutiao", "xiaohongshu", "html", "png", "pdf"],
        description: "导出格式",
      },
    },
  ),
  def("wx_article_open", "打开画布上的公众号文章（全屏编辑层），并切到编辑态。id 从 space_scene 里的 wxarticle 块拿。打开后可调尺寸/对齐、选中块。", {
    id: ID,
  }, ["id"]),
  def("wx_article_state", "看当前公众号文章的状态：是否打开、编辑/阅读态、标题、每个块的 id/类型，图片块另带宽度百分比、对齐、inline（是否内联 base64）和图片来源摘要。改尺寸/对齐前后用它核对。"),
  def("wx_article_close", "关闭公众号文章层，正文写回 .wxarticle 文件。"),
  def("wx_article_select", "选中公众号文章里的一个块，作为随后改图片尺寸/对齐的目标。id 从 wx_article_state 拿。", {
    id: ID,
  }, ["id"]),
  def("wx_article_panels", "列出当前可插入公众号文章的画布图片/图表面板，返回 id、名称、来源画布。插入前先用它拿 id。"),
  def("wx_article_insert_image", "从画布插入一张图片/图表到当前公众号文章。插入即把原图转成 base64 内联进文章，文件自包含、复制导出不丢图。需先用 wx_article_open 打开文章。", {
    id: { type: "string", description: "面板 id（来自 wx_article_panels），也收纯 item id 或名称子串" },
  }, ["id"]),
  def("wx_article_image_size", "设置当前选中图片块的宽度百分比：20-100 的整数。先用 wx_article_select 选中图片块。", {
    percent: { type: "number", description: "宽度百分比，20-100，如 40、55、70、100" },
  }, ["percent"]),
  def("wx_article_image_align", "设置当前选中图片块的对齐：left 居左 / center 居中 / right 居右。先用 wx_article_select 选中图片块。", {
    align: { type: "string", enum: ["left", "center", "right"], description: "对齐方式" },
  }, ["align"]),
  def("wx_article_mode", "切换公众号文章的编辑/阅读态。edit 可改正文，read 是粘贴到微信后的所见即所得。", {
    mode: { type: "string", enum: ["edit", "read"], description: "目标状态" },
  }, ["mode"]),
  /* —— 下面是「一步步编辑」的原子工具：agent 像人一样搭文章，而不是一次生成整篇 —— */
  def("wx_article_create", "在当前画布新建一篇空白公众号文章（.wxarticle）。返回新块 id，再用 wx_article_open 打开逐块编辑。"),
  def("wx_article_rename", "改当前文章标题（写回 .wxarticle 文件的 title）。", { title: { type: "string", description: "新标题" } }, ["title"]),
  def("wx_article_import_link", "从公众号文章链接导入正文（和工具条「从公众号链接导入」同一条路径）：抓正文、把图片转成内联 data URL，再写成可逐块编辑的文章块。只支持 mp.weixin.qq.com 链接。", {
    url: { type: "string", description: "公众号文章完整链接" },
    mode: { type: "string", enum: ["replace", "append"], description: "replace 替换当前正文；append 追加到末尾，默认 replace" },
  }, ["url"]),
  def("wx_article_elements", "列出元素选区里可插入的元素（分组/名称/块数）。用 wx_article_insert_element 按 name 插入。"),
  def("wx_article_export", "导出当前公众号文章为文件夹：源码 HTML + 原图（GIF 保持原样）。", { target: { type: "string", description: "可选：导出到的父目录，不传则弹文件夹选择框" } }),
  def("wx_article_insert_element", "按名称插入一个元素块（标题/段落/金句/引用/分隔线/关注引导…）。名字来自 wx_article_elements；选中态会落到最后一个新块。", { name: { type: "string", description: "元素名称，如「居中大标题」「说明小字」" } }, ["name"]),
  def("wx_article_set_text", "改某个块的文字（保留内联样式/装饰，支持 \\n 换行）。先用 wx_article_state 看块的 id 和 text 摘要。", {
    id: { type: "string", description: "块 id" },
    text: { type: "string", description: "新文字，纯文本" },
  }, ["id", "text"]),
  def("wx_article_delete_block", "删除一个块（连同同一次插入的组合块）。要确认 id 用 wx_article_state。", { id: ID }, ["id"]),
  def("wx_article_move", "把一个块上移或下移一位，调整正文顺序。", {
    id: ID, direction: { type: "string", enum: ["up", "down"], description: "移动方向" },
  }, ["id", "direction"]),
  def("wx_article_copy", "复制当前选中的块（连同组合块、配色/字号/对齐）到内存，供 wx_article_paste 粘贴。先 wx_article_select。"),
  def("wx_article_paste", "粘贴 wx_article_copy 复制的元素，原样还原排版（配色/字号/对齐/图片尺寸）。"),
  def("wx_article_palette", "给当前选中块设配色：预设 red/black/navy/green/orange/purple/teal/rose，或 custom:RRGGBB。先 wx_article_select。", { palette: { type: "string", description: "配色 id" } }, ["palette"]),
  def("wx_article_font_size", "给当前选中块设字号：compact/normal/loose。先 wx_article_select。", { size: { type: "string", enum: ["compact", "normal", "loose"], description: "字号档" } }, ["size"]),
  def("wx_article_templates", "列出「我的模板」（整篇正文快照；存在数据根 wx-templates/ 下，每个模板一个目录、图片单独存文件）。"),
  def("wx_article_save_template", "把当前文章正文存为模板（写到数据根 wx-templates/<id>/：template.json + 图片文件），之后可用 wx_article_apply_template 套回。", { name: { type: "string", description: "模板名" } }, ["name"]),
  def("wx_article_apply_template", "把某个模板套用到当前文章（替换整篇正文，可继续逐块编辑）。id 来自 wx_article_templates。", { id: { type: "string", description: "模板 id" } }, ["id"]),
  def("wx_article_delete_template", "删除一个存好的模板（连同 wx-templates/<id>/ 目录和里面的图片）。id 来自 wx_article_templates。", { id: { type: "string", description: "模板 id" } }, ["id"]),
  /* —— 头条文章：与公众号同一套编辑交互，独立块类型 ttarticle / 文件 .ttarticle / 命令 tt_article_* —— */
  def("tt_article_open", "打开画布上的头条文章（全屏编辑层），并切到编辑态。id 从 space_scene 里的 ttarticle 块拿。打开后可调尺寸/对齐、选中块。", {
    id: ID,
  }, ["id"]),
  def("tt_article_state", "看当前头条文章的状态：是否打开、编辑/阅读态、标题（含字数与 30 字上限）、扩展链接、头条兼容检查 checks、每个块的 id/类型，图片块另带宽度百分比、对齐、inline 和图片来源摘要。改尺寸/对齐前后用它核对。"),
  def("tt_article_close", "关闭头条文章层，正文写回 .ttarticle 文件。"),
  def("tt_article_select", "选中头条文章里的一个块，作为随后改图片尺寸/对齐的目标。id 从 tt_article_state 拿。", {
    id: ID,
  }, ["id"]),
  def("tt_article_panels", "列出当前可插入头条文章的画布图片/图表面板，返回 id、名称、来源画布。插入前先用它拿 id。"),
  def("tt_article_insert_image", "从画布插入一张图片/图表到当前头条文章。插入即把原图转成 base64 内联进文章，文件自包含、复制导出不丢图。需先用 tt_article_open 打开文章。", {
    id: { type: "string", description: "面板 id（来自 tt_article_panels），也收纯 item id 或名称子串" },
  }, ["id"]),
  def("tt_article_image_size", "设置当前选中图片块的宽度百分比：20-100 的整数。先用 tt_article_select 选中图片块。", {
    percent: { type: "number", description: "宽度百分比，20-100，如 40、55、70、100" },
  }, ["percent"]),
  def("tt_article_image_align", "设置当前选中图片块的对齐：left 居左 / center 居中 / right 居右。先用 tt_article_select 选中图片块。", {
    align: { type: "string", enum: ["left", "center", "right"], description: "对齐方式" },
  }, ["align"]),
  def("tt_article_mode", "切换头条文章的编辑/阅读态。edit 可改正文，read 是头条文章预览（660px 宽、系统字体、头条支持的格式）。", {
    mode: { type: "string", enum: ["edit", "read"], description: "目标状态" },
  }, ["mode"]),
  def("tt_article_create", "在当前画布新建一篇空白头条文章（.ttarticle）。返回新块 id，再用 tt_article_open 打开逐块编辑。"),
  def("tt_article_rename", "改当前文章标题（写回 .ttarticle 文件的 title）。头条独立标题上限 30 字，超出会在检查里提示但不阻止保存。", { title: { type: "string", description: "新标题" } }, ["title"]),
  def("tt_article_set_extend_link", "设置头条文章的扩展链接（写回 .ttarticle 文件的 extendLink）；传空字符串清空。", {
    link: { type: "string", description: "扩展链接 URL（http/https）或空字符串" },
  }, ["link"]),
  def("tt_article_elements", "列出头条元素选区里可插入的元素（只有头条支持的格式：标题、正文、首行缩进、加粗强调、居中强调、引用、有序/无序列表、代码块、表格）。用 tt_article_insert_element 按 name 插入。"),
  def("tt_article_export", "导出当前头条文章为 Word 文档（.docx）供头条号后台「文档导入」直接导入：不传 target 会弹文件夹选择框，选中的目录下生成 <标题>/<标题>.docx + cover*.jpg 封面（最多 3 张）+ 发布信息.txt；传 target 则直接写到该父目录（MCP 自动调用用）。", {
    target: { type: "string", description: "可选：导出父目录（绝对路径），不传则弹文件夹选择框" },
  }),
  def("tt_article_insert_element", "按名称插入一个元素块（标题/正文段落/首行缩进段/重点强调段/居中强调/引用段/有序列表/无序列表/代码块/表格）。头条只有一种原生标题（加粗固定字号、左对齐），旧名「大标题」「中标题」「小标题」「居中标题」都等同「标题」。表格默认 3 行 × 3 列（首行表头），可用 tt_article_set_text 按行改（\\n 换行、\\t 分列）。名字来自 tt_article_elements；选中态会落到最后一个新块。", { name: { type: "string", description: "元素名称，如「标题」「正文段落」「有序列表」「代码块」「表格」" } }, ["name"]),
  def("tt_article_set_text", "改某个块的文字（保留加粗等内联格式，支持 \\n 换行；列表按行重建条目）。先用 tt_article_state 看块的 id 和 text 摘要。", {
    id: { type: "string", description: "块 id" },
    text: { type: "string", description: "新文字，纯文本" },
  }, ["id", "text"]),
  def("tt_article_delete_block", "删除一个块（连同同一次插入的组合块）。要确认 id 用 tt_article_state。", { id: ID }, ["id"]),
  def("tt_article_move", "把一个块上移或下移一位，调整正文顺序。", {
    id: ID, direction: { type: "string", enum: ["up", "down"], description: "移动方向" },
  }, ["id", "direction"]),
  def("tt_article_copy", "复制当前选中的块（连同组合块、对齐/加粗）到内存，供 tt_article_paste 粘贴。先 tt_article_select。"),
  def("tt_article_paste", "粘贴 tt_article_copy 复制的元素，原样还原排版（标题级别/加粗/对齐/图片尺寸）。"),
  def("tt_article_templates", "列出「我的模板」（整篇正文快照，含扩展链接；存在数据根 tt-templates/ 下，每个模板一个目录、图片单独存文件）。"),
  def("tt_article_save_template", "把当前头条文章正文存为模板（写到数据根 tt-templates/<id>/：template.json + 图片文件），之后可用 tt_article_apply_template 套回。", { name: { type: "string", description: "模板名" } }, ["name"]),
  def("tt_article_apply_template", "把某个模板套用到当前头条文章（替换整篇正文，可继续逐块编辑）。id 来自 tt_article_templates。", { id: { type: "string", description: "模板 id" } }, ["id"]),
  def("tt_article_delete_template", "删除一个存好的模板（连同 tt-templates/<id>/ 目录和里面的图片）。id 来自 tt_article_templates。", { id: { type: "string", description: "模板 id" } }, ["id"]),
  def("note_read", "读笔记块的 Markdown 正文。", { id: ID }, ["id"]),
  def("note_write", "写笔记块的 Markdown 正文；引用外部 .md 的块会把正文写回原文件。", {
    id: ID,
    markdown: { type: "string", description: "新的 Markdown 正文" },
  }, ["id", "markdown"]),
  def("file_read", "读文本文件块的整份正文（块内可编辑的那种）。", {
    id: ID,
    maxChars: { type: "number", description: "最多返回多少个字符，默认 20000，0 表示整份" },
  }, ["id"]),
  def("file_write", "把正文写回文本文件块对应的文件（拷贝态写画布副本，引用态写原文件）。", {
    id: ID,
    text: { type: "string", description: "完整的新正文" },
    force: { type: "boolean", description: "原文件在读取后被外部改过时，是否仍然覆盖" },
  }, ["id", "text"]),
  def("file_reveal", "在系统文件管理器里定位一块指向的磁盘文件。", { id: ID }, ["id"]),
  def("image_open", "用系统默认的看图工具打开一块图（用户在画布上双击那块图是一回事）。", { id: ID }, ["id"]),
  def("file_import", "把本机文件作为一块插进画布：图片、音频、视频、电子书、附件、Markdown 自动分类型。", {
    path: { type: "string", description: "本机文件绝对路径" },
    mode: { type: "string", enum: ["copy", "link"], description: "拷进画布还是只引用原文件，默认 copy" },
    as: { type: "string", enum: ["image", "audio", "video", "file", "ebook"], description: "按指定类型落图" },
    x: X, y: Y,
    borderColor: COLOR,
    fillColor: COLOR,
    title: { type: "string", description: "音频块歌名" },
    artist: { type: "string", description: "音频块歌手" },
    category: { type: "string", description: "音频块分类" },
    w: W,
    h: H,
  }, ["path"]),
  def("pdf_state", "看 PDF 块读到第几页、一共几页。", { id: ID }, ["id"]),
  def("pdf_goto", "把 PDF 块跳到某一页。", {
    id: ID,
    page: { type: "number", description: "页码，从 1 开始" },
  }, ["id", "page"]),
  def("ebook_toc", "读电子书的章节目录和当前章。", { id: ID }, ["id"]),
  def("ebook_goto", "把电子书块翻到某一章。", {
    id: ID,
    chapter: { type: "number", description: "章序号，从 0 开始" },
  }, ["id", "chapter"]),
  def("media_state", "看音频/视频块的播放状态、进度、时长、音量。", { id: ID }, ["id"]),
  def("media_control", "控制音频/视频块：播放、暂停、跳进度、调音量。", {
    id: ID,
    action: { type: "string", enum: ["play", "pause", "toggle", "seek", "volume"] },
    value: { type: "number", description: "seek 是目标秒数，volume 是 0 到 1" },
  }, ["id", "action"]),
  def(
    "player",
    "视频播放窗口（mpv 原生窗口）的状态与控制。动作走的是那张窗口自己画的界面，和用鼠标点控件条、右键菜单完全一样。",
    {
      action: {
        type: "string",
        enum: [
          "state",
          "play",
          "pause",
          "toggle",
          "seek",
          "volume",
          "mute",
          "fullscreen",
          "pin",
          "ontop",
          "min",
          "close",
          "cover",
          "menu",
          "menu_pick",
          "toast",
        ],
        description:
          "state 只看状态；cover = 把当前帧设为封面；menu 开右键菜单（可给 x,y）；menu_pick 点菜单项；toast 弹一行提示",
      },
      value: {
        type: "number",
        description: "seek 是目标位置占全片的比例（0~1，也可以直接给秒数）；volume 是相对增减（±5 一格）",
      },
      item: {
        type: "string",
        enum: ["toggle", "loop", "cover", "menu-close"],
        description: "menu_pick 要点的那一项",
      },
      text: { type: "string", description: "toast 要显示的文字" },
      x: { type: "number", description: "menu 的放置位置（窗口坐标，可省略用鼠标位置）" },
      y: { type: "number", description: "menu 的放置位置（窗口坐标，可省略用鼠标位置）" },
    },
    ["action"],
  ),
  def(
    "player_shot",
    "截一张视频播放窗口的图，直接回图片。播放窗口是 mpv 开的原生窗口，普通截图/画布截图都抓不到它的内部状态，看控件条画得对不对就用这个。",
    {
      mode: {
        type: "string",
        enum: ["window", "video"],
        description: "window（默认）连标题栏、控件条、右键菜单、提示一起截；video 只要画面本身",
      },
    },
    [],
  ),
  def(
    "window_shot",
    "截任意应用窗口的图，直接回图片。用来检查独立窗口（音乐播放器、视频播放器等）的真实界面——这些窗口不在画布 DOM 里，space_snapshot 够不着。",
    {
      label: {
        type: "string",
        enum: ["audio-player", "main", "settings"],
        description: "窗口 label：audio-player=音乐播放器，main=主窗口，settings=设置",
      },
    },
    ["label"],
  ),
  def(
    "music",
    "音乐播放器的完整控制：播放队列、播放/暂停/选曲/进度/音量、播放模式、歌单增删改查、把画布音乐加进歌单或播放。所有操作直接走播放器后端的同一套状态，无需鼠标。",
    {
      action: {
        type: "string",
        enum: [
          "state",
          "play",
          "pause",
          "toggle",
          "select",
          "remove",
          "clear",
          "mode",
          "seek",
          "volume",
          "open",
          "close",
          "is_open",
          "view",
          "diag",
          "resize",
          "playlists",
          "playlist_create",
          "playlist_rename",
          "playlist_delete",
          "playlist_add",
          "playlist_remove",
          "playlist_apply",
          "enqueue",
          "play_default",
        ],
        description:
          "state=播放器状态；play/pause/toggle=播放控制；select/remove 用 key 选/删队列曲目；clear=清空；mode 用 mode 改播放模式；seek 用 value 定位秒数；volume 用 value 设 0~1；open/close 开关窗口；playlists 列歌单；playlist_* 增删改查与应用；enqueue 把 items 加进自由队列；play_default 把 items 加入默认歌单并播放。",
      },
      view: {
        type: "string",
        enum: ["queue", "playlists", "lyrics"],
        description: "view action 要切到的视图",
      },
      w: { type: "number", description: "resize action 的目标宽度（px）" },
      h: { type: "number", description: "resize action 的目标高度（px）" },
      key: { type: "string", description: "曲目 key（来自 state 的 queue[].key）" },
      value: { type: "number", description: "seek 的目标秒数 / volume 的 0~1" },
      mode: {
        type: "string",
        enum: ["sequential", "shuffle", "list-loop", "repeat-one", "single"],
        description: "播放模式",
      },
      id: { type: "string", description: "歌单 id（来自 playlists 的 id）" },
      name: { type: "string", description: "歌单名（playlist_create / rename 用）" },
      items: {
        type: "array",
        items: { type: "string" },
        description: "画布上的音乐块 id 数组（enqueue / play_default / playlist_add 用）",
      },
    },
    ["action"],
  ),
];

export const TOOL_LIST = TOOL_DEFS;

function viewNow() {
  return window.__inspace?.route || "canvas";
}

async function ensureView(view) {
  if (viewNow() === view) {
    await (window.__inspace?.ready || Promise.resolve()).catch(() => {});
    return;
  }
  window.dispatchEvent(new CustomEvent("inspace:route", { detail: view }));
  await (window.__inspace?.ready || Promise.resolve()).catch(() => {});
  await sleep(60);
}

async function beat(args) {
  if (args.pace === "instant") return;
  await sleep(140);
}

async function onCanvas(args, run) {
  await ensureView("canvas");
  const data = await run();
  await beat(args);
  return data;
}

/* 公众号文章层的动作都在 canvas 视图上跑。open 要从当前画布 items 里按 id
   找到 wxarticle 块本体（wx-article 层只认 item 对象，不认裸 id）。 */
async function onWxArticle(args, run) {
  await ensureView("canvas");
  const data = await run();
  await beat(args);
  return data;
}
function wxItem(id) {
  const key = String(id || "").trim();
  const item = current?.items?.find((x) => x.id === key && x.type === "wxarticle");
  if (!item) throw new Error(`当前画布没有公众号文章块 ${key}；先用 space_scene 找 wxarticle 块`);
  return item;
}
function ttItem(id) {
  const key = String(id || "").trim();
  const item = current?.items?.find((x) => x.id === key && x.type === "ttarticle");
  if (!item) throw new Error(`当前画布没有头条文章块 ${key}；先用 space_scene 找 ttarticle 块`);
  return item;
}

function pick(args, keys) {
  const out = {};
  for (const key of keys) {
    if (args[key] !== undefined) out[key] = args[key];
  }
  return out;
}

const BLOCK_FIELDS = [
  "x", "y", "w", "h", "x2", "y2", "fontSize", "align", "vAlign", "radius", "borderWidth", "locked",
  "borderColor", "fillColor", "color", "textColor", "text", "markdown", "treeName",
  "name", "brand", "sku", "spec", "price", "qty", "source", "note", "model", "dims", "internal", "title", "artist", "category", "ratio", "order",
  "targetId", "targetSpace", "targetLabel",
  "seconds", "width", "height",
  "shape", "arrow", "label", "bend", "points", "from", "to", "fromSide",
  "cmds", "symbols", "paperColor", "hidden", "light",
  ...GEN_KEYS,
];

function spaceMeta() {
  if (!current) throw new Error("当前没有打开的画布");
  return {
    id: current.meta.id,
    name: current.meta.name,
    pageWidth: pageWidth(),
    outside: outsideCount(),
    camera: current.camera,
  };
}

async function setSpacePageWidth(width) {
  if (!current) throw new Error("当前没有打开的画布");
  return setPageWidth(width ?? null, { silent: true });
}

async function appState() {
  const [dataRoot, mcpInfo] = await Promise.all([
    invoke("data_root").catch(() => ""),
    invoke("mcp_info").catch(() => null),
  ]);
  let space = null;
  try {
    const scene = canvasAgent.scene();
    space = {
      id: scene.space.id,
      name: scene.space.name,
      blocks: scene.blocks.length,
      camera: scene.camera,
      selected: scene.selected,
    };
  } catch {
    space = null;
  }
  return {
    route: viewNow(),
    dataRoot,
    theme: currentTheme(),
    mcp: mcpInfo ? { running: mcpInfo.running, port: mcpInfo.port, url: mcpInfo.url, error: mcpInfo.error } : null,
    space,
  };
}

function themeCatalog() {
  return THEME_LIST.map((t) => ({
    id: t.id,
    name: t.name,
    group: t.group,
    mode: t.mode,
    ...(t.grad ? { gradient: true } : {}),
  }));
}

function themeList() {
  return { current: currentTheme(), themes: themeCatalog() };
}

async function themeSet(args) {
  const id = String(args.theme || "");
  if (!themeCatalog().some((t) => t.id === id)) {
    throw new Error(`没有这个主题：${id}；先调 theme_list 看可选项`);
  }
  const applied = setTheme(id);
  await beat(args);
  return { theme: applied };
}

/* 截图不改任何数据，所以不走 pace 那一拍；但要先把画布页切出来，不然取不到 DOM */
async function snapshot(args) {
  await ensureView("canvas");
  const region = args.rect && typeof args.rect === "object" ? args.rect : args.region || "all";
  const shot = await canvasAgent.snapshot({ region, maxSide: args.maxSide, scale: args.scale });
  const perPixel = shot.region.w / shot.width;
  return {
    __image: { data: shot.data, mimeType: "image/png" },
    note:
      `截图 ${shot.width}×${shot.height}，覆盖世界坐标 x ${shot.region.x}~${shot.region.x + shot.region.w}、` +
      `y ${shot.region.y}~${shot.region.y + shot.region.h}；画面里 ${shot.blocks} 个块、${shot.connectors} 条连线。` +
      `换算世界坐标：x = ${shot.region.x} + 图上横向像素 × ${perPixel.toFixed(2)}，y 同理从 ${shot.region.y} 起算。`,
  };
}

/* 把一块矩形面板的范围导出成图。和截图走同一套世界层光栅化，
   区别是这里会连「框外裁掉、透明底不画面板」一起按导出规格处理。 */
async function blockExport(args) {
  await ensureView("canvas");
  const block = canvasAgent.blockGet(args.id);
  if (block.type !== "rect") throw new Error("只有矩形面板能按范围导出");
  const shot = await canvasAgent.exportRegion({
    box: { x: block.x, y: block.y, w: block.w, h: block.h },
    quality: args.quality || "high",
    transparent: args.transparent === true,
    hideId: block.id,
    name: `${block.seq ?? "面板"}`,
  });
  return {
    __image: { data: shot.data, mimeType: "image/png" },
    note:
      `已导出 ${shot.width}×${shot.height} 的 PNG（${shot.transparent ? "透明背景" : "含面板底色"}，×${shot.scale}），` +
      `覆盖世界坐标 x ${block.x}~${block.x + block.w}、y ${block.y}~${block.y + block.h}。`,
  };
}

/* 只看一块画面：把这块的包围盒当自定义矩形交给同一套截图管线。
   外扩 2px 是为了把块自己那圈边框也带上，不然看不出画到边了没有。 */
async function blockScreenshot(args, type, label) {
  await ensureView("canvas");
  const block = canvasAgent.blockGet(args.id);
  if (block.type !== type) throw new Error(`这不是${label}`);
  const pad = 2;
  const shot = await canvasAgent.snapshot({
    region: {
      x: block.x - pad,
      y: block.y - pad,
      w: block.w + pad * 2,
      h: block.h + pad * 2,
    },
    maxSide: args.maxSide || 1200,
  });
  const perPixel = shot.region.w / shot.width;
  /* 这块「装了多少东西」每种块说法不一样，都得报：出图的这一张、画图的几百条指令 */
  const inside =
    type === "picture"
      ? `${block.cmds} 条指令`
        : block.phase === "loading" || block.phase === "running"
          ? `这一张跑到第 ${block.step} / ${block.steps} 步`
          : block.src
            ? `最近一张是 ${block.src}`
            : "还没出过图";
  return {
    __image: { data: shot.data, mimeType: "image/png" },
    note:
      `${label} ${block.id}：${shot.width}×${shot.height}，覆盖世界坐标 x ${shot.region.x}~${shot.region.x + shot.region.w}、` +
      `y ${shot.region.y}~${shot.region.y + shot.region.h}；块内 ${inside}。` +
      `换算块内画面坐标：x = ${(shot.region.x - block.x).toFixed(0)} + 图上横向像素 × ${perPixel.toFixed(2)}，y 同理。`,
  };
}

/* 批量里只放画布上的块操作。切画布、换主题这些会跳页，
   混进来会把这一批的观感打散，所以按白名单放行。
   生图那一头只放看和落图：gen_run 一次只吃一张、一批排三十秒一张没意义，gen_cancel 掐的是唯一那一张，
   都不该藏在批量里。 */
const BATCH_ALLOWED =
  /^(block_|connector_|picture_|gen_(status$|screenshot$|place$)|note_read$|note_write$|file_import$|pdf_goto$|ebook_goto$|camera_)/;

/* 一项的结果只留 id 和类型：200 项把完整摘要都塞回去，这个回复会大到没法看 */
function briefResult(data) {
  if (data && typeof data === "object" && !Array.isArray(data) && data.id) {
    return { id: data.id, type: data.type };
  }
  return undefined;
}

async function runBatch(args) {
  const ops = Array.isArray(args.operations) ? args.operations : [];
  if (!ops.length) throw new Error("operations 是空的，没什么可做");
  if (ops.length > 200) throw new Error(`一次最多 200 项，这次给了 ${ops.length} 项`);
  await ensureView("canvas");

  const results = [];
  let failed = 0;
  let firstId = "";
  let lastId = "";
  canvasAgent.beginBatch();
  try {
    for (const op of ops) {
      const tool = String(op?.tool || "");
      const sub = op?.args && typeof op.args === "object" ? op.args : {};
      if (!BATCH_ALLOWED.test(tool)) {
        failed += 1;
        results.push({ tool, ok: false, error: "这个工具不能放进批量里" });
        continue;
      }
      try {
        const data = await dispatch(tool, sub);
        if (!firstId && data?.id) firstId = data.id;
        if (data?.id) lastId = data.id;
        results.push({ tool, ok: true, result: briefResult(data) });
      } catch (error) {
        failed += 1;
        results.push({ tool, ok: false, error: String(error?.message || error) });
        if (args.stopOnError) break;
      }
    }
  } finally {
    canvasAgent.endBatch();
  }

  /* 整批做完再把视野收到这批东西上，比中途每建一块跳一次镜头好得多 */
  if (firstId || lastId) canvasAgent.batchFit();

  return {
    done: results.length - failed,
    failed,
    note: "整批不运镜不打光带",
    operations: results,
  };
}

async function dispatch(name, args) {
  switch (name) {
    case "guide":
      return guideText(args.topic);
    case "app_state":
      return appState();
    case "theme_list":
      return themeList();
    case "theme_set":
      return themeSet(args);

    case "space_list":
      return onCanvas(args, () => canvasAgent.spaceList());
    case "space_tree":
      return onCanvas(args, () => canvasAgent.spaceTree());
    case "space_open":
      return onCanvas(args, () => canvasAgent.spaceOpen(args.space));
    case "space_create":
      return onCanvas(args, () => canvasAgent.spaceCreate(args.name, args.parent));
    case "space_copy":
      return onCanvas(args, () => canvasAgent.spaceCopy(args.space, args.parent));
    case "space_rename":
      return onCanvas(args, () => canvasAgent.spaceRename(args.space, args.name));
    case "space_delete":
      return onCanvas(args, () => canvasAgent.spaceDelete(args.space));
    case "space_export":
      return canvasAgent.exportSpace(args.id, Boolean(args.group), args.out);
    case "space_import":
      return canvasAgent.importSpace(args.parent || "", args.path);
    case "group_create":
      return onCanvas(args, () => canvasAgent.groupCreate(args.parent, args.name));
    case "group_rename":
      return onCanvas(args, () => canvasAgent.groupRename(args.group, args.name));
    case "group_delete":
      return onCanvas(args, () => canvasAgent.groupDelete(args.group));
    case "space_get_meta":
      return onCanvas(args, () => spaceMeta());
    case "space_set_page_width":
      return onCanvas(args, () => setSpacePageWidth(args.pageWidth));
    case "space_scene":
      return onCanvas(args, () => canvasAgent.scene(pick(args, ["type"])));
    case "space_snapshot":
      return snapshot(args);
    case "block_export":
      return blockExport(args);
    case "space_batch":
      return runBatch(args);
    case "ui_color_picker":
      return onCanvas(args, () => canvasAgent.debugColorPicker({ id: args.id, prop: args.prop }));
    case "ui_select":
      return canvasAgent.debugSelect({ ids: args.ids });
    case "ui_menu":
      return onCanvas(args, () => canvasAgent.debugMenu({ id: args.id }));
    case "ui_menu_color":
      return onCanvas(args, () => canvasAgent.debugMenuColor({ id: args.id }));
    case "ui_drag":
      return canvasAgent.debugDrag({
        x: Number(args.x) || 0,
        y: Number(args.y) || 0,
        dx: Number(args.dx) || 0,
        dy: Number(args.dy) || 0,
        ctrl: Boolean(args.ctrl),
        shift: Boolean(args.shift),
      });
    case "ui_drag_path":
      return canvasAgent.debugDragPath({
        x: Number(args.x) || 0,
        y: Number(args.y) || 0,
        points: Array.isArray(args.points) ? args.points : [],
      });
    case "ui_click":
      return canvasAgent.debugClick({
        selector: args.selector,
        text: args.text,
        focus: args.focus,
        detail: args.detail,
        right: args.right,
      });
    case "ui_key":
      return canvasAgent.debugKey({
        key: args.key,
        action: args.action,
        ctrl: args.ctrl,
        shift: args.shift,
        alt: args.alt,
        meta: args.meta,
      });
    case "ui_input":
      return canvasAgent.debugInput({ selector: args.selector, text: args.text });
    case "ui_hover":
      return canvasAgent.debugHover({
        x: Number(args.x) || 0,
        y: Number(args.y) || 0,
        selector: args.selector,
        text: args.text,
        last: args.last === true,
      });
    case "ui_dblclick":
      return canvasAgent.debugDoubleClick({ selector: args.selector, text: args.text, ctrl: args.ctrl === true });
    case "ui_select_text":
      return canvasAgent.debugSelectText({
        selector: args.selector,
        start: args.start,
        end: args.end,
        text: args.text,
        all: args.all === true,
      });
    case "ui_wheel":
      return canvasAgent.debugWheel({
        x: Number(args.x) || 0,
        y: Number(args.y) || 0,
        deltaY: Number(args.deltaY) || 120,
      });
    case "ui_scroll":
      return canvasAgent.debugScroll({ selector: args.selector, align: args.align });
    case "ui_inspect": {
      const view = args.view || "canvas";
      if (view !== "current") await ensureView(view);
      return canvasAgent.debugInspect({ selector: args.selector, pseudo: args.pseudo });
    }
    case "ui_reader_debug":
      return canvasAgent.readerDebug();
    case "ui_reader_note":
      return canvasAgent.readerDebugNote({
        quote: args.quote,
        text: args.text,
        color: args.color,
        pos: args.pos,
      });
    case "ui_hit":
      return canvasAgent.debugHit({ x: args.x, y: args.y });
    case "ui_close":
      return canvasAgent.debugClose();
    case "ui_reload":
      /* 先把回执发出去再刷新，不然请求会跟着页面一起断在半路 */
      setTimeout(() => window.location.reload(), 80);
      return { reloading: true };

    case "block_get":
      return onCanvas(args, () => canvasAgent.blockGet(args.id));
    case "block_create":
      return onCanvas(args, () =>
        /* schema 里写了的字段，这里就得挨个接住：漏一个不报错，那块会安静地建成空的
           （第一版就是这样把 cmds / light / paperColor 落掉的——五件东西回来是 0 件） */
        canvasAgent.blockCreate(
          pick(args, [
            "type", "x", "y", "w", "h", "text", "markdown", "name", "path", "mode", "as",
            "fontSize", "align", "vAlign", "radius", "borderWidth", "locked", "container", "color", "textColor", "borderColor", "fillColor",
            "brand", "sku", "spec", "price", "qty", "source", "note", "model", "dims", "internal", "title", "ratio", "order",
            "targetId", "targetSpace", "targetLabel",
            "paperColor", "cmds", "symbols", "light",
            ...GEN_KEYS,
            "seconds", "width", "height",
            "x2", "y2", "shape", "arrow", "label", "bend", "points", "from", "to", "fromSide",
          ]),
        ),
      );
    case "product_import_csv":
      return onCanvas(args, () =>
        canvasAgent.productImportCsv({ path: args.path, x: args.x, y: args.y }),
      );
    case "block_update":
      return onCanvas(args, () => canvasAgent.blockUpdate(args.id, pick(args, BLOCK_FIELDS)));
    case "block_delete":
      return onCanvas(args, () => canvasAgent.blockDelete(args.id));
    case "block_duplicate":
      return onCanvas(args, () => canvasAgent.blockDuplicate(args.id, pick(args, ["dx", "dy", "space", "x", "y"])));
    case "block_select":
      return onCanvas(args, () => canvasAgent.blockSelect(args.ids, Boolean(args.additive)));
    case "block_layer":
      return onCanvas(args, () => canvasAgent.blockLayer(args.id, args.direction));
    case "block_reveal":
      return onCanvas(args, () => canvasAgent.blockReveal(args.id));
    case "block_highlight":
      return onCanvas(args, () => canvasAgent.blockHighlight(args.ids));
    case "space_panels":
      return onCanvas(args, () => canvasAgent.spacePanels(args.space));
    case "link_follow":
      return onCanvas(args, () => canvasAgent.linkFollow(args.id));
    case "link_back":
      return onCanvas(args, () => canvasAgent.linkBack());

    case "connector_create":
      return onCanvas(args, () => canvasAgent.connectorCreate(pick(args, ["from", "to", "fromSide", "shape", "arrow", "color", "label", "bend", "points"])));
    case "connector_update":
      return onCanvas(args, () => canvasAgent.connectorUpdate(args.id, pick(args, ["from", "to", "fromSide", "shape", "arrow", "color", "label", "bend", "points"])));

    case "camera_get":
      return onCanvas(args, () => canvasAgent.cameraGet());
    case "camera_set":
      return onCanvas(args, () => canvasAgent.cameraSet(pick(args, ["x", "y", "scale", "instant"])));
    case "camera_focus":
      return onCanvas(args, () => canvasAgent.cameraFocus(args.id, pick(args, ["zoom"])));
    case "camera_fit":
      return onCanvas(args, () => canvasAgent.cameraFit());
    case "camera_reset":
      return onCanvas(args, () => canvasAgent.cameraResetZoom());

    case "picture_get":
      return onCanvas(args, () => canvasAgent.pictureGet(args.id));
    case "picture_draw":
      return onCanvas(args, () =>
        canvasAgent.pictureDraw(args.id, pick(args, ["mode", "cmds", "symbols", "ids", "paperColor", "hidden", "light"])),
      );
    case "picture_layers":
      return onCanvas(args, () => canvasAgent.pictureLayers(args.id, pick(args, ["hide", "show"])));
    case "picture_light":
      return onCanvas(args, () => canvasAgent.pictureLight(args.id, pick(args, ["angle", "elev", "lit", "dark", "k", "off"])));
    case "picture_export":
      return onCanvas(args, () => canvasAgent.pictureExport(args.id));
    case "picture_screenshot":
      return blockScreenshot(args, "picture", "画面块");
    case "plan_calibrate":
      return onCanvas(args, () =>
        canvasAgent.planCalibrate(pick(args, ["id", "x1", "y1", "x2", "y2", "mm"])),
      );
    case "plan_place_product":
      return onCanvas(args, () =>
        canvasAgent.planPlaceProduct(pick(args, ["plan", "product", "x", "y", "rotate"])),
      );
    case "plan_area":
      return onCanvas(args, () => canvasAgent.planArea(pick(args, ["plan", "points"])));
    case "plan_remove":
      return onCanvas(args, () => canvasAgent.planRemove(pick(args, ["plan", "kind", "item"])));
    case "page_screenshot": {
      await ensureView("canvas");
      const shot = await canvasAgent.pageSnapshot({ id: args.id, maxSide: args.maxSide || 1400 });
      return {
        __image: { data: shot.data, mimeType: "image/png" },
        note:
          `提案页 ${args.id}：${shot.width}×${shot.height}，整页范围 x ${shot.region.x}~${shot.region.x + shot.region.w}、` +
          `y ${shot.region.y}~${shot.region.y + shot.region.h}`,
      };
    }
    case "client_web_export":
      return onCanvas(args, () => canvasAgent.clientWebExport(args.dir, args.name));
    case "client_pdf_export":
      return onCanvas(args, () => canvasAgent.clientPdfExport(args.dir, args.name));
    case "page_duplicate":
      return onCanvas(args, () => canvasAgent.pageDuplicate({ id: args.id }));
    case "gen_status":
      return onCanvas(args, () => canvasAgent.genStatus());
    case "gen_run":
      /* wait / timeout 也走 pick：wait:false 是「只起一轮就回」，不能当成没给 */
      return onCanvas(args, () =>
        canvasAgent.genRun(args.id, pick(args, [...GEN_KEYS, "wait", "timeout", "refine"]), args.mask || ""),
      );
    case "gen_cancel":
      return onCanvas(args, () => canvasAgent.genCancel(args.id));
    case "gen_place":
      return onCanvas(args, () => canvasAgent.genPlace(args.id));
    case "gen_video":
      return onCanvas(args, () => canvasAgent.genVideo(args));
    case "gen_video_status":
      return onCanvas(args, () => canvasAgent.genVideoStatus());
    case "gen_video_cancel":
      return onCanvas(args, () => canvasAgent.genVideoCancel(args.id));
    case "open_settings":
      return canvasAgent.openSettings(args.page);
    case "export_canvas":
      return onCanvas(args, () => canvasAgent.exportCanvas(args.format, { quality: args.quality }));
    case "article_template_list":
      return articleTemplateList();
    case "article_template_extract":
      return onCanvas(args, () => articleTemplateExtract(args.name));
    case "article_template_apply":
      return onCanvas(args, () => articleTemplateApply(args.name, { spaceName: args.spaceName }));
    case "article_generate":
      return onCanvas(args, () =>
        articleGenerate({
          title: args.title,
          parent: args.parent,
          template: args.template,
          platform: args.platform,
          sections: args.sections,
        }),
      );
    case "article_export":
      return onCanvas(args, () => articleExport(args.format || "wechat"));
    case "wx_article_open":
      return onWxArticle(args, () => wxArticleAgent.open(wxItem(args.id)));
    case "wx_article_state":
      return onWxArticle(args, () => wxArticleAgent.state());
    case "wx_article_close":
      return onWxArticle(args, () => wxArticleAgent.close());
    case "wx_article_select":
      return onWxArticle(args, () => wxArticleAgent.select(args.id));
    case "wx_article_panels":
      return onWxArticle(args, () => wxArticleAgent.panels());
    case "wx_article_insert_image":
      return onWxArticle(args, () => wxArticleAgent.insertImage(args.id));
    case "wx_article_image_size":
      return onWxArticle(args, () => wxArticleAgent.imageSize(args.percent));
    case "wx_article_image_align":
      return onWxArticle(args, () => wxArticleAgent.imageAlign(args.align));
    case "wx_article_mode":
      return onWxArticle(args, () => wxArticleAgent.mode_(args.mode));
    case "wx_article_create":
      return onWxArticle(args, () => wxArticleAgent.create());
    case "wx_article_rename":
      return onWxArticle(args, () => wxArticleAgent.rename(args.title));
    case "wx_article_import_link":
      return onWxArticle(args, () => wxArticleAgent.importLink(args.url, args.mode || "replace"));
    case "wx_article_export":
      return onWxArticle(args, () => wxArticleAgent.export(args.target));
    case "wx_article_elements":
      return onWxArticle(args, () => wxArticleAgent.elements());
    case "wx_article_insert_element":
      return onWxArticle(args, () => wxArticleAgent.insertElement(args.name));
    case "wx_article_set_text":
      return onWxArticle(args, () => wxArticleAgent.setText(args.id, args.text));
    case "wx_article_delete_block":
      return onWxArticle(args, () => wxArticleAgent.deleteBlock(args.id));
    case "wx_article_move":
      return onWxArticle(args, () => wxArticleAgent.move(args.id, args.direction));
    case "wx_article_copy":
      return onWxArticle(args, () => wxArticleAgent.copy());
    case "wx_article_paste":
      return onWxArticle(args, () => wxArticleAgent.paste());
    case "wx_article_palette":
      return onWxArticle(args, () => wxArticleAgent.palette(args.palette));
    case "wx_article_font_size":
      return onWxArticle(args, () => wxArticleAgent.fontSize(args.size));
    case "wx_article_templates":
      return onWxArticle(args, () => wxArticleAgent.templates());
    case "wx_article_save_template":
      return onWxArticle(args, () => wxArticleAgent.saveTemplate(args.name));
    case "wx_article_apply_template":
      return onWxArticle(args, () => wxArticleAgent.applyTemplate(args.id));
    case "wx_article_delete_template":
      return onWxArticle(args, () => wxArticleAgent.deleteTemplate(args.id));
    case "tt_article_open":
      return onWxArticle(args, () => ttArticleAgent.open(ttItem(args.id)));
    case "tt_article_state":
      return onWxArticle(args, () => ttArticleAgent.state());
    case "tt_article_close":
      return onWxArticle(args, () => ttArticleAgent.close());
    case "tt_article_select":
      return onWxArticle(args, () => ttArticleAgent.select(args.id));
    case "tt_article_panels":
      return onWxArticle(args, () => ttArticleAgent.panels());
    case "tt_article_insert_image":
      return onWxArticle(args, () => ttArticleAgent.insertImage(args.id));
    case "tt_article_image_size":
      return onWxArticle(args, () => ttArticleAgent.imageSize(args.percent));
    case "tt_article_image_align":
      return onWxArticle(args, () => ttArticleAgent.imageAlign(args.align));
    case "tt_article_mode":
      return onWxArticle(args, () => ttArticleAgent.mode_(args.mode));
    case "tt_article_create":
      return onWxArticle(args, () => ttArticleAgent.create());
    case "tt_article_rename":
      return onWxArticle(args, () => ttArticleAgent.rename(args.title));
    case "tt_article_set_extend_link":
      return onWxArticle(args, () => ttArticleAgent.setExtendLink(args.link));
    case "tt_article_export":
      return onWxArticle(args, () => ttArticleAgent.export(args.target || ""));
    case "tt_article_elements":
      return onWxArticle(args, () => ttArticleAgent.elements());
    case "tt_article_insert_element":
      return onWxArticle(args, () => ttArticleAgent.insertElement(args.name));
    case "tt_article_set_text":
      return onWxArticle(args, () => ttArticleAgent.setText(args.id, args.text));
    case "tt_article_delete_block":
      return onWxArticle(args, () => ttArticleAgent.deleteBlock(args.id));
    case "tt_article_move":
      return onWxArticle(args, () => ttArticleAgent.move(args.id, args.direction));
    case "tt_article_copy":
      return onWxArticle(args, () => ttArticleAgent.copy());
    case "tt_article_paste":
      return onWxArticle(args, () => ttArticleAgent.paste());
    case "tt_article_templates":
      return onWxArticle(args, () => ttArticleAgent.templates());
    case "tt_article_save_template":
      return onWxArticle(args, () => ttArticleAgent.saveTemplate(args.name));
    case "tt_article_apply_template":
      return onWxArticle(args, () => ttArticleAgent.applyTemplate(args.id));
    case "tt_article_delete_template":
      return onWxArticle(args, () => ttArticleAgent.deleteTemplate(args.id));
    case "note_read":
      return onCanvas(args, () => canvasAgent.noteRead(args.id));
    case "note_write":
      return onCanvas(args, () => canvasAgent.noteWrite(args.id, args.markdown ?? args.text ?? ""));
    case "file_read":
      return onCanvas(args, () => canvasAgent.fileRead(args.id, args.maxChars));
    case "file_write":
      return onCanvas(args, () => canvasAgent.fileWrite(args.id, args.text, Boolean(args.force)));
    case "file_reveal":
      return onCanvas(args, () => canvasAgent.fileReveal(args.id));
    case "image_open":
      return onCanvas(args, () => canvasAgent.imageOpen(args.id));
    case "file_import":
      return onCanvas(args, () => canvasAgent.importFile(pick(args, ["path", "mode", "as", "x", "y", "borderColor", "fillColor", "title", "artist", "category", "w", "h", "pace"])));

    case "pdf_state":
      return onCanvas(args, () => canvasAgent.pdfState(args.id));
    case "pdf_goto":
      return onCanvas(args, () => canvasAgent.pdfGoto(args.id, args.page));
    case "ebook_toc":
      return onCanvas(args, () => canvasAgent.ebookToc(args.id));
    case "ebook_goto":
      return onCanvas(args, () => canvasAgent.ebookGoto(args.id, args.chapter));
    case "media_state":
      return onCanvas(args, () => canvasAgent.mediaState(args.id));
    case "media_control":
      return onCanvas(args, () => canvasAgent.mediaControl(args.id, args.action, args.value));
    case "player":
      return playerTool(args);
    case "player_shot":
      return playerShot(args);
    case "window_shot":
      return windowShot(args);
    case "music":
      return musicTool(args);

    default:
      throw new Error(`没有这个工具：${name}`);
  }
}

/* 播放窗口是 mpv 自己开的原生窗口，界面由 inspace-osc.lua 画：
 * 这里的动作都转成 lua 的 script-message，lua 执行完再把界面状态写进 user-data，
 * 所以 agent 点一次等于人手点一次，看到的状态也是那一份。 */
async function playerTool(args) {
  const action = String(args.action || "state");
  const say = (name, list) => invoke("mpv_say", { name, args: list });

  if (action === "state") {
    return playerSnapshot();
  }
  if (action === "menu") {
    const placed =
      Number.isFinite(args.x) && Number.isFinite(args.y)
        ? [`${Math.round(args.x)},${Math.round(args.y)}`]
        : [];
    await say("inspace-mcp-menu", placed);
  } else if (action === "menu_pick") {
    if (!args.item) throw new Error("menu_pick 要给 item");
    await say("inspace-mcp-pick", [String(args.item)]);
  } else if (action === "toast") {
    await say("inspace-toast", [String(args.text ?? "")]);
  } else if (action === "seek" && Number.isFinite(args.value)) {
    /* 参数是 0~1 的比例，lua 那边收的是绝对秒，所以先问一下时长（大于 1 就当秒数用） */
    const dur = Number((await playerSnapshot())?.duration) || 0;
    const seconds = args.value <= 1 && dur > 0 ? args.value * dur : args.value;
    await say("inspace-mcp-action", ["seek", String(seconds)]);
  } else {
    const list = [action];
    if (Number.isFinite(args.value)) list.push(String(args.value));
    await say("inspace-mcp-action", list);
  }
  /* 界面是异步画的：给脚本一拍把状态写回来，再读。
   * 每次 say 都是新开的 mpv 管道连接，两条命令之间 Arrival 顺序没有保证，
   * 所以这里留足时间，避免读到动作之前的界面状态。 */
  await sleep(220);
  return playerSnapshot();
}

async function playerSnapshot() {
  const names = ["pause", "time-pos", "duration", "volume", "mute", "fullscreen", "ontop"];
  /* 先让脚本把界面状态落一次盘，再一起读回来 */
  await invoke("mpv_say", { name: "inspace-mcp-ui", args: [] }).catch(() => {});
  await sleep(60);
  const raw = await invoke("mpv_probe", { names });
  return JSON.parse(raw);
}

/* 播放窗口是原生窗口，DOM 里根本没有它，snapshot 那套光栅化也够不着：
 * 只能让 mpv 自己截（screenshot-to-file 走 IPC 落 PNG），Rust 读出来转 base64 回这里。
 * 结果按 image content 交给 MCP，模型才真的看得见那张图。 */
async function playerShot(args) {
  const mode = args.mode === "video" ? "video" : "window";
  const data = await invoke("mpv_snap", { mode });
  return {
    __image: { data, mimeType: "image/png" },
    note:
      mode === "video"
        ? "播放窗口的画面本身（不含自绘控件条）"
        : "播放窗口整窗：含标题栏、控件条、右键菜单和提示；图片尺寸就是窗口的逻辑像素",
  };
}

/* 截独立窗口（音乐播放器/设置等）：这些窗口不在画布 DOM 里，
   space_snapshot 那套光栅化够不着，只能让 Rust 用 PrintWindow 读窗口像素。 */
async function windowShot(args) {
  const label = String(args.label || "audio-player");
  if (!["audio-player", "main", "settings"].includes(label)) {
    throw new Error(`未知窗口：${label}`);
  }
  const data = await invoke("window_capture_by_label", { label });
  return {
    __image: { data, mimeType: "image/png" },
    note: `窗口 ${label} 的当前画面（整窗，含标题栏与内容）`,
  };
}

/* 音乐播放器工具：后端命令 + 窗口内 audio 行为（走事件）两条路。
   state/队列/模式/歌单用 tauri command；play/pause/seek/volume 发到播放器窗口执行。 */
function musicTracksFromItems(ids) {
  if (!current || !Array.isArray(ids)) return [];
  const canvas = current.meta?.id || "";
  return ids
    .map((id) => current.items.find((one) => one.id === id))
    .filter((item) => item?.type === "audio" && item.src)
    .map((item) => {
      const title =
        String(item.title || "").trim() ||
        String(item.name || "").replace(/\.[^./\\]+$/, "").trim() ||
        "未命名音频";
      return {
        key: `${canvas}|${item.id}`,
        canvas,
        itemId: item.id,
        src: item.src,
        linked: Boolean(item.linked),
        title,
        artist: String(item.artist || "").trim(),
        category: String(item.category || "").trim(),
      };
    });
}

async function musicTool(args) {
  const action = String(args.action || "state");
  const key = String(args.key || "");
  const id = String(args.id || "");

  /* 窗口内 audio 的行为：没有后端命令，发事件给播放器窗口 */
  const windowCmds = ["play", "pause", "toggle", "seek", "volume", "mute"];
  if (windowCmds.includes(action)) {
    await emitTo("audio-player", "inspace:music-command", {
      action,
      value: Number.isFinite(args.value) ? args.value : null,
    });
    await sleep(120);
    return invoke("music_state");
  }

  /* 窗口生命周期 */
  if (action === "open") {
    await invoke("open_music_player");
    return { opened: true };
  }
  if (action === "close") {
    await invoke("close_music_player");
    return { closed: true };
  }
  if (action === "is_open") {
    return { open: Boolean(await invoke("music_player_open")) };
  }
  if (action === "view") {
    const view = String(args.view || "playlists");
    await emitTo("audio-player", "inspace:music-command", { action: "view", view });
    await sleep(120);
    return { view };
  }
  if (action === "resize") {
    await emitTo("audio-player", "inspace:music-command", {
      action: "resize",
      w: Number(args.w) || 600,
      h: Number(args.h) || 760,
    });
    await sleep(200);
    return { resized: true };
  }
  if (action === "diag") {
    window.__musicDiag = null;
    await emitTo("audio-player", "inspace:music-command", { action: "diag" });
    await sleep(250);
    return window.__musicDiag || { error: "播放器窗口没回报诊断数据" };
  }

  /* 只读 */
  if (action === "state") return invoke("music_state");
  if (action === "playlists") return invoke("music_playlists", { track: null });

  /* 队列与模式 */
  if (action === "select") {
    if (!key) throw new Error("select 要给 key");
    return invoke("music_select", { key });
  }
  if (action === "remove") {
    if (!key) throw new Error("remove 要给 key");
    return invoke("music_remove", { key });
  }
  if (action === "clear") return invoke("music_clear");
  if (action === "mode") {
    if (!args.mode) throw new Error("mode 要给 mode");
    return invoke("music_set_mode", { mode: String(args.mode) });
  }

  /* 从画布投递曲目 */
  if (action === "enqueue") {
    const tracks = musicTracksFromItems(args.items);
    if (!tracks.length) throw new Error("enqueue 要给有效的音乐块 id（items）");
    return invoke("music_enqueue", { tracks });
  }
  if (action === "play_default") {
    const tracks = musicTracksFromItems(args.items);
    if (!tracks.length) throw new Error("play_default 要给有效的音乐块 id（items）");
    return invoke("music_play_default", { tracks });
  }

  /* 歌单增删改查与应用 */
  if (action === "playlist_create") {
    if (!args.name) throw new Error("playlist_create 要给 name");
    const tracks = musicTracksFromItems(args.items);
    return invoke("music_playlist_create", { name: String(args.name), tracks });
  }
  if (action === "playlist_rename") {
    if (!id || !args.name) throw new Error("playlist_rename 要给 id 和 name");
    await invoke("music_playlist_rename", { id, name: String(args.name) });
    return invoke("music_playlists", { track: null });
  }
  if (action === "playlist_delete") {
    if (!id) throw new Error("playlist_delete 要给 id");
    await invoke("music_playlist_delete", { id });
    return invoke("music_playlists", { track: null });
  }
  if (action === "playlist_add") {
    if (!id) throw new Error("playlist_add 要给 id");
    const tracks = musicTracksFromItems(args.items);
    if (!tracks.length) throw new Error("playlist_add 要给有效的音乐块 id（items）");
    return invoke("music_playlist_add", { id, tracks });
  }
  if (action === "playlist_remove") {
    if (!id || !key) throw new Error("playlist_remove 要给 id 和 key");
    return invoke("music_playlist_remove", { id, key });
  }
  if (action === "playlist_apply") {
    if (!id) throw new Error("playlist_apply 要给 id");
    return invoke("music_playlist_apply", { id });
  }

  throw new Error(`未知的 music action：${action}`);
}

function textResult(text, isError) {
  return {
    content: [{ type: "text", text }],
    isError,
  };
}

export async function runTool(name, rawArgs) {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  try {
    const data = await dispatch(name, args);
    /* 截图是真图片，不能塞进 JSON 变成一坨 base64 文本——MCP 有 image 这种 content，
       客户端会把它当图渲染出来，模型才真的「看得见」 */
    if (data && data.__image) {
      const content = [{ type: "image", data: data.__image.data, mimeType: data.__image.mimeType }];
      if (data.note) content.push({ type: "text", text: data.note });
      return { content, isError: false };
    }
    const text = typeof data === "string" ? data : JSON.stringify(data ?? {});
    return textResult(text, false);
  } catch (error) {
    return textResult(String(error?.message || error || "工具执行失败"), true);
  }
}
