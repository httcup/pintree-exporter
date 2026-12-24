# Pintree 书签导出（Chrome 扩展）

把 Chrome 书签导出为 [Pintree](https://github.com/httcup/httcup.github.io) 导航站（[xhxh.vip](https://xhxh.vip)）可直接使用的 `pintree.json`。

- 自由勾选要导出的书签文件夹（任意层级，可多选）
- 导出时**重命名**任意文件夹（包括深层子文件夹）
- 给任意文件夹**加锁**（写入 `lock` 字段，如 `"lock": "IA=="`，与站点/后台的密码校验一致）
- 一键导出 `pintree.json`（固定文件名），或复制 JSON 到剪贴板
- 自动记住上次勾选的文件夹、重命名和加锁设置
- **直接更新到 GitHub**：底部按钮行（复制 JSON / 齿轮设置 / 更新 GitHub / 导出 pintree.json）里有「更新 GitHub」按钮；点齿轮填好 GitHub Token 与仓库后，可直接点它提交，导出时也可顺便自动提交（自动带 sha 覆盖已有文件），不用再手动下载再粘贴
- **AI 整理（v1.1.1）**：弹窗右上角「AI 整理」→ 打开整理页，可选两种 AI 服务批量给书签生成网站简介 `desc` 与标签 `tags`：① 笔记站（notes-4fi.pages.dev）站内免费 AI（智谱 GLM / 讯飞星火）；② **自定义 API**（任何 OpenAI 兼容 `/chat/completions` 接口，如 DeepSeek、OpenAI、豆包、通义千问、Ollama 本地模型，填 Base URL / 模型 / API Key 即可）。只补缺（已有简介/标签不覆盖），结果本地缓存，导出时自动带上
- **自动保留线上维护的内容**：导出时自动抓取线上 `json/pintree.json`，按网址合并后台填写的网站介绍（`desc`）与图标（`icon`），这样「后台维护」和「浏览器插件导出」两条更新路径互不覆盖（匹配时忽略 http/https、www. 前缀、末尾斜杠和 #hash 的差异）

## 安装

1. 下载 `dist/pintree-exporter.zip`（本仓库里的打包文件），或打开书签站后台 <https://xhxh.vip/admin/>，点侧栏底部的「下载书签导出插件」直接下载。
2. 解压得到一个 `pintree-exporter` 文件夹（内含 `manifest.json`）。
3. 打开 Chrome 地址栏输入 `chrome://extensions`，打开右上角「开发者模式」。
4. 点「加载已解压的扩展程序」，选择解压出来的文件夹。
5. 点浏览器工具栏的拼图图标，把「Pintree 书签导出」固定到工具栏。

> Edge 同理：`edge://extensions` → 开启「开发人员模式」→「加载解压缩的扩展」。

## 使用

1. 点击工具栏上的扩展图标。
2. 在文件夹树里勾选要导出的书签文件夹 —— 勾选后会导出它的整棵子树；再勾选别的文件夹会一并导出（多个文件夹会包在一个外层文件夹里，外层名称可改）。
3. 想改名字或加锁：鼠标移到任意文件夹行上，点右侧的 ✎：
   - **导出名称**：留空则使用原名；
   - **加锁**：勾选后填入 lock 值（默认 `IA==`，即站点里「我的加密书签」用的锁）。
4. （可选，推荐）点底部「复制 JSON」右侧的 **齿轮图标** 配置 GitHub 直传：
   - **Token**：在 GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens 新建一个，Repository access 只选 `httcup/httcup.github.io`，Permissions → Repository permissions → **Contents 设为 Read and write**；把生成的 `github_pat_…` 粘进来（只保存在本机浏览器）；
   - 仓库、分支、路径默认已填好：`httcup/httcup.github.io` / `gh-pages` / `json/pintree.json`；
   - 勾选「导出时自动上传到 GitHub」后，点导出就会同时把合并好的 JSON 直接提交到仓库，GitHub Pages 自动重新部署；也可以随时点按钮行里的「更新 GitHub」单独提交。
5. （可选）想让 AI 自动补简介和标签：勾选文件夹后点右上角「AI 整理」，在打开的页面里用笔记站账号登录（主人或 VIP 账号不限次数；匿名每天 20 次、普通账号 80 次），点「开始生成」即可，完成后再回弹窗导出；已有简介/标签不会覆盖，只补缺的。
6. 点「导出 `pintree.json`」，文件固定以 **`pintree.json`** 命名保存到浏览器下载目录（已有同名文件会直接覆盖）。
7. 如果没配 GitHub Token：把 `pintree.json` 覆盖到仓库的 `json/pintree.json` 并提交即可；或打开 [书签后台](https://xhxh.vip/admin/) 用「导入」粘贴（导入只替换编辑区，点「发布」后生效）。

## 导出格式

与 `httcup/httcup.github.io` 的 `json/pintree.json` 完全一致：

```json
[
  {
    "type": "folder",
    "title": "小胡小胡的收藏",
    "children": [
      {
        "type": "folder",
        "title": "我的加密书签",
        "lock": "IA==",
        "children": [
          { "type": "link", "title": "百度", "url": "https://www.baidu.com/" }
        ]
      }
    ]
  }
]
```

- 顶层永远是只含一个根分类的数组；只勾选一个文件夹时，该文件夹就是顶层（可重命名、可加锁）；
- 勾选多个文件夹时，它们会放在外层文件夹里，外层名称在弹窗底部设置；
- `lock` 为原样写入的字符串（通常是 `btoa(密码)`，例如 `IA==` 对应空格），只在前台做了简单校验，不是真正的加密。

## 权限说明

| 权限 | 用途 |
| --- | --- |
| `bookmarks` | 读取 Chrome 书签树，导出选中的文件夹 |
| `downloads` | 导出时把 `pintree.json` 保存到下载目录 |
| `storage` | 记住勾选、重命名、加锁等设置（仅保存在本地浏览器） |
| `clipboardWrite` | 「复制 JSON」按钮 |

扩展申请了以下站点权限，均只用于对应功能：

- `https://xhxh.vip/*` 与 `https://raw.githubusercontent.com/*`：读取线上 `json/pintree.json` 里已有的 `desc` / `icon` 做合并（只读）；
- `https://api.github.com/*`：仅在你配置了 Token 并点击上传/开启自动上传时，调用 GitHub Contents API 提交 `json/pintree.json`；
- `https://notes-4fi.pages.dev/*`：仅在你点「AI 整理」时，调用笔记站的登录接口与免费 AI 接口生成书签简介/标签；如果改成其它笔记站地址，会按需申请该站点的访问权限；
- 自定义 API 的域名：在「AI 整理」页选择「自定义 API」并填写地址后，会按需申请该域名的访问权限；API Key 只保存在本机 `chrome.storage.local`。

Token 保存在 `chrome.storage.local`（仅本机）；除此之外所有数据都只在本地处理。

## 更新说明

### v1.1.1
- AI 整理页新增「自定义 API（OpenAI 兼容）」：填写 Base URL（如 `https://api.deepseek.com/v1`）、模型名（如 `deepseek-chat`）和 API Key，即可用任意兼容 `/chat/completions` 的接口生成简介和标签；提供「保存并测试连接」，请求超时 2 分钟、限流自动等待重试；API Key 只存本机。

### v1.1.0
- 新增「AI 整理」：用笔记站的站内免费 AI 批量给书签生成简介（`desc`）与标签（`tags`），只补缺、结果按网址缓存在本机；导出时自动合并，线上后台已有的简介/标签优先保留。
- 导出 JSON 新增 `tags` 字段；同时保留线上 `tags`。
- 新增 AI 整理页面 `ai.html`（登录笔记站、队列统计、并发批量生成、进度/日志、随时停止与续跑）。

### v1.0.4
- 布局调整：移除原先单独占一行的「直接更新到 GitHub」折叠面板，把「更新 GitHub」按钮放进底部按钮行（复制 JSON / ⚙ 齿轮设置 / 更新 GitHub / 导出 pintree.json）；GitHub Token、仓库、分支、路径与自动上传开关收进齿轮打开的「GitHub 设置」弹窗。

### v1.0.3
- 新增「直接更新到 GitHub」：配置 Fine-grained Token 后，导出时可自动（或手动）把合并后的数据提交到仓库指定文件，带已有文件 sha 覆盖，遇到并发冲突自动重取 sha 重试一次。
- 本地导出改用 data URL 生成 `pintree.json`：修复某些情况下下载文件被 Chrome 命名为 `一串UUID.json` 的问题，文件名稳定为 `pintree.json` 并直接覆盖旧文件。

### v1.0.2
- 导出 / 复制时自动同步线上 `json/pintree.json`，按网址把已有的 `desc`（网站介绍）与 `icon`（自定义图标）合并回导出的书签中；线上请求失败不影响正常导出。
- 弹窗摘要会显示「已合并线上介绍 N 条」。

### v1.0.1
- 导出文件名固定为 `pintree.json`，已存在同名文件时直接覆盖，不再出现 `pintree (1).json`。

## 文件

```
manifest.json   Manifest V3 配置
popup.html      弹窗界面
popup.css       弹窗样式（跟随系统浅色 / 深色）
popup.js        全部逻辑
icons/          扩展图标（16 / 32 / 48 / 128）
```
