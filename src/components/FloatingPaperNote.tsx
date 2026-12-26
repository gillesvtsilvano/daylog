import { useCallback, useEffect, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Palette,
  Paperclip,
  Printer,
  X,
} from "lucide-react";
import {
  appendQuickNote,
  attachFileToNote,
  exportMarkdownReportDialog,
  getNote,
  getNoteExport,
  hidePaperNote,
  isTauriRuntime,
  listSystemApps,
  listTags,
  pickFileToAttach,
  saveNote,
  setPaperWindowDate,
  takeScreenshot,
} from "../api/tauri";
import type {
  ConcretePaperStyle,
  DaylogPreferences,
  NotePaperPalette,
  SystemApp,
  TagCount,
} from "../types";
import {
  currentTimeHHMM,
  formatCardDayParts,
  formatDateLongPtBr,
  formatDateShortPtBr,
  todayIso,
} from "../utils/date";
import {
  buildPrintableReportHtml,
  printHtmlAsPdf,
  renderReportMarkdownToHtml,
} from "../utils/markdown";
import {
  FLOATING_PAPER_STYLE_OPTIONS,
  PAPER_PALETTE_OPTIONS,
  PREFERENCES_STORAGE_KEY,
  TAPE_COLOR_OPTIONS,
  TAPE_POSITION_OPTIONS,
  TAPE_STYLE_OPTIONS,
  applyPreferencesToDocument,
  loadPreferences,
  resolveCardTapeStyle,
  resolveFontFamilyCss,
  savePreferences,
} from "../utils/preferences";
import { MarkdownEditor } from "./MarkdownEditor";

