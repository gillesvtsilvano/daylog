import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Eye,
  GitCommitHorizontal,
  Palette,
  Paperclip,
  Printer,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  appendQuickNote,
  attachFileToNote,
  deleteNote,
  deleteNoteStyle,
  exportMarkdownReportDialog,
  exportPdfReportDialog,
  getNote,
  getNoteExport,
  getNoteStyles,
  hidePaperNote,
  isTauriRuntime,
  listSystemApps,
  listTags,
  pickFileToAttach,
  replaceNoteStyles,
  saveNote,
  saveNoteStyle,
  setPaperWindowDate,
  takeScreenshot,
} from "../api/tauri";
import type {
  ConcretePaperStyle,
  DaylogPreferences,
  NotePaperPalette,
  NoteStyleMap,
  NoteStyleSnapshot,
  NoteTapeColor,
  NoteTapePosition,
  NoteTapeStyle,
  SystemApp,
  TagCount,
} from "../types";
import {
  currentTimeHHMM,
  formatDateLongPtBr,
  formatDateShortPtBr,
  todayIso,
} from "../utils/date";
import {
  buildPrintableReportHtml,
  renderReportMarkdownToHtml,
} from "../utils/markdown";
import {
  CONCRETE_PAPER_STYLE_OPTIONS,
  PAPER_PALETTE_OPTIONS,
  PREFERENCES_STORAGE_KEY,
  TAPE_COLOR_OPTIONS,
  TAPE_POSITION_OPTIONS,
  TAPE_STYLE_OPTIONS,
  applyPreferencesToDocument,
  loadPreferences,
  pruneLegacyDefaultNoteStyles,
  resolveCardTapeStyle,
  resolveEffectiveNoteStyle,
  resolveFontFamilyCss,
} from "../utils/preferences";
import { MarkdownEditor } from "./MarkdownEditor";

const DEMO_STORAGE_KEY = "daylog-demo-notes-v1";
const DEMO_STYLES_STORAGE_KEY = "daylog-demo-note-styles-v1";

function loadDemoNoteStyles(): NoteStyleMap {
  try {
    const raw = localStorage.getItem(DEMO_STYLES_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as NoteStyleMap;
  } catch {
    // ignore
  }
  return {};
}

function saveDemoNoteStyles(styles: NoteStyleMap): void {
  try {
    localStorage.setItem(DEMO_STYLES_STORAGE_KEY, JSON.stringify(styles));
  } catch {
    // ignore
  }
}

function tapeStyleMatchesOption(
  concrete: NoteStyleSnapshot["tapeStyle"],
  option: NoteTapeStyle
): boolean {
  if (option === "none") return concrete === null;
  if (!concrete) return false;
  switch (option) {
    case "ribbon":
      return concrete === "polka-mint" || concrete === "stripe-lavender";
    case "pill":
      return concrete === "pill-pink" || concrete === "pill-sky";
    case "arrow":
      return concrete === "arrow-mint" || concrete === "arrow-peach";
    case "solid":
      return concrete === "solid-pink" || concrete === "solid-peach";
    case "stamp":
      return concrete === "stamp";
    case "minimal":
      return concrete === "minimal";
    default:
      return false;
  }
}

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return todayIso();
  const dt = new Date(y, m - 1, d + deltaDays);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, "0");
  const nd = String(dt.getDate()).padStart(2, "0");
  return `${ny}-${nm}-${nd}`;
}

function getInitialPaperDate(): string {
  const param = new URLSearchParams(window.location.search).get("date");
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param)) return param;
  return todayIso();
}

