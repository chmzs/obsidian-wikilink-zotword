# HANDOFF

> 跨会话状态交接点。新记录插最前面。

## 2026-12-16：Obsidian 审核反馈修复完成（0.4.3，本地已提交未发布）

- 停滞断点：本地 commit 已完成，尚未 push main / tag / 触发新 Release。
- 已完成：
  - manifest：description 去 "Obsidian" 且句号结尾；version 0.4.3；minAppVersion 1.13.0；package.json、versions.json 同步
  - README：README.md 改为英文主版本，中文移至 README.zh.md；docs/tutorial.md、CLAUDE.md 链接同步
  - settings.ts：改为声明式 `getSettingDefinitions()` + `getControlValue/setControlValue`，删除 `display()`；styles.css 删旧设置样式
  - 源码 lint 清零：类型化 CSL JSON 与 Electron remote、Node 错误 helper、去 console.log、createSpan、void async click、regex 转义、空 catch 注释、删未用变量、`Vault#configDir`
  - 删除脚注导出里未使用的 pandoc citeproc 调用及 tmpCiteMd
  - ci.yml：release job 内重新 test+build → `actions/attest@v4` attest main.js/manifest.json/styles.css → `gh release create` 上传三文件；tag 必须等于 manifest version（不加 v）
- 验证命令：`npx tsc --noEmit && npm test && npm run build`
  - 结果：tsc 通过；59/59 tests；build 通过（main.js 31.3kb）
  - 临时用 eslint-plugin-obsidianmd@0.6 recommended 验证：src/、manifest.json 0 问题（验证后已删临时配置）
  - Obsidian 1.15.1 + PaperBell vault 已部署 0.4.3：plugin:reload 无错误；声明式设置面板渲染、取值正常
- 下一步原子动作：
  `git push origin main && git tag 0.4.3 && git push origin 0.4.3`
  然后看 CI，release assets 应为 main.js、manifest.json、styles.css；用 `gh attestation verify <file> -R chmzs/obsidian-wikilink-zotword` 复核
- 试错黑名单：
  - 不用 `v0.4.3` tag（与 manifest 不一致）；旧 `v0.4.x` tag 已废弃
  - 不删 0.4.2 release/tag（immutable）；不手动上传构建产物
  - 不把 minAppVersion 降回 1.0.0（声明式设置要求 1.13.0 且无 display()）
  - 本地 node_modules 曾因临时 eslint 安装丢 tslib，已 `npm ci` 恢复；不要 `npm install --no-save` 后直接构建
