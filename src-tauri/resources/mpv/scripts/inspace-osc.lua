-- inspace-osc.lua —— 给 mpv 窗口补一套和旧 WebView2 播放窗口一样的界面。
--
-- 为什么要自己画：旧播放器是 Tauri 窗口 + Chromium 原生 <video controls>，无边框标题栏
-- 自己画。mpv 窗口默认带系统边框和它自己那套 OSC，两层都和旧窗口不一样。这里用
-- --border=no --title-bar=no 去掉系统边框，再用 ASS 在 OSD 层画：顶部 36px 标题栏
-- （标题 + 置顶 / 最小化 / 关闭），底部 56px 控制条（播放、时间、进度、音量、全屏）。
--
-- 关键机制：
--   * --video-margin-ratio-top/bottom 把画面区域让出来，视频在中间按原比例居中，
--     不会被两条栏压住（旧窗口也是给控制条单独留高度）。
--   * OSD 的 PlayRes 就是窗口像素（set_osd_ass 显式给定），所以这里的坐标可以直接当
--     CSS px 用；全屏时 OSD 变成物理像素，按 display-hidpi-scale 放大一遍才和窗口
--     模式下的观感一致。
--   * 鼠标：监听 mouse-pos 拿悬停，MBTN_LEFT 做命中测试。mpv 没有按钮抬起事件
--     （MBTN_LEFT_UP 是无效键名），拖拽用「鼠标停止移动 260ms 即视为松手」收尾。

local mp = require 'mp'
local assdraw = require 'mp.assdraw'

local TITLE_H = 36 -- 标题栏高（和 video-window.css 的 36px 一致）
local BAR_H = 56 -- 控制条高（旧窗口给原生控件留的高度）
local PAD = 16
local BTN = 26 -- 标题栏按钮 26x26
local IDLE_HIDE = 2.5 -- 播放中鼠标静止多久后收起两条栏

-- 颜色（02 影院沉浸：深蓝灰底 / 白字 / 青紫强调色）
-- 注意：ASS 的 \c 是 &HBBGGRR，所以这里存的是 CSS 颜色的字节倒序。
local C_BG = "2C221E"     -- #1e222c 控制条底
local C_FG = "F5F2EE"     -- #eef0f5 主文字
local C_MUTED = "B2A39A"  -- #9aa3b2 次要文字
local C_ACCENT = "FF8B7C" -- #7c8bff 强调紫
local C_TEAL = "C4D600"   -- #00d6c4 青（进度渐变起点）
local C_CLOSE = "4A56E2"  -- #e2564a

-- 就近取整。必须定义在 mix_ass / roundrect 之前：Lua 的 local 只在其声明之后
-- 的词法作用域可见，写晚了前面那两个函数会把它当成 nil 全局，一调用就崩。
local function round(n)
  return math.floor(n + 0.5)
end

-- 正圆填充。ASS \p1 里用四段三次贝塞尔，控制点距离取 r*0.5523（贝塞尔画圆
-- 的最优近似），这样出来是正圆；之前用两段、控制点距离=r，画成了尖盾形。
local function disc(a, cx, cy, r, color, alpha)
  cx, cy, r = round(cx), round(cy), round(r)
  local k = round(r * 0.5523)
  a:new_event()
  a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}",
    color, alpha or "00"))
  a:append(string.format(" m %d %d", cx, cy - r))
  a:append(string.format(" b %d %d %d %d %d %d", cx + k, cy - r, cx + r, cy - k, cx + r, cy))
  a:append(string.format(" b %d %d %d %d %d %d", cx + r, cy + k, cx + k, cy + r, cx, cy + r))
  a:append(string.format(" b %d %d %d %d %d %d", cx - k, cy + r, cx - r, cy + k, cx - r, cy))
  a:append(string.format(" b %d %d %d %d %d %d", cx - r, cy - k, cx - k, cy - r, cx, cy - r))
  a:append("{\\p0}")
end

-- 圆角矩形填充（ASS \p1 用两段三次贝塞尔拼圆角）
-- 注意：Lua 5.3+ 的 string.format("%d", 小数) 会抛错「number has no integer
-- representation」，而 ASS 坐标本来也只认整数。所有坐标一律先 math.floor；
-- 这里不能用下面的 round()（它定义在本函数之后），故自带一个就近取整。
local function roundrect(a, x, y, w, h, r, color, alpha)
  local function q(v) return math.floor(v + 0.5) end
  a:new_event()
  a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}",
    color, alpha or "00"))
  r = q(math.min(r, w / 2, h / 2))
  x, y, w, h = q(x), q(y), q(w), q(h)
  a:append(string.format(" m %d %d l %d %d", x + r, y, x + w - r, y))
  a:append(string.format(" b %d %d %d %d %d %d", x + w, y, x + w, y, x + w, y + r))
  a:append(string.format(" l %d %d", x + w, y + h - r))
  a:append(string.format(" b %d %d %d %d %d %d", x + w, y + h, x + w, y + h, x + w - r, y + h))
  a:append(string.format(" l %d %d", x + r, y + h))
  a:append(string.format(" b %d %d %d %d %d %d", x, y + h, x, y + h, x, y + h - r))
  a:append(string.format(" l %d %d", x, y + r))
  a:append(string.format(" b %d %d %d %d %d %d", x, y, x, y, x + r, y))
  a:append("{\\p0}")
end

-- 两个 ASS 颜色（&HBBGGRR）按 t 插值，用来画进度条的青→紫渐变
local function mix_ass(c1, c2, t)
  local b1 = tonumber(c1:sub(1, 2), 16) or 0
  local g1 = tonumber(c1:sub(3, 4), 16) or 0
  local r1 = tonumber(c1:sub(5, 6), 16) or 0
  local b2 = tonumber(c2:sub(1, 2), 16) or 0
  local g2 = tonumber(c2:sub(3, 4), 16) or 0
  local r2 = tonumber(c2:sub(5, 6), 16) or 0
  return string.format("%02X%02X%02X",
    round(b1 + (b2 - b1) * t), round(g1 + (g2 - g1) * t), round(r1 + (r2 - r1) * t))
end

local S = {
  w = 0,
  h = 0,
  u = 1, -- UI 缩放：全屏时 = hidpi，窗口模式 = 1
  L = nil,
  hover = false,
  mx = 0,
  my = 0,
  hot = nil, -- 当前悬停的元素 id
  drag = nil, -- "seek" / "vol" / nil
  drag_timer = nil,
  shown = true,
  hide_timer = nil,
  nudge = 0, -- 键盘 ±1s 的累积，避免连按时 seek 打架
  nudge_timer = nil,
  prev_hover_flag = false,
  mt = -1, -- 已下发的 video-margin-ratio-top
  mb = -1, -- 已下发的 video-margin-ratio-bottom
  menu = nil, -- 右键菜单：{ x, y, hot = 悬停的行 id }
  toast = nil, -- 一句提示：{ text, timer }
}

local function log(...)
  if mp.get_opt("inspace_osc_debug") == "yes" then
    print("[inspace-osc] " .. table.concat({ ... }, " "))
  end
end

local function fmt_time(sec)
  if not sec or sec ~= sec or sec < 0 then
    sec = 0
  end
  return mp.format_time(sec)
end

