# Pintree 书签导出（Chrome 扩展）

把 Chrome 书签导出为 [Pintree](https://github.com/httcup/httcup.github.io) 导航站（[xhxh.vip](https://xhxh.vip)）可直接使用的 `pintree.json`。

- 自由勾选要导出的书签文件夹（任意层级，可多选）
- 导出时**重命名**任意文件夹（包括深层子文件夹）
- 给任意文件夹**加锁**（写入 `lock` 字段，如 `"lock": "IA=="`，与站点/后台的密码校验一致）
- 一键导出 `pintree.json`，或复制 JSON 到剪贴板
- 自动记住上次勾选的文件夹、重命名和加锁设置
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
4. 点「导出 `pintree.json`」，文件固定以 **`pintree.json`** 命名保存到浏览器下载目录（已有同名文件会直接覆盖）。
5. 把 `pintree.json` 覆盖到仓库的 `json/pintree.json` 并提交即可；或打开 [书签后台](https://xhxh.vip/admin/) 用「导入」粘贴（导入只替换编辑区，点「发布」后生效）。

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

扩展申请了 `https://xhxh.vip/*` 与 `https://raw.githubusercontent.com/*` 的访问权限，仅用于读取线上 `json/pintree.json` 里已有的 `desc` / `icon` 做合并；除了这次只读请求外，所有数据都只在本地处理，不会上传到任何服务器。

## 更新说明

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
