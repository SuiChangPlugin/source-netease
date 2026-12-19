# 随唱音源插件 · 歌单导入与逐字歌词

## 安装与更新

在随唱的「插件市场 → 来源」粘贴本仓库的首页地址，核对发布者并添加。查看版本与权限后确认安装。后续可在「已安装」中点击「检查更新」。

手动安装时，从仓库的 Releases 页面下载 `.lvplugin` 文件并导入随唱。

## 本地构建

在仓库根目录使用 Python 3.10 或更高版本运行以下命令。

```sh
python tools/build_market.py
```

安装包和市场清单 `catalog.json` 会写入 `dist/`。仓库已包含预构建的 `vendor.js` 和许可证。仅在需要重新构建上游模块时运行 `npm ci` 和 `npm run vendor`。

## 发布新版

递增 `sources/` 下插件清单 `manifest.json` 的整数版本号 `version`，再推送到 `main`。GitHub Actions 会更新 `suichang-market` 分支并创建 GitHub Release。工作流需要 `contents: write` 权限，无需个人令牌。

同一版本的文件不可替换。如发布中断，可在 Actions 中手动重新运行 Publish plugin。请勿手动修改发布分支。

## 许可证

本项目的自有代码按 [GNU GPL v3.0](LICENSE)（SPDX `GPL-3.0-only`）授权。第三方组件保留各自的许可和版权声明，详见 [依赖声明](sources/netease/LICENSE.txt)。