-- 当前窗口像素尺寸和 UI 缩放
local function dims()
  local w, h = 0, 0
  if mp.get_osd_size then
    w, h = mp.get_osd_size()
  end
  if (not w or w == 0) then
    local d = mp.get_property_native("osd-dimensions")
    if d then
      w, h = d.w, d.h
    end
  end
  local fullscreen = mp.get_property_bool("fullscreen")
  local hidpi = mp.get_property_number("display-hidpi-scale") or 1
  local u = 1
  if fullscreen and hidpi > 1 then
    u = hidpi -- 全屏时 OSD 是物理像素，放大回去才和窗口模式观感一致
  end
  return w or 0, h or 0, u
end

-- 所有元素的位置，一次算完，画图和命中测试共用
local function layout()
  local w, h, u = dims()
  if w <= 0 or h <= 0 then
    S.L = nil
    return nil
  end
  local fullscreen = mp.get_property_bool("fullscreen")
  local th = fullscreen and 0 or round(TITLE_H * u)
  local bh = round(BAR_H * u)
  local L = { w = w, h = h, u = u, title_h = th, bar_h = bh }

  -- 标题栏
  local bx = w - round(8 * u) - round(BTN * u)
  L.pin = { x = bx, w = round(BTN * u) }
  L.min = { x = bx - round(BTN * u) - round(2 * u), w = round(BTN * u) }
  L.close = { x = bx, w = round(BTN * u) }
  local close_x = bx
  L.close.x = close_x
  L.min.x = bx - round((BTN + 2) * u)
  L.pin.x = bx - round((BTN + 2) * 2 * u)
  L.title_text = { x = round(12 * u), y = round(th / 2), w = L.pin.x - round(16 * u) }

  -- 控制条：通栏贴底，宽度与播放器窗口一致（左右不留边）
  local bar_inset = 0
  local bar_w = w
  local top = h - bh
  local cy = top + round(bh / 2) -- 垂直中线
  L.bar_top = top
  L.bar_x = 0
  L.bar_w = bar_w
  L.cy = cy

  local x = bar_inset + round(16 * u)
  local side = round(34 * u) -- 播放/全屏这类图标的点击区
  L.play = { x = x, w = side, h = side }

  local time_w = round(112 * u)
  L.time = { x = x + side + round(6 * u), w = time_w }
  local track_x0 = L.time.x + time_w + round(10 * u)

  -- 右侧：音量 + 全屏
  local fs = { x = bar_inset + bar_w - round(16 * u) - side, w = side, h = side }
  L.fs = fs
  local vol_x = fs.x - round(10 * u) - round(28 * u)
  L.vol = { x = vol_x, w = round(28 * u), h = side }

  -- 进度条：占中间剩下的宽度（track_x0 已在上面按新布局算好）
  local track_x1 = vol_x - round(12 * u)
  if track_x1 < track_x0 + round(40 * u) then
    track_x1 = track_x0 + round(40 * u)
  end
  L.seek = {
    x = track_x0,
    w = track_x1 - track_x0,
    y = cy,
    h = round(3 * u),
  }

  -- 音量滑杆：悬停音量图标时从控制条上方浮出来。旧 WebView2 窗口只有静音按钮，
  -- 但 mpv 这边既然自己画条，顺手把「能调音量」补上（用户提的就是这条）。
  local pw = round(30 * u)
  local ph = round(108 * u)
  local px = L.vol.x + math.floor((L.vol.w - pw) / 2)
  local pbot = top - round(6 * u)
  local ptop = pbot - ph
  local low = th + round(6 * u) -- 别顶到标题栏里
  if ptop < low then
    ptop = low
  end
  L.volpanel = { x = px, y = ptop, w = pw, h = pbot - ptop }
  -- 轨道两端各留 18（底下那点留白要放音量数值），滑钮中心在这段里走
  L.voltrack = { y0 = ptop + round(18 * u), y1 = pbot - round(18 * u) }

  -- 让 mpv 自己把画面让进「标题栏之下、控制条之上」，不然视频会顶到栏底下。
  -- 全屏时条是浮层，画面铺满整屏，所以底边不留。
  local vt = th / h
  local vb = fullscreen and 0 or (bh + bar_inset) / h
  if math.abs(vt - S.mt) > 1e-4 then
    S.mt = vt
    mp.set_property_number("video-margin-ratio-top", vt)
  end
  if math.abs(vb - S.mb) > 1e-4 then
    S.mb = vb
    mp.set_property_number("video-margin-ratio-bottom", vb)
  end
  return L
end

local function in_rect(x, y, r, pad)
  pad = pad or 0
  return x >= r.x - pad and x <= r.x + (r.w or 0) + pad
    and (r.y == nil or (y >= r.y - pad and y <= r.y + (r.h or 0) + pad))
end

-- 音量滑杆什么时候露出来：鼠标在音量图标上、在滑杆自己身上，或者正拖着滑钮
local function vol_open()
  return S.hot == "vol" or S.hot == "volslide" or S.drag == "vol"
end

-- 滑杆上某个 y 对应多少音量（0..100）。上高下低，和所有播放器一样。
local function vol_at(y)
  local L = S.L
  if not L then
    return nil
  end
  local t = L.voltrack
  local span = math.max(1, t.y1 - t.y0)
  local frac = (t.y1 - y) / span
  frac = math.min(1, math.max(0, frac))
  return round(frac * 100)
end

-- 命中测试：返回元素 id 或者 "title"（可拖动）/ "bar"（不可交互但属于栏）/ nil
local function hit(x, y)
  local L = S.L
  if not L then
    return nil
  end
  local u = L.u
  local pad = round(6 * u)

  if L.title_h > 0 and y < L.title_h then
    if in_rect(x, y, { x = L.close.x, w = L.close.w, y = 0, h = L.title_h }) then
      return "close"
    end
    if in_rect(x, y, { x = L.min.x, w = L.min.w, y = 0, h = L.title_h }) then
      return "min"
    end
    if in_rect(x, y, { x = L.pin.x, w = L.pin.w, y = 0, h = L.title_h }) then
      return "pin"
    end
    return "title"
  end

  if y >= L.bar_top then
    if in_rect(x, y, { x = L.play.x, w = L.play.w, y = L.bar_top, h = L.bar_h }) then
      return "play"
    end
    if in_rect(x, y, { x = L.fs.x, w = L.fs.w, y = L.bar_top, h = L.bar_h }) then
      return "fs"
    end
    if in_rect(x, y, { x = L.vol.x, w = L.vol.w, y = L.bar_top, h = L.bar_h }) then
      return "vol"
    end
    if in_rect(x, y, {
      x = L.seek.x - pad,
      w = L.seek.w + pad * 2,
      y = L.cy - round(13 * u),
      h = round(26 * u),
    }) then
      return "seek"
    end
    return "bar"
  end

  -- 音量滑杆（只在它已经露出来的时候认，不然鼠标从上面划过会凭空弹出来）
  if vol_open() and in_rect(x, y, L.volpanel, round(4 * u)) then
    return "volslide"
  end
  return nil
end

--------------------------------------------------------------------------- 画

