import { useEffect, useRef } from "react";
import { EditorState, RangeSetBuilder, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  keymap,
  placeholder,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { languages } from "@codemirror/language-data";
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import hljs from "highlight.js";
import {
  attachFileToNote,
  isTauriRuntime,
  openAttachmentExternally,
  pickFileToAttach,
  readNoteAttachmentText,
  resolveNoteAssetUrl,
  savePastedImage,
} from "../api/tauri";
import type { SystemApp, TagCount } from "../types";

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

export function buildLivePreviewDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  const sel = state.selection.main;
  const cursorFromLine = doc.lineAt(sel.from).number;
  const cursorToLine = doc.lineAt(sel.to).number;

  // Coletar todas as decorações com (from, to, deco) e ordenar antes de adicionar ao builder
  const items: Array<{ from: number; to: number; deco: Decoration }> = [];

  // 1) Detectar blocos cercados de código (```lang ... ```)
  const fencedRanges: Array<{ startLine: number; endLine: number; lang: string }> = [];
  let inFence = false;
  let fenceStart = 0;
  let fenceLang = "";
  for (let ln = 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;
    const trimmed = text.trimStart();
    if (trimmed.startsWith("```")) {
      if (!inFence) {
        inFence = true;
        fenceStart = ln;
        fenceLang = trimmed.slice(3).trim();
      } else {
        fencedRanges.push({ startLine: fenceStart, endLine: ln, lang: fenceLang });
        inFence = false;
      }
    }
  }

  const linesInsideCollapsedFence = new Set<number>();
  for (const fence of fencedRanges) {
    const cursorInFence =
      cursorFromLine <= fence.endLine && cursorToLine >= fence.startLine;
    if (!cursorInFence) {
      const fromPos = doc.line(fence.startLine).from;
      const toPos = doc.line(fence.endLine).to;
      const codeLines: string[] = [];
      for (let ln = fence.startLine + 1; ln < fence.endLine; ln++) {
        codeLines.push(doc.line(ln).text);
      }
      for (let ln = fence.startLine; ln <= fence.endLine; ln++) {
        linesInsideCollapsedFence.add(ln);
      }
      items.push({
        from: fromPos,
        to: toPos,
        deco: Decoration.replace({
          widget: new CodeBlockWidget(codeLines.join("\n"), fence.lang),
          block: true,
        }),
      });
    } else {
      for (let ln = fence.startLine; ln <= fence.endLine; ln++) {
        const line = doc.line(ln);
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: "cm-lp-code-line" }),
        });
      }
    }
  }

  // 2) Percorrer linhas fora de blocos de código colapsados
  const embedRe = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const fileLinkRe = /\[@arquivo:([^\]]+)\]\(([^)]+)\)/g;
  const appBracketRe = /@app\[([^\]]+)\]/g;
  const tagRe = /(^|[\s(\[,;])(#[\p{L}\p{N}_/-]{1,64})/gu;

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (linesInsideCollapsedFence.has(ln)) continue;
    const line = doc.line(ln);
    const text = line.text;
    const isCursorLine = ln >= cursorFromLine && ln <= cursorToLine;

    // Cabeçalhos
    const hMatch = /^(#{1,3})\s+/.exec(text);
    if (hMatch) {
      const level = hMatch[1].length;
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: `cm-lp-h${level}` }),
      });
    }

    // Imagens e arquivos de código embarcados: ![alt](path)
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
        items.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({ widget, block: true }),
        });
        lineReplacedByBlock = true;
        break;
      }
    }
    if (lineReplacedByBlock) continue;

    // [@arquivo:nome](assets/...)
    if (!isCursorLine) {
      fileLinkRe.lastIndex = 0;
      while ((m = fileLinkRe.exec(text)) !== null) {
        items.push({
          from: line.from + m.index,
          to: line.from + m.index + m[0].length,
          deco: Decoration.replace({
            widget: new ChipWidget(m[1], "file", m[2]),
          }),
        });
      }

      // @app[Nome]
      appBracketRe.lastIndex = 0;
      while ((m = appBracketRe.exec(text)) !== null) {
        items.push({
          from: line.from + m.index,
          to: line.from + m.index + m[0].length,
          deco: Decoration.replace({
            widget: new ChipWidget(m[1], "app"),
          }),
        });
      }
    }

    // #tags
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(text)) !== null) {
      const start = line.from + m.index + m[1].length;
      const end = start + m[2].length;
      items.push({
        from: start,
        to: end,
        deco: Decoration.mark({ class: "cm-lp-tag" }),
      });
    }
  }

  // Ordenar por `from`, depois `to`
  items.sort((a, b) => a.from - b.from || a.to - b.to);

  // Evitar sobreposições
  let lastEnd = -1;
  for (const item of items) {
    if (item.from === item.to) {
      if (item.from >= lastEnd) {
        builder.add(item.from, item.to, item.deco);
      }
    } else if (item.from >= lastEnd) {
      builder.add(item.from, item.to, item.deco);
      lastEnd = item.to;
    }
  }

  return builder.finish();
}

/**
 * StateField obrigatório no CodeMirror 6 para decorações `block: true`
 * (imagens embarcadas, prints e blocos de código cercados).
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
}: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latestProps = useRef({ date, onChange, tags, systemApps, onNotify });
  latestProps.current = { date, onChange, tags, systemApps, onNotify };

  useEffect(() => {
    if (!hostRef.current) return;

    const daylogCompletion = (context: CompletionContext): CompletionResult | null => {
      // 1) Autocomplete para @ (arquivos, aplicativos, snippets)
      const atMatch = context.matchBefore(/@[\p{L}\p{N}_:./-]*$/u);
      if (atMatch) {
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

    const pasteAndDropHandlers: Extension = EditorView.domEventHandlers({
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
        keymap.of([...defaultKeymap, ...historyKeymap]),
        markdown({ codeLanguages: languages }),
        EditorView.lineWrapping,
        placeholder(
          placeholderText ??
            "Escreva suas atividades de hoje em Markdown...\n\nDicas:\n• Digite @ para referenciar @arquivo (cópia local), @app ou @snippet de código\n• Digite # para adicionar tags (ex.: #homeoffice #reuniao)\n• Pressione Cmd+V para colar prints diretamente aqui"
        ),
        autocompletion({
          override: [daylogCompletion],
          activateOnTyping: true,
        }),
        livePreviewField,
        pasteAndDropHandlers,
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

  return <div ref={hostRef} className="cm-wrapper" />;
}
