import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import {
  insertNewlineContinueMarkup,
  markdown,
  markdownLanguage,
} from "@codemirror/lang-markdown";
import {
  buildBrowserAutocompleteOptions,
  buildGitPathAutocompleteOptions,
  buildShellAutocompleteOptions,
  formatBrowserCompletionLabel,
  livePreviewField,
} from "./MarkdownEditor";
import type {
  BrowserProfile,
  GitPathSuggestion,
  RecentGitRepo,
  ShellOption,
} from "../types";

interface DecoEntry {
  from: number;
  to: number;
  className?: string;
  isReplace: boolean;
  isWidget: boolean;
  isBlock: boolean;
}

function collectDecos(decos: DecorationSet, docLen: number): DecoEntry[] {
  const out: DecoEntry[] = [];
  decos.between(0, docLen, (from, to, value) => {
    const spec = value.spec as {
      class?: string;
      widget?: unknown;
      block?: boolean;
      inclusive?: boolean;
    };
    out.push({
      from,
      to,
      className: spec.class,
      isReplace: value.startSide > 0 || spec.widget !== undefined || (from < to && !spec.class),
      isWidget: spec.widget !== undefined,
      isBlock: Boolean(spec.block),
    });
  });
  return out;
}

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

  it("hides heading # markers when cursor is outside prefix and reveals them when editing prefix", () => {
    const doc = ["# Teste", "## Teste 2", "### Teste 3", ""].join("\n");

    // Cursor na linha vazia abaixo dos títulos
    const stateAway = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreviewField],
    });
    const entriesAway = collectDecos(stateAway.field(livePreviewField), doc.length);

    expect(entriesAway.some((e) => e.className === "cm-lp-h1" && e.from === 0)).toBe(true);
    expect(entriesAway.some((e) => e.isReplace && e.from === 0 && e.to === 2)).toBe(true);

    const h2Start = "# Teste\n".length;
    expect(entriesAway.some((e) => e.className === "cm-lp-h2" && e.from === h2Start)).toBe(true);
    expect(
      entriesAway.some((e) => e.isReplace && e.from === h2Start && e.to === h2Start + 3)
    ).toBe(true);

    const h3Start = "# Teste\n## Teste 2\n".length;
    expect(entriesAway.some((e) => e.className === "cm-lp-h3" && e.from === h3Start)).toBe(true);
    expect(
      entriesAway.some((e) => e.isReplace && e.from === h3Start && e.to === h3Start + 4)
    ).toBe(true);

    // Cursor no início do título (pos 0) revela o `#`
    const stateInPrefix = EditorState.create({
      doc,
      selection: { anchor: 0 },
      extensions: [livePreviewField],
    });
    const entriesInPrefix = collectDecos(stateInPrefix.field(livePreviewField), doc.length);
    expect(entriesInPrefix.some((e) => e.isReplace && e.from === 0 && e.to === 2)).toBe(false);
    expect(entriesInPrefix.some((e) => e.className === "cm-lp-md-mark" && e.from === 0)).toBe(true);
  });

  it("converts GFM task lists (- [ ] and - [x]) into checkbox widgets and styles completed items", () => {
    const doc = ["- [ ] Oi 2", "- [x] Feito", ""].join("\n");
    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreviewField],
    });

    const entries = collectDecos(state.field(livePreviewField), doc.length);
    // `- [ ] ` (0..6) vira widget de checkbox
    expect(entries.some((e) => e.isWidget && e.from === 0 && e.to === 6)).toBe(true);

    // `- [x] Feito` vira checkbox marcado + texto riscado
    const line2From = "- [ ] Oi 2\n".length;
    expect(
      entries.some((e) => e.isWidget && e.from === line2From && e.to === line2From + 6)
    ).toBe(true);
    expect(
      entries.some(
        (e) =>
          e.className === "cm-lp-task-done-text" &&
          e.from === line2From + 6 &&
          e.to === line2From + "- [x] Feito".length
      )
    ).toBe(true);
  });

  it("converts bullet lists, ordered lists, blockquotes, horizontal rules, and tables", () => {
    const doc = [
      "- Item 1",
      "  - Subitem",
      "1. Primeiro",
      "> Citação importante",
      "---",
      "| Nome | Status |",
      "| --- | :---: |",
      "| Daylog | **Ativo** |",
      "",
    ].join("\n");

    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreviewField],
    });

    const entries = collectDecos(state.field(livePreviewField), doc.length);
    // Bullet widget na linha 1 (`- `)
    expect(entries.some((e) => e.isWidget && e.from === 0 && e.to === 2)).toBe(true);
    // Ordered list marker `1.`
    expect(entries.some((e) => e.className === "cm-lp-ordered-mark")).toBe(true);
    // Blockquote line
    expect(entries.some((e) => e.className === "cm-lp-blockquote")).toBe(true);
    // Horizontal rule & table block widgets
    expect(entries.filter((e) => e.isBlock && e.isWidget).length).toBe(2);
  });

  it("formats inline markdown (**bold**, *italic*, ~~strike~~, `code`, [link](url)) and respects code spans", () => {
    const doc = [
      "Texto **negrito** com *itálico*, ~~tachado~~, `**nao_negrito** #nao_tag` e [Docs](https://daylog.app).",
      "Variavel foo_bar_baz e conta 2 * 3 * 4 sem falso positivo.",
      "Aninhado **forte com *enfase* e #ui**.",
      "",
    ].join("\n");

    const state = EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [livePreviewField],
    });

    const entries = collectDecos(state.field(livePreviewField), doc.length);
    expect(entries.some((e) => e.className === "cm-lp-bold")).toBe(true);
    expect(entries.some((e) => e.className === "cm-lp-italic")).toBe(true);
    expect(entries.some((e) => e.className === "cm-lp-strike")).toBe(true);
    expect(entries.some((e) => e.className === "cm-lp-inline-code")).toBe(true);
    expect(entries.some((e) => e.className === "cm-lp-link")).toBe(true);

    // `#nao_tag` dentro de código inline NÃO deve virar cm-lp-tag; apenas `#ui`
    const tagEntries = entries.filter((e) => e.className === "cm-lp-tag");
    expect(tagEntries.length).toBe(1);
    expect(doc.slice(tagEntries[0].from, tagEntries[0].to)).toBe("#ui");

    // `foo_bar_baz` e `2 * 3 * 4` não devem virar itálico
    const italicTexts = entries
      .filter((e) => e.className === "cm-lp-italic")
      .map((e) => doc.slice(e.from, e.to));
    expect(italicTexts).toEqual(["itálico", "enfase"]);
  });

  it("does not parse markdown syntax inside an open fenced code block", () => {
    const doc = ["```python", "# comentario python", "print('oi')", "```"].join("\n");
    const cursorInCode = "```python\n".length + 2;
    const state = EditorState.create({
      doc,
      selection: { anchor: cursorInCode },
      extensions: [livePreviewField],
    });

    const entries = collectDecos(state.field(livePreviewField), doc.length);
    expect(entries.some((e) => e.className === "cm-lp-code-line")).toBe(true);
    expect(entries.some((e) => e.className === "cm-lp-h1")).toBe(false);
    expect(entries.some((e) => e.className === "cm-lp-tag")).toBe(false);
  });

  it("continues GFM task lists automatically on Enter with markdownLanguage", () => {
    const state = EditorState.create({
      doc: "- [ ] Oi 2",
      selection: { anchor: 10 },
      extensions: [markdown({ base: markdownLanguage })],
    });

    let nextDoc = "";
    const handled = insertNewlineContinueMarkup({
      state,
      dispatch(tr) {
        nextDoc = tr.state.doc.toString();
      },
    });

    expect(handled).toBe(true);
    expect(nextDoc).toBe("- [ ] Oi 2\n- [ ] ");
  });

  it("builds @browser:<browser> autocomplete options including multi-profile names and lock state", () => {
    const browsers: BrowserProfile[] = [
      {
        id: "chrome:Default",
        browserName: "Google Chrome",
        profileName: "Trabalho",
        engine: "chromium",
        accessible: true,
        permissionHint: null,
      },
      {
        id: "safari:default",
        browserName: "Safari",
        profileName: null,
        engine: "safari",
        accessible: false,
        permissionHint: "Requer Acesso Total ao Disco",
      },
    ];

    expect(formatBrowserCompletionLabel(browsers[0])).toBe("@browser:Google Chrome (Trabalho)");
    expect(formatBrowserCompletionLabel(browsers[1])).toBe("@browser:Safari");

    const options = buildBrowserAutocompleteOptions(
      browsers,
      () => {},
      () => {}
    );
    expect(options.map((o) => o.label)).toEqual([
      "@browser:Google Chrome (Trabalho)",
      "@browser:Safari",
    ]);
    expect(options[0].detail).toBe("Sites acessados no dia da nota");
    expect(options[1].detail).toBe("Requer Acesso Total ao Disco");

    const emptyOptions = buildBrowserAutocompleteOptions(
      [],
      () => {},
      () => {}
    );
    expect(emptyOptions).toHaveLength(1);
    expect(emptyOptions[0].label).toBe("@browser:");
  });

  it("builds @git:<path> autocomplete options merging recent repos, git repos, folders and picker fallback", () => {
    const suggestions: GitPathSuggestion[] = [
      {
        path: "~/Projetos/daylog",
        resolvedPath: "/Users/dev/Projetos/daylog",
        name: "daylog",
        isGitRepo: true,
      },
      {
        path: "~/Projetos/sandbox/",
        resolvedPath: "/Users/dev/Projetos/sandbox",
        name: "sandbox",
        isGitRepo: false,
      },
    ];
    const recents: RecentGitRepo[] = [
      {
        repoRoot: "/Users/dev/Projetos/daylog",
        projectName: "daylog",
        lastUsedAt: "2026-12-27T10:00:00Z",
      },
      {
        repoRoot: "/Users/dev/Projetos/api-core",
        projectName: "api-core",
        lastUsedAt: "2026-12-26T10:00:00Z",
      },
    ];

    // Sem barra: mostra recentes filtrados + filesystem sem duplicar daylog + fallback de pasta
    const quickOptions = buildGitPathAutocompleteOptions(suggestions, recents, "", {
      onSelectRepo: () => {},
      onSelectFolder: () => {},
      onPickFolderDialog: () => {},
    });
    expect(quickOptions.map((o) => o.label)).toEqual([
      "@git:/Users/dev/Projetos/daylog",
      "@git:/Users/dev/Projetos/api-core",
      "@git:~/Projetos/sandbox/",
      "@git:escolher-pasta",
    ]);
    expect(quickOptions[0].detail).toBe("Recente · daylog");
    expect(quickOptions[2].detail).toBe("Pasta · navegar");

    // Com caminho explícito (~/Projetos/): prioriza filesystem (repo Git vs pasta) + fallback
    const pathOptions = buildGitPathAutocompleteOptions(suggestions, recents, "~/Projetos/", {
      onSelectRepo: () => {},
      onSelectFolder: () => {},
      onPickFolderDialog: () => {},
    });
    expect(pathOptions.map((o) => o.label)).toEqual([
      "@git:~/Projetos/daylog",
      "@git:~/Projetos/sandbox/",
      "@git:escolher-pasta",
    ]);
    expect(pathOptions[0].detail).toBe("Repositório Git · ver commits");
    expect(pathOptions[1].detail).toBe("Pasta · navegar");
  });

  it("builds @shell (default) and @shell:<name> autocomplete options", () => {
    const shells: ShellOption[] = [
      { name: "zsh", label: "Zsh", isDefault: true, detected: true },
      { name: "fish", label: "Fish", isDefault: false, detected: true },
      { name: "bash", label: "Bash", isDefault: false, detected: false },
      { name: "powershell", label: "PowerShell", isDefault: false, detected: false },
      { name: "cmd", label: "CMD", isDefault: false, detected: false },
    ];

    const picked: Array<string | null> = [];
    const options = buildShellAutocompleteOptions(shells, (shell) => {
      picked.push(shell);
    });

    expect(options.map((o) => o.label)).toEqual([
      "@shell",
      "@shell:zsh",
      "@shell:fish",
      "@shell:bash",
      "@shell:powershell",
      "@shell:cmd",
    ]);
    expect(options[0].detail).toContain("Zsh");
    expect(options[1].detail).toContain("padrão");

    // Aplicar @shell (sem sufixo) deve passar null para resolver o padrão do usuário
    const applyDefault = options[0].apply as (
      view: unknown,
      completion: unknown,
      from: number,
      to: number
    ) => void;
    applyDefault(null, options[0], 0, 6);

    // Aplicar @shell:fish deve passar "fish"
    const applyFish = options[2].apply as (
      view: unknown,
      completion: unknown,
      from: number,
      to: number
    ) => void;
    applyFish(null, options[2], 0, 11);

    expect(picked).toEqual([null, "fish"]);
  });
});
