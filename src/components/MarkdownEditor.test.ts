import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { livePreviewField } from "./MarkdownEditor";

describe("MarkdownEditor livePreviewField", () => {
  it("builds block decorations for embedded screenshots and fenced code blocks without throwing", () => {
    const doc = [
      "# Dia de testes",
      "",
      "![Captura 01:29](assets/2026-12-26/print-012910.png)",
      "",
      "```ts",
      "const ok = true;",
      "```",
      "",
      "Finalizado #ui com @app[Daylog]",
    ].join("\n");

    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreviewField],
    });

    const decos = state.field(livePreviewField);
    expect(decos.size).toBeGreaterThan(0);

    // Simula atualização de documento (ex.: print inserido ao final)
    const next = state.update({
      changes: {
        from: doc.length,
        insert: "\n\n![Captura 01:30](assets/2026-12-26/print-013000.png)\n",
      },
      selection: { anchor: doc.length + 55 },
    });
    expect(next.state.field(livePreviewField).size).toBeGreaterThan(0);
  });
});
