import { FileSystemAdapter, Notice, Plugin, TFile } from "obsidian";
import { execFileSync, execSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { compareDocxWithWord, showItemInFolder } from "./revision";
import { CompareDocModal } from "./compare-modal";

import {
  ZoteroExportSettings,
  createDefaultSettings,
  ZoteroExportSettingTab,
  type CrossrefOptions,
} from "./settings";

import {
  extractCitations,
  preprocessMarkdown,
  buildPandocArgs,
  exportToMarkdownFootnotes,
} from "./preprocessor";

/**
 * Parse YAML frontmatter for crossref_lang: zh/en to switch presets.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string | undefined {
  if (isRecord(error) && typeof error.code === "string") return error.code;
  return undefined;
}

function errorStderr(error: unknown): string {
  if (isRecord(error) && error.stderr !== undefined) {
    if (typeof error.stderr === "string") return error.stderr;
    if (error.stderr instanceof Buffer) return error.stderr.toString();
  }
  return errorMessage(error);
}

function stringSetting(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function mergeCrossref(defaults: CrossrefOptions, value: unknown): CrossrefOptions {
  const saved = isRecord(value) ? value : {};
  return {
    ...defaults,
    figPrefix: stringSetting(saved.figPrefix, defaults.figPrefix),
    tblPrefix: stringSetting(saved.tblPrefix, defaults.tblPrefix),
    eqnPrefix: stringSetting(saved.eqnPrefix, defaults.eqnPrefix),
    figureTitle: stringSetting(saved.figureTitle, defaults.figureTitle),
    tableTitle: stringSetting(saved.tableTitle, defaults.tableTitle),
    equationTitle: stringSetting(saved.equationTitle, defaults.equationTitle),
    chapDelim: stringSetting(saved.chapDelim, defaults.chapDelim),
    autoSectionLabels: typeof saved.autoSectionLabels === "boolean"
      ? saved.autoSectionLabels
      : defaults.autoSectionLabels,
    ...(saved.lang === "zh" || saved.lang === "en" ? { lang: saved.lang } : {}),
  };
}

function pathsReferToSameFile(first: string, second: string): boolean {
  const normalize = (value: string) => path.resolve(value).toLowerCase();
  if (normalize(first) === normalize(second)) return true;
  if (!fs.existsSync(first) || !fs.existsSync(second)) return false;
  try {
    return normalize(fs.realpathSync.native(first)) === normalize(fs.realpathSync.native(second));
  } catch {
    return false;
  }
}

function parseCrossrefOverrides(content: string, settings: ZoteroExportSettings): Partial<CrossrefOptions> {
  const overrides: Partial<CrossrefOptions> = {};
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return overrides;

  if (/^crossref_lang:\s*en$/m.test(match[1])) {
    overrides.lang = 'en';
    const en = settings.crossrefEn;
    if (en) {
      const keys: Array<Exclude<keyof CrossrefOptions, "autoSectionLabels" | "lang">> = [
        'figPrefix', 'tblPrefix', 'eqnPrefix', 'figureTitle', 'tableTitle', 'equationTitle', 'chapDelim'
      ];
      for (const key of keys) overrides[key] = en[key];
    }
  } else {
    // Default to Chinese
    overrides.lang = 'zh';
  }
  return overrides;
}

export default class ZoteroExportPlugin extends Plugin {
  settings: ZoteroExportSettings = createDefaultSettings();
  private saveTimer: number | null = null;
  private saveQueue: Promise<void> = Promise.resolve();

  async onload() {
    await this.loadSettings();

    this.addCommand({
      id: "export-to-word",
      name: "Export to Word (Zotero Citations)",
      callback: () => this.exportCurrentNote(),
    });

    this.addCommand({
      id: "export-revision-compare",
      name: "Export to Word with Track Changes (compare with older docx)",
      callback: () => this.exportRevisionCompare(),
    });

    this.addCommand({
      id: "export-to-markdown-footnotes",
      name: "Export to Markdown (Obsidian Footnotes + Zotero)",
      callback: () => this.exportToMarkdownFootnotes(),
    });

    this.addSettingTab(new ZoteroExportSettingTab(this.app, this));
  }

  onunload() {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
  }

  async loadSettings() {
    const saved: unknown = await this.loadData();
    const defaults = createDefaultSettings();
    const data = isRecord(saved) ? saved : {};
    const crossref = mergeCrossref(defaults.crossref, data.crossref);
    const crossrefEn = mergeCrossref(defaults.crossrefEn, data.crossrefEn);
    const oldCrossref = isRecord(data.crossref) ? data.crossref.crossrefFilterPath : undefined;
    const oldCrossrefEn = isRecord(data.crossrefEn) ? data.crossrefEn.crossrefFilterPath : undefined;

    this.settings = {
      ...defaults,
      pandocPath: stringSetting(data.pandocPath, defaults.pandocPath),
      outputDir: stringSetting(data.outputDir, defaults.outputDir),
      templatePath: stringSetting(data.templatePath, defaults.templatePath),
      exportMode: data.exportMode === "lite" ? "lite" : "bbt",
      crossref,
      crossrefEn,
      crossrefFilterPath: stringSetting(
        data.crossrefFilterPath ?? oldCrossref ?? oldCrossrefEn,
        defaults.crossrefFilterPath
      ),
      cslStyleFile: stringSetting(data.cslStyleFile, defaults.cslStyleFile),
      lastCompareDocx: stringSetting(data.lastCompareDocx, defaults.lastCompareDocx),
    };
  }

  async saveSettings() {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.saveQueue = this.saveQueue
      .catch(() => undefined)
      .then(() => this.saveData(this.settings));
    await this.saveQueue;
  }

  scheduleSave() {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveSettings().catch((error: unknown) => {
        console.error("Failed to save settings:", error);
        new Notice("❌ 设置保存失败");
      });
    }, 400);
  }

  async exportCurrentNote() {
    const result = await this.runWordExport();
    if (result && result.citationCount > 0) {
      this.checkBbtConnection();
    }
  }

  /**
   * Core Word export pipeline shared by export commands.
   * Returns output info, or null on failure (failure notices already shown).
   */
  private async runWordExport(): Promise<{
    outputPath: string;
    outputDir: string;
    baseName: string;
    citationCount: number;
  } | null> {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("❌ 没有打开的笔记文件");
      return null;
    }

    // Pre-flight checks
    const pandocOk = this.checkPandoc();
    if (!pandocOk) return null;

    const filterPath = this.findLuaFilter();
    if (!filterPath) {
      new Notice("❌ 找不到 Lua 过滤器\n请确认插件 filters/ 目录完整");
      return null;
    }

    let tempDir: string | undefined;
    try {
      new Notice("⏳ 正在导出...");

      // 1. Read and extract citations
      const content = await this.app.vault.read(file);
      const citations = extractCitations(content);

      // 2. Preprocess markdown
      const preprocessed = preprocessMarkdown(content, this.settings.exportMode);

      // 2b. Parse YAML frontmatter for per-document crossref overrides
      const yamlOverrides = parseCrossrefOverrides(content, this.settings);
      const crossrefOptions = { ...this.settings.crossref, ...yamlOverrides };

      // 4. Write temp files
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wikilink-zotword-"));
      const baseName = path.basename(file.path, ".md");
      const tmpMd = path.join(tempDir, `${baseName}_zotero_export.md`).replace(/\\/g, '/');
      const tmpDocx = path.join(tempDir, `${baseName}_export.docx`).replace(/\\/g, '/');

      fs.writeFileSync(tmpMd, preprocessed, "utf-8");

      // 5. Run Pandoc
      const crossrefFilterPath = this.settings.crossrefFilterPath || undefined;

      const pandocArgs = buildPandocArgs(
        tmpMd,
        tmpDocx,
        filterPath,
                this.settings.templatePath,
        crossrefOptions,
        crossrefFilterPath
      );

      try {
        execFileSync(this.settings.pandocPath, pandocArgs, {
          encoding: "utf-8",
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (error) {
        const stderr = errorStderr(error);
        console.error("Pandoc failed:", stderr);
        new Notice(`❌ Pandoc 转换失败\n\n${this.summarizePandocError(stderr)}`);
        this.cleanup(tmpMd, tmpDocx, tempDir);
        return null;
      }

      // 6. Copy to output
      const vaultBase = this.getVaultBasePath();
      const parentPath = file.parent?.path;
      const outputDir = this.settings.outputDir
        || (parentPath ? path.join(vaultBase, parentPath) : vaultBase);
      const outputPath = path.join(outputDir, `${baseName}.docx`).replace(/\\/g, '/');

      try {
        fs.copyFileSync(tmpDocx, outputPath);
      } catch (error: unknown) {
        const message = errorMessage(error);
        const code = errorCode(error);
        console.error("Copy failed:", message);
        if (code === "EPERM" || code === "EBUSY") {
          new Notice(`❌ 无法写入文件，同名 Word 被占用，请关闭后重试\n${outputPath}`);
        } else if (code === "ENOENT") {
          new Notice(`❌ 输出目录不存在\n${outputDir}`);
        } else {
          new Notice(`❌ 写入文件失败: ${message}\n${outputPath}`);
        }
        this.cleanup(tmpMd, tmpDocx, tempDir);
        return null;
      }

      // 7. Cleanup
      this.cleanup(tmpMd, tmpDocx, tempDir);

      const msg = citations.length > 0
        ? `✅ 导出成功（${citations.length} 条引用）\n${outputPath}`
        : `✅ 导出成功（无引用）\n${outputPath}`;
      new Notice(msg);

      return { outputPath, outputDir, baseName, citationCount: citations.length };
    } catch (error: unknown) {
      console.error("Export failed:", error);
      this.cleanup(tempDir);
      const message = error instanceof Error ? error.message : String(error);
      new Notice(`❌ 导出失败: ${message}`);
      return null;
    }
  }

  /**
   * Export current note to docx, then produce a Word-native
   * track-changes comparison against a user-chosen older docx.
   */
  async exportRevisionCompare() {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("❌ 没有打开的笔记文件");
      return;
    }

    // Pick the old docx to compare against (modal shows last-used path)
    const oldPath = await new Promise<string | null>((resolve) => {
      new CompareDocModal(
        this.app,
        this.settings.lastCompareDocx,
        `${path.basename(file.path, ".md")}.docx`,
        resolve
      ).open();
    });
    if (!oldPath) return;

    const baseName = path.basename(file.path, ".md");
    const vaultBase = this.getVaultBasePath();
    const outputDir = this.settings.outputDir
      || (file.parent?.path ? path.join(vaultBase, file.parent.path) : vaultBase);
    const plannedOutputPath = path.join(outputDir, `${baseName}.docx`);
    if (pathsReferToSameFile(oldPath, plannedOutputPath)) {
      new Notice("❌ 旧版文件不能与本次导出目标相同，请先另存旧版");
      return;
    }

    const result = await this.runWordExport();
    if (!result) return;

    if (pathsReferToSameFile(oldPath, result.outputPath)) {
      new Notice("❌ 选定的旧版与本次导出文件相同，无法比较");
      return;
    }

    const comparePath = path.join(
      result.outputDir,
      `${result.baseName}_修订对比.docx`
    ).replace(/\\/g, '/');

    try {
      new Notice("⏳ 正在调用 Word 生成修订对比（可能需要十几秒）...");
      await compareDocxWithWord(oldPath, result.outputPath, comparePath);
    } catch (error: unknown) {
      console.error("Word compare failed:", error);
      new Notice(
        `❌ Word 修订对比失败: ${errorMessage(error)}\n\n` +
        `新导出的干净版仍在:\n${result.outputPath}`
      );
      return;
    }

    // Remember the chosen comparison file for next time
    this.settings.lastCompareDocx = oldPath;
    await this.saveSettings();

    new Notice(`✅ 修订对比版已生成\n${comparePath}`);
    showItemInFolder(comparePath);
  }

  async exportToMarkdownFootnotes() {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("❌ 没有打开的笔记文件");
      return;
    }

    // Pre-flight checks
    const pandocOk = this.checkPandoc();
    if (!pandocOk) return;

    try {
      new Notice("⏳ 正在导出 Markdown 脚注格式...");

      // 1. Read and extract citations
      const content = await this.app.vault.read(file);
      const citations = extractCitations(content);

      if (citations.length > 0) {
        new Notice("📡 正在连接 Zotero 获取文献元数据...");
      }

      // 2. Run markdown footnotes conversion
      const crossrefFilterPath = this.settings.crossrefFilterPath || undefined;
      const yamlOverrides2 = parseCrossrefOverrides(content, this.settings);
      const crossrefOptions2 = { ...this.settings.crossref, ...yamlOverrides2 };
      const result = await exportToMarkdownFootnotes(
        content, citations, this.settings.pandocPath, this.settings.cslStyleFile,
        crossrefFilterPath, crossrefOptions2, this.settings.crossrefEn
      );

      if (citations.length > 0) {
        new Notice("📝 正在格式化引文与参考文献...");
      }

      // 3. Write output file (same directory as source note)
      const parentPath = file.parent?.path || "";
      const baseName = path.basename(file.path, ".md");
      const outputPath = path.join(parentPath, `${baseName}_footnotes.md`).replace(/\\/g, '/');

      try {
        await this.app.vault.adapter.write(outputPath, result);
      } catch (error: unknown) {
        const message = errorMessage(error);
        console.error("Write failed:", message);
        new Notice(`❌ 写入文件失败: ${message}\n${outputPath}`);
        return;
      }

      const msg = citations.length > 0
        ? `✅ 导出成功（${citations.length} 条引用）\n${outputPath}`
        : `✅ 导出成功（无引用）\n${outputPath}`;
      new Notice(msg);

      // 4. Open in Obsidian
      const outputFile = this.app.vault.getAbstractFileByPath(outputPath);
      if (outputFile instanceof TFile) {
        await this.app.workspace.getLeaf('tab').openFile(outputFile);
      }

    } catch (error) {
      console.error("Export failed:", error);
      new Notice(`❌ 导出失败: ${errorMessage(error)}`);
    }
  }

  /**
   * Pre-flight check: verify Pandoc is accessible.
   */
  private checkPandoc(): boolean {
    try {
      execFileSync(this.settings.pandocPath, ["--version"], {
        encoding: "utf-8",
        timeout: 5000,
        stdio: ["pipe", "pipe", "pipe"],
      });
      return true;
    } catch {
      new Notice(
        `❌ 找不到 Pandoc\n\n` +
        `当前路径: ${this.settings.pandocPath}\n\n` +
        `请确认:\n` +
        `1. 已安装 Pandoc (≥2.16.2)\n` +
        `2. 已加入系统 PATH，或在设置中填写完整路径`
      );
      return false;
    }
  }

  /**
   * Warn if BBT/Zotero is not reachable (non-blocking).
   */
  private checkBbtConnection() {
    try {
      execSync("curl -s --connect-timeout 3 http://127.0.0.1:23119/connector/ping", {
        encoding: "utf-8",
        timeout: 5000,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      new Notice(
        "⚠️ Zotero 未运行或 BBT 不可达\n\n" +
        "导出已完成，但引用可能无法在 Word 中刷新。\n" +
        "请启动 Zotero 后在 Word 中点击 Zotero → Refresh。"
      );
    }
  }

  /**
   * Summarize Pandoc error output for user-friendly display.
   */
  private summarizePandocError(stderr: string): string {
    if (stderr.includes("Could not fetch")) {
      return "zotero.lua 无法连接 BBT\n请确认 Zotero 正在运行且 BBT 已安装";
    }
    if (stderr.includes("not found")) {
      const match = stderr.match(/@(\S+) not found/);
      if (match) return `引用 @${match[1]} 在 Zotero 中不存在\n请检查 citation key 是否正确`;
    }
    if (stderr.includes("bad argument")) {
      return "Lua 兼容性错误，请更新插件";
    }
    // Truncate long errors
    const lines = stderr.split("\n").filter(l => l.trim());
    return lines.slice(-3).join("\n");
  }

  private cleanup(...files: Array<string | undefined>) {
    for (const f of files) {
      if (!f) continue;
      try {
        fs.rmSync(f, { recursive: true, force: true });
      } catch (error) {
        console.warn("Cleanup failed:", f, error);
      }
    }
  }

  private getVaultBasePath(): string {
    const adapter = this.app.vault.adapter;
    if (adapter instanceof FileSystemAdapter) return adapter.getBasePath();
    throw new Error("仅支持本地桌面 vault");
  }

  /**
   * Find the appropriate Lua filter based on export mode.
   */
  private findLuaFilter(): string | undefined {
    const vaultBase = this.getVaultBasePath();
    const isBbt = this.settings.exportMode === 'bbt';
    const filterName = isBbt ? 'zotero-bbt.lua' : 'zotero-lite.lua';

    // Primary: plugin's filters/ directory
    const primary = path.join(
      vaultBase,
      this.app.vault.configDir,
      "plugins",
      this.manifest.id,
      "filters",
      filterName
    );
    if (fs.existsSync(primary)) return primary;

    // Fallback: vault root
    const fallback = path.join(vaultBase, "filters", filterName);
    if (fs.existsSync(fallback)) return fallback;

    return undefined;
  }
}
