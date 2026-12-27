import { describe, expect, it } from "vitest";
import { buildPrintableReportHtml, renderReportMarkdownToHtml } from "./markdown";

describe("markdown report rendering", () => {
  it("renders syntax-highlighted code blocks, #tags, and @app chips", () => {
    const md = [
      "# Relatório",
      "Trabalhei em #homeoffice usando @app[Visual Studio Code].",
      "",
      "```python",
      "def soma(a, b):",
      "    return a + b",
      "```",
    ].join("\n");

    const html = renderReportMarkdownToHtml(md);
    expect(html).toContain("report-chip-tag");
    expect(html).toContain("#homeoffice");
    expect(html).toContain("report-chip-app");
    expect(html).toContain("@Visual Studio Code");
    expect(html).toContain("daylog-code-block");
    expect(html).toContain("language-python");
  });

  it("wraps printable HTML document with title and styles", () => {
    const full = buildPrintableReportHtml("Relatório Semanal", "<p>Conteúdo</p>");
    expect(full).toContain("<title>Relatório Semanal</title>");
    expect(full).toContain("@page");
    expect(full).toContain("print-color-adjust: exact");
    expect(full).toContain("@media print");
    expect(full).toContain("<p>Conteúdo</p>");
  });
});
