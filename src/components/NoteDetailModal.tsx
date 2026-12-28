import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Camera,
  Download,
  Edit3,
  Eye,
  GitCommitHorizontal,
  Paperclip,
  Printer,
  Save,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import {
  exportMarkdownReportDialog,
  exportPdfReportDialog,
  getNoteExport,
  isTauriRuntime,
} from "../api/tauri";
import type {
  ConcretePaperStyle,
  DaylogPreferences,
  NotePaperPalette,
  SystemApp,
  TagCount,
} from "../types";
import { formatDateLongPtBr, formatDateShortPtBr } from "../utils/date";
import {
  buildPrintableReportHtml,
  renderReportMarkdownToHtml,
} from "../utils/markdown";
import { resolveFontFamilyCss } from "../utils/preferences";
import { MarkdownEditor } from "./MarkdownEditor";

interface NoteDetailModalProps {
  open: boolean;
  date: string | null;
  content: string;
  saveStatus: "salvo" | "salvando" | "pendente";
  paperStyle: ConcretePaperStyle;
  paperPalette: NotePaperPalette;
  preferences: DaylogPreferences;
  tags: TagCount[];
  systemApps: SystemApp[];
  onClose: () => void;
  onChangeContent: (next: string) => void;
  onForceSave: () => Promise<void>;
  onAttachFile: () => Promise<void>;
  onCaptureScreenshot: () => Promise<void>;
  onDeleteNote: (date: string) => Promise<void>;
  onPopOutPaper?: (date: string) => void;
  onNotify: (msg: string) => void;
}

export function NoteDetailModal({
  open,
  date,
  content,
  saveStatus,
  paperStyle,
  paperPalette,
  preferences,
  tags,
  systemApps,
  onClose,
  onChangeContent,
  onForceSave,
  onAttachFile,
  onCaptureScreenshot,
  onDeleteNote,
  onPopOutPaper,
  onNotify,
}: NoteDetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [mode, setMode] = useState<"read" | "edit">(preferences.defaultNoteMode);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [gitPickerSignal, setGitPickerSignal] = useState(0);
  const [resolvedReadMarkdown, setResolvedReadMarkdown] = useState<string>(content);

  // Abrir/fechar <dialog> nativo
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Definir modo inicial quando abrir uma nota (se nota vazia, vai direto para editar)
  useEffect(() => {
    if (!open || !date) return;
    setConfirmDelete(false);
    if (!content.trim()) {
      setMode("edit");
    } else {
      setMode(preferences.defaultNoteMode);
    }
  }, [open, date]);

  // Em modo leitura, resolve embeds locais (imagens/código) via backend para visualização fiel
  useEffect(() => {
    if (!open || !date || mode !== "read") return;
    setResolvedReadMarkdown(content);
    if (!isTauriRuntime() || !content.includes("assets/")) return;

    let active = true;
    void (async () => {
      try {
        if (saveStatus !== "salvo") {
          await onForceSave();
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
  }, [open, date, mode, content]);

  const renderedReadHtml = useMemo(() => {
    if (!resolvedReadMarkdown.trim()) return "";
    return renderReportMarkdownToHtml(resolvedReadMarkdown);
  }, [resolvedReadMarkdown]);

  const handleSaveMarkdownFile = async () => {
    if (!date) return;
    try {
      if (saveStatus !== "salvo") {
        await onForceSave();
      }
      const saved = await exportMarkdownReportDialog(`daylog-${date}.md`, content);
      if (saved) {
        onNotify(`Markdown salvo em ${saved}`);
      }
    } catch (err) {
      onNotify(`Erro ao salvar Markdown: ${String(err)}`);
    }
  };

  const handleExportPdf = async () => {
    if (!date) return;
    setExportingPdf(true);
    try {
      if (saveStatus !== "salvo") {
        await onForceSave();
      }
      let selfContainedMd = content;
      let noteTitle = `Daylog ${formatDateShortPtBr(date)}`;
      if (isTauriRuntime()) {
        const exp = await getNoteExport(date);
        selfContainedMd = exp.selfContainedMarkdown || content;
        if (exp.title && exp.title !== "Sem título") {
          noteTitle = `${exp.title} — ${formatDateShortPtBr(date)}`;
        }
      }
      const htmlBody = renderReportMarkdownToHtml(
        selfContainedMd.trim() ? selfContainedMd : "_Nota vazia._"
      );
      const printableHtml = buildPrintableReportHtml(noteTitle, htmlBody, {
        fontFamilyCss: resolveFontFamilyCss(preferences.fontFamily),
        fontSizePx: preferences.fontSize,
        subtitle: formatDateLongPtBr(date),
      });
      const result = await exportPdfReportDialog(
        `daylog-${date}.pdf`,
        printableHtml,
        "Salvar nota em PDF"
      );
      if (result) {
        onNotify(
          result.mode === "saved"
            ? `PDF salvo em ${result.path}`
            : "Janela de impressão aberta — escolha 'Salvar como PDF'"
        );
      }
    } catch (err) {
      onNotify(`Erro ao exportar PDF: ${String(err)}`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!date) return;
    await onDeleteNote(date);
    setConfirmDelete(false);
    onClose();
  };

  if (!date) return null;

  return (
    <dialog
      ref={dialogRef}
      className="note-sheet-dialog"
      data-paper={paperStyle}
      data-palette={paperPalette}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        onClose();
      }}
    >
      <header className="note-sheet-header">
        <div className="note-sheet-title-wrap">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            title="Voltar ao mural (Esc)"
          >
            <ArrowLeft size={15} /> Mural
          </button>
          <div className="note-sheet-date-info">
            <h1 id={titleId}>{formatDateLongPtBr(date)}</h1>
            <div className="note-sheet-meta">
              <span>{date}.md</span>
              <span>·</span>
              <span className={`save-badge save-badge--${saveStatus}`}>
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
              onClick={() => void onForceSave()}
              disabled={saveStatus === "salvo"}
            >
              <Save size={14} /> Salvar
            </button>
          )}

          {onPopOutPaper && (
            <button
              type="button"
              className="btn btn-mint"
              onClick={() => onPopOutPaper(date)}
              title="Destacar esta nota como folha flutuante na área de trabalho"
            >
              <StickyNote size={14} /> Destacar
            </button>
          )}

          <button
            type="button"
            className="btn"
            onClick={() => void handleSaveMarkdownFile()}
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
            onClick={onClose}
            aria-label="Fechar nota"
          >
            <X size={16} />
          </button>
        </div>
      </header>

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
              onClick={() => setGitPickerSignal((n) => n + 1)}
              title="Importar commits Git da data da nota (@git:<caminho>)"
            >
              <GitCommitHorizontal size={13} /> Git
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => void onCaptureScreenshot()}
              title="Capturar print da região (⌘⇧S)"
            >
              <Camera size={13} /> Print
            </button>
            <button
              type="button"
              className="chip-btn"
              onClick={() => void onAttachFile()}
              title="Copiar e anexar arquivo à nota"
            >
              <Paperclip size={13} /> Anexar
            </button>
          </div>
        </div>
      )}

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
            onChange={onChangeContent}
            tags={tags}
            systemApps={systemApps}
            onNotify={onNotify}
            spellCheck={preferences.spellCheck}
            gitPickerSignal={gitPickerSignal}
          />
        )}
      </div>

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
    </dialog>
  );
}
