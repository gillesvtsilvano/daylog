import { useEffect, useRef, useState } from "react";
import {
  EditorSelection,
  EditorState,
  StateField,
  type Extension,
  type Range,
  type StateCommand,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  keymap,
  placeholder,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import {
  autocompletion,
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import hljs from "highlight.js";
import {
  attachFileToNote,
  completeGitPaths,
  isTauriRuntime,
  listAvailableBrowsers,
  listShellOptions,
  openAttachmentExternally,
  openExternalUrl,
  pickFileToAttach,
  pickGitRepoFolder,
  readNoteAttachmentText,
  resolveNoteAssetUrl,
  savePastedImage,
} from "../api/tauri";
import type {
  BrowserProfile,
  GitPathSuggestion,
  RecentGitRepo,
  ShellOption,
  SystemApp,
  TagCount,
} from "../types";
import { filterRecentGitRepos, loadRecentGitRepos } from "../utils/git";
import { FALLBACK_SHELL_OPTIONS } from "../utils/shellHistory";
import { BrowserHistoryModal } from "./BrowserHistoryModal";
import { GitCommitsModal } from "./GitCommitsModal";
import { ShellHistoryModal } from "./ShellHistoryModal";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"]);
const CODE_EXT_LANG: Record<string, string> = {
  rs: "rust",
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  py: "python",
  go: "go",
  java: "java",
  kt: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  sql: "sql",
  json: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  xml: "xml",
  html: "html",
  css: "css",
  scss: "scss",
  md: "markdown",
  txt: "plaintext",
  log: "plaintext",
};

const SNIPPET_LANGUAGES = [
  { label: "typescript", detail: "Bloco TypeScript" },
  { label: "javascript", detail: "Bloco JavaScript" },
  { label: "python", detail: "Bloco Python" },
  { label: "rust", detail: "Bloco Rust" },
  { label: "bash", detail: "Bloco Shell / Bash" },
  { label: "sql", detail: "Bloco SQL" },
  { label: "json", detail: "Bloco JSON" },
  { label: "yaml", detail: "Bloco YAML" },
  { label: "html", detail: "Bloco HTML" },
  { label: "css", detail: "Bloco CSS" },
];

function getExt(path: string): string {
  const clean = path.split("?")[0].split("#")[0];
  const idx = clean.lastIndexOf(".");
  return idx >= 0 ? clean.slice(idx + 1).toLowerCase() : "";
}

class ImageEmbedWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly relPath: string
  ) {
    super();
  }

  eq(other: ImageEmbedWidget): boolean {
    return this.alt === other.alt && this.relPath === other.relPath;
  }

  toDOM(): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.className = "cm-lp-image-card";

    const img = document.createElement("img");
    img.alt = this.alt || this.relPath;
    img.loading = "lazy";

    if (this.relPath.startsWith("data:") || this.relPath.startsWith("http")) {
      img.src = this.relPath;
    } else if (isTauriRuntime()) {
      resolveNoteAssetUrl(this.relPath)
        .then((url) => {
          img.src = url;
        })
        .catch(() => {
          img.alt = `Imagem não encontrada: ${this.relPath}`;
        });
    }

    const caption = document.createElement("div");
    caption.className = "cm-lp-image-caption";
    const left = document.createElement("span");
    left.textContent = this.alt || this.relPath;
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "chip-btn";
    openBtn.textContent = "Abrir imagem";
    openBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (isTauriRuntime() && !this.relPath.startsWith("data:")) {
        void openAttachmentExternally(this.relPath);
      }
    };
    caption.append(left, openBtn);
    wrapper.append(img, caption);
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class CodeBlockWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly language: string,
    readonly title?: string,
    readonly relPath?: string
  ) {
    super();
  }

  eq(other: CodeBlockWidget): boolean {
    return (
      this.code === other.code &&
      this.language === other.language &&
      this.title === other.title &&
      this.relPath === other.relPath
    );
  }

  toDOM(): HTMLElement {
    const card = document.createElement("div");
    card.className = "cm-lp-code-card";

    const header = document.createElement("div");
    header.className = "cm-lp-code-header";

    const label = document.createElement("span");
    label.textContent = this.title
      ? `${this.title} · ${(this.language || "code").toUpperCase()}`
      : (this.language || "code").toUpperCase();

    const actions = document.createElement("div");
    actions.style.display = "flex";
    actions.style.gap = "6px";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "chip-btn";
    copyBtn.textContent = "Copiar";
    copyBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard.writeText(this.code);
      copyBtn.textContent = "Copiado!";
      setTimeout(() => {
        copyBtn.textContent = "Copiar";
      }, 1200);
    };
    actions.appendChild(copyBtn);

    if (this.relPath && isTauriRuntime()) {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "chip-btn";
      openBtn.textContent = "Abrir arquivo";
      openBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        void openAttachmentExternally(this.relPath!);
      };
      actions.appendChild(openBtn);
    }

    header.append(label, actions);

    const pre = document.createElement("pre");
    const codeEl = document.createElement("code");
    codeEl.className = "hljs";

    const renderCode = (text: string) => {
      try {
        if (this.language && hljs.getLanguage(this.language)) {
          codeEl.innerHTML = hljs.highlight(text, { language: this.language }).value;
        } else {
          codeEl.innerHTML = hljs.highlightAuto(text).value;
        }
      } catch {
        codeEl.textContent = text;
      }
    };

    if (this.relPath && !this.code && isTauriRuntime()) {
      codeEl.textContent = "Carregando arquivo...";
      readNoteAttachmentText(this.relPath)
        .then((content) => {
          renderCode(content);
          copyBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            void navigator.clipboard.writeText(content);
            copyBtn.textContent = "Copiado!";
            setTimeout(() => {
              copyBtn.textContent = "Copiar";
            }, 1200);
          };
        })
        .catch((err) => {
          codeEl.textContent = String(err);
        });
    } else {
      renderCode(this.code);
    }

    pre.appendChild(codeEl);
    card.append(header, pre);
    return card;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class ChipWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly kind: "app" | "file",
    readonly relPath?: string
  ) {
    super();
  }

  eq(other: ChipWidget): boolean {
    return (
      this.label === other.label &&
      this.kind === other.kind &&
      this.relPath === other.relPath
    );
  }

  toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = this.kind === "app" ? "cm-lp-app-chip" : "cm-lp-file-chip";
    el.textContent = this.kind === "app" ? `@ ${this.label}` : `📎 ${this.label}`;
    if (this.kind === "file" && this.relPath && isTauriRuntime()) {
      el.title = `Abrir ${this.relPath}`;
      el.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        void openAttachmentExternally(this.relPath!);
      };
    }
    return el;
  }
}

class TaskCheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly bracketFrom: number
  ) {
    super();
  }

  eq(other: TaskCheckboxWidget): boolean {
    return this.checked === other.checked && this.bracketFrom === other.bracketFrom;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement("span");
    wrapper.className = "cm-lp-task-wrap";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "cm-lp-task-checkbox";
    input.checked = this.checked;
    input.setAttribute(
      "aria-label",
      this.checked ? "Marcar tarefa como pendente" : "Marcar tarefa como concluída"
    );

    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    input.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const pos = this.bracketFrom;
      const current = view.state.doc.sliceString(pos, pos + 3);
      if (current === "[ ]" || current === "[x]" || current === "[X]") {
        const next = this.checked ? "[ ]" : "[x]";
        view.dispatch({
          changes: { from: pos, to: pos + 3, insert: next },
        });
      }
    });

    wrapper.appendChild(input);
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

class BulletWidget extends WidgetType {
  constructor(readonly depth: number) {
    super();
  }

  eq(other: BulletWidget): boolean {
    return this.depth === other.depth;
  }

  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = "cm-lp-bullet";
    span.setAttribute("aria-hidden", "true");
    span.textContent = this.depth === 0 ? "•" : this.depth === 1 ? "◦" : "▪";
    return span;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-hr-wrap";
    const hr = document.createElement("hr");
    hr.className = "cm-lp-hr";
    wrap.appendChild(hr);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

type TableAlignment = "left" | "center" | "right" | null;

function parseMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim();
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return stripped.split("|").map((cell) => cell.trim());
}

function appendInlineTableCellNodes(parent: HTMLElement, text: string): void {
  const tokenRe =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*(?!\s)[^*\n]+(?<!\s)\*)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    const token = match[0];
    if (token.startsWith("`")) {
      const code = document.createElement("code");
      code.className = "cm-lp-inline-code";
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith("~~")) {
      const del = document.createElement("del");
      del.textContent = token.slice(2, -2);
      parent.appendChild(del);
    } else if (token.startsWith("*")) {
      const em = document.createElement("em");
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    }
    lastIdx = match.index + token.length;
  }
  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

