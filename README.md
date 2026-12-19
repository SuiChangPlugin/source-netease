# 随唱 · 网易云音乐

在仓库根目录使用 Python 3.10+ 运行 `python tools/pack_plugin.py sources/netease`，生成 `dist/netease.lvplugin`，可直接导入随唱。

仓库包含预构建的 vendor.js 和许可证。仅在需要重新构建上游模块时运行 `npm ci` 和 `npm run vendor`。

## 从 GitHub 安装

在随唱的「插件市场 → 来源」粘贴此公开仓库的首页地址，核对发布者并添加。确认安装前请检查版本与权限。后续可在「已安装」点击「检查更新」。

## 发布新版

首推到 `main` 后，GitHub Actions 会生成 `suichang-market` 分支和 GitHub Release。仓库需允许 Actions 使用 `contents: write`，并允许其推送发布分支与创建版本标签。无需配置个人令牌。

修改插件时递增 `sources/netease/manifest.json` 的 `version` 整数，再推送到 `main`。相同版本的文件不可替换。可在 Actions 中手动重新运行 Publish plugin 恢复中断的发布。请勿手动修改发布分支。

本地使用 Python 3.10+ 运行 `python tools/build_market.py`，在 `dist/` 生成 `catalog.json` 和 `netease.lvplugin`。App 从发布分支读取这两个文件，Release 附件也可供手动下载。

## 许可证

本项目的自有代码按 [GNU GPL v3.0](LICENSE)（SPDX `GPL-3.0-only`）授权。第三方组件保留各自的许可和版权声明，详见 [依赖声明](sources/netease/LICENSE.txt)。
