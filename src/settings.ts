import { App, PluginSettingTab, SettingDefinition, SettingDefinitionItem } from "obsidian";
import type ZoteroExportPlugin from "./main";

export type ExportMode = "bbt" | "lite";
type StringCrossrefKey = Exclude<keyof CrossrefOptions, "autoSectionLabels" | "lang">;

const STRING_CROSSREF_KEYS: readonly StringCrossrefKey[] = [
  "figPrefix",
  "tblPrefix",
  "eqnPrefix",
  "figureTitle",
  "tableTitle",
  "equationTitle",
  "chapDelim",
];

function isStringCrossrefKey(value: string): value is StringCrossrefKey {
  return (STRING_CROSSREF_KEYS as readonly string[]).includes(value);
}

export interface CrossrefOptions {
  figPrefix: string;
  tblPrefix: string;
  eqnPrefix: string;
  figureTitle: string;
  tableTitle: string;
  equationTitle: string;
  chapDelim: string;
  autoSectionLabels: boolean;
  lang?: 'zh' | 'en';
}

export interface ZoteroExportSettings {
  pandocPath: string;
  outputDir: string;
  templatePath: string;
  exportMode: ExportMode;
  crossref: CrossrefOptions;
  crossrefEn: CrossrefOptions;
  crossrefFilterPath: string;    // pandoc-crossref 路径（语言无关）
  cslStyleFile: string;
  lastCompareDocx: string;       // 上次用于修订对比的旧版 docx 路径
}

export function createDefaultSettings(): ZoteroExportSettings {
  return {
    pandocPath: "pandoc",
    outputDir: "",
    templatePath: "",
    exportMode: "bbt",
    crossref: {
      figPrefix: "图",
      tblPrefix: "表",
      eqnPrefix: "式",
      figureTitle: "图",
      tableTitle: "表",
      equationTitle: "式",
      chapDelim: "-",
      autoSectionLabels: true,
    },
    crossrefEn: {
      figPrefix: "Fig.",
      tblPrefix: "Tab.",
      eqnPrefix: "Eq.",
      figureTitle: "Figure",
      tableTitle: "Table",
      equationTitle: "Equation",
      chapDelim: ".",
      autoSectionLabels: true,
    },
    crossrefFilterPath: "",
    cslStyleFile: "apa",
    lastCompareDocx: "",
  };
}

export const DEFAULT_SETTINGS = createDefaultSettings();

function textDefinition(
  name: string,
  key: string,
  desc?: string,
  placeholder?: string
): SettingDefinition {
  return {
    name,
    desc,
    control: { type: "text", key, placeholder },
  };
}

function crossrefColumnDefinitions(
  prefix: "crossref" | "crossrefEn",
  isEnglish: boolean
): SettingDefinition[] {
  const f = isEnglish ? 'Fig.' : '图';
  const t = isEnglish ? 'Tab.' : '表';
  const e = isEnglish ? 'Eq.' : '式';
  const fTitle = isEnglish ? 'Figure' : '图';
  const tTitle = isEnglish ? 'Table' : '表';
  const eTitle = isEnglish ? 'Equation' : '式';

  const prefixFields: [string, StringCrossrefKey, string][] = [
    ['Figure prefix', 'figPrefix', f],
    ['Table prefix', 'tblPrefix', t],
    ['Equation prefix', 'eqnPrefix', e],
  ];
  const titleFields: [string, StringCrossrefKey, string][] = [
    ['Figure title', 'figureTitle', fTitle],
    ['Table title', 'tableTitle', tTitle],
    ['Equation title', 'equationTitle', eTitle],
  ];

  return [
    ...prefixFields.map(([label, key, placeholder]) =>
      textDefinition(label, `${prefix}.${key}`, undefined, placeholder)
    ),
    ...titleFields.map(([label, key, placeholder]) =>
      textDefinition(label, `${prefix}.${key}`, undefined, placeholder)
    ),
    textDefinition("Chapter delimiter", `${prefix}.chapDelim`, "章节分隔符", isEnglish ? '.' : '-'),
  ];
}

export class ZoteroExportSettingTab extends PluginSettingTab {
  plugin: ZoteroExportPlugin;

