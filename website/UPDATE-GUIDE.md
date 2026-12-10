# 无限画布官网更新指南

适用：发新版本时，更新官网内容 + 上传安装包 + 重新部署。当前版本 0.0.9。

## 一、发版时要改的地方

每次升版本，改这 5 处（当前都已改好）：

1. `package.json` → `"version"`
2. `src-tauri/tauri.conf.json` → `"version"`
3. `src-tauri/Cargo.toml` → `version`
4. `src-tauri/Cargo.lock` → `name = "inspace"` 下面那行 version
5. `website/index.html` → 搜索 `v0.0.x` 和 `inspace-0.0.x`，全替换成新版本号

## 二、打包

在项目根目录（D:/work/trce_project/inspace）打开终端：

```bash
npm run build
```

约 4 分钟。成功后安装包在这里：

```
src-tauri/target/release/bundle/nsis/无限画布_0.0.9_x64-setup.exe   (84 MB)
src-tauri/target/release/bundle/msi/无限画布_0.0.9_x64_zh-CN.msi    (109 MB)
```

## 三、把安装包放进官网目录

把上面两个文件复制到：

```
website/downloads/
```

并按官网链接里的名字重命名（这步已做过）：

- `inspace-0.0.9-x64-setup.exe`
- `inspace-0.0.9-x64.msi`

## 四、部署到 EdgeOne Pages

### 4.1 更新网站内容

1. 打开 EdgeOne 控制台 → Makers → 项目 inspace → 构建部署
2. 点「重新部署」（或「上传新版本」）
3. 上传 **website 文件夹本身**，不是里面的 index.html
4. 等构建成功（约 10 秒），点「预览」确认

### 4.2 安装包走蓝奏云（当前方案）

安装包不放 EdgeOne Pages（免费套餐不鼓励大文件分发），改走蓝奏云：

- 当前链接：https://inspace.lanzouc.com/b01jtmfoda
- 当前提取码：aiij

以后换新包：
1. 把新安装包上传到蓝奏云，得到新链接和提取码
2. 改 `website/index.html` 下载区：搜索 `lanzouc.com` 换链接，搜索 `download-code` 换提取码
3. 本地留档放进项目根目录的 `releases/`
4. 重新部署 website 文件夹（只有 169KB，很快）

**备用方案：腾讯云 COS 对象存储**（若蓝奏云链接失效或不受控）
1. 开通 COS，创建存储桶（选国内地域，如广州）
2. 上传两个安装包，设为公有读
3. 复制对象的公开 URL，填进官网下载按钮的 `href`
4. 新用户有 50GB 免费存储 6 个月，但外网下行流量约 0.5 元/GB 要自付

## 五、检查清单

部署后逐项确认：

- [ ] 官网能打开，图片正常显示
- [ ] 点「下载 Windows 版」能真的下载到安装包
- [ ] 下载的安装包能安装、版本号显示 0.0.9
- [ ] 加速区域是「含中国大陆」的节点（EdgeOne 项目设置里看）
- [ ] 官网版本号和安装包版本号一致

## 六、域名的现状与后续（重要）

**当前状态：临时链接，3 小时失效。**

EdgeOne Pages 免费版给的默认域名（`*.edgeone.run` / `*.edgeone.cool` / `*.edgeone.app`）
**只能做 3 小时临时预览**，过期返回 401。这是官方设计，无法改成长效地址。
控制台「预览」按钮和部署成功弹窗里那个带 `?eo_token=` 的链接都是这种临时链接。

想长期访问，**唯一办法是绑定自己的域名**：

1. 买一个域名（阿里云 / 腾讯云 / .names 等，约几十元一年）
2. 在腾讯云提交 **ICP 备案**（个人备案免费，审核几天到两周；域名需先解析到腾讯云）
3. 备案通过后，EdgeOne 项目 → 左侧「域名管理」→ 添加自定义域名
4. 按提示在域名 DNS 里加 TXT（归属校验）和 CNAME（指向 EdgeOne）
5. 等 DNS 生效，平台自动签发免费 SSL 证书，HTTPS 开启后即可长期访问

**注意**：项目加速区域已选「全球可用区（含中国大陆）」，创建后不可改。
这个区域绑定自定义域名**必须 ICP 备案**，没备案会返回 403/401。
如果将来想不备案，只能删除项目重建时选「全球可用区（不含中国大陆）」——
但那样大陆访问走境外节点，慢且无保障，且默认域名在大陆仍返回 401，仍需自定义域名。

**临时链接期间怎么看站点**：去 EdgeOne「构建部署」点「新建部署」重新上传，
或在项目概览右上角点「预览」，都会生成一个新的 3 小时链接。

## 七、参考链接

- EdgeOne Pages 控制台：https://console.cloud.tencent.com/edgeone/pages
- 域名管理：项目 → 左侧「域名管理」
- 备案入口：https://console.cloud.tencent.com/beian

