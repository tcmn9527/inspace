/* 图表类型目录：每种 Mermaid 图一份可直接渲染的示例源码。
 *
 * 右键「图表模板」和编辑弹层顶部的「类型」下拉都读这一份，改动只在一处。
 * 挑的都是 Mermaid 11.17 能直接渲出来的写法（逐条实测过），
 * 粘进卡片就能出图，剩下的只是把文字换成自己的。
 *
 * 一个例外要注意：有两类图的词法分析器只吃 ASCII，写中文会直接 Parse error——
 *   - sankey-beta：节点名不能是中文（带引号、加空格都不行）
 *   - requirementDiagram：requirement / element 的名字和 text 都不能是中文
 * 这两份示例因此用英文词，用户自己换成英文或拼音即可。
 *
 * 这个文件刻意不 import 任何东西：Markdown 工具栏（views/markdown-editor.js）
 * 也要用这份目录，工具栏那边不能把 canvas-items 那一串拖进来。 */

export const CHART_SAMPLE = `flowchart TD
  A[想法] --> B{值不值得做}
  B -->|值得| C[列要点]
  B -->|不值得| D[先放下]
  C --> E[动手]
  D --> F[归档]`;

export const CHART_TYPES = [
  {
    label: "流程图",
    /* 和画布上新插入的默认块用同一段源码：双击打开时下拉能直接命中"流程图" */
    source: CHART_SAMPLE,
  },
  {
    label: "树状图",
    source: `flowchart LR
  R[画布] --> A[面板]
  R --> B[图表]
  R --> C[文件]
  A --> A1[笔记]
  A --> A2[清单]
  B --> B1[流程图]
  B --> B2[甘特图]
  C --> C1[PDF]
  C --> C2[EPUB]`,
  },
  {
    label: "思维导图",
    source: `mindmap
  root((想法))
    产品
      面向谁
      解决什么
    技术
      用什么做
      怎么验证
    节奏
      先做什么`,
  },
  {
    label: "甘特图",
    source: `gantt
  title 项目排期
  dateFormat YYYY-MM-DD
  axisFormat %m-%d
  section 设计
  需求梳理 :a1, 2026-01-05, 7d
  出图     :a2, after a1, 10d
  section 开发
  编码     :b1, after a2, 14d
  联调     :b2, after b1, 5d`,
  },
  {
    label: "时序图",
    source: `sequenceDiagram
  participant 用户
  participant 应用
  用户->>应用: 打开画布
  应用-->>用户: 返回内容
  用户->>应用: 拖动块
  应用-->>用户: 保存位置`,
  },
  {
    label: "类图",
    source: `classDiagram
  class 画布 {
    +String 名称
    +打开()
    +保存()
  }
  class 块 {
    +String 类型
    +移动()
  }
  画布 "1" --> "*" 块`,
  },
  {
    label: "状态图",
    source: `stateDiagram-v2
  [*] --> 草稿
  草稿 --> 评审: 提交
  评审 --> 草稿: 打回
  评审 --> 完成: 通过
  完成 --> [*]`,
  },
  {
    label: "ER 图",
    source: `erDiagram
  画布 ||--o{ 块 : 包含
  块 ||--o{ 连接 : 起点
  画布 {
    string 名称
    string 路径
  }
  块 {
    string 类型
    int 宽
    int 高
  }`,
  },
  {
    label: "时间线",
    source: `timeline
  title 一年节奏
  一季度 : 立项
  二季度 : 打样
  三季度 : 上线
  四季度 : 复盘`,
  },
  {
    label: "饼图",
    source: `pie title 时间分配
  "专注工作" : 5
  "会议沟通" : 2
  "学习充电" : 2
  "休息" : 1`,
  },
  {
    label: "象限图",
    source: `quadrantChart
  title 优先级
  x-axis 紧急 --> 不紧急
  y-axis 不重要 --> 重要
  quadrant-1 马上做
  quadrant-2 排期做
  quadrant-3 有空再说
  quadrant-4 交给别人
  修线上问题: [0.85, 0.85]
  写文档: [0.3, 0.7]`,
  },
  {
    label: "Git 图",
    source: `gitGraph
  commit id: "初始"
  branch feature
  commit id: "改动"
  commit id: "再改"
  checkout main
  merge feature`,
  },
  {
    label: "桑基图",
    source: `sankey-beta

Visit,Product,120
Visit,Leave,380
Product,Cart,60
Product,Browse,60
Cart,Order,45
Cart,Abandon,15`,
  },
  {
    label: "块图",
    source: `block-beta
  columns 3
  采集["采集"] 清洗["清洗"] 入库["入库"]
  分析["分析"] 可视["可视"] 报告["报告"]
  采集 --> 分析
  清洗 --> 可视
  入库 --> 报告`,
  },
  {
    label: "需求图",
    source: `requirementDiagram
  requirement draw {
    id: 1
    text: canvas can hold every kind of block
    risk: low
    verifymethod: test
  }
  element canvas {
    type: ui
  }
  canvas - satisfies -> draw`,
  },
  {
    label: "C4 架构图",
    source: `C4Context
  title 系统上下文
  Person(user, "用户", "在画布上整理素材的人")
  System(app, "无限画布", "桌面端画布应用")
  System_Ext(store, "本地存储", "items.json")
  Rel(user, app, "使用")
  Rel(app, store, "读写")`,
  },
  {
    label: "用户旅程",
    source: `journey
  title 使用流程
  section 进入
    打开应用: 5: 用户
    找到画布: 4: 用户
  section 使用
    拖入素材: 3: 用户
    整理排版: 4: 用户`,
  },
  {
    label: "XY 图",
    source: `xychart-beta
  title "每月产出"
  x-axis ["1月", "2月", "3月", "4月"]
  y-axis "数量" 0 --> 100
  bar [32, 58, 41, 74]
  line [32, 58, 41, 74]`,
  },
  {
    label: "数据包图",
    source: `packet-beta
  title TCP 报文头
  0-15: "源端口"
  16-31: "目的端口"
  32-63: "序号"
  64-95: "确认号"
  96-99: "数据偏移"`,
  },
  {
    label: "架构图",
    source: `architecture-beta
  group api(cloud)[API 层]
  service db(database)[数据库] in api
  service server(server)[服务] in api
  service disk(disk)[磁盘] in api
  db:L -- R:server
  server:L -- R:disk`,
  },
  {
    label: "雷达图",
    source: `radar-beta
  title 方案对比
  axis a["速度"], b["稳定性"], c["易用性"], d["扩展性"]
  curve one["方案 A"]{80, 60, 90, 50}
  max 100`,
  },
  {
    label: "矩形树图",
    source: `treemap-beta
"产品研发"
    "设计": 20
    "开发": 50
    "测试": 20
    "上线": 10`,
  },
];

/* 源码 → 命中的类型；自己改过就是 null（下拉里显示"自定义"） */
export function chartTypeOf(source) {
  const text = String(source || "").trim();
  if (!text) return null;
  return CHART_TYPES.find((t) => t.source.trim() === text) || null;
}
