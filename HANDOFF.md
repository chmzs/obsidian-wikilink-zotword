# HANDOFF

> 跨会话状态交接点。新记录插最前面。

## 2026-12-16：0.4.3 已发布（审核反馈修复版）

- 发布 commit `8fc9d34`，tag `0.4.3`（无 v 前缀），GitHub Actions test/release 全绿
- Release：https://github.com/chmzs/obsidian-wikilink-zotword/releases/tag/0.4.3
- Assets：`main.js`、`manifest.json`、`styles.css`（immutable release）
- 溯源校验：`gh attestation verify <asset> -R chmzs/obsidian-wikilink-zotword` 三个文件均 `verified: true`，signer 为 `.github/workflows/ci.yml@refs/tags/0.4.3`
- 本版改动：
  - manifest description 去 "Obsidian" 且句号结尾；version 0.4.3；minAppVersion 1.13.0（声明式设置 API，删旧 display()）
  - README.md 英文主版本，中文在 README.zh.md；docs/tutorial.md、CLAUDE.md 已同步
  - src lint 清零（类型化 CSL JSON/Electron remote/Node 错误 helper、去 console.log、createSpan、void async click、regex 转义、空 catch、删未用变量、`Vault#configDir`）
  - 删除脚注导出中未使用的 pandoc citeproc 调用及 tmpCiteMd
  - ci.yml：release job 内重新 test+build → `actions/attest@v4` → `gh release create` 上传标准三文件
- 验证命令：`npx tsc --noEmit && npm test && npm run build`（59/59 tests）
- 现场：PaperBell vault 插件目录已部署 0.4.3，`obsidian.com plugin:reload` 无错误
- 行为警告 `Direct Filesystem Access` / `Shell Execution` 保留：Pandoc、Word COM、临时文件写入所需
- 下一步原子动作：等 Obsidian 审核结果；若通过无需操作，若再报问题先读反馈再改
- 试错黑名单：
  - 不用 `v0.4.3` 或重建旧 tag；tag 必须等于 manifest version
  - 不删 0.4.2 release/tag（immutable）；不手动上传构建产物
  - 不把 minAppVersion 降回 1.0.0（声明式设置要求 1.13.0 且无 display()）
  - 本地 node_modules 曾因临时 eslint 安装丢 tslib，已 `npm ci` 恢复