class TableWidget extends WidgetType {
  constructor(
    readonly headers: string[],
    readonly alignments: TableAlignment[],
    readonly rows: string[][]
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return (
      this.headers.length === other.headers.length &&
      this.rows.length === other.rows.length &&
      this.headers.every((h, i) => h === other.headers[i]) &&
      this.alignments.every((a, i) => a === other.alignments[i]) &&
      this.rows.every(
        (r, ri) =>
          r.length === other.rows[ri].length &&
          r.every((cell, ci) => cell === other.rows[ri][ci])
      )
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "cm-lp-table-wrap";

    const table = document.createElement("table");
    table.className = "cm-lp-table";

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    this.headers.forEach((header, idx) => {
      const th = document.createElement("th");
      const align = this.alignments[idx];
      if (align) th.style.textAlign = align;
      appendInlineTableCellNodes(th, header);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    if (this.rows.length > 0) {
      const tbody = document.createElement("tbody");
      for (const row of this.rows) {
        const tr = document.createElement("tr");
        for (let idx = 0; idx < this.headers.length; idx++) {
          const td = document.createElement("td");
          const align = this.alignments[idx];
          if (align) td.style.textAlign = align;
          appendInlineTableCellNodes(td, row[idx] ?? "");
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
    }

    wrap.appendChild(table);
    return wrap;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

function selectionTouchesPrefix(
  sel: { from: number; to: number; empty: boolean },
  from: number,
  to: number
): boolean {
  if (sel.empty) {
    return sel.from >= from && sel.from < to;
  }
  return sel.from < to && sel.to > from;
}

function selectionTouchesInline(
  sel: { from: number; to: number },
  from: number,
  to: number
): boolean {
  return sel.from <= to && sel.to >= from;
}

function overlapsAny(
  intervals: ReadonlyArray<readonly [number, number]>,
  from: number,
  to: number
): boolean {
  for (const [iFrom, iTo] of intervals) {
    if (from < iTo && to > iFrom) return true;
  }
  return false;
}

const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const TABLE_SINGLE_COL_SEP_RE = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;
const HR_RE = /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/;

export function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  const doc = state.doc;
  const sel = state.selection.main;
  const cursorFromLine = doc.lineAt(sel.from).number;
  const cursorToLine = doc.lineAt(sel.to).number;

  const ranges: Range<Decoration>[] = [];
  const replacedIntervals: Array<[number, number]> = [];

  const addReplace = (from: number, to: number, deco: Decoration): boolean => {
    if (from >= to || overlapsAny(replacedIntervals, from, to)) return false;
    replacedIntervals.push([from, to]);
    ranges.push(deco.range(from, to));
    return true;
  };

  const addMark = (
    from: number,
    to: number,
    className: string,
    attributes?: Record<string, string>
  ) => {
    if (from >= to) return;
    ranges.push(
      Decoration.mark(attributes ? { class: className, attributes } : { class: className }).range(
        from,
        to
      )
    );
  };

  // 1) Detectar blocos cercados de código (```lang ... ``` ou ~~~lang ... ~~~)
  const fencedRanges: Array<{ startLine: number; endLine: number; lang: string }> = [];
  let inFence = false;
  let fenceStart = 0;
  let fenceLang = "";
  let fenceMarkerChar = "";
  let fenceMarkerLen = 0;

  for (let ln = 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    const fenceMatch = /^\s*(`{3,}|~{3,})(.*)$/.exec(text);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const rest = fenceMatch[2].trim();
      if (!inFence) {
        inFence = true;
        fenceStart = ln;
        fenceMarkerChar = marker[0];
        fenceMarkerLen = marker.length;
        fenceLang = rest;
      } else if (
        marker[0] === fenceMarkerChar &&
        marker.length >= fenceMarkerLen &&
        rest === ""
      ) {
        fencedRanges.push({ startLine: fenceStart, endLine: ln, lang: fenceLang });
        inFence = false;
      }
    }
  }

  const linesInsideFence = new Set<number>();
  for (const fence of fencedRanges) {
    const cursorInFence =
      cursorFromLine <= fence.endLine && cursorToLine >= fence.startLine;
    for (let ln = fence.startLine; ln <= fence.endLine; ln++) {
      linesInsideFence.add(ln);
    }
    if (!cursorInFence) {
      const fromPos = doc.line(fence.startLine).from;
      const toPos = doc.line(fence.endLine).to;
      const codeLines: string[] = [];
      for (let ln = fence.startLine + 1; ln < fence.endLine; ln++) {
        codeLines.push(doc.line(ln).text);
      }
      addReplace(
        fromPos,
        toPos,
        Decoration.replace({
          widget: new CodeBlockWidget(codeLines.join("\n"), fence.lang),
          block: true,
        })
      );
    } else {
      for (let ln = fence.startLine; ln <= fence.endLine; ln++) {
        const line = doc.line(ln);
        ranges.push(Decoration.line({ class: "cm-lp-code-line" }).range(line.from));
      }
    }
  }

  // 2) Detectar tabelas Markdown GFM fora de blocos de código
  const linesInsideTable = new Set<number>();
  for (let ln = 1; ln < doc.lines; ln++) {
    if (linesInsideFence.has(ln) || linesInsideFence.has(ln + 1)) continue;
    const headerText = doc.line(ln).text;
    const sepText = doc.line(ln + 1).text;
    if (
      headerText.includes("|") &&
      (TABLE_SEP_RE.test(sepText) || TABLE_SINGLE_COL_SEP_RE.test(sepText))
    ) {
      const headers = parseMarkdownTableRow(headerText);
      const sepCells = parseMarkdownTableRow(sepText);
      if (headers.length > 0 && headers.length === sepCells.length) {
        const alignments: TableAlignment[] = sepCells.map((cell) => {
          const left = cell.startsWith(":");
          const right = cell.endsWith(":");
          if (left && right) return "center";
          if (right) return "right";
          if (left) return "left";
          return null;
        });
        const rows: string[][] = [];
        let endLn = ln + 1;
        while (endLn + 1 <= doc.lines && !linesInsideFence.has(endLn + 1)) {
          const nextText = doc.line(endLn + 1).text;
          if (!nextText.trim() || !nextText.includes("|")) break;
          rows.push(parseMarkdownTableRow(nextText));
          endLn++;
        }

        const cursorInTable = cursorFromLine <= endLn && cursorToLine >= ln;
        if (!cursorInTable) {
          for (let tLn = ln; tLn <= endLn; tLn++) {
            linesInsideTable.add(tLn);
          }
          addReplace(
            doc.line(ln).from,
            doc.line(endLn).to,
            Decoration.replace({
              widget: new TableWidget(headers, alignments, rows),
              block: true,
            })
          );
        }
        ln = endLn;
      }
    }
  }

  // 3) Percorrer linhas fora de blocos de código e tabelas colapsadas
  const embedRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const inlineCodeRe = /`([^`\n]+)`/g;
  const fileLinkRe = /\[@arquivo:([^\]]+)\]\(([^)]+)\)/g;
  const appBracketRe = /@app\[([^\]]+)\]/g;
  const linkRe = /(?<!!)\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  const boldItalicRe = /(\*\*\*|___)(?!\s)(.+?)(?<!\s)\1/g;
  const boldRe =
    /(?<!\*)(\*\*)(?!\*|\s)(.+?)(?<!\s)\1(?!\*)|(?<![\p{L}\p{N}_])(__)(?!_|\s)(.+?)(?<!\s)\3(?![\p{L}\p{N}_])/gu;
  const strikeRe = /(~~)(?!\s)(.+?)(?<!\s)\1/g;
  const italicRe =
    /(?<!\*)(\*)(?!\*|\s)([^*\n]+?)(?<!\s)\1(?!\*)|(?<![\p{L}\p{N}_])(_)(?!_|\s)([^_\n]+?)(?<!\s)\3(?![\p{L}\p{N}_])/gu;
  const tagRe = /(^|[\s(\[,;])(#[\p{L}\p{N}_/-]{1,64})/gu;

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (linesInsideFence.has(ln) || linesInsideTable.has(ln)) continue;
    const line = doc.line(ln);
    const text = line.text;
    const isCursorLine = ln >= cursorFromLine && ln <= cursorToLine;

    // Imagens e arquivos de código embarcados em linha própria: ![alt](path)
    embedRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    let lineReplacedByBlock = false;
    while ((m = embedRe.exec(text)) !== null) {
      const alt = m[1];
      const relPath = m[2];
      const ext = getExt(relPath);
      const isImg = IMAGE_EXTS.has(ext) || relPath.startsWith("data:image/");
      const codeLang = CODE_EXT_LANG[ext];

      if (!isCursorLine && m[0].length === text.trim().length && (isImg || codeLang)) {
        const widget = isImg
          ? new ImageEmbedWidget(alt, relPath)
          : new CodeBlockWidget("", codeLang, alt || relPath.split("/").pop(), relPath);
        addReplace(line.from, line.to, Decoration.replace({ widget, block: true }));
        lineReplacedByBlock = true;
        break;
      }
    }
    if (lineReplacedByBlock) continue;

    // Linha horizontal (---, ***, ___)
    if (HR_RE.test(text)) {
      if (!isCursorLine) {
        addReplace(line.from, line.to, Decoration.replace({ widget: new HrWidget(), block: true }));
        continue;
      } else {
        addMark(line.from, line.to, "cm-lp-md-mark");
        continue;
      }
    }

    let inlineStartOffset = 0;

    // Cabeçalhos H1..H6 (# .. ######)
    const hMatch = /^(#{1,6})(\s+)/.exec(text);
    if (hMatch) {
      const level = hMatch[1].length;
      const prefixFrom = line.from;
      const prefixTo = line.from + hMatch[0].length;
      inlineStartOffset = hMatch[0].length;
      ranges.push(Decoration.line({ class: `cm-lp-h${level}` }).range(line.from));
      if (!selectionTouchesPrefix(sel, prefixFrom, prefixTo)) {
        addReplace(prefixFrom, prefixTo, Decoration.replace({}));
      } else {
        addMark(prefixFrom, prefixFrom + level, "cm-lp-md-mark");
      }
    } else {
      // Citação (> texto)
      const quoteMatch = /^(\s*)(>(?:\s*>)*\s+)/.exec(text);
      if (quoteMatch) {
        const markerFrom = line.from + quoteMatch[1].length;
        const markerTo = line.from + quoteMatch[0].length;
        inlineStartOffset = quoteMatch[0].length;
        ranges.push(Decoration.line({ class: "cm-lp-blockquote" }).range(line.from));
        if (!selectionTouchesPrefix(sel, markerFrom, markerTo)) {
          addReplace(markerFrom, markerTo, Decoration.replace({}));
        } else {
          addMark(markerFrom, markerTo, "cm-lp-md-mark");
        }
      } else {
        // Lista de tarefas (- [ ] item / - [x] item)
        const taskMatch = /^(\s*)([-*+]\s+\[([ xX])\])(\s+|$)/.exec(text);
        if (taskMatch && (taskMatch[4].length > 0 || !isCursorLine)) {
          const indentLen = taskMatch[1].length;
          const markerText = taskMatch[2];
          const checked = taskMatch[3].toLowerCase() === "x";
          const hasTrailingSpace = taskMatch[4].length > 0;
          const markerFrom = line.from + indentLen;
          const markerTo = markerFrom + markerText.length + (hasTrailingSpace ? 1 : 0);
          const bracketFrom = markerFrom + markerText.indexOf("[");
          inlineStartOffset = indentLen + markerText.length + taskMatch[4].length;

          ranges.push(
            Decoration.line({
              class: checked
                ? "cm-lp-list-item cm-lp-task-item cm-lp-task-done"
                : "cm-lp-list-item cm-lp-task-item",
            }).range(line.from)
          );

          if (!selectionTouchesPrefix(sel, markerFrom, markerTo)) {
            addReplace(
              markerFrom,
              markerTo,
              Decoration.replace({ widget: new TaskCheckboxWidget(checked, bracketFrom) })
            );
          } else {
            addMark(markerFrom, markerFrom + markerText.length, "cm-lp-md-mark");
          }

          if (checked && line.from + inlineStartOffset < line.to) {
            addMark(line.from + inlineStartOffset, line.to, "cm-lp-task-done-text");
          }
        } else {
          // Lista com marcadores (- item, * item, + item)
          const bulletMatch = /^(\s*)([-*+])(\s+)/.exec(text);
          if (bulletMatch) {
            const indentLen = bulletMatch[1].length;
            const depth = Math.floor(indentLen / 2);
            const markerFrom = line.from + indentLen;
            const markerTo = markerFrom + 2; // marcador + 1 espaço
            inlineStartOffset = indentLen + 1 + bulletMatch[3].length;
            ranges.push(Decoration.line({ class: "cm-lp-list-item" }).range(line.from));
            if (!selectionTouchesPrefix(sel, markerFrom, markerTo)) {
              addReplace(
                markerFrom,
                markerTo,
                Decoration.replace({ widget: new BulletWidget(depth) })
              );
            } else {
              addMark(markerFrom, markerFrom + 1, "cm-lp-md-mark");
            }
          } else {
            // Lista numerada (1. item)
            const orderedMatch = /^(\s*)(\d+\.)(\s+)/.exec(text);
            if (orderedMatch) {
              const markerFrom = line.from + orderedMatch[1].length;
              const markerTo = markerFrom + orderedMatch[2].length;
              inlineStartOffset = orderedMatch[0].length;
              ranges.push(Decoration.line({ class: "cm-lp-list-item" }).range(line.from));
              addMark(markerFrom, markerTo, "cm-lp-ordered-mark");
            }
          }
        }
      }
    }

    // Formatação inline no conteúdo da linha
    const inlineText = text.slice(inlineStartOffset);
    const base = line.from + inlineStartOffset;
    const excludedInline: Array<[number, number]> = [];

    // a) Código inline (`code`)
    inlineCodeRe.lastIndex = 0;
    while ((m = inlineCodeRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      excludedInline.push([from, to]);
      addMark(from + 1, to - 1, "cm-lp-inline-code");
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, from + 1, Decoration.replace({}));
        addReplace(to - 1, to, Decoration.replace({}));
      } else {
        addMark(from, from + 1, "cm-lp-md-mark");
        addMark(to - 1, to, "cm-lp-md-mark");
      }
    }

    // b) [@arquivo:nome](assets/...)
    fileLinkRe.lastIndex = 0;
    while ((m = fileLinkRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (overlapsAny(excludedInline, from, to)) continue;
      excludedInline.push([from, to]);
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(
          from,
          to,
          Decoration.replace({ widget: new ChipWidget(m[1], "file", m[2]) })
        );
      } else {
        addMark(from, to, "cm-lp-md-mark");
      }
    }

    // c) @app[Nome]
    appBracketRe.lastIndex = 0;
    while ((m = appBracketRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (overlapsAny(excludedInline, from, to)) continue;
      excludedInline.push([from, to]);
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, to, Decoration.replace({ widget: new ChipWidget(m[1], "app") }));
      } else {
        addMark(from, to, "cm-lp-md-mark");
      }
    }

    // d) Links Markdown ([texto](url))
    linkRe.lastIndex = 0;
    while ((m = linkRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (overlapsAny(excludedInline, from, to)) continue;
      const label = m[1];
      const url = m[2];
      const labelFrom = from + 1;
      const labelTo = labelFrom + label.length;
      excludedInline.push([from, labelFrom], [labelTo, to]);
      addMark(labelFrom, labelTo, "cm-lp-link", {
        "data-href": url,
        title: `⌘+Clique para abrir: ${url}`,
      });
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, labelFrom, Decoration.replace({}));
        addReplace(labelTo, to, Decoration.replace({}));
      } else {
        addMark(from, labelFrom, "cm-lp-md-mark");
        addMark(labelTo, to, "cm-lp-md-mark");
      }
    }

    // e) Negrito + Itálico (***texto*** ou ___texto___)
    boldItalicRe.lastIndex = 0;
    while ((m = boldItalicRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (
        overlapsAny(excludedInline, from, from + 3) ||
        overlapsAny(excludedInline, to - 3, to)
      ) {
        continue;
      }
      excludedInline.push([from, from + 3], [to - 3, to]);
      addMark(from + 3, to - 3, "cm-lp-bold-italic");
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, from + 3, Decoration.replace({}));
        addReplace(to - 3, to, Decoration.replace({}));
      } else {
        addMark(from, from + 3, "cm-lp-md-mark");
        addMark(to - 3, to, "cm-lp-md-mark");
      }
    }

    // f) Negrito (**texto** ou __texto__)
    boldRe.lastIndex = 0;
    while ((m = boldRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (
        overlapsAny(excludedInline, from, from + 2) ||
        overlapsAny(excludedInline, to - 2, to)
      ) {
        continue;
      }
      excludedInline.push([from, from + 2], [to - 2, to]);
      addMark(from + 2, to - 2, "cm-lp-bold");
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, from + 2, Decoration.replace({}));
        addReplace(to - 2, to, Decoration.replace({}));
      } else {
        addMark(from, from + 2, "cm-lp-md-mark");
        addMark(to - 2, to, "cm-lp-md-mark");
      }
    }

    // g) Tachado (~~texto~~)
    strikeRe.lastIndex = 0;
    while ((m = strikeRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (
        overlapsAny(excludedInline, from, from + 2) ||
        overlapsAny(excludedInline, to - 2, to)
      ) {
        continue;
      }
      excludedInline.push([from, from + 2], [to - 2, to]);
      addMark(from + 2, to - 2, "cm-lp-strike");
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, from + 2, Decoration.replace({}));
        addReplace(to - 2, to, Decoration.replace({}));
      } else {
        addMark(from, from + 2, "cm-lp-md-mark");
        addMark(to - 2, to, "cm-lp-md-mark");
      }
    }

    // h) Itálico (*texto* ou _texto_)
    italicRe.lastIndex = 0;
    while ((m = italicRe.exec(inlineText)) !== null) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (
        overlapsAny(excludedInline, from, from + 1) ||
        overlapsAny(excludedInline, to - 1, to)
      ) {
        continue;
      }
      excludedInline.push([from, from + 1], [to - 1, to]);
      addMark(from + 1, to - 1, "cm-lp-italic");
      if (!selectionTouchesInline(sel, from, to)) {
        addReplace(from, from + 1, Decoration.replace({}));
        addReplace(to - 1, to, Decoration.replace({}));
      } else {
        addMark(from, from + 1, "cm-lp-md-mark");
        addMark(to - 1, to, "cm-lp-md-mark");
      }
    }

    // i) #tags
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(inlineText)) !== null) {
      const start = base + m.index + m[1].length;
      const end = start + m[2].length;
      if (overlapsAny(excludedInline, start, end)) continue;
      addMark(start, end, "cm-lp-tag");
    }
  }

  return Decoration.set(ranges, true);
}

/**
 * StateField obrigatório no CodeMirror 6 para decorações `block: true`
 * (imagens embarcadas, prints, tabelas, divisores e blocos de código cercados).
 * ViewPlugins lançam erro ao fornecer decorações de bloco.
 */
export const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildLivePreviewDecorations(state);
  },
  update(decorations, tr) {
    if (tr.docChanged || tr.selection) {
      return buildLivePreviewDecorations(tr.state);
    }
    return decorations;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function toggleInlineWrap(marker: string): StateCommand {
  return ({ state, dispatch }) => {
    const sel = state.selection.main;
    const len = marker.length;
    const before = state.doc.sliceString(Math.max(0, sel.from - len), sel.from);
    const after = state.doc.sliceString(sel.to, Math.min(state.doc.length, sel.to + len));

    if (before === marker && after === marker) {
      dispatch(
        state.update({
          changes: [
            { from: sel.from - len, to: sel.from, insert: "" },
            { from: sel.to, to: sel.to + len, insert: "" },
          ],
          selection: EditorSelection.range(sel.from - len, sel.to - len),
        })
      );
      return true;
    }

    const selected = state.doc.sliceString(sel.from, sel.to);
    dispatch(
      state.update({
        changes: { from: sel.from, to: sel.to, insert: `${marker}${selected}${marker}` },
        selection: EditorSelection.range(sel.from + len, sel.to + len),
      })
    );
    return true;
  };
}

const markdownFormatKeymap = keymap.of([
  { key: "Mod-b", run: toggleInlineWrap("**") },
  { key: "Mod-i", run: toggleInlineWrap("*") },
  { key: "Mod-Shift-x", run: toggleInlineWrap("~~") },
  { key: "Mod-`", run: toggleInlineWrap("`") },
]);

let cachedAvailableBrowsers: BrowserProfile[] | null = null;
let cachedShellOptions: ShellOption[] | null = null;

export function buildShellAutocompleteOptions(
  shellOptions: ShellOption[],
  onSelectShell: (shell: string | null, from: number, to: number) => void
): Completion[] {
  const effective = shellOptions.length > 0 ? shellOptions : FALLBACK_SHELL_OPTIONS;
  const defaultShell = effective.find((opt) => opt.isDefault) ?? effective[0];

  const defaultEntry: Completion = {
    label: "@shell",
    detail: `Histórico do shell padrão (${defaultShell.label}) na data da nota`,
    type: "keyword",
    boost: 96,
    apply: (_view, _completion, from, to) => {
      onSelectShell(null, from, to);
    },
  };

  const specificEntries: Completion[] = effective.map((opt) => ({
    label: `@shell:${opt.name}`,
    detail: opt.isDefault
      ? `Histórico do ${opt.label} na data da nota (padrão)`
      : opt.detected
        ? `Histórico do ${opt.label} na data da nota`
        : `Histórico do ${opt.label}`,
    type: "keyword",
    boost: opt.isDefault ? 93 : opt.detected ? 89 : 75,
    apply: (_view, _completion, from, to) => {
      onSelectShell(opt.name, from, to);
    },
  }));

  return [defaultEntry, ...specificEntries];
}

export function formatBrowserCompletionLabel(browser: BrowserProfile): string {
  const base = browser.profileName
    ? `${browser.browserName} (${browser.profileName})`
    : browser.browserName;
  return `@browser:${base}`;
}

export function buildBrowserAutocompleteOptions(
  browsers: BrowserProfile[],
  onSelectBrowser: (browser: BrowserProfile, from: number, to: number) => void,
  onUnavailable: (from: number, to: number) => void
): Completion[] {
  if (browsers.length === 0) {
    return [
      {
        label: "@browser:",
        detail: "Nenhum navegador compatível detectado",
        type: "keyword",
        boost: 85,
        apply: (_view, _completion, from, to) => {
          onUnavailable(from, to);
        },
      },
    ];
  }

  return browsers.map(
    (browser): Completion => ({
      label: formatBrowserCompletionLabel(browser),
      detail: browser.accessible
        ? "Sites acessados no dia da nota"
        : "Requer Acesso Total ao Disco",
      type: "keyword",
      boost: 85,
      apply: (_view, _completion, from, to) => {
        onSelectBrowser(browser, from, to);
      },
    })
  );
}

export function buildGitPathAutocompleteOptions(
  suggestions: GitPathSuggestion[],
  recentRepos: RecentGitRepo[],
  rawQuery: string,
  callbacks: {
    onSelectRepo: (repoPath: string, from: number, to: number) => void;
    onSelectFolder: (view: EditorView, folderPath: string, from: number, to: number) => void;
    onPickFolderDialog: (from: number, to: number) => void;
  }
): Completion[] {
  const options: Completion[] = [];
  const seenResolved = new Set<string>();
  const trimmed = rawQuery.trim();
  const isPathQuery =
    trimmed.startsWith("~") ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    /^[a-zA-Z]:/.test(trimmed);

  // Repositórios recentes aparecem primeiro quando a busca é vazia ou por nome curto
  if (!isPathQuery) {
    const matchedRecents = filterRecentGitRepos(recentRepos, trimmed);
    for (const repo of matchedRecents) {
      if (seenResolved.has(repo.repoRoot)) continue;
      seenResolved.add(repo.repoRoot);
      options.push({
        label: `@git:${repo.repoRoot}`,
        displayLabel: `@git:${repo.repoRoot}`,
        detail: `Recente · ${repo.projectName}`,
        type: "class",
        boost: 98,
        apply: (_view, _completion, from, to) => {
          callbacks.onSelectRepo(repo.repoRoot, from, to);
        },
      });
    }
  }

  for (const item of suggestions) {
    if (seenResolved.has(item.resolvedPath)) continue;
    seenResolved.add(item.resolvedPath);
    if (item.isGitRepo) {
      options.push({
        label: `@git:${item.path}`,
        displayLabel: `@git:${item.path}`,
        detail: "Repositório Git · ver commits",
        type: "class",
        boost: 95,
        apply: (_view, _completion, from, to) => {
          callbacks.onSelectRepo(item.resolvedPath, from, to);
        },
      });
    } else {
      options.push({
        label: `@git:${item.path}`,
        displayLabel: `@git:${item.path}`,
        detail: "Pasta · navegar",
        type: "file",
        boost: 70,
        apply: (view, _completion, from, to) => {
          callbacks.onSelectFolder(view, item.path, from, to);
        },
      });
    }
  }

  options.push({
    label: "@git:escolher-pasta",
    displayLabel: "@git: Escolher pasta...",
    detail: "Abrir seletor de diretório do sistema",
    type: "keyword",
    boost: 10,
    apply: (_view, _completion, from, to) => {
      callbacks.onPickFolderDialog(from, to);
    },
  });

  return options;
}

interface MarkdownEditorProps {
  date: string;
  value: string;
  onChange: (nextValue: string) => void;
  tags: TagCount[];
  systemApps: SystemApp[];
  onNotify: (message: string) => void;
  spellCheck?: boolean;
  placeholderText?: string;
  focusSignal?: number;
  gitPickerSignal?: number;
}

export function MarkdownEditor({
  date,
  value,
  onChange,
  tags,
  systemApps,
  onNotify,
  spellCheck = true,
  placeholderText,
  focusSignal,
  gitPickerSignal,
}: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const pendingBrowserInsertPosRef = useRef<number | null>(null);
  const pendingGitInsertPosRef = useRef<number | null>(null);
  const pendingShellInsertPosRef = useRef<number | null>(null);
  const [availableBrowsers, setAvailableBrowsers] = useState<BrowserProfile[]>(
    () => cachedAvailableBrowsers ?? []
  );
  const [shellOptions, setShellOptions] = useState<ShellOption[]>(
    () => cachedShellOptions ?? FALLBACK_SHELL_OPTIONS
  );
  const [selectedBrowser, setSelectedBrowser] = useState<BrowserProfile | null>(null);
  const [gitModalOpen, setGitModalOpen] = useState(false);
  const [gitInitialRepoPath, setGitInitialRepoPath] = useState<string | null>(null);
  const [shellHistoryModalState, setShellHistoryModalState] = useState<{
    open: boolean;
    initialShell: string | null;
  }>({ open: false, initialShell: null });
  const latestProps = useRef({
    date,
    onChange,
    tags,
    systemApps,
    availableBrowsers,
    shellOptions,
    onNotify,
  });
  latestProps.current = {
    date,
    onChange,
    tags,
    systemApps,
    availableBrowsers,
    shellOptions,
    onNotify,
  };

  const openGitModalWithPath = (repoPath: string | null, insertPos?: number) => {
    const view = viewRef.current;
    pendingGitInsertPosRef.current =
      insertPos !== undefined ? insertPos : (view?.state.selection.main.head ?? null);
    setGitInitialRepoPath(repoPath);
    setGitModalOpen(true);
  };

  const openGitFolderPickerFlow = (insertPos?: number) => {
    if (!isTauriRuntime()) {
      latestProps.current.onNotify("O comando @git requer o aplicativo desktop Daylog.");
      return;
    }
    void (async () => {
      try {
        const picked = await pickGitRepoFolder();
        if (!picked) {
          viewRef.current?.focus();
          return;
        }
        openGitModalWithPath(picked, insertPos);
      } catch (err) {
        latestProps.current.onNotify(`Erro ao selecionar pasta Git: ${String(err)}`);
      }
    })();
  };

  const gitFlowRef = useRef({ openGitModalWithPath, openGitFolderPickerFlow });
  gitFlowRef.current = { openGitModalWithPath, openGitFolderPickerFlow };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    void listAvailableBrowsers()
      .then((found) => {
        cachedAvailableBrowsers = found;
        if (active) setAvailableBrowsers(found);
      })
      .catch(() => {
        // ignore discovery error silently until user invokes @browser
      });
    void listShellOptions()
      .then((found) => {
        if (found.length > 0) {
          cachedShellOptions = found;
          if (active) setShellOptions(found);
        }
      })
      .catch(() => {
        // mantém fallback estático de shells suportados
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hostRef.current) return;

    const daylogCompletion = async (
      context: CompletionContext
    ): Promise<CompletionResult | null> => {
      // 1a) Autocomplete específico para @git:<caminho_repositório>
      const gitMatch = context.matchBefore(/(?:^|[\s(\[,;])@git:([^\n]*)$/);
      if (gitMatch) {
        const atIdx = gitMatch.text.indexOf("@git:");
        const from = gitMatch.from + atIdx;
        const rawQuery = gitMatch.text.slice(atIdx + "@git:".length);
        const recentRepos = loadRecentGitRepos();

        let suggestions: GitPathSuggestion[] = [];
        if (isTauriRuntime()) {
          try {
            suggestions = await completeGitPaths(rawQuery);
          } catch {
            suggestions = [];
          }
          if (context.aborted) return null;
        }

        // Evita manter o popup preso se o usuário digitou espaço em texto comum sem nenhum match
        const matchedRecents = filterRecentGitRepos(recentRepos, rawQuery);
        if (rawQuery.includes(" ") && suggestions.length === 0 && matchedRecents.length === 0) {
          return null;
        }

        const gitOptions = buildGitPathAutocompleteOptions(suggestions, recentRepos, rawQuery, {
          onSelectRepo: (repoPath, optFrom, optTo) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from: optFrom, to: optTo, insert: "" } });
            gitFlowRef.current.openGitModalWithPath(repoPath, optFrom);
          },
          onSelectFolder: (view, folderPath, optFrom, optTo) => {
            const insert = `@git:${folderPath}`;
            view.dispatch({
              changes: { from: optFrom, to: optTo, insert },
              selection: { anchor: optFrom + insert.length },
            });
            window.requestAnimationFrame(() => {
              startCompletion(view);
            });
          },
          onPickFolderDialog: (optFrom, optTo) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from: optFrom, to: optTo, insert: "" } });
            gitFlowRef.current.openGitFolderPickerFlow(optFrom);
          },
        });

        return {
          from,
          options: gitOptions,
          filter: false,
        };
      }

      // 1b) Autocomplete específico para @browser:<navegador> (suporta espaços no nome do navegador)
      const browserMatch = context.matchBefore(/@browser:[\p{L}\p{N}\s()._-]*$/u);
      if (browserMatch) {
        const afterColon = browserMatch.text.slice("@browser:".length).trim().toLowerCase();
        const browserOptions = buildBrowserAutocompleteOptions(
          latestProps.current.availableBrowsers,
          (browser, from, to) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from, to, insert: "" } });
            pendingBrowserInsertPosRef.current = from;
            setSelectedBrowser(browser);
          },
          (from, to) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from, to, insert: "" } });
            latestProps.current.onNotify(
              isTauriRuntime()
                ? "Nenhum navegador compatível com histórico local foi encontrado."
                : "O comando @browser requer o aplicativo desktop Daylog."
            );
          }
        );

        // Evita manter o popup preso caso o usuário siga digitando texto normal após um espaço sem match
        const tokens = afterColon.split(/\s+/).filter(Boolean);
        if (
          afterColon.includes(" ") &&
          !browserOptions.some((opt) => {
            const lower = opt.label.toLowerCase();
            return tokens.every((tok) => lower.includes(tok));
          })
        ) {
          return null;
        }

        return {
          from: browserMatch.from,
          options: browserOptions,
        };
      }

      // 1c) Autocomplete geral para @ (arquivos, terminal, git, navegadores, snippets, aplicativos)
      const atMatch = context.matchBefore(/@[\p{L}\p{N}_:./-]*$/u);
      if (atMatch) {
        const shellCompletions = buildShellAutocompleteOptions(
          latestProps.current.shellOptions,
          (shellName, from, to) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from, to, insert: "" } });
            if (!isTauriRuntime()) {
              latestProps.current.onNotify(
                "O comando @shell requer o aplicativo desktop Daylog."
              );
              return;
            }
            pendingShellInsertPosRef.current = from;
            setShellHistoryModalState({ open: true, initialShell: shellName });
          }
        );

        const browserOptions = buildBrowserAutocompleteOptions(
          latestProps.current.availableBrowsers,
          (browser, from, to) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from, to, insert: "" } });
            pendingBrowserInsertPosRef.current = from;
            setSelectedBrowser(browser);
          },
          (from, to) => {
            const view = viewRef.current;
            if (!view) return;
            view.dispatch({ changes: { from, to, insert: "" } });
            latestProps.current.onNotify(
              isTauriRuntime()
                ? "Nenhum navegador compatível com histórico local foi encontrado."
                : "O comando @browser requer o aplicativo desktop Daylog."
            );
          }
        );

        const options: Completion[] = [
          {
            label: "@arquivo",
            detail: "Copiar arquivo para anexos e embarcar/linkar",
            type: "file",
            boost: 99,
            apply: (view, _completion, from, to) => {
              view.dispatch({ changes: { from, to, insert: "" } });
              if (!isTauriRuntime()) {
                latestProps.current.onNotify("Anexar arquivo requer o aplicativo desktop Tauri.");
                return;
              }
              void (async () => {
                try {
                  const picked = await pickFileToAttach();
                  if (!picked) return;
                  const res = await attachFileToNote(latestProps.current.date, picked);
                  const pos = view.state.selection.main.head;
                  const prefix = pos > 0 && view.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : "";
                  view.dispatch({
                    changes: { from: pos, to: pos, insert: `${prefix}${res.markdownSnippet}\n` },
                  });
                  latestProps.current.onNotify(`Arquivo copiado para anexos: ${res.fileName}`);
                } catch (err) {
                  latestProps.current.onNotify(`Erro ao anexar arquivo: ${String(err)}`);
                }
              })();
            },
          },
          {
            label: "@git:",
            detail: "Importar commits Git (@git:<caminho_repositório>)",
            type: "keyword",
            boost: 95,
            apply: (view, _completion, from, to) => {
              const insert = "@git:";
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length },
              });
              window.requestAnimationFrame(() => {
                startCompletion(view);
              });
            },
          },
          ...shellCompletions,
          ...browserOptions,
          ...SNIPPET_LANGUAGES.map(
            (lang): Completion => ({
              label: `@snippet:${lang.label}`,
              detail: lang.detail,
              type: "keyword",
              boost: 60,
              apply: (view, _completion, from, to) => {
                const snippet = `\`\`\`${lang.label}\n\n\`\`\``;
                view.dispatch({
                  changes: { from, to, insert: snippet },
                  selection: { anchor: from + lang.label.length + 4 },
                });
              },
            })
          ),
          ...latestProps.current.systemApps.map(
            (app): Completion => ({
              label: `@app[${app.name}]`,
              displayLabel: `@${app.name}`,
              detail: "Aplicativo",
              type: "class",
              boost: 40,
              apply: `@app[${app.name}] `,
            })
          ),
        ];

        return {
          from: atMatch.from,
          options,
        };
      }

      // 2) Autocomplete para #tags
      const hashMatch = context.matchBefore(/(?:^|[\s(\[,;])#[\p{L}\p{N}_/-]*$/u);
      if (hashMatch) {
        const hashIdx = hashMatch.text.lastIndexOf("#");
        const from = hashMatch.from + hashIdx;
        const options: Completion[] = latestProps.current.tags.map((t) => ({
          label: `#${t.tag}`,
          detail: `${t.count} ${t.count === 1 ? "dia" : "dias"}`,
          type: "variable",
          apply: `#${t.tag} `,
        }));
        if (options.length === 0) return null;
        return { from, options };
      }

      return null;
    };

    const editorDomHandlers: Extension = EditorView.domEventHandlers({
      click(event) {
        if (!(event.metaKey || event.ctrlKey)) return false;
        const target = event.target as HTMLElement | null;
        const linkEl = target?.closest<HTMLElement>(".cm-lp-link[data-href]");
        const href = linkEl?.getAttribute("data-href");
        if (href) {
          event.preventDefault();
          event.stopPropagation();
          void openExternalUrl(href);
          return true;
        }
        return false;
      },
      paste(event, view) {
        const items = event.clipboardData?.items;
        if (!items) return false;
        for (const item of Array.from(items)) {
          if (item.type.startsWith("image/")) {
            event.preventDefault();
            const file = item.getAsFile();
            if (!file) return true;
            const ext = item.type.split("/")[1] || "png";
            const reader = new FileReader();
            reader.onload = async () => {
              const dataUrl = String(reader.result || "");
              const pos = view.state.selection.main.head;
              if (isTauriRuntime()) {
                try {
                  const res = await savePastedImage(latestProps.current.date, dataUrl, ext);
                  const prefix =
                    pos > 0 && view.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : "";
                  view.dispatch({
                    changes: { from: pos, to: pos, insert: `${prefix}${res.markdownSnippet}\n` },
                  });
                  latestProps.current.onNotify(`Print salvo em ${res.relativePath}`);
                } catch (err) {
                  latestProps.current.onNotify(`Erro ao salvar print colado: ${String(err)}`);
                }
              } else {
                view.dispatch({
                  changes: { from: pos, to: pos, insert: `\n![print](${dataUrl})\n` },
                });
              }
            };
            reader.readAsDataURL(file);
            return true;
          }
        }
        return false;
      },
    });

    const state = EditorState.create({
      doc: value,
      extensions: [
        history(),
        markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false }),
        markdownFormatKeymap,
        keymap.of([...markdownKeymap, ...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        placeholder(
          placeholderText ??
            "Escreva suas atividades de hoje em Markdown...\n\nDicas:\n• Digite @ para referenciar @arquivo, @shell[:nome], @git:<caminho>, @browser:<navegador>, @app ou @snippet\n• Digite # para adicionar tags (ex.: #homeoffice #reuniao)\n• Pressione Cmd+V para colar prints diretamente aqui"
        ),
        autocompletion({
          override: [daylogCompletion],
          activateOnTyping: true,
        }),
        livePreviewField,
        editorDomHandlers,
        EditorView.contentAttributes.of({
          spellcheck: spellCheck ? "true" : "false",
          lang: "pt-BR",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            latestProps.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: hostRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Sincroniza quando o usuário troca de dia ou insere via nota rápida/print
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value, date]);

  // Sincroniza atributo spellcheck no elemento editável do CodeMirror
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.contentDOM.setAttribute("spellcheck", spellCheck ? "true" : "false");
  }, [spellCheck]);

  // Foca o editor automaticamente quando sinalizado (ex.: ao abrir a nota em papel por atalho)
  useEffect(() => {
    if (!focusSignal) return;
    const view = viewRef.current;
    if (!view) return;
    const timer = window.setTimeout(() => {
      const len = view.state.doc.length;
      view.dispatch({ selection: { anchor: len } });
      view.focus();
    }, 40);
    return () => window.clearTimeout(timer);
  }, [focusSignal]);

  // Aciona fluxo de seleção Git quando o usuário clica no botão "Git" da subbarra
  useEffect(() => {
    if (!gitPickerSignal) return;
    if (!isTauriRuntime()) {
      latestProps.current.onNotify("O comando @git requer o aplicativo desktop Daylog.");
      return;
    }
    const recents = loadRecentGitRepos();
    const pos = viewRef.current?.state.selection.main.head;
    if (recents.length > 0) {
      gitFlowRef.current.openGitModalWithPath(recents[0].repoRoot, pos);
    } else {
      gitFlowRef.current.openGitFolderPickerFlow(pos);
    }
  }, [gitPickerSignal]);

  const handleInsertBrowserSites = (markdownSnippet: string, count: number) => {
    const view = viewRef.current;
    if (!view || !markdownSnippet) return;
    const docLen = view.state.doc.length;
    const rawPos = pendingBrowserInsertPosRef.current ?? view.state.selection.main.head;
    const pos = Math.max(0, Math.min(rawPos, docLen));
    pendingBrowserInsertPosRef.current = null;

    const prefix = pos > 0 && view.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : "";
    const suffix = pos < docLen && view.state.doc.sliceString(pos, pos + 1) === "\n" ? "" : "\n";
    const insert = `${prefix}${markdownSnippet}${suffix}`;

    view.dispatch({
      changes: { from: pos, to: pos, insert },
      selection: { anchor: pos + insert.length },
    });
    view.focus();
    latestProps.current.onNotify(
      count === 1 ? "1 site adicionado à nota" : `${count} sites adicionados à nota`
    );
  };

  const handleInsertGitCommits = (
    markdownSnippet: string,
    count: number,
    projectName: string
  ) => {
    const view = viewRef.current;
    if (!view || !markdownSnippet) return;
    const docLen = view.state.doc.length;
    const rawPos = pendingGitInsertPosRef.current ?? view.state.selection.main.head;
    const pos = Math.max(0, Math.min(rawPos, docLen));
    pendingGitInsertPosRef.current = null;

    const prefix = pos > 0 && view.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : "";
    const suffix = pos < docLen && view.state.doc.sliceString(pos, pos + 1) === "\n" ? "" : "\n";
    const insert = `${prefix}${markdownSnippet}${suffix}`;

    view.dispatch({
      changes: { from: pos, to: pos, insert },
      selection: { anchor: pos + insert.length },
    });
    view.focus();
    latestProps.current.onNotify(
      count === 1
        ? `1 commit de ${projectName} adicionado à nota`
        : `${count} commits de ${projectName} adicionados à nota`
    );
  };

  const handleInsertShellCommands = (markdownSnippet: string, count: number) => {
    const view = viewRef.current;
    if (!view || !markdownSnippet) return;
    const docLen = view.state.doc.length;
    const rawPos = pendingShellInsertPosRef.current ?? view.state.selection.main.head;
    const pos = Math.max(0, Math.min(rawPos, docLen));
    pendingShellInsertPosRef.current = null;

    const prefix = pos > 0 && view.state.doc.sliceString(pos - 1, pos) !== "\n" ? "\n" : "";
    const suffix = pos < docLen && view.state.doc.sliceString(pos, pos + 1) === "\n" ? "" : "\n";
    const insert = `${prefix}${markdownSnippet}${suffix}`;

    view.dispatch({
      changes: { from: pos, to: pos, insert },
      selection: { anchor: pos + insert.length },
    });
    view.focus();
    latestProps.current.onNotify(
      count === 1 ? "1 comando adicionado à nota" : `${count} comandos adicionados à nota`
    );
  };

  return (
    <>
      <div ref={hostRef} className="cm-wrapper" />
      <BrowserHistoryModal
        open={selectedBrowser !== null}
        date={date}
        browser={selectedBrowser}
        onClose={() => {
          setSelectedBrowser(null);
          pendingBrowserInsertPosRef.current = null;
          viewRef.current?.focus();
        }}
        onInsert={handleInsertBrowserSites}
        onNotify={onNotify}
        onBrowsersRefreshed={(updatedList, updatedBrowser) => {
          cachedAvailableBrowsers = updatedList;
          setAvailableBrowsers(updatedList);
          if (updatedBrowser) {
            setSelectedBrowser(updatedBrowser);
          }
        }}
      />
      <GitCommitsModal
        open={gitModalOpen}
        date={date}
        initialRepoPath={gitInitialRepoPath}
        noteContent={value}
        onClose={() => {
          setGitModalOpen(false);
          setGitInitialRepoPath(null);
          pendingGitInsertPosRef.current = null;
          viewRef.current?.focus();
        }}
        onInsert={handleInsertGitCommits}
        onNotify={onNotify}
      />
      <ShellHistoryModal
        open={shellHistoryModalState.open}
        date={date}
        initialShell={shellHistoryModalState.initialShell}
        shellOptions={shellOptions}
        onClose={() => {
          setShellHistoryModalState((prev) => ({ ...prev, open: false }));
          pendingShellInsertPosRef.current = null;
          viewRef.current?.focus();
        }}
        onInsert={handleInsertShellCommands}
        onNotify={onNotify}
        onShellOptionsRefreshed={(updatedList) => {
          cachedShellOptions = updatedList;
          setShellOptions(updatedList);
        }}
      />
    </>
  );
}
