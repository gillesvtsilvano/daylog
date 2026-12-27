import { Marked } from "marked";
import hljs from "highlight.js";

const markedInstance = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = lang && hljs.getLanguage(lang) ? lang : undefined;
      const highlighted = language
        ? hljs.highlight(text, { language }).value
        : hljs.highlightAuto(text).value;
      const label = lang ? `<div class="code-lang-badge">${escapeHtml(lang)}</div>` : "";
      return `<div class="daylog-code-block">${label}<pre><code class="hljs ${language ? `language-${escapeHtml(language)}` : ""}">${highlighted}</code></pre></div>`;
    },
  },
});

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Converte Markdown em HTML pronto para visualização, preview e exportação PDF.
 * Formata chips de `@app[...]` e `#tag` fora de blocos de código.
 */
export function renderReportMarkdownToHtml(markdown: string): string {
  const rawHtml = markedInstance.parse(markdown) as string;
  return rawHtml
    .replace(/@app\[([^\]]+)\]/g, '<span class="report-chip report-chip-app">@$1</span>')
    .replace(
      /(^|[\s>(])#([\p{L}\p{N}_/-]{1,64})/gu,
      '$1<span class="report-chip report-chip-tag">#$2</span>'
    );
}

export interface PrintableOptions {
  fontFamilyCss?: string;
  fontSizePx?: number;
  subtitle?: string;
}

export function buildPrintableReportHtml(
  title: string,
  bodyHtml: string,
  options: PrintableOptions = {}
): string {
  const fontFamily =
    options.fontFamilyCss ||
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif';
  const fontSize = options.fontSizePx ?? 14;
  const subtitleHtml = options.subtitle
    ? `<p class="print-meta">${escapeHtml(options.subtitle)}</p>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      font-family: ${fontFamily};
      color: #0f172a;
      background: #ffffff;
      line-height: 1.68;
      max-width: 820px;
      margin: 0 auto;
      padding: 24px;
      font-size: ${fontSize}px;
    }
    @media print {
      body {
        max-width: none;
        margin: 0;
        padding: 0;
      }
    }
    .print-meta {
      font-size: 12px;
      color: #64748b;
      text-transform: capitalize;
      margin: 0 0 18px;
      padding-bottom: 10px;
      border-bottom: 1px solid #e2e8f0;
    }
    h1 { font-size: 1.7em; margin: 0 0 12px; color: #2e2926; border-bottom: 2px solid #f4d8dc; padding-bottom: 8px; }
    h2 { font-size: 1.3em; margin: 22px 0 8px; color: #b84a5e; page-break-after: avoid; }
    h3 { font-size: 1.1em; margin: 16px 0 6px; color: #4b433d; page-break-after: avoid; }
    p { margin: 0 0 10px; }
    ul, ol { padding-left: 22px; margin: 0 0 12px; }
    ul:has(> li > input[type="checkbox"]) { list-style: none; padding-left: 4px; }
    li:has(> input[type="checkbox"]) { display: flex; align-items: baseline; gap: 7px; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 0.94em; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; }
    th { background: #f8fafc; font-weight: 700; }
    blockquote {
      margin: 0 0 12px;
      padding: 6px 12px;
      border-left: 3px solid #e06377;
      background: #fdf6f0;
      color: #5c534b;
      font-size: 0.92em;
    }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 20px 0; }
    img {
      max-width: 100%;
      height: auto;
      border-radius: 8px;
      border: 1px solid #e2e8f0;
      margin: 8px 0;
      page-break-inside: avoid;
    }
    code {
      font-family: "JetBrains Mono", "SF Mono", Menlo, Consolas, monospace;
      font-size: 0.88em;
      background: #f1f5f9;
      padding: 1px 5px;
      border-radius: 4px;
    }
    .daylog-code-block {
      margin: 12px 0;
      border-radius: 8px;
      overflow: hidden;
      border: 1px solid #1e293b;
      background: #0f172a;
      page-break-inside: avoid;
    }
    .code-lang-badge {
      background: #1e293b;
      color: #94a3b8;
      font-size: 11px;
      font-family: monospace;
      padding: 4px 10px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .daylog-code-block pre {
      margin: 0;
      padding: 12px;
      overflow-x: auto;
      background: #0f172a;
      color: #e2e8f0;
    }
    .daylog-code-block code {
      background: transparent;
      padding: 0;
      color: inherit;
    }
    .hljs-keyword, .hljs-selector-tag { color: #c084fc; }
    .hljs-string, .hljs-attr { color: #34d399; }
    .hljs-number, .hljs-literal { color: #fbbf24; }
    .hljs-comment { color: #64748b; font-style: italic; }
    .hljs-title, .hljs-function { color: #60a5fa; }
    .report-chip {
      display: inline-block;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 0.85em;
      font-weight: 500;
    }
    .report-chip-tag { background: #fce8ec; color: #be475d; }
    .report-chip-app { background: #e2f4ec; color: #2b7a5f; }
  </style>
</head>
<body>
${subtitleHtml}
${bodyHtml}
</body>
</html>`;
}

export function printHtmlAsPdf(printableHtml: string): void {
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!doc || !win) {
    iframe.remove();
    return;
  }

  let triggered = false;
  const triggerPrint = () => {
    if (triggered) return;
    triggered = true;
    win.focus();
    win.print();
    setTimeout(() => iframe.remove(), 1500);
  };

  iframe.onload = triggerPrint;
  doc.open();
  doc.write(printableHtml);
  doc.close();

  setTimeout(triggerPrint, 250);
}