  constructor(app: App, plugin: ZoteroExportPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: "Wikilink to Zotero Word",
        desc: "将 [[wikilink]] 文献引用导出为 Word 中的 Zotero 活引文，或 Markdown 作者年份制脚注。",
        searchable: false,
      },
      {
        type: "group",
        heading: "导出设置",
        items: [
          {
            name: "Export mode",
            desc: "BBT: 依赖 Better BibTeX，活引文 + citekey 映射。Lite: 仅需 Zotero，直接用 8 位 itemKey。",
            control: {
              type: "dropdown",
              key: "exportMode",
              options: {
                bbt: "BBT (完整版)",
                lite: "Lite (无 BBT)",
              },
            },
          },
          textDefinition(
            "CSL style file (Markdown Footnotes)",
            "cslStyleFile",
            "CSL 样式文件路径（如 apa.csl、chicago-author-date.csl 或完整 URL）。用于 Markdown 脚注导出模式。",
            "apa.csl 或完整路径/URL"
          ),
          textDefinition(
            "Output directory",
            "outputDir",
            "导出目录（留空则与笔记同目录）",
            "(同笔记目录)"
          ),
          textDefinition(
            "Word template",
            "templatePath",
            "自定义 .docx 模板路径（留空使用默认模板）。模板中可预设页眉页脚、样式等。",
            "(默认模板)"
          ),
        ],
      },
      {
        type: "group",
        heading: "修订对比 (Word Track Changes)",
        items: [
          textDefinition(
            "上次比较的文件",
            "lastCompareDocx",
            "「导出为修订对比版」命令默认使用的旧版 docx 路径，导出弹窗中可临时更换。",
            "(尚未使用)"
          ),
        ],
      },
      {
        type: "group",
        heading: "高级设置",
        items: [
          textDefinition(
            "Pandoc path",
            "pandocPath",
            "Pandoc 可执行文件路径（已在 PATH 中则填 pandoc）",
            "pandoc"
          ),
        ],
      },
      {
        type: "group",
        heading: "图表交叉引用 (pandoc-crossref)",
        items: [
          textDefinition(
            "pandoc-crossref path",
            "crossrefFilterPath",
            "pandoc-crossref 可执行文件路径，需自行下载安装。如 D:/tools/pandoc-crossref.exe",
            "(空=不使用)"
          ),
          {
            name: "Auto section labels",
            desc: "自动为章节生成标签（用于交叉引用）",
            control: { type: "toggle", key: "autoSectionLabels" },
          },
        ],
      },
      {
        type: "group",
        heading: "图表交叉引用 · 中文",
        cls: "wikilink-zotword-xref-column",
        items: crossrefColumnDefinitions("crossref", false),
      },
      {
        type: "group",
        heading: "图表交叉引用 · English",
        cls: "wikilink-zotword-xref-column",
        items: crossrefColumnDefinitions("crossrefEn", true),
      },
    ];
  }

  getControlValue(key: string): unknown {
    const settings = this.plugin.settings;
    switch (key) {
      case "exportMode":
        return settings.exportMode;
      case "cslStyleFile":
        return settings.cslStyleFile;
      case "outputDir":
        return settings.outputDir;
      case "templatePath":
        return settings.templatePath;
      case "lastCompareDocx":
        return settings.lastCompareDocx;
      case "pandocPath":
        return settings.pandocPath;
      case "crossrefFilterPath":
        return settings.crossrefFilterPath;
      case "autoSectionLabels":
        return settings.crossref.autoSectionLabels;
      default:
        break;
    }
    if (key.startsWith("crossref.")) {
      const field = key.slice("crossref.".length);
      return isStringCrossrefKey(field) ? settings.crossref[field] : undefined;
    }
    if (key.startsWith("crossrefEn.")) {
      const field = key.slice("crossrefEn.".length);
      return isStringCrossrefKey(field) ? settings.crossrefEn[field] : undefined;
    }
    return undefined;
  }

  setControlValue(key: string, value: unknown): void {
    const settings = this.plugin.settings;
    let changed = false;

    if (key.startsWith("crossref.")) {
      const field = key.slice("crossref.".length);
      if (typeof value === "string" && isStringCrossrefKey(field)) {
        settings.crossref[field] = value;
        changed = true;
      }
    } else if (key.startsWith("crossrefEn.")) {
      const field = key.slice("crossrefEn.".length);
      if (typeof value === "string" && isStringCrossrefKey(field)) {
        settings.crossrefEn[field] = value;
        changed = true;
      }
    } else {
      switch (key) {
        case "exportMode":
          if (value === "bbt" || value === "lite") {
            settings.exportMode = value;
            changed = true;
          }
          break;
        case "cslStyleFile":
          if (typeof value === "string") {
            settings.cslStyleFile = value;
            changed = true;
          }
          break;
        case "outputDir":
          if (typeof value === "string") {
            settings.outputDir = value;
            changed = true;
          }
          break;
        case "templatePath":
          if (typeof value === "string") {
            settings.templatePath = value;
            changed = true;
          }
          break;
        case "lastCompareDocx":
          if (typeof value === "string") {
            settings.lastCompareDocx = value;
            changed = true;
          }
          break;
        case "pandocPath":
          if (typeof value === "string") {
            settings.pandocPath = value;
            changed = true;
          }
          break;
        case "crossrefFilterPath":
          if (typeof value === "string") {
            settings.crossrefFilterPath = value;
            changed = true;
          }
          break;
        case "autoSectionLabels":
          if (typeof value === "boolean") {
            settings.crossref.autoSectionLabels = value;
            settings.crossrefEn.autoSectionLabels = value;
            changed = true;
          }
          break;
        default:
          break;
      }
    }

    if (changed) this.plugin.scheduleSave();
  }
}