local function text(a, x, y, size, color, alpha, body, bold)
  a:new_event()
  a:append(string.format(
    "{\\an7\\pos(%d,%d)\\fs%d\\bord0\\shad0\\c&H%s&\\alpha&H%s&%s}",
    round(x), round(y), round(size), color, alpha or "00",
    bold and "\\b1" or "\\b0"))
  a:append(body)
end

-- 实心方块底色（\p1 填充，坐标是画布绝对坐标）
local function box(a, x, y, w, h, color, alpha)
  a:new_event()
  a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}",
    color, alpha or "00"))
  a:append(string.format(" m %d %d l %d %d l %d %d l %d %d", round(x), round(y),
    round(x + w), round(y), round(x + w), round(y + h), round(x), round(y + h)))
  a:append("{\\p0}")
end

-- 圆点：\p1 里用四段二次贝塞尔拼一个圆（进度条圆点、音量滑钮共用）
local function dot(a, cx, cy, r, color, alpha)
  a:new_event()
  a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}",
    color, alpha or "00"))
  -- 控制点取 0.5523r（三次贝塞尔逼近圆的标准系数），起笔在正上方
  local k = r * 0.5523
  local ctl = {
    { cx + k, cy - r, cx + r, cy - k, cx + r, cy },
    { cx + r, cy + k, cx + k, cy + r, cx, cy + r },
    { cx - k, cy + r, cx - r, cy + k, cx - r, cy },
    { cx - r, cy - k, cx - k, cy - r, cx, cy - r },
  }
  a:append(string.format(" m %d %d", cx, cy - r))
  for _, c in ipairs(ctl) do
    a:append(string.format(" b %d %d %d %d %d %d", c[1], c[2], c[3], c[4], c[5], c[6]))
  end
  a:append("{\\p0}")