const DEMO_STORAGE_KEY = "daylog-demo-notes-v1";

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
  const [saveStatus, setSaveStatus] = useState<"salvo" | "salvando">("salvo");
  const [preferences, setPreferences] = useState<DaylogPreferences>(() => loadPreferences());
  const [paperPickerOpen, setPaperPickerOpen] = useState(false);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [systemApps, setSystemApps] = useState<SystemApp[]>([]);
  const [focusSignal, setFocusSignal] = useState(1);
  const [toast, setToast] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const dateRef = useRef(date);
  dateRef.current = date;
  const contentRef = useRef(content);
  contentRef.current = content;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    applyPreferencesToDocument(preferences);
    document.documentElement.setAttribute("data-window-mode", "paper");
  }, [preferences]);

  const updatePref = useCallback(
    <K extends keyof DaylogPreferences>(key: K, value: DaylogPreferences[K]) => {
      setPreferences((prev) => {
        const next = { ...prev, [key]: value };
        savePreferences(next);
        if (isTauriRuntime()) {
          void emit("daylog:preferences-updated", next);
        }
        return next;
      });
    },
    []
  );

  const loadNoteForDate = useCallback(
    async (targetDate: string) => {
      setDate(targetDate);
      setSaveStatus("salvo");
      void setPaperWindowDate(targetDate);
      if (!isTauriRuntime()) {
        try {
          const raw = localStorage.getItem(DEMO_STORAGE_KEY);
          const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
          setContent(map[targetDate] ?? "");
        } catch {
          setContent("");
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
        setTags(t);
        setSystemApps(sys);
        setFocusSignal((n) => n + 1);
      } catch (err) {
        notify(`Erro ao carregar nota: ${String(err)}`);
      }
    },
    [notify]
  );

  useEffect(() => {
    void loadNoteForDate(getInitialPaperDate());
  }, [loadNoteForDate]);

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
          void loadNoteForDate(nextDate);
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
  }, [loadNoteForDate]);

  const flushSave = useCallback(async (targetDate: string, text: string) => {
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
    try {
      await saveNote(targetDate, text);
      setSaveStatus("salvo");
      void emit("daylog:notes-updated", targetDate);
    } catch (err) {
      notify(`Erro ao salvar: ${String(err)}`);
    }
  }, [notify]);

  const handleClose = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      await flushSave(dateRef.current, contentRef.current);
    }
    await hidePaperNote();
  }, [flushSave]);

  // Esc fecha a folha de papel flutuante cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (paperPickerOpen) {
          setPaperPickerOpen(false);
          return;
        }
        void handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [paperPickerOpen, handleClose]);

  const handleChange = useCallback(
    (next: string) => {
      setContent(next);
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

  const handleInsertTimestamp = () => {
    const stamp = `- **${currentTimeHHMM()}** — `;
    const cur = contentRef.current;
    const prefix = cur && !cur.endsWith("\n") ? "\n" : "";
    handleChange(`${cur}${prefix}${stamp}`);
    setFocusSignal((n) => n + 1);
  };

  const handleAttach = async () => {
    if (!isTauriRuntime()) return;
    try {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        await flushSave(dateRef.current, contentRef.current);
      }
      const picked = await pickFileToAttach();
      if (!picked) return;
      const res = await attachFileToNote(dateRef.current, picked);
      const updated = await appendQuickNote(dateRef.current, res.markdownSnippet, false);
      setContent(updated);
      void emit("daylog:notes-updated", dateRef.current);
      notify(`Anexado: ${res.fileName}`);
    } catch (err) {
      notify(`Erro ao anexar: ${String(err)}`);
    }
  };

  const handleScreenshot = async () => {
    if (!isTauriRuntime()) return;
    try {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
        await flushSave(dateRef.current, contentRef.current);
      }
      const res = await takeScreenshot(dateRef.current, true);
      if (!res) return;
      const updated = await appendQuickNote(dateRef.current, res.markdownSnippet, false);
      setContent(updated);
      void emit("daylog:notes-updated", dateRef.current);
      notify("Print inserido na nota!");
    } catch (err) {
      notify(`Erro no print: ${String(err)}`);
    }
  };

  const handleExportMarkdown = async () => {
    try {
      await flushSave(dateRef.current, contentRef.current);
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
    try {
      await flushSave(dateRef.current, contentRef.current);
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
      printHtmlAsPdf(printable);
    } catch (err) {
      notify(`Erro ao gerar PDF: ${String(err)}`);
    }
  };

  const paperStyle: ConcretePaperStyle = preferences.floatingPaperStyle;
  const palette: NotePaperPalette = preferences.paperPalette;
  const tapeStyle = resolveCardTapeStyle(preferences.tapeStyle, date);
  const { dayNum, weekdayShort, monthShort } = formatCardDayParts(date);

  return (
    <div className="floating-paper-stage">
      <div
        className={`floating-paper-sheet ${tapeStyle ? "floating-paper-sheet--has-tape" : ""}`}
        data-paper={paperStyle}
        data-palette={palette}
      >
        {/* Camada de fundo isolada do papel — clip-path nunca corta a data no topo */}
        <div className="paper-surface-wrap" aria-hidden="true">
          <div className="paper-surface">
            {paperStyle === "spiral-top" && (
              <div className="paper-deco-spiral-top" data-tauri-drag-region>
                {Array.from({ length: 12 }).map((_, idx) => (
                  <span key={idx} className="paper-hole" />
                ))}
              </div>
            )}

            {paperStyle === "notched-left" && (
              <div className="paper-deco-notches-left">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <span key={idx} className="paper-notch paper-notch--floating" />
                ))}
              </div>
            )}

            {paperStyle === "perforated-torn" && (
              <div className="paper-deco-holes-left">
                {Array.from({ length: 11 }).map((_, idx) => (
                  <span key={idx} className="paper-hole-sm" />
                ))}
              </div>
            )}

            {paperStyle === "checklist" && (
              <div className="paper-deco-check-col paper-deco-check-col--floating">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <span key={idx} className="paper-check-sq" />
                ))}
              </div>
            )}
          </div>
          {paperStyle === "curled" && <span className="paper-curl-corner" />}
        </div>

        {/* Data/Fita arrastável no topo (fora do clip-path — nunca cortada!) */}
        {tapeStyle && (
          <div
            className={`washi-tape washi-tape--${tapeStyle} washi-tape--pos-${preferences.tapePosition} floating-paper-tape`}
            data-tape-color={preferences.tapeColor}
            data-tauri-drag-region
            title="Arraste para mover o papel pela tela"
          >
            <span className="washi-tape-label" data-tauri-drag-region>
              {dayNum} {monthShort} · {weekdayShort}
            </span>
          </div>
        )}

        {/* Cabeçalho discreto e arrastável do papel */}
        <header className="floating-paper-header" data-tauri-drag-region>
          <div className="floating-paper-date" data-tauri-drag-region>
            <span
              className={`floating-save-dot floating-save-dot--${saveStatus}`}
              title={saveStatus === "salvando" ? "Salvando..." : "Salvo"}
            />
            <button
              type="button"
              className="paper-date-nav-btn"
              onClick={() => void loadNoteForDate(shiftIsoDate(date, -1))}
              title="Dia anterior"
              aria-label="Dia anterior"
            >
              <ChevronLeft size={12} />
            </button>
            <span data-tauri-drag-region>{formatDateShortPtBr(date)}</span>
            <button
              type="button"
              className="paper-date-nav-btn"
              onClick={() => void loadNoteForDate(shiftIsoDate(date, 1))}
              title="Próximo dia"
              aria-label="Próximo dia"
            >
              <ChevronRight size={12} />
            </button>
          </div>

          <div className="floating-paper-tools">
            <button
              type="button"
              className={`paper-tool-btn ${paperPickerOpen ? "active" : ""}`}
              onClick={() => setPaperPickerOpen((v) => !v)}
              title="Trocar estilo ou cor do papel"
              aria-label="Trocar estilo ou cor do papel"
            >
              <Palette size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn"
              onClick={handleInsertTimestamp}
              title={`Inserir horário (${currentTimeHHMM()})`}
              aria-label="Inserir horário atual"
            >
              <Clock size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn"
              onClick={() => void handleAttach()}
              title="Anexar arquivo"
              aria-label="Anexar arquivo"
            >
              <Paperclip size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn"
              onClick={() => void handleScreenshot()}
              title="Capturar print"
              aria-label="Capturar print"
            >
              <Camera size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn"
              onClick={() => void handleExportMarkdown()}
              title="Salvar Markdown (.md)"
              aria-label="Salvar Markdown"
            >
              <Download size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn"
              onClick={() => void handleExportPdf()}
              title="Exportar PDF"
              aria-label="Exportar PDF"
            >
              <Printer size={14} />
            </button>
            <button
              type="button"
              className="paper-tool-btn paper-tool-btn--close"
              onClick={() => void handleClose()}
              title="Fechar papel (Esc)"
              aria-label="Fechar papel"
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Mini seletor rápido de papel e data no topo diretamente na folha */}
        {paperPickerOpen && (
          <div className="floating-paper-picker">
            <div className="floating-picker-group-label">Papel & Cor</div>
            <div className="floating-picker-row">
              {FLOATING_PAPER_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`floating-style-chip ${paperStyle === opt.value ? "active" : ""}`}
                  onClick={() => updatePref("floatingPaperStyle", opt.value)}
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
                  onClick={() => updatePref("paperPalette", pal.value)}
                  title={`Cor do papel: ${pal.label}`}
                  aria-label={`Cor do papel: ${pal.label}`}
                />
              ))}
            </div>

            <div className="floating-picker-divider" />
            <div className="floating-picker-header-row">
              <span className="floating-picker-group-label">Data no topo</span>
              {preferences.tapeStyle !== "none" && (
                <div className="floating-pos-group" role="group" aria-label="Posição da data no topo">
                  {TAPE_POSITION_OPTIONS.map((pos) => (
                    <button
                      key={pos.value}
                      type="button"
                      className={`floating-pos-btn ${preferences.tapePosition === pos.value ? "active" : ""}`}
                      onClick={() => updatePref("tapePosition", pos.value)}
                      title={`Posição: ${pos.label}`}
                    >
                      {pos.label[0]}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="floating-picker-row">
              {TAPE_STYLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`floating-style-chip ${preferences.tapeStyle === opt.value ? "active" : ""}`}
                  onClick={() => updatePref("tapeStyle", opt.value)}
                  title={opt.label}
                >
                  <span className={`mini-tape-chip-preview mini-tape-preview--${opt.value}`} />
                  <span>{opt.value === "none" ? "Oculta" : opt.label.split(" ")[0]}</span>
                </button>
              ))}
            </div>

            {preferences.tapeStyle !== "none" && (
              <div className="floating-picker-swatches">
                {TAPE_COLOR_OPTIONS.map((col) => (
                  <button
                    key={col.value}
                    type="button"
                    className={`floating-swatch-btn ${preferences.tapeColor === col.value ? "active" : ""}`}
                    style={{ background: col.swatch }}
                    onClick={() => updatePref("tapeColor", col.value)}
                    title={`Cor da data: ${col.label}`}
                    aria-label={`Cor da data: ${col.label}`}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Área de escrita direto no papel */}
        <div className="floating-paper-body">
          <MarkdownEditor
            date={date}
            value={content}
            onChange={handleChange}
            tags={tags}
            systemApps={systemApps}
            onNotify={notify}
            spellCheck={preferences.spellCheck}
            placeholderText="Escreva livremente neste papel..."
            focusSignal={focusSignal}
          />
        </div>
      </div>

      {toast && (
        <div className="status-toast status-toast--mini" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
