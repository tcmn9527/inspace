# 下载目录说明

安装包已改为蓝奏云托管，官网下载按钮指向：

- 链接：https://inspace.lanzouc.com/b01jtmfoda
- 提取码：aiij
- 蓝奏云里只传了 exe 安装版（NSIS），官网也只提供这一个下载

本目录现在只留说明，不放安装包本体（大文件放 EdgeOne Pages 免费套餐有超限风险）。

安装包本地副本在项目根目录的 `releases/`：

- `releases/inspace-0.0.9-x64-setup.exe`（官网提供）
- `releases/inspace-0.0.9-x64.msi`（本地留档，官网不展示）

## 以后发版换包的步骤

1. `npm run build` 产出新安装包
2. 把新包上传到蓝奏云，得到新链接（和提取码）
3. 改 `website/index.html` 里下载区的链接和提取码（搜索 `lanzouc.com` 和 `download-code`）
4. 重新部署 `website/` 文件夹到 EdgeOne Pages（现在只有 169KB，秒传）
5. 安装包本地副本放进 `releases/` 留档
