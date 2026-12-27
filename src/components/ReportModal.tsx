import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Download, FileText, Printer, X } from "lucide-react";
import {
  buildReport,
  exportHtmlReportDialog,
  exportMarkdownReportDialog,
  exportPdfReportDialog,
  isTauriRuntime,
} from "../api/tauri";
import type { AppCount, ReportResult, TagCount } from "../types";
import { offsetDaysIso, todayIso } from "../utils/date";
import { buildPrintableReportHtml, renderReportMarkdownToHtml } from "../utils/markdown";

interface ReportModalProps {
  open: boolean;
  onClose: () => void;
  availableTags: TagCount[];
  availableApps: AppCount[];
  onNotify: (msg: string) => void;
}

export function ReportModal({
  open,
  onClose,
  availableTags,
  availableApps,
  onNotify,
}: ReportModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [startDate, setStartDate] = useState(() => offsetDaysIso(-6));
  const [endDate, setEndDate] = useState(() => todayIso());
  const [groupBy, setGroupBy] = useState<"date" | "tag">("date");
  const [title, setTitle] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [selectedApps, setSelectedApps] = useState<string[]>([]);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const loadReport = async () => {
    if (!isTauriRuntime()) return;
    setLoading(true);
    try {
      const res = await buildReport({
        startDate,
        endDate,
        tags: selectedTags,
        apps: selectedApps,
        groupBy,
        title: title.trim() || undefined,
      });
      setReport(res);
    } catch (err) {
      onNotify(`Erro ao gerar relatório: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadReport();
    }
  }, [open, startDate, endDate, groupBy, selectedTags, selectedApps]);

  const previewHtml = useMemo(() => {
    if (!report) return "";
    return renderReportMarkdownToHtml(report.selfContainedMarkdown);
  }, [report]);

  const toggleItem = (list: string[], item: string, setter: (v: string[]) => void) => {
    setter(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  const applyPreset = (preset: "today" | "week" | "month") => {
    const today = todayIso();
    if (preset === "today") {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === "week") {
      setStartDate(offsetDaysIso(-6));
      setEndDate(today);
    } else {
      const now = new Date();
      const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
      setStartDate(first);
      setEndDate(today);
    }
  };

  const handleExportMarkdown = async () => {
    if (!report) return;
    try {
      const fileName = `relatorio-${startDate}-a-${endDate}.md`;
      const saved = await exportMarkdownReportDialog(fileName, report.markdown);
      if (saved) {
        onNotify(`Relatório Markdown salvo em ${saved}`);
      }
    } catch (err) {
      onNotify(`Erro ao exportar Markdown: ${String(err)}`);
    }
  };

  const handleExportPdf = async () => {
    if (!report) return;
    setExportingPdf(true);
    try {
      const printableHtml = buildPrintableReportHtml(report.title, previewHtml);
      const fileName = `relatorio-${startDate}-a-${endDate}.pdf`;
      const result = await exportPdfReportDialog(
        fileName,
        printableHtml,
        "Salvar relatório em PDF"
      );
      if (result) {
        onNotify(
          result.mode === "saved"
            ? `Relatório PDF salvo em ${result.path}`
            : "Janela de impressão aberta — escolha 'Salvar como PDF'"
        );
      }
    } catch (err) {
      onNotify(`Erro ao exportar PDF: ${String(err)}`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportHtml = async () => {
    if (!report) return;
    try {
      const printableHtml = buildPrintableReportHtml(report.title, previewHtml);
      const fileName = `relatorio-${startDate}-a-${endDate}.html`;
      const saved = await exportHtmlReportDialog(fileName, printableHtml);
      if (saved) {
        onNotify(`Relatório HTML salvo em ${saved}`);
      }
    } catch (err) {
      onNotify(`Erro ao exportar HTML: ${String(err)}`);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={onClose}
    >
      <div className="dialog-header">
        <h1 id={titleId} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <FileText size={18} /> Gerador de Relatórios (Offline)
        </h1>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Fechar">
          <X size={16} />
        </button>
      </div>

      <div className="dialog-body">
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="chip-btn" onClick={() => applyPreset("today")}>
            Hoje
          </button>
          <button type="button" className="chip-btn" onClick={() => applyPreset("week")}>
            Últimos 7 dias
          </button>
          <button type="button" className="chip-btn" onClick={() => applyPreset("month")}>
            Este mês
          </button>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="rep-start">Data inicial</label>
            <input
              id="rep-start"
              type="date"
              className="input-box"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="rep-end">Data final</label>
            <input
              id="rep-end"
              type="date"
              className="input-box"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="rep-group">Agrupamento</label>
            <select
              id="rep-group"
              className="input-box"
              value={groupBy}
              onChange={(e) => setGroupBy(e.target.value as "date" | "tag")}
            >
              <option value="date">Por data (cronológico)</option>
              <option value="tag">Por #tag</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="rep-title">Título personalizado (opcional)</label>
            <input
              id="rep-title"
              type="text"
              className="input-box"
              placeholder="Relatório de Home Office..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => void loadReport()}
            />
          </div>
        </div>

        {availableTags.length > 0 && (
          <div className="field">
            <label>Filtrar por #tags (vazio = todas)</label>
            <div className="chip-cloud">
              {availableTags.map((t) => (
                <button
                  key={t.tag}
                  type="button"
                  className={`chip-btn ${selectedTags.includes(t.tag) ? "active" : ""}`}
                  onClick={() => toggleItem(selectedTags, t.tag, setSelectedTags)}
                >
                  #{t.tag}
                </button>
              ))}
            </div>
          </div>
        )}

        {availableApps.length > 0 && (
          <div className="field">
            <label>Filtrar por @aplicativos (vazio = todos)</label>
            <div className="chip-cloud">
              {availableApps.map((a) => (
                <button
                  key={a.app}
                  type="button"
                  className={`chip-btn app-chip ${selectedApps.includes(a.app) ? "active" : ""}`}
                  onClick={() => toggleItem(selectedApps, a.app, setSelectedApps)}
                >
                  @{a.app}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="field">
          <label>
            Pré-visualização {report ? `(${report.totalDays} dia(s) incluído(s))` : ""}
          </label>
          <div className="report-preview-frame">
            {loading ? (
              <p>Compilando relatório...</p>
            ) : report ? (
              <div dangerouslySetInnerHTML={{ __html: previewHtml }} />
            ) : (
              <p>Selecione um período para visualizar o relatório.</p>
            )}
          </div>
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn" onClick={onClose}>
          Fechar
        </button>
        <button
          type="button"
          className="btn"
          disabled={!report}
          onClick={() => void handleExportHtml()}
        >
          <Download size={15} /> Salvar HTML
        </button>
        <button
          type="button"
          className="btn"
          disabled={!report}
          onClick={() => void handleExportMarkdown()}
        >
          <Download size={15} /> Exportar Markdown
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!report || exportingPdf}
          onClick={() => void handleExportPdf()}
        >
          <Printer size={15} /> {exportingPdf ? "Gerando PDF..." : "Exportar PDF"}
        </button>
      </div>
    </dialog>
  );
}