end
-- ASS 的 \p1 填充只认闭合路径，描边（\bord）在这套小图标上会糊成一团，
-- 所以这里一律用闭合多边形：线用 band() 画成有宽度的四边形。
-- 图标：都在 (x, y) 左上角、size 大小的方框里按比例画。
-- ASS 的 \p1 填充只认闭合路径，描边（\bord）在这套小图标上会糊成一团，
-- 所以这里一律用闭合多边形：线用 band() 画成有宽度的四边形。
local function icon(a, kind, x, y, size, color, alpha)
  local u = size
  local function P(px, py)
    return string.format("%.1f %.1f", x + px * u, y + py * u)
  end
  local function poly(pts)
    local s = {}
    for i, p in ipairs(pts) do
      s[#s + 1] = (i == 1 and "m " or "l ") .. P(p[1], p[2])
    end
    a:append(" " .. table.concat(s, " "))
  end
  local function band(x1, y1, x2, y2, w)
    local dx, dy = x2 - x1, y2 - y1
    local len = math.sqrt(dx * dx + dy * dy)
    if len < 1e-6 then
      return
    end
    local nx, ny = -dy / len * w / 2, dx / len * w / 2
    poly({ { x1 + nx, y1 + ny }, { x2 + nx, y2 + ny },
      { x2 - nx, y2 - ny }, { x1 - nx, y1 - ny } })
  end
  local function bracket(cx, cy, dx, dy) -- 一个直角括号（两条带有厚度的边）
    band(cx, cy, cx + dx, cy, 0.11)
    band(cx, cy, cx, cy + dy, 0.11)
  end

  a:new_event()
  a:append(string.format(
    "{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}", color, alpha or "00"))

  if kind == "play" then
    poly({ { 0.3, 0.18 }, { 0.82, 0.5 }, { 0.3, 0.82 } })
  elseif kind == "pause" then
    poly({ { 0.3, 0.18 }, { 0.44, 0.18 }, { 0.44, 0.82 }, { 0.3, 0.82 } })
    poly({ { 0.56, 0.18 }, { 0.7, 0.18 }, { 0.7, 0.82 }, { 0.56, 0.82 } })
  elseif kind == "fs" then
    bracket(0.16, 0.34, 0.18, -0.18)
    bracket(0.84, 0.34, -0.18, -0.18)
    bracket(0.84, 0.66, -0.18, 0.18)
    bracket(0.16, 0.66, 0.18, 0.18)
  elseif kind == "fs-exit" then
    bracket(0.34, 0.34, 0.16, 0.16)
    bracket(0.66, 0.34, -0.16, 0.16)
    bracket(0.66, 0.66, -0.16, -0.16)
    bracket(0.34, 0.66, 0.16, -0.16)
  elseif kind == "vol" or kind == "mute" then
    poly({ { 0.12, 0.38 }, { 0.3, 0.38 }, { 0.5, 0.18 }, { 0.5, 0.82 },
      { 0.3, 0.62 }, { 0.12, 0.62 } })
    if kind == "mute" then
      band(0.6, 0.36, 0.86, 0.64, 0.11)
      band(0.86, 0.36, 0.6, 0.64, 0.11)
    else
      band(0.62, 0.3, 0.78, 0.5, 0.1)
      band(0.78, 0.5, 0.62, 0.7, 0.1)
      band(0.8, 0.2, 0.95, 0.5, 0.09)
      band(0.95, 0.5, 0.8, 0.8, 0.09)
    end
  elseif kind == "pin" then
    poly({ { 0.32, 0.14 }, { 0.68, 0.14 }, { 0.6, 0.36 }, { 0.4, 0.36 } })
    band(0.5, 0.36, 0.5, 0.8, 0.1)
    band(0.34, 0.62, 0.66, 0.62, 0.09)
  elseif kind == "min" then
    band(0.22, 0.52, 0.78, 0.52, 0.11)
  elseif kind == "close" then
    band(0.28, 0.28, 0.72, 0.72, 0.11)
    band(0.72, 0.28, 0.28, 0.72, 0.11)
  end
  a:append("{\\p0}")
end

-- 按 UTF-8 首字节切字：mpv 的 lua 是 LuaJIT，没有 utf8 库，只能自己解。
-- 返回 { {字符, 显示宽度} }，3/4 字节的（中日韩、emoji）算宽字 = 2。
local function utf8_chars(s)
  local out, i, n = {}, 1, #s
  while i <= n do
    local b = s:byte(i)
    local len = 1
    if b >= 0xF0 then
      len = 4
    elseif b >= 0xE0 then
      len = 3
    elseif b >= 0xC0 then
      len = 2
    end
    if i + len - 1 > n then
      len = 1
    end
    out[#out + 1] = { s:sub(i, i + len - 1), len >= 3 and 2 or 1 }
    i = i + len
  end
  return out
end

local function ellipsis(body, max_chars)
  -- ASS 没有文本框裁切，只能按字数粗裁；中英混排按「中日韩算 2」估宽
  local limit = max_chars * 2
  local chars = utf8_chars(body)
  local wide = 0
  for _, c in ipairs(chars) do
    wide = wide + c[2]
  end
  if wide <= limit then
    return body
  end
  local out, acc = {}, 0
  for _, c in ipairs(chars) do
    acc = acc + c[2]
    if acc > limit - 2 then
      out[#out + 1] = "…"
      break
    end
    out[#out + 1] = c[1]
  end
  return table.concat(out)
end

--------------------------------------------------------------------------- 音量滑杆

local function draw_volume(a, L, u)
  local p = L.volpanel
  local t = L.voltrack
  local vol = math.min(100, math.max(0, mp.get_property_number("volume") or 100))
  local muted = mp.get_property_bool("mute")

  -- 面板：深色半透明，和标题栏一个色系
  box(a, p.x, p.y, p.w, p.h, "0D0B0A", "33")
  box(a, p.x, p.y, p.w, round(1 * u), C_FG, "33")

  local cx = p.x + math.floor(p.w / 2)
  local tw = round(3 * u)
  -- 轨道整条压暗，已选中的那段点亮：和进度条一个视觉语言
  box(a, cx - math.floor(tw / 2), t.y0, tw, math.max(1, t.y1 - t.y0), C_FG, "B4")
  local y = t.y1 - round((t.y1 - t.y0) * vol / 100)
  if y < t.y1 then
    box(a, cx - math.floor(tw / 2), y, tw, t.y1 - y, C_FG, muted and "80" or "00")
  end
  dot(a, cx, y, round(5 * u), muted and C_MUTED or C_FG)

  -- 数值写在面板底下那点留白里；静音时写「静音」
  local label = muted and "静音" or tostring(round(vol))
  local chars = utf8_chars(label)
  local wide = 0
  for _, c in ipairs(chars) do
    wide = wide + c[2]
  end
  local size = round(10 * u)
  local lw = wide * size * 0.5
  text(a, cx - lw / 2, p.y + p.h - round(13 * u), size, muted and C_MUTED or C_FG, "00", label)
end

--------------------------------------------------------------------------- 右键菜单

-- 右键菜单：播放/暂停、循环播放、将当前帧设为封面
local MENU_W = 176
local MENU_ROW = 34
local MENU_IDS = { "toggle", "loop", "cover" }

local function menu_label(id)
  if id == "toggle" then
    return mp.get_property_bool("pause") and "播放" or "暂停"
  elseif id == "loop" then
    -- 循环开着时给个勾，和旧窗口菜单的选中态一个意思
    local on = mp.get_property("loop-file") == "yes" or mp.get_property("loop-file") == "inf"
    return on and "✓ 循环播放" or "循环播放"
  end
  return "将当前帧设为封面"
end

-- 菜单每一行占的位置（画图和命中测试共用）
local function menu_rows(L)
  local u = L.u
  local out = {}
  local y = S.menu.y + round(6 * u)
  for _, id in ipairs(MENU_IDS) do
    local h = round(MENU_ROW * u)
    out[#out + 1] = { id = id, x = S.menu.x, y = y, w = round(MENU_W * u), h = h }
    y = y + h
  end
  return out
end

local function menu_row_at(mx, my)
  local L = S.L
  if not S.menu or not L then
    return nil
  end
  for _, r in ipairs(menu_rows(L)) do
    if mx >= r.x and mx <= r.x + r.w and my >= r.y and my <= r.y + r.h then
      return r
    end
  end
  return nil
end

local function draw_menu(a, L)
  local u = L.u
  local rows = menu_rows(L)
  local last = rows[#rows]
  local pad = round(6 * u)
  -- 旧播放窗口的菜单是实底 #14171c（不是半透明浮层），这里照抄
  box(a, S.menu.x, S.menu.y, last.w, last.y + last.h + pad - S.menu.y, "1C1714", "00")
  for _, r in ipairs(rows) do
    if S.menu.hot == r.id then
      box(a, r.x + round(4 * u), r.y, r.w - round(8 * u), r.h, "2A241F", "00")
    end
    text(a, r.x + round(12 * u), r.y + (r.h - round(15 * u)) / 2, round(15 * u),
      S.menu.hot == r.id and C_FG or "C8C0B9", "00", menu_label(r.id))
  end
end

local function draw()
  local L = layout()
  S.L = L
  if not L then
    return
  end
  local u = L.u
  local a = assdraw.ass_new()
  local shown = S.shown
  local playing = mp.get_property_bool("pause") == false
  local fullscreen = mp.get_property_bool("fullscreen")

  -- 标题栏
  if L.title_h > 0 then
    if shown then
      -- 02 玻璃标题栏：半透明深色 + 底边一条淡出高光
      a:new_event()
      a:append(string.format(
        "{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H3C&\\p1}", C_BG))
      a:append(" m 0 0 l " .. L.w .. " 0 l " .. L.w .. " " .. (L.title_h - 1)
        .. " l 0 " .. (L.title_h - 1))
      a:append("{\\p0}")

      -- 标题前一颗强调色发光点
      disc(a, L.title_text.x + round(4 * u), round(L.title_h / 2), round(3.5 * u), C_ACCENT)

      -- 标题优先用视频名字：主窗口把用户设的名字通过 --force-media-title 传进来，
      -- media-title 就是它；文件名只作兜底（媒体自带的 title 标签常是编码信息，不单取它）
      local title = mp.get_property("media-title") or ""
      if title == "" then
        title = mp.get_property("filename/no-ext") or ""
      end
      title = ellipsis(title, math.max(8, math.floor((L.title_text.w - round(16 * u)) / (12 * u))))
      text(a, L.title_text.x + round(16 * u), round(L.title_h / 2 - 7 * u), 12 * u, C_FG, "00", title)

      -- 置顶：钉住时按强调色实心块（和旧窗口 .video-window-btn.is-on 一致）
      local ontop = mp.get_property_bool("ontop")
      -- 三颗按钮的位置：旧 CSS 是 26x26 的按钮在 36 高的栏里 flex 居中、
      -- 15x15 的 svg 再用 place-items:center 居中。少算这一层，图标就会偏上。
      local btn_y = math.floor((L.title_h - BTN * u) / 2)
      local icon_btn = round(15 * u)
      local ix = round((BTN * u - icon_btn) / 2)
      local iy = btn_y + round((BTN * u - icon_btn) / 2)
      if S.hot == "pin" then
        -- 悬停底色是「一层很淡的白」，不是实心白
        box(a, L.pin.x, btn_y, BTN * u, BTN * u, C_FG, "E6")
      end
      if ontop then
        box(a, L.pin.x, btn_y, BTN * u, BTN * u, C_ACCENT)
      end
      if S.hot == "min" then
        box(a, L.min.x, btn_y, BTN * u, BTN * u, C_FG, "E6")
      end
      icon(a, "pin", L.pin.x + ix, iy, icon_btn,
        ontop and C_FG or (S.hot == "pin" and C_FG or C_MUTED))
      icon(a, "min", L.min.x + ix, iy, icon_btn,
        S.hot == "min" and C_FG or C_MUTED)
      local close_bg = S.hot == "close"
      if close_bg then
        box(a, L.close.x, btn_y, BTN * u, BTN * u, C_CLOSE)
      end
      icon(a, "close", L.close.x + ix, iy, icon_btn,
        close_bg and C_FG or C_MUTED)
    end
  end

  -- 控制条：通栏贴底的半透明实条（宽度与播放器一致，无左右留边、无高光线）
  if shown then
    local bar_alpha = fullscreen and "3C" or "30"
    a:new_event()
    a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H%s&\\p1}", C_BG, bar_alpha))
    a:append(" m 0 " .. L.bar_top .. " l " .. L.w .. " " .. L.bar_top
      .. " l " .. L.w .. " " .. (L.bar_top + L.bar_h) .. " l 0 " .. (L.bar_top + L.bar_h))
    a:append("{\\p0}")

    local paused = mp.get_property_bool("pause")
    local icon_size = round(18 * u)
    -- 圆形播放键：正圆强调色底 + 图标
    local pcx = L.play.x + round(L.play.w / 2)
    local pr = round(17 * u)
    disc(a, pcx, L.cy, pr, C_ACCENT)
    icon(a, paused and "play" or "pause", L.play.x + round((L.play.w - icon_size) / 2),
      L.cy - round(icon_size / 2), icon_size, C_FG)

    local pos = mp.get_property_number("time-pos") or 0
    local dur = mp.get_property_number("duration") or 0
    text(a, L.time.x, L.cy - round(6.5 * u), 13 * u, C_FG, "00", fmt_time(pos))
    local cur_w = #fmt_time(pos) * round(6.6 * u)
    text(a, L.time.x + cur_w, L.cy - round(6.5 * u), 13 * u, C_MUTED, "00",
      " / " .. fmt_time(dur))

    -- 进度条：青→紫渐变已播段 + 常显发光圆点
    local frac = (dur > 0) and math.min(1, math.max(0, pos / dur)) or 0
    local track_y = L.cy - round(L.seek.h / 2)
    -- 轨道底（青紫半透明）
    a:new_event()
    a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\alpha&H5A&\\p1}", C_FG))
    a:append(" m " .. L.seek.x .. " " .. track_y .. " l " .. (L.seek.x + L.seek.w) .. " "
      .. track_y .. " l " .. (L.seek.x + L.seek.w) .. " " .. (track_y + L.seek.h)
      .. " l " .. L.seek.x .. " " .. (track_y + L.seek.h))
    a:append("{\\p0}")
    -- 已播段：分 10 段从青插值到紫
    local fill_w = round(L.seek.w * frac)
    if fill_w > 0 then
      local segs = 10
      for i = 0, segs - 1 do
        local x0 = L.seek.x + round(fill_w * i / segs)
        local x1 = L.seek.x + round(fill_w * (i + 1) / segs)
        if x1 > x0 then
          local col = mix_ass(C_TEAL, C_ACCENT, i / (segs - 1))
          a:new_event()
          a:append(string.format("{\\an7\\pos(0,0)\\bord0\\shad0\\c&H%s&\\p1}", col))
          a:append(" m " .. x0 .. " " .. track_y .. " l " .. x1 .. " "
            .. track_y .. " l " .. x1 .. " " .. (track_y + L.seek.h)
            .. " l " .. x0 .. " " .. (track_y + L.seek.h))
          a:append("{\\p0}")
        end
      end
    end
    -- 圆点常显：拖动时跟着指针，平时停在已播末端
    local cx = L.seek.x + (S.drag == "seek" and math.min(L.seek.w, math.max(0, S.mx - L.seek.x)) or fill_w)
    local r = round(6 * u) * ((S.hot == "seek" or S.drag == "seek") and 1.25 or 1)
    -- 外圈光晕
    disc(a, cx, L.cy, r * 1.6, C_ACCENT, "50")
    -- 白色实心圆点
    disc(a, cx, L.cy, r, C_FG)

    -- 音量
    local muted = mp.get_property_bool("mute")
    local vol_hot = S.hot == "vol" or S.hot == "volslide" or S.drag == "vol"
    if vol_open() then
      draw_volume(a, L, u)
    end
    icon(a, muted and "mute" or "vol", L.vol.x + round(5 * u),
      L.cy - round(9 * u), round(18 * u), vol_hot and C_FG or C_MUTED)

    icon(a, "fs", L.fs.x + round((L.fs.w - icon_size) / 2), L.cy - round(icon_size / 2),
      icon_size, (S.hot == "fs") and C_FG or C_MUTED)
  end

  if S.menu then
    draw_menu(a, L)
  end

  -- 一句提示（比如"封面已更新"），和旧播放窗口底部那条 toast 一个意思
  if S.toast and S.toast.text ~= "" then
    local size = round(15 * u)
    local chars = utf8_chars(S.toast.text)
    local wide = 0
    for _, c in ipairs(chars) do
      wide = wide + c[2]
    end
    local tw = wide * size * 0.5 + round(28 * u)
    local th = round(36 * u)
    local tx = round((L.w - tw) / 2)
    local ty = L.bar_top - th - round(16 * u)
    box(a, tx, ty, tw, th, "0D0B0A", "0A")
    text(a, tx + round(14 * u), ty + (th - size) / 2, size, C_FG, "00", S.toast.text)
  end

  local ass = a.text
  mp.set_osd_ass(L.w, L.h, ass)
end

local function schedule_draw()
  if S.draw_pending then
    return
  end
  S.draw_pending = true
  mp.add_timeout(0, function()
    S.draw_pending = false
    draw()
  end)
end

--------------------------------------------------------------------------- 显隐

local function poke()
  if not S.shown then
    S.shown = true
    schedule_draw()
  end
  if S.hide_timer then
    S.hide_timer:kill()
    S.hide_timer = nil
  end
  if S.drag then
    return
  end
  if S.menu then
    return -- 菜单开着时条不收起
  end
  -- 窗口模式下条和旧播放器一样常驻（那是窗口自带的界面，不是浮层）；
  -- 只有全屏时才像普通播放器那样自动隐藏。
  if not mp.get_property_bool("fullscreen") then
    return
  end
  if mp.get_property_bool("pause") then
    return -- 暂停时一直显示
  end
  S.hide_timer = mp.add_timeout(IDLE_HIDE, function()
    S.hide_timer = nil
    if S.drag or S.hover then
      return
    end
    S.shown = false
    S.hot = nil
    draw()
  end)
end

--------------------------------------------------------------------------- 交互

-- 播放/暂停切换。mpv 开了 --keep-open，播完会停在最后一帧且 eof-reached=yes；
-- 这时单纯 cycle pause 只是取消暂停，画面还压在末尾，看着像"播放键没反应"。
-- 所以播完后再按播放先 seek 回 0 再播，和常规播放器一致。
local function toggle_play()
  if mp.get_property_bool("eof-reached") then
    mp.commandv("seek", 0, "absolute+exact")
    mp.set_property_bool("pause", false)
    return
  end
  mp.commandv("cycle", "pause")
end

local function seek_to(x)
  local L = S.L
  if not L then
    return
  end
  local frac = (x - L.seek.x) / math.max(1, L.seek.w)
  frac = math.min(1, math.max(0, frac))
  local dur = mp.get_property_number("duration") or 0
  if dur <= 0 then
    return
  end
  S.preview = frac * dur
  mp.commandv("seek", string.format("%.3f", S.preview), "absolute+keyframes")
  schedule_draw()
end

-- 点击/滚轮到来时 mouse-pos 未必已经更新过（滚轮尤其明显），这里现取一次，
-- 不然会拿上一帧的坐标去做命中测试。
local function mouse_now()
  local p = mp.get_property_native("mouse-pos")
  if p then
    S.mx, S.my = p.x, p.y
    if p.hover ~= nil then
      S.hover = p.hover and true or false
    end
  end
  return S.mx, S.my
end

-- 底部一句提示（旧播放窗口右侧那些 toast 的同款）；几秒后自己消失
local function toast(body, secs)
  if S.toast and S.toast.timer then
    S.toast.timer:kill()
  end
  S.toast = {
    text = body,
    timer = mp.add_timeout(secs or 2.4, function()
      S.toast = nil
      schedule_draw()
    end),
  }
  schedule_draw()
end

local function close_menu()
  if not S.menu then
    return
  end
  -- 临时：记下是谁关的菜单（定位「右键菜单自己消失」用）
  S.closelog = ((S.closelog or "")
    .. "\n  close " .. tostring(os.time())
    .. " " .. tostring(debug.traceback("", 2)):gsub("\n%s*", " <- ")):sub(-500)
  S.menu = nil
  schedule_draw()
end

local function open_menu(mx, my)
  local L = S.L
  if not L then
    return
  end
  local u = L.u
  local w = round(MENU_W * u)
  local h = round((MENU_ROW * #MENU_IDS + 12) * u)
  local x = math.min(math.max(round(4 * u), mx), L.w - w - round(4 * u))
  local y = math.min(math.max(round(4 * u), my), L.h - h - round(4 * u))
  S.menu = { x = x, y = y, hot = nil }
  S.shown = true
  local row = menu_row_at(mx, my)
  S.menu.hot = row and row.id or nil
  schedule_draw()
end

local function menu_action(id)
  if id == "toggle" then
    toggle_play()
  elseif id == "loop" then
    -- mpv 的 loop-file：开时播完自动从头再播，配合 --keep-open 也不用手动拖进度条
    local on = mp.get_property("loop-file") == "yes" or mp.get_property("loop-file") == "inf"
    mp.set_property("loop-file", on and "no" or "yes")
    toast(on and "已关闭循环播放" or "已开启循环播放")
  elseif id == "cover" then
    -- 抽帧要主窗口的块和画布才做得了。这条 mpv 的 IPC 客户端不能改名，
    -- script-message-to 喊不到 Rust 那边去，所以改用它认得的约定：写一行到 trigger 文件。
    --
    -- 图先由 mpv 自己截一张：它已经做过 HDR 色调映射，这一帧就是用户在窗口里
    -- 看到的那个亮度；交给 ffmpeg 事后按时间点抽，DV/PQ 的片子会暗一大截。
    local shot = os.getenv("INSPACE_COVER_SHOT") or ""
    local at = mp.get_property_number("time-pos") or 0
    local vw = mp.get_property_number("width") or 0
    local vh = mp.get_property_number("height") or 0
    if shot ~= "" then
      mp.command_native({ "screenshot-to-file", shot, "video" })
    end
    local trigger = os.getenv("INSPACE_COVER_TRIGGER") or ""
    if trigger and trigger ~= "" then
      local file = io.open(trigger, "w")
      if file then
        -- `<秒> <片宽> <片高> <那张图的路径>`：主窗口按片子的宽高比裁掉黑边
        file:write(string.format("%.3f %d %d %s\n", at, round(vw), round(vh), shot))
        file:close()
      end
    end
  end
end

-- 给 Rust / 调试用：和右键菜单里"将当前帧设为封面"是同一条路
mp.register_script_message("inspace-request-cover", function()
  menu_action("cover")
end)

-- 调试：把悬浮状态钉在某个控件上（真机没有鼠标也能看悬停效果），传空串复位
mp.register_script_message("inspace-debug-hover", function(id)
  id = tostring(id or "")
  S.hot = (id ~= "") and id or nil
  schedule_draw()
  mp.commandv("script-message", "inspace-debug")
end)

local function end_drag(exact)
  local was = S.drag
  S.drag = nil
  if S.drag_timer then
    S.drag_timer:kill()
    S.drag_timer = nil
  end
  if was == "seek" and exact and S.preview then
    mp.commandv("seek", string.format("%.3f", S.preview), "absolute+exact")
    S.preview = nil
  end
  poke()
  schedule_draw()
end

local function restart_drag_timer()
  if S.drag_timer then
    S.drag_timer:kill()
  end
  -- 兜底：万一把鼠标拖到窗口外松手、抬起事件没送到，1.5s 不动也算松手
  S.drag_timer = mp.add_timeout(1.5, function()
    S.drag_timer = nil
    end_drag(true)
  end)
end

-- 鼠标事件留个小尾巴（只留最近一小段），排查「点了没反应/反应两次」时用
local function mlog(entry)
  S.mouse_log = ((S.mouse_log or "") .. entry):sub(-240)
end

-- 松开鼠标：拖拽到此为止，之后鼠标再怎么动都不该带动进度条/音量条。
-- mpv 其实派发按钮抬起（MP_KEY_STATE_UP），只是 add_forced_key_binding 拿不到，
-- 得用 set_key_bindings 的 {key, press, down, up} 四元组。
local function mbtn_up()
  mlog("|up")
  if S.drag then
    end_drag(true)
  end
end

-- 自绘标题栏要能拖窗口。mpv 的 window-dragging 只认它自己的内建绑定（我们走
-- set_key_bindings，拿不到 allow-vo-dragging），而 begin-vo-dragging 会进 Win32
-- 的模态移动循环，实测按一下就再也收不到鼠标事件了。所以从 Lua 这侧只写一个
-- 触发文件，真正的拖动交给 Rust 那边用 GetCursorPos/SetWindowPos 跟手。
local function touch_drag()
  local path = os.getenv("INSPACE_DRAG_TRIGGER") or ""
  if path == "" then
    return
  end
  local file = io.open(path, "w")
  if file then
    file:write("1\n")
    file:close()
  end
end

-- 同一次点击只算一次：mpv 对鼠标键同时派发 press 和 down 两种状态，
-- 两边都挂着按下处理，静音这类「按一下翻一次」的动作会被翻两次。
local last_down_at, last_down_where = -1, ""
local function mbtn_down()
  local mx, my = mouse_now()
  local now = mp.get_time()
  local where = tostring(mx) .. ":" .. tostring(my)
  if now - last_down_at < 0.04 and where == last_down_where then
    mlog("|dup-skip")
    return
  end
  last_down_at, last_down_where = now, where
  if S.menu then
    local row = menu_row_at(mx, my)
    close_menu()
    if row then
      menu_action(row.id)
    end
    poke()
    return
  end
  local id = hit(mx, my)
  mlog("|down@" .. mx .. "," .. my .. " id=" .. tostring(id))
  if id == "seek" then
    S.drag = "seek"
    seek_to(mx)
    restart_drag_timer()
    return
  elseif id == "vol" then
    mp.commandv("cycle", "mute")
  elseif id == "volslide" then
    -- 按在滑杆上：直接跳到按下的那个高度，然后跟手拖
    S.drag = "vol"
    local v = vol_at(my)
    if v then
      mp.set_property_number("volume", v)
      mp.set_property_bool("mute", false)
    end
    restart_drag_timer()
  elseif id == "play" then
    toggle_play()
  elseif id == "pin" then
    mp.commandv("cycle", "ontop")
  elseif id == "min" then
    mp.set_property_bool("window-minimized", true)
  elseif id == "close" then
    mp.commandv("quit")
  elseif id == "fs" then
    mp.commandv("cycle", "fullscreen")
  elseif id == "title" then
    -- 标题栏：交给 Rust 跟手搬窗口（见 touch_drag 上的注释）
    mlog("|drag-touch")
    touch_drag()
  elseif id == "bar" then
    -- 空白处点击：什么都不做，但要吃掉，不然会落到 mpv 默认的暂停上
  else
    -- 画面空白处：单击播放/暂停。mpv 内建的 MBTN_LEFT=pause 被我们这条
    -- set_key_bindings 覆盖了（单击还会被吃掉），所以要自己补回来。
    toggle_play()
  end
  poke()
  schedule_draw()
end

local function mbtn_right()
  local mx, my = mouse_now()
  mlog("|right@" .. mx .. "," .. my)
  if S.menu then
    close_menu()
    return
  end
  open_menu(mx, my)
  poke()
end

local function mbtn_dbl()
  local mx, my = mouse_now()
  mlog("|dbl@" .. mx .. "," .. my)
  if S.menu then
    return
  end
  local id = hit(mx, my)
  if id == nil then
    mp.commandv("cycle", "fullscreen")
  elseif id == "title" then
    mp.commandv("cycle", "window-maximized")
  end
end

-- 鼠标按键走 set_key_bindings：只有这条 API 能拿到「抬起」，拖拽才能跟着松手结束。
--
-- 四个位置是 {键, 按下, down, up}，末尾的 nil 一定要换成真函数：Lua 的 table
-- 末尾放 nil 会被裁掉，# 变短，mpv 于是把它当成三元素写法——第 3 个（本来是
-- 按下）当成了「抬起」，右键就变成「按下开菜单、松开又关掉」，菜单闪一下就没了。

local function noop() end
mp.set_key_bindings({
  -- {键, 按下时(手), down 事件, up 事件}
  { "mbtn_left", mbtn_down, mbtn_down, mbtn_up },
  { "mbtn_right", mbtn_right, mbtn_right, noop },
  { "mbtn_left_dbl", mbtn_dbl, mbtn_dbl, noop },
  { "mbtn_right_dbl", noop, noop, noop },
}, "inspace_mouse", "force")
mp.enable_key_bindings("inspace_mouse")

mp.add_forced_key_binding("WHEEL_UP", "inspace-wheel-up", function()
  local mx, my = mouse_now()
  local id = hit(mx, my)
  if id == "vol" or id == "volslide" then
    mp.commandv("add", "volume", "5")
    mp.set_property_bool("mute", false)
    poke()
    schedule_draw()
  elseif id == nil then
    mp.commandv("seek", "5", "relative")
    poke()
  end
end)

mp.add_forced_key_binding("WHEEL_DOWN", "inspace-wheel-down", function()
  local mx, my = mouse_now()
  local id = hit(mx, my)
  if id == "vol" or id == "volslide" then
    mp.commandv("add", "volume", "-5")
    poke()
    schedule_draw()
  elseif id == nil then
    mp.commandv("seek", "-5", "relative")
    poke()
  end
end)

-- 右键菜单和双击现在都由上面那组 set_key_bindings 接管

-- Esc：菜单开着先关菜单，全屏时退全屏，否则关掉播放窗口（旧窗口也是这样）
local function esc_or_close()
  if S.menu then
    close_menu()
    return
  end
  if mp.get_property_bool("fullscreen") then
    mp.set_property_bool("fullscreen", false)
  else
    mp.commandv("quit")
  end
end
mp.add_forced_key_binding("ESC", "inspace-esc", esc_or_close)

mp.observe_property("mouse-pos", "native", function(_, pos)
  if not pos then
    return
  end
  S.mx, S.my = pos.x, pos.y
  S.hover = pos.hover and true or false

  if S.drag then
    if S.drag == "seek" then
      seek_to(S.mx)
    elseif S.drag == "vol" then
      local v = vol_at(S.my)
      if v then
        mp.set_property_number("volume", v)
        mp.set_property_bool("mute", false)
      end
      schedule_draw()
    end
    restart_drag_timer()
  end

  -- 菜单开着：只更新高亮行，别让底下的控件跟着亮
  if S.menu then
    local row = S.hover and menu_row_at(S.mx, S.my) or nil
    local id = row and row.id or nil
    if id ~= S.menu.hot then
      S.menu.hot = id
      schedule_draw()
    end
    poke()
    return
  end

  -- hover=false 时坐标是「最后一次在窗口内的位置」，不能拿去命中测试，
  -- 否则鼠标一移出去，上一次的高亮会被重新算出来并留在画面上。
  local hot = nil
  if S.hover then
    hot = hit(S.mx, S.my)
  end
  local changed = (hot ~= S.hot)
  S.hot = hot

  if S.hover then
    poke()
  elseif S.shown then
    poke()
  end
  if changed then
    schedule_draw()
  end
end)

-- 鼠标移出窗口时 mpv 不再更新 mouse-pos，得靠 MOUSE_LEAVE 把悬停态收掉，
-- 否则上一次的高亮会一直留在画面上（暂停时尤其明显，因为那时不做定时重绘）。
mp.add_forced_key_binding("MOUSE_LEAVE", "inspace-mouse-leave", function()
  S.hover = false
  S.hot = nil
  if S.drag then
    end_drag(true)
  end
  schedule_draw()
  poke()
end)

--------------------------------------------------------------------------- 刷新

-- 进度/音量这类属性每秒会变几十次，只能重绘，绝不能 poke()——poke 会不停把
-- 自动隐藏的计时器重置，那样条就永远藏不起来了。
for _, prop in ipairs({ "time-pos", "duration", "volume", "mute", "ontop",
  "media-title", "eof-reached" }) do
  mp.observe_property(prop, "native", function()
    if S.drag == "seek" then
      return -- 拖动中不让播放进度盖掉预览位置
    end
    if S.shown then
      schedule_draw()
    end
  end)
end

mp.observe_property("pause", "native", function()
  -- 暂停：条保持可见；继续播放：重新开始计时隐藏
  if S.shown then
    schedule_draw()
  end
  poke()
end)

mp.observe_property("fullscreen", "native", function()
  S.shown = true
  poke()
  schedule_draw()
end)

mp.observe_property("osd-dimensions", "native", function(_, d)
  -- 拖动改变窗口大小时 osd 尺寸高频变化。这里必须即时重绘：走 schedule_draw
  -- 会拖到下一帧，工具条就像追着窗口跑、不跟手。也不在回调里调用带副作用的
  -- layout()（它会重设 video-margin，与尺寸变化形成反馈、越发卡）——唯一的
  -- layout() 留在 draw() 里。回调参数 d 就是最新 osd 尺寸，用它做轻量判断。
  local w = d and d.w or 0
  local h = d and d.h or 0
  if w == 0 or h == 0 then
    return
  end
  if S.L and S.L.w == w and S.L.h == h then
    return
  end
  S.shown = true
  if S.hide_timer then
    S.hide_timer:kill()
    S.hide_timer = nil
  end
  draw()
end)

mp.register_event("file-loaded", function()
  S.preview = nil
  S.shown = true
  poke()
  schedule_draw()
end)

mp.register_event("shutdown", function()
  mp.set_osd_ass(0, 0, "")
end)

-- 主窗口那边抽帧完了会回一句，转成底部提示
mp.register_script_message("inspace-toast", function(text)
  toast(tostring(text or ""))
end)

-- 调试用：script-message inspace-debug 把状态和布局矩形追加到 %TEMP%\inspace-osc-trace.txt
-- （mpv 的 stdout 被应用丢掉了，所以不走 print）
local function trace(line)
  local dir = os.getenv("TEMP") or "."
  local f = io.open(dir .. "\\inspace-osc-trace.txt", "a")
  if not f then
    return
  end
  f:write(os.date("%H:%M:%S ") .. line .. "\n")
  f:close()
end

mp.register_script_message("inspace-debug", function()
  local L = S.L
  trace(string.format(
    "[inspace-osc] shown=%s hover=%s hot=%s drag=%s paused=%s hide_timer=%s toast=%s menu=%s L=%s",
    tostring(S.shown), tostring(S.hover), tostring(S.hot), tostring(S.drag),
    tostring(mp.get_property_bool("pause")), tostring(S.hide_timer ~= nil),
    S.toast and ("'" .. S.toast.text .. "'") or "nil",
    S.menu and string.format("at %d,%d hot=%s", S.menu.x, S.menu.y, tostring(S.menu.hot)) or "nil",
    L and string.format("%dx%d u=%.2f title_h=%d bar_h=%d",
      L.w, L.h, L.u, L.title_h, L.bar_h) or "nil"))
  if L then
    trace(string.format(
      "[inspace-osc] rects play=%d,%d seek=%d,cy%d,w%d vol=%d fs=%d pin=%d min=%d close=%d bar_top=%d",
      L.play.x, L.play.w, L.seek.x, L.cy, L.seek.w, L.vol.x, L.fs.x,
      L.pin.x, L.min.x, L.close.x, L.bar_top))
    local u = L.u
    local btny = math.floor((L.title_h - BTN * u) / 2)
    local ib = round(15 * u)
    local off = math.floor((BTN * u - ib) / 2)
    trace(string.format(
      "[inspace-osc] btn u=%.2f btn_y=%d btn_center=%d icon_size=%d icon_off=%d icon_center=%d",
      u, btny, btny + math.floor(BTN * u / 2), ib, off, btny + off + math.floor(ib / 2)))
    if L.volpanel then
      trace(string.format(
        "[inspace-osc] volpanel %d,%d %dx%d track y%d..%d bar_top=%d",
        L.volpanel.x, L.volpanel.y, L.volpanel.w, L.volpanel.h,
        L.voltrack.y0, L.voltrack.y1, L.bar_top))
    end
  end
  if S.closelog then
    trace("[inspace-osc] 谁关的菜单: " .. S.closelog)
  end
  if S.mouse_log then
    trace("[inspace-osc] 鼠标事件: " .. S.mouse_log)
  end
end)

-- 给画布 MCP 用的界面通道：不开鼠标也能看状态、开菜单、点菜单项。
-- 走的是和控件条/右键菜单同一批函数，所以 MCP 点出来的效果和人点的一样
local function ui_json()
  local L = S.L
  local function q(text)
    return '"' .. tostring(text):gsub('\\', '\\\\'):gsub('"', '\\"') .. '"'
  end
  local parts = {
    '"shown":' .. tostring(S.shown == true),
    '"hover":' .. tostring(S.hover == true),
    '"hot":' .. (S.hot and q(S.hot) or "null"),
    '"drag":' .. (S.drag and q(S.drag) or "null"),
    '"u":' .. string.format("%.2f", L and L.u or 0),
    '"w":' .. tostring(L and L.w or 0),
    '"h":' .. tostring(L and L.h or 0),
    '"title_h":' .. tostring(L and L.title_h or 0),
    '"bar_h":' .. tostring(L and L.bar_h or 0),
    '"toast":' .. (S.toast and q(S.toast.text) or "null"),
    '"menu":'
      .. (S.menu
        and string.format('{"x":%d,"y":%d,"hot":%s}', S.menu.x, S.menu.y,
          S.menu.hot and q(S.menu.hot) or "null")
        or "null"),
  }
  return "{" .. table.concat(parts, ",") .. "}"
end

-- 界面状态写进 Rust 给的那个文件（mpv 的 user-data 走 IPC 读不着，改成落文件）
local function write_ui()
  local path = os.getenv("INSPACE_UI_STATE") or ""
  if path == "" then
    return
  end
  local file = io.open(path, "w")
  if not file then
    return
  end
  file:write(ui_json())
  file:close()
end

mp.register_script_message("inspace-mcp-ui", function()
  write_ui()
end)

-- 开右键菜单：不带参数就按鼠标当前位置，也可以给 "x,y"（窗口坐标）
mp.register_script_message("inspace-mcp-menu", function(where)
  local L = S.L
  if not L then
    return
  end
  local mx, my = mouse_now()
  local x, y = tostring(where or ""):match("^(%-?%d+),(%-?%d+)$")
  if x then
    mx, my = tonumber(x), tonumber(y)
  end
  open_menu(mx, my)
end)

-- 点菜单项：toggle / cover；menu-close 只关菜单
mp.register_script_message("inspace-mcp-pick", function(id)
  id = tostring(id or "")
  if id == "menu-close" then
    close_menu()
    return
  end
  close_menu()
  menu_action(id)
  poke()
  schedule_draw()
end)

-- 控件条上的动作：MCP 直接喊，和点图标等价
mp.register_script_message("inspace-mcp-action", function(action, value)
  action = tostring(action or "")
  value = tonumber(value)
  if action == "play" then
    -- 播完后再点播放也从头来（和界面按钮一致）
    if mp.get_property_bool("eof-reached") then
      mp.commandv("seek", 0, "absolute+exact")
    end
    mp.set_property_bool("pause", false)
  elseif action == "pause" then
    mp.set_property_bool("pause", true)
  elseif action == "toggle" then
    toggle_play()
  elseif action == "seek" and value then
    mp.commandv("seek", string.format("%.3f", value), "absolute+exact")
  elseif action == "volume" and value then
    -- 相对增减：旧播放窗口的 ↑/↓ 就是一格 5
    mp.commandv("add", "volume", string.format("%.1f", value))
  elseif action == "mute" then
    mp.commandv("cycle", "mute")
  elseif action == "fullscreen" then
    mp.commandv("cycle", "fullscreen")
  elseif action == "pin" then
    mp.commandv("cycle", "ontop")
  elseif action == "ontop" then
    mp.commandv("cycle", "ontop")
  elseif action == "min" then
    mp.set_property_bool("window-minimized", true)
  elseif action == "close" then
    mp.commandv("quit")
  elseif action == "cover" then
    menu_action("cover")
  elseif action == "loop" then
    menu_action("loop")
  elseif action == "drag" then
    -- 调试用：走和人按标题栏完全一样的路（写触发文件 → Rust 跟手搬窗口）。
    -- 没人按着左键时 Rust 那边看见按键没按下就立刻退出，所以这条不会把窗口搬走。
    touch_drag()
  else
    return
  end
  poke()
  schedule_draw()
end)

-- 窗口还没建好时 osd-dimensions 是 0x0，先按 60fps 轮询到有尺寸为止，再退回事件驱动
local tries = 0
local function boot()
  tries = tries + 1
  local w = dims()
  if w and w > 0 then
    S.shown = true
    poke()
    draw()
    return
  end
  if tries > 600 then
    return
  end
  mp.add_timeout(0.05, boot)
end
boot()