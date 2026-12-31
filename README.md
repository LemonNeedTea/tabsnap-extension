# TabSnap — Web Table & List Exporter

零依赖、纯本地运行、支持 Chrome 与 Edge（Manifest V3）的网页表格与现代 `div` 列表数据抓取导出插件。无需任何 `npm install` 或构建步骤，直接加载即可运行和上架。

## 核心功能

1. **双引擎自动识别**
   - **语义表格直通**：识别 `<table>` 与 ARIA 表格，自动展开 `colspan` / `rowspan` 合并单元格，导出 Excel 不错位。
   - **现代 `div` / 卡片流识别**：基于子树结构指纹与密度打分，不依赖易变的随机哈希 class 名，自动对齐异构列表字段（部分卡片缺少标签/折扣字段时自动留空对齐）。
2. **人工 2-Click LCA 兜底**：点选任意两条同类数据，自动计算最近公共祖先（LCA）锁定整个列表。
3. **自动翻页与无限滚动抓取（Pro）**：支持点选“下一页”按钮的 AJAX 翻页（`MutationObserver` 防抖）和无限滚动触底抓取，自动去重，随时暂停导出。
4. **多格式本地导出**：内置零依赖 OOXML 原生 `.xlsx` 生成器（带表头加粗、冻结首行与自适应列宽）、带 UTF-8 BOM 的 `.csv`、一键复制 TSV（直贴 Excel/Google Sheets）与 Markdown 表格。
5. **无后端付费授权**：直接对接 Lemon Squeezy / Creem License Key API，7 天本地缓存复验，零服务器成本。

## 30 秒本地加载运行

1. 打开 Chrome 或 Edge，地址栏输入 `chrome://extensions`（Edge 为 `edge://extensions`）。
2. 打开右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择本目录 `tabsnap-extension`。
4. 用浏览器打开本目录里的 `test-page.html`（或任意电商/榜单网页），点击浏览器工具栏的 **TabSnap** 图标打开右侧边栏即可体验。

## 本地体验 Pro 功能

- 点击侧边栏右上角的 `Free` 徽章，输入开发测试激活码：`TABSNAP-DEV-PRO`，即可立即解锁全部 Pro 功能（无限行数、多页抓取、原生 `.xlsx` 导出）。
- **上架前必做**：打开 `shared/config.js`：
  1. 将 `checkoutUrls.monthly` 和 `checkoutUrls.lifetime` 替换为你自己的 Lemon Squeezy / Creem 收款链接。
  2. 将 `devBypassKey` 改为 `null`。

## 打包上架 Chrome Web Store

将整个 `tabsnap-extension` 目录（可排除 `test-page.html` 和 `README.md`）压缩为 `.zip` 文件，直接上传至 Chrome Web Store Developer Dashboard 即可。