export function FloatingPaperNote() {
  const [date, setDate] = useState<string>(() => getInitialPaperDate());
  const [content, setContent] = useState<string>("");
  const [mode, setMode] = useState<"read" | "edit">("edit");
  const [saveStatus, setSaveStatus] = useState<"salvo" | "salvando" | "pendente">("salvo");
  const [preferences, setPreferences] = useState<DaylogPreferences>(() => loadPreferences());
  const [noteStyles, setNoteStyles] = useState<NoteStyleMap>(() =>
    isTauriRuntime() ? {} : loadDemoNoteStyles()
  );
  const [paperPickerOpen, setPaperPickerOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [resolvedReadMarkdown, setResolvedReadMarkdown] = useState<string>("");
  const [tags, setTags] = useState<TagCount[]>([]);
  const [systemApps, setSystemApps] = useState<SystemApp[]>([]);
  const [focusSignal, setFocusSignal] = useState(1);
  const [gitPickerSignal, setGitPickerSignal] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dateRef = useRef(date);
  dateRef.current = date;
  const contentRef = useRef(content);
  contentRef.current = content;
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const noteStylesRef = useRef(noteStyles);
  noteStylesRef.current = noteStyles;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    applyPreferencesToDocument(preferences);
    document.documentElement.setAttribute("data-window-mode", "paper");
  }, [preferences]);

  const syncNoteStyles = useCallback(async () => {
    const basePrefs = preferencesRef.current;
    if (!isTauriRuntime()) {
      const current = loadDemoNoteStyles();
      const { styles: cleaned, changed } = pruneLegacyDefaultNoteStyles(current, basePrefs);
      if (changed) saveDemoNoteStyles(cleaned);
      noteStylesRef.current = cleaned;
      setNoteStyles(cleaned);
      return;
    }

    try {
      const { styles } = await getNoteStyles();
      const { styles: cleaned, changed } = pruneLegacyDefaultNoteStyles(styles, basePrefs);
      const merged = changed ? await replaceNoteStyles(cleaned) : cleaned;
      noteStylesRef.current = merged;
      setNoteStyles(merged);
    } catch {
      // ignore
    }
  }, []);

  const updateCurrentNoteStyle = useCallback(
    async (patch: Partial<NoteStyleSnapshot>) => {
      const targetDate = dateRef.current;
      const base = resolveEffectiveNoteStyle(
        noteStylesRef.current[targetDate],
        preferencesRef.current,
        targetDate
      );
      const nextStyle: NoteStyleSnapshot = { ...base, ...patch, customized: true };
      const optimistic: NoteStyleMap = { ...noteStylesRef.current, [targetDate]: nextStyle };
      noteStylesRef.current = optimistic;
      setNoteStyles(optimistic);

      if (!isTauriRuntime()) {
        saveDemoNoteStyles(optimistic);
        return;
      }

      try {
        const updated = await saveNoteStyle(targetDate, nextStyle, false);
        noteStylesRef.current = updated;
        setNoteStyles(updated);
      } catch {
        // ignore
      }
    },
    []
  );

  const handleResetNoteStyle = useCallback(async () => {
    const targetDate = dateRef.current;
    if (!noteStylesRef.current[targetDate]) return;
    const optimistic: NoteStyleMap = { ...noteStylesRef.current };
    delete optimistic[targetDate];
    noteStylesRef.current = optimistic;
    setNoteStyles(optimistic);

    if (!isTauriRuntime()) {
      saveDemoNoteStyles(optimistic);
      return;
    }

    try {
      const updated = await deleteNoteStyle(targetDate);
      noteStylesRef.current = updated;
      setNoteStyles(updated);
    } catch {
      // ignore
    }
  }, []);

  const flushSave = useCallback(
    async (targetDate: string, text: string) => {
      if (!isTauriRuntime()) {
        try {
          const raw = localStorage.getItem(DEMO_STORAGE_KEY);
          const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
          map[targetDate] = text;
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(map));
        } catch {
          // ignore
        }
        setSaveStatus("salvo");
        return;
      }
      setSaveStatus("salvando");
      try {
        await saveNote(targetDate, text);
        setSaveStatus("salvo");
        void emit("daylog:notes-updated", targetDate);
      } catch (err) {
        notify(`Erro ao salvar: ${String(err)}`);
      }
    },
    [notify]
  );

  const flushPendingSaveIfNeeded = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      await flushSave(dateRef.current, contentRef.current);
    }
  }, [flushSave]);

  const loadNoteForDate = useCallback(
    async (targetDate: string) => {
      if (targetDate !== dateRef.current) {
        await flushPendingSaveIfNeeded();
      }
      setDate(targetDate);
      setConfirmDelete(false);
      setSaveStatus("salvo");
      void setPaperWindowDate(targetDate);
      if (!isTauriRuntime()) {
        try {
          const raw = localStorage.getItem(DEMO_STORAGE_KEY);
          const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
          const loaded = map[targetDate] ?? "";
          setContent(loaded);
          if (!loaded.trim()) setMode("edit");
        } catch {
          setContent("");
          setMode("edit");
        }
        setFocusSignal((n) => n + 1);
        return;
      }
      try {
        const [text, t, sys] = await Promise.all([
          getNote(targetDate),
          listTags(),
          listSystemApps(false),
        ]);
        setContent(text);
        if (!text.trim()) setMode("edit");
        setTags(t);
        setSystemApps(sys);
        setFocusSignal((n) => n + 1);
      } catch (err) {
        notify(`Erro ao carregar nota: ${String(err)}`);
      }
    },
    [flushPendingSaveIfNeeded, notify]
  );

  useEffect(() => {
    void syncNoteStyles();
    void loadNoteForDate(getInitialPaperDate());
  }, [syncNoteStyles, loadNoteForDate]);

  // Em modo leitura, resolve embeds locais (imagens/código) via backend para visualização fiel
  useEffect(() => {
    if (mode !== "read") return;
    setResolvedReadMarkdown(content);
    if (!isTauriRuntime() || !content.includes("assets/")) return;

    let active = true;
    void (async () => {
      try {
        if (saveStatus !== "salvo") {
          await flushPendingSaveIfNeeded();
          if (saveStatus === "pendente") {
            await flushSave(date, content);
          }
        }
        const exp = await getNoteExport(date);
        if (active) {
          setResolvedReadMarkdown(exp.selfContainedMarkdown || content);
        }
      } catch {
        // Fallback para conteúdo em memória
      }
    })();

    return () => {
      active = false;
    };
  }, [date, mode, content, saveStatus, flushPendingSaveIfNeeded, flushSave]);

  const renderedReadHtml = useMemo(() => {
    if (!resolvedReadMarkdown.trim()) return "";
    return renderReportMarkdownToHtml(resolvedReadMarkdown);
  }, [resolvedReadMarkdown]);

  // Escuta abertura via atalho global / tray, atualizações de outras notas e preferências
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFERENCES_STORAGE_KEY) {
        setPreferences(loadPreferences());
      }
    };
    window.addEventListener("storage", onStorage);

    if (!isTauriRuntime()) {
      return () => window.removeEventListener("storage", onStorage);
    }

    const unlisteners: Array<() => void> = [];
    void (async () => {
      unlisteners.push(
        await listen<string>("daylog:paper-note-opened", (ev) => {
          const nextDate = ev.payload || todayIso();
          setPreferences(loadPreferences());
          void syncNoteStyles();
          void loadNoteForDate(nextDate);
        })
      );
      unlisteners.push(
        await listen<NoteStyleMap>("daylog:note-styles-updated", (ev) => {
          if (ev.payload) {
            noteStylesRef.current = ev.payload;
            setNoteStyles(ev.payload);
          }
        })
      );
      unlisteners.push(
        await listen<string>("daylog:notes-updated", (ev) => {
          if (ev.payload === dateRef.current && saveTimerRef.current === null) {
            void getNote(dateRef.current)
              .then((fresh) => {
                if (fresh !== contentRef.current) setContent(fresh);
              })
              .catch(() => {});
          }
        })
      );
      unlisteners.push(
        await listen<DaylogPreferences>("daylog:preferences-updated", (ev) => {
          if (ev.payload) {
            setPreferences(ev.payload);
          }
        })
      );
    })();

    return () => {
      window.removeEventListener("storage", onStorage);
      for (const unlisten of unlisteners) unlisten();
    };
  }, [loadNoteForDate, syncNoteStyles]);

  const handleClose = useCallback(async () => {
    if (preferencesRef.current.autoSave) {
      await flushPendingSaveIfNeeded();
    }
    await hidePaperNote();
  }, [flushPendingSaveIfNeeded]);

  // Esc fecha painel aberto, confirmação ou a folha flutuante (preserva modais <dialog> abertos)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (
          document.querySelector("dialog[open]") ||
          (e.target instanceof Element && e.target.closest("dialog"))
        ) {
          return;
        }
        if (paperPickerOpen) {
          setPaperPickerOpen(false);
          return;
        }
        if (confirmDelete) {
          setConfirmDelete(false);
          return;
        }
        void handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paperPickerOpen, confirmDelete, handleClose]);

  const handleChange = useCallback(
    (next: string) => {
      setContent(next);
      if (!preferencesRef.current.autoSave) {
        setSaveStatus("pendente");
        return;
      }
      setSaveStatus("salvando");
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const targetDate = dateRef.current;
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave(targetDate, next);
      }, 360);
    },
    [flushSave]
  );

  const handleForceSave = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await flushSave(dateRef.current, contentRef.current);
  }, [flushSave]);

  const handleInsertTimestamp = () => {
    const stamp = `- **${currentTimeHHMM()}** — `;
    const cur = contentRef.current;
    const prefix = cur && !cur.endsWith("\n") ? "\n" : "";
    if (mode !== "edit") setMode("edit");
    handleChange(`${cur}${prefix}${stamp}`);
    setFocusSignal((n) => n + 1);
  };

  const handleAttach = async () => {
    if (!isTauriRuntime()) {
      notify("Anexar arquivos locais disponível no app desktop.");
      return;
    }
    try {
      await flushPendingSaveIfNeeded();
      const picked = await pickFileToAttach();
      if (!picked) return;
      const res = await attachFileToNote(dateRef.current, picked);
      const updated = await appendQuickNote(dateRef.current, res.markdownSnippet, false);
      setContent(updated);
      setSaveStatus("salvo");
      void emit("daylog:notes-updated", dateRef.current);
      notify(`Anexado: ${res.fileName}`);
    } catch (err) {
      notify(`Erro ao anexar: ${String(err)}`);
    }
  };

  const handleScreenshot = async () => {
    if (!isTauriRuntime()) {
      notify("Captura de tela disponível no app desktop.");
      return;
    }
    try {
      await flushPendingSaveIfNeeded();
      const res = await takeScreenshot(dateRef.current, true);
      if (!res) return;
      const updated = await appendQuickNote(dateRef.current, res.markdownSnippet, false);
      setContent(updated);
      setSaveStatus("salvo");
      void emit("daylog:notes-updated", dateRef.current);
      notify("Print inserido na nota!");
    } catch (err) {
      notify(`Erro no print: ${String(err)}`);
    }
  };

  const handleExportMarkdown = async () => {
    try {
      if (saveStatus !== "salvo") {
        await handleForceSave();
      }
      const saved = await exportMarkdownReportDialog(
        `daylog-${dateRef.current}.md`,
        contentRef.current
      );
      if (saved) notify("Markdown salvo!");
    } catch (err) {
      notify(`Erro ao salvar .md: ${String(err)}`);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      if (saveStatus !== "salvo") {
        await handleForceSave();
      }
      let md = contentRef.current;
      let title = `Daylog ${formatDateShortPtBr(dateRef.current)}`;
      if (isTauriRuntime()) {
        const exp = await getNoteExport(dateRef.current);
        md = exp.selfContainedMarkdown || md;
        if (exp.title && exp.title !== "Sem título") {
          title = `${exp.title} — ${formatDateShortPtBr(dateRef.current)}`;
        }
      }
      const htmlBody = renderReportMarkdownToHtml(md.trim() ? md : "_Nota vazia._");
      const printable = buildPrintableReportHtml(title, htmlBody, {
        fontFamilyCss: resolveFontFamilyCss(preferences.fontFamily),
        fontSizePx: preferences.fontSize,
        subtitle: formatDateLongPtBr(dateRef.current),
      });
      const result = await exportPdfReportDialog(
        `daylog-${dateRef.current}.pdf`,
        printable,
        "Salvar nota em PDF"
      );
      if (result) {
        notify(
          result.mode === "saved"
            ? "PDF salvo!"
            : "Janela de impressão aberta — salve como PDF"
        );
      }
    } catch (err) {
      notify(`Erro ao gerar PDF: ${String(err)}`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleConfirmDelete = async () => {
    const targetDate = dateRef.current;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    if (!isTauriRuntime()) {
      try {
        const raw = localStorage.getItem(DEMO_STORAGE_KEY);
        const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        delete map[targetDate];
        localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(map));
      } catch {
        // ignore
      }
      const nextStyles = { ...noteStylesRef.current };
      delete nextStyles[targetDate];
      noteStylesRef.current = nextStyles;
      setNoteStyles(nextStyles);
      saveDemoNoteStyles(nextStyles);
      setContent("");
      setSaveStatus("salvo");
      setConfirmDelete(false);
      notify(`Nota de ${formatDateShortPtBr(targetDate)} excluída.`);
      return;
    }

    try {
      await deleteNote(targetDate);
      const nextStyles = { ...noteStylesRef.current };
      delete nextStyles[targetDate];
      noteStylesRef.current = nextStyles;
      setNoteStyles(nextStyles);
      setContent("");
      setSaveStatus("salvo");
      setConfirmDelete(false);
      void emit("daylog:notes-updated", targetDate);
      await hidePaperNote();
    } catch (err) {
      notify(`Erro ao excluir nota: ${String(err)}`);
    }
  };

  const savedNoteStyle = noteStyles[date];
  const effectiveStyle = resolveEffectiveNoteStyle(savedNoteStyle, preferences, date);
  const paperStyle: ConcretePaperStyle = effectiveStyle.paperStyle;
  const palette: NotePaperPalette = effectiveStyle.paperPalette;
  const tapeStyle = effectiveStyle.tapeStyle;
  const tapeColor: NoteTapeColor = effectiveStyle.tapeColor;
  const tapePosition: NoteTapePosition = effectiveStyle.tapePosition;

  const handleSelectPaperStyle = (nextPaper: ConcretePaperStyle) => {
    void updateCurrentNoteStyle({ paperStyle: nextPaper });
  };

  const handleSelectPalette = (nextPalette: NotePaperPalette) => {
    void updateCurrentNoteStyle({ paperPalette: nextPalette });
  };

  const handleSelectTapeStyle = (nextTapePref: NoteTapeStyle) => {
    void updateCurrentNoteStyle({ tapeStyle: resolveCardTapeStyle(nextTapePref, date) });
  };

  const handleSelectTapeColor = (nextColor: NoteTapeColor) => {
    void updateCurrentNoteStyle({ tapeColor: nextColor });
  };

  const handleSelectTapePosition = (nextPos: NoteTapePosition) => {
    void updateCurrentNoteStyle({ tapePosition: nextPos });
  };

  return (
    <div className="floating-paper-stage">
      <section
        className="floating-paper-sheet"
        data-paper={paperStyle}
        data-palette={palette}
        aria-label={`Nota de ${formatDateLongPtBr(date)}`}
      >
        {/* Cabeçalho no mesmo estilo do Editar Nota, arrastável para mover a janela */}
        <header className="note-sheet-header floating-note-header" data-tauri-drag-region>
          <div className="note-sheet-title-wrap" data-tauri-drag-region>
            <div className="floating-day-stepper" role="group" aria-label="Navegar entre dias">
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => void loadNoteForDate(shiftIsoDate(date, -1))}
                title="Dia anterior"
                aria-label="Dia anterior"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => void loadNoteForDate(shiftIsoDate(date, 1))}
                title="Próximo dia"
                aria-label="Próximo dia"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <div className="note-sheet-date-info" data-tauri-drag-region>
              <h1 data-tauri-drag-region>{formatDateLongPtBr(date)}</h1>
              <div className="note-sheet-meta" data-tauri-drag-region>
                <span data-tauri-drag-region>{date}.md</span>
                <span data-tauri-drag-region>·</span>
                <span
                  className={`save-badge save-badge--${saveStatus}`}
                  data-tauri-drag-region
                >
                  {saveStatus === "salvando"
                    ? "Salvando..."
                    : saveStatus === "pendente"
                      ? "Alterações não salvas"
                      : "Salvo"}
                </span>
              </div>
            </div>
          </div>

          <div className="note-sheet-actions">
            <div className="segmented-control" role="group" aria-label="Modo da nota">
              <button
                type="button"
                className={`seg-btn ${mode === "read" ? "active" : ""}`}
                onClick={() => setMode("read")}
              >
                <Eye size={14} /> Ver
              </button>
              <button
                type="button"
                className={`seg-btn ${mode === "edit" ? "active" : ""}`}
                onClick={() => setMode("edit")}
              >
                <Edit3 size={14} /> Editar
              </button>
            </div>

            {!preferences.autoSave && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleForceSave()}
                disabled={saveStatus === "salvo"}
              >
                <Save size={14} /> Salvar
              </button>
            )}

            <button
              type="button"
              className={`btn btn-icon ${paperPickerOpen ? "btn-active" : "btn-ghost"}`}
              onClick={() => setPaperPickerOpen((v) => !v)}
              title="Trocar estilo ou cor do papel"
              aria-label="Trocar estilo ou cor do papel"
              aria-expanded={paperPickerOpen}
            >
              <Palette size={15} />
            </button>

            <button
              type="button"
              className="btn"
              onClick={() => void handleExportMarkdown()}
              title="Exportar esta nota como arquivo .md"
            >
              <Download size={14} /> Markdown
            </button>

            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleExportPdf()}
              disabled={exportingPdf}
              title="Imprimir ou exportar esta nota em PDF"
            >
              <Printer size={14} /> {exportingPdf ? "Preparando..." : "PDF"}
            </button>

            <button
              type="button"
              className="btn btn-icon btn-ghost"
              onClick={() => void handleClose()}
              title="Fechar nota (Esc)"
              aria-label="Fechar nota"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Seletor rápido de estilo individual desta nota */}
        {paperPickerOpen && (
          <div className="floating-paper-picker">
            <div className="floating-picker-header-row">
              <div className="floating-picker-group-label">
                {savedNoteStyle ? "Estilo personalizado desta nota" : "Personalizar somente esta nota"}
              </div>
              {savedNoteStyle && (
                <button
                  type="button"
                  className="btn btn-ghost btn-compact"
                  onClick={() => void handleResetNoteStyle()}
                  title="Remover personalização individual e voltar a acompanhar o estilo padrão"
                >
                  Usar padrão
                </button>
              )}
            </div>
            <div className="floating-picker-row">
              {CONCRETE_PAPER_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`floating-style-chip ${paperStyle === opt.value ? "active" : ""}`}
                  onClick={() => handleSelectPaperStyle(opt.value)}
                  title={opt.label}
                >
                  <span className={`mini-paper-dot mini-paper-preview--${opt.value}`} />
                  <span>{opt.label.split(" ")[0]}</span>
                </button>
              ))}
            </div>
            <div className="floating-picker-swatches">
              {PAPER_PALETTE_OPTIONS.map((pal) => (
                <button
                  key={pal.value}
                  type="button"
                  className={`floating-swatch-btn ${palette === pal.value ? "active" : ""}`}
                  style={{ background: pal.swatch }}
                  onClick={() => handleSelectPalette(pal.value)}
                  title={`Cor do papel: ${pal.label}`}
                  aria-label={`Cor do papel: ${pal.label}`}
                />
              ))}
            </div>

            <div className="floating-picker-divider" />
            <div className="floating-picker-header-row">
              <span className="floating-picker-group-label">Data no topo</span>
              {tapeStyle !== null && (
                <div
                  className="floating-pos-group"
                  role="group"
                  aria-label="Posição da data no topo"
                >
                  {TAPE_POSITION_OPTIONS.map((pos) => (
                    <button
                      key={pos.value}
                      type="button"
                      className={`floating-pos-btn ${tapePosition === pos.value ? "active" : ""}`}
                      onClick={() => handleSelectTapePosition(pos.value)}
                      title={`Posição: ${pos.label}`}
                    >
                      {pos.label[0]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="floating-picker-row">
              {TAPE_STYLE_OPTIONS.map((opt) => {
                const isSelected = savedNoteStyle
                  ? tapeStyleMatchesOption(tapeStyle, opt.value)
                  : preferences.tapeStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`floating-style-chip ${isSelected ? "active" : ""}`}
                    onClick={() => handleSelectTapeStyle(opt.value)}
                    title={opt.label}
                  >
                    <span className={`mini-tape-chip-preview mini-tape-preview--${opt.value}`} />
                    <span>{opt.value === "none" ? "Oculta" : opt.label.split(" ")[0]}</span>
                  </button>
                );
              })}
            </div>

            {tapeStyle !== null && (
              <div className="floating-picker-swatches">
                {TAPE_COLOR_OPTIONS.map((col) => (
                  <button
                    key={col.value}
                    type="button"
                    className={`floating-swatch-btn ${tapeColor === col.value ? "active" : ""}`}
                    style={{ background: col.swatch }}
                    onClick={() => handleSelectTapeColor(col.value)}
                    title={`Cor da data: ${col.label}`}
                    aria-label={`Cor da data: ${col.label}`}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Subbarra de dicas e ações rápidas de edição */}
        {mode === "edit" && (
          <div className="note-sheet-subbar">
            <div className="note-sheet-hints">
              <span>
                <code>@</code> arquivo / git:&lt;pasta&gt; / browser / app / snippet
              </span>
              <span>
                <code>#</code> tag
              </span>
              <span>
                <code>⌘V</code> colar imagem
              </span>
            </div>
            <div className="note-sheet-edit-tools">
              <button
                type="button"
                className="chip-btn"
                onClick={handleInsertTimestamp}
                title={`Inserir horário (${currentTimeHHMM()})`}
              >
                <Clock size={13} /> Horário
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => setGitPickerSignal((n) => n + 1)}
                title="Importar commits Git da data da nota (@git:<caminho>)"
              >
                <GitCommitHorizontal size={13} /> Git
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => void handleScreenshot()}
                title="Capturar print da região (⌘⇧S)"
              >
                <Camera size={13} /> Print
              </button>
              <button
                type="button"
                className="chip-btn"
                onClick={() => void handleAttach()}
                title="Copiar e anexar arquivo à nota"
              >
                <Paperclip size={13} /> Anexar
              </button>
            </div>
          </div>
        )}

        {/* Corpo principal (leitura ou edição Markdown) */}
        <div className="note-sheet-body">
          {mode === "read" ? (
            <div
              className="note-reader-surface"
              onDoubleClick={() => setMode("edit")}
              title="Dê um duplo clique para editar"
            >
              {renderedReadHtml ? (
                <div
                  className="note-reader-content"
                  dangerouslySetInnerHTML={{ __html: renderedReadHtml }}
                />
              ) : (
                <div className="note-reader-empty">
                  <p>Esta nota ainda está em branco.</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setMode("edit")}
                  >
                    <Edit3 size={15} /> Começar a escrever
                  </button>
                </div>
              )}
            </div>
          ) : (
            <MarkdownEditor
              date={date}
              value={content}
              onChange={handleChange}
              tags={tags}
              systemApps={systemApps}
              onNotify={notify}
              spellCheck={preferences.spellCheck}
              focusSignal={focusSignal}
              gitPickerSignal={gitPickerSignal}
            />
          )}
        </div>

        {/* Rodapé com exclusão segura e status de salvamento */}
        <footer className="note-sheet-footer">
          <div className="note-sheet-delete-area">
            {confirmDelete ? (
              <div className="inline-confirm" role="alert">
                <span>Excluir a nota de {formatDateShortPtBr(date)}?</span>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void handleConfirmDelete()}
                >
                  Excluir
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancelar
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-subtle-danger"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 size={14} /> Excluir nota
              </button>
            )}
          </div>

          <div className="note-sheet-footer-tip">
            {mode === "read"
              ? "Dica: dê um duplo clique no texto para editar livremente"
              : preferences.autoSave
                ? "Salvamento automático ativo"
                : "Lembre-se de clicar em Salvar ao concluir"}
          </div>
        </footer>
      </section>

      {toast && (
        <div className="status-toast status-toast--mini" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
