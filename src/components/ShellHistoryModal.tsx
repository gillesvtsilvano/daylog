import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowDownUp,
  RefreshCw,
  Search,
  ShieldAlert,
  Terminal,
  X,
} from "lucide-react";
import {
  getShellHistoryForDate,
  isTauriRuntime,
  listShellOptions,
} from "../api/tauri";
import type {
  ShellHistoryEntry,
  ShellHistoryResponse,
  ShellOption,
} from "../types";
import { formatDateLongPtBr, formatDateShortPtBr } from "../utils/date";
import {
  FALLBACK_SHELL_OPTIONS,
  deduplicateShellEntries,
  formatShellHistoryAsBashBlock,
} from "../utils/shellHistory";

interface ShellHistoryModalProps {
  open: boolean;
  date: string;
  initialShell: string | null;
  shellOptions: ShellOption[];
  onClose: () => void;
  onInsert: (markdown: string, count: number) => void;
  onNotify: (message: string) => void;
  onShellOptionsRefreshed?: (options: ShellOption[]) => void;
}

function getShellDisplayName(
  shell: string,
  options: ShellOption[]
): string {
  if (shell === "all") return "Todos os shells";
  const found = options.find((opt) => opt.name === shell);
  return found ? found.label : shell;
}

export function ShellHistoryModal({
  open,
  date,
  initialShell,
  shellOptions,
  onClose,
  onInsert,
  onNotify,
  onShellOptionsRefreshed,
}: ShellHistoryModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const effectiveOptions =
    shellOptions.length > 0 ? shellOptions : FALLBACK_SHELL_OPTIONS;
  const defaultOption =
    effectiveOptions.find((opt) => opt.isDefault) ?? effectiveOptions[0];

  const [activeShell, setActiveShell] = useState<string>(
    initialShell ?? defaultOption.name
  );
  const [response, setResponse] = useState<ShellHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [deduplicate, setDeduplicate] = useState(true);
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [showUntimestamped, setShowUntimestamped] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [reloadTick, setReloadTick] = useState(0);

  // Sincroniza shell inicial e limpa estado ao abrir o modal
  useEffect(() => {
    if (!open) return;
    setActiveShell(initialShell ?? defaultOption.name);
    setSearch("");
    setShowUntimestamped(false);
    setSelectedIds(new Set());
    setError(null);
  }, [open, date, initialShell, defaultOption.name]);

  // Abrir/fechar <dialog> nativo via showModal()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Fallback de light-dismiss para Safari/WKWebView quando `closedby` nativo não existe
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || "closedBy" in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener("pointerdown", onPointerDown);
    dialog.addEventListener("pointerup", onPointerUp);
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown);
      dialog.removeEventListener("pointerup", onPointerUp);
    };
  }, []);

  // Carrega histórico do terminal para a data da nota e shell ativo
  useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    let active = true;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await getShellHistoryForDate(date, activeShell);
        if (!active) return;
        setResponse(res);
        setSelectedIds((prev) => {
          if (prev.size === 0) return prev;
          const valid = new Set([
            ...res.entries.map((e) => e.id),
            ...res.untimestampedEntries.map((e) => e.id),
          ]);
          const next = new Set<string>();
          for (const id of prev) {
            if (valid.has(id)) next.add(id);
          }
          return next;
        });
      } catch (err) {
        if (!active) return;
        setResponse(null);
        setError(String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, date, activeShell, reloadTick]);

  const handleRefresh = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const refreshed = await listShellOptions();
      if (refreshed.length > 0) {
        onShellOptionsRefreshed?.(refreshed);
      }
      setReloadTick((n) => n + 1);
    } catch (err) {
      onNotify(`Erro ao atualizar histórico: ${String(err)}`);
    }
  }, [onNotify, onShellOptionsRefreshed]);

  const baseEntries = useMemo<ShellHistoryEntry[]>(() => {
    if (!response) return [];
    const combined = showUntimestamped
      ? [...response.entries, ...response.untimestampedEntries]
      : response.entries;
    return deduplicateShellEntries(combined, deduplicate);
  }, [response, showUntimestamped, deduplicate]);

  const visibleEntries = useMemo<ShellHistoryEntry[]>(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? baseEntries.filter(
          (entry) =>
            entry.command.toLowerCase().includes(q) ||
            entry.shell.toLowerCase().includes(q) ||
            (entry.timeLabel?.includes(q) ?? false)
        )
      : baseEntries;

    if (sortOrder === "desc") {
      return [...filtered].reverse();
    }
    return filtered;
  }, [baseEntries, search, sortOrder]);

  const selectableVisible = useMemo(
    () => visibleEntries.filter((entry) => !entry.sensitive),
    [visibleEntries]
  );

  const allSafeVisibleSelected = useMemo(
    () =>
      selectableVisible.length > 0 &&
      selectableVisible.every((entry) => selectedIds.has(entry.id)),
    [selectableVisible, selectedIds]
  );

  const handleToggleEntry = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    if (selectableVisible.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSafeVisibleSelected) {
        for (const entry of selectableVisible) {
          next.delete(entry.id);
        }
      } else {
        for (const entry of selectableVisible) {
          next.add(entry.id);
        }
      }
      return next;
    });
  };

  const handleConfirmInsert = useCallback(() => {
    if (!response || selectedIds.size === 0) return;
    // Mantém sempre a ordem cronológica natural na nota
    const pool = [...response.entries, ...response.untimestampedEntries];
    const selected = pool.filter((entry) => selectedIds.has(entry.id));
    if (selected.length === 0) return;

    const markdown = formatShellHistoryAsBashBlock(selected);
    onInsert(markdown, selected.length);
    onClose();
  }, [response, selectedIds, onInsert, onClose]);

  const sourceNotes = useMemo(() => {
    if (!response) return [];
    return response.sources
      .filter((s) => Boolean(s.note))
      .map((s) => ({
        shell: s.shell,
        note: s.note as string,
      }));
  }, [response]);

  const untimestampedCount = response?.untimestampedEntries.length ?? 0;
  const activeShellLabel = getShellDisplayName(activeShell, effectiveOptions);
  const isDefaultActive =
    activeShell !== "all" &&
    activeShell === (response?.defaultShell ?? defaultOption.name);

  if (typeof document === "undefined") return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className="shell-history-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && selectedIds.size > 0) {
          e.preventDefault();
          handleConfirmInsert();
        }
      }}
    >
      <header className="dialog-header shell-dialog-header">
        <div className="shell-header-title-wrap">
          <h1 id={titleId} className="shell-header-title">
            <Terminal size={18} />
            <span>Histórico do Terminal · {activeShellLabel}</span>
            {isDefaultActive && <span className="shell-default-pill">padrão</span>}
          </h1>
          <p className="shell-header-subtitle">
            Comandos executados em {formatDateLongPtBr(date)} ({formatDateShortPtBr(date)})
          </p>
        </div>

        <div className="shell-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => void handleRefresh()}
            disabled={loading}
            title="Recarregar histórico do terminal"
            aria-label="Recarregar histórico do terminal"
          >
            <RefreshCw size={15} className={loading ? "browser-spin" : ""} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Fechar histórico do terminal"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="dialog-body shell-dialog-body">
        <div className="shell-switcher-row" role="group" aria-label="Escolher shell">
          {effectiveOptions.map((opt) => (
            <button
              key={opt.name}
              type="button"
              className={`browser-domain-pill shell-pill ${
                activeShell === opt.name ? "active" : ""
              } ${!opt.detected ? "shell-pill--undetected" : ""}`}
              onClick={() => {
                if (activeShell !== opt.name) {
                  setActiveShell(opt.name);
                  setShowUntimestamped(false);
                  setSelectedIds(new Set());
                }
              }}
              title={
                opt.detected
                  ? `Consultar histórico do ${opt.label}`
                  : `${opt.label} (arquivo de histórico não detectado)`
              }
            >
              <span>{opt.label}</span>
              {opt.isDefault && <span className="shell-pill-tag">padrão</span>}
            </button>
          ))}
          <button
            type="button"
            className={`browser-domain-pill shell-pill ${
              activeShell === "all" ? "active" : ""
            }`}
            onClick={() => {
              if (activeShell !== "all") {
                setActiveShell("all");
                setShowUntimestamped(false);
                setSelectedIds(new Set());
              }
            }}
          >
            Todos
          </button>
        </div>

        {error && (
          <div className="browser-warning-list" role="alert">
            <div className="browser-warning-item">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          </div>
        )}

        {sourceNotes.length > 0 && (
          <div className="browser-warning-list" role="status">
            {sourceNotes.map((item, idx) => (
              <div key={`${item.shell}-${idx}`} className="browser-warning-item">
                <AlertTriangle size={14} />
                <span>{item.note}</span>
              </div>
            ))}
          </div>
        )}

        <section className="browser-controls-row">
          <div className="browser-search-wrap">
            <Search size={14} className="browser-search-icon" />
            <input
              type="search"
              className="input-box browser-search-input"
              placeholder="Filtrar comandos por texto ou horário..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              autoFocus
            />
          </div>

          <button
            type="button"
            className="btn btn-compact"
            onClick={() => setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"))}
            title="Alternar ordenação por horário"
          >
            <ArrowDownUp size={13} />
            {sortOrder === "asc" ? "Cronológico" : "Mais recentes"}
          </button>

          <button
            type="button"
            className="btn btn-compact"
            onClick={handleToggleAllVisible}
            disabled={selectableVisible.length === 0}
            title="Seleciona ou desmarca todos os comandos visíveis (exceto alertas de segredo)"
          >
            {allSafeVisibleSelected ? "Desmarcar visíveis" : "Selecionar visíveis"}
          </button>

          {selectedIds.size > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-compact"
              onClick={() => setSelectedIds(new Set())}
            >
              Limpar ({selectedIds.size})
            </button>
          )}
        </section>

        <div className="shell-filter-options-row">
          <label className="browser-option-toggle">
            <input
              type="checkbox"
              checked={deduplicate}
              onChange={(e) => setDeduplicate(e.target.checked)}
            />
            <span>Remover duplicados</span>
          </label>

          {untimestampedCount > 0 && (
            <label className="browser-option-toggle">
              <input
                type="checkbox"
                checked={showUntimestamped}
                onChange={(e) => setShowUntimestamped(e.target.checked)}
              />
              <span>Mostrar recentes sem data ({untimestampedCount})</span>
            </label>
          )}
        </div>

        <div
          className="shell-commands-list"
          role="region"
          aria-label="Comandos executados no terminal"
        >
          {loading ? (
            <div className="browser-empty-state">
              <RefreshCw size={22} className="browser-spin" />
              <p>
                Carregando comandos de {formatDateShortPtBr(date)} ({activeShellLabel})...
              </p>
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="browser-empty-state">
              <Terminal size={24} />
              <p>
                {baseEntries.length === 0
                  ? `Nenhum comando com data encontrado em ${formatDateShortPtBr(date)} para ${activeShellLabel}.`
                  : "Nenhum comando corresponde ao filtro atual."}
              </p>
              {baseEntries.length === 0 && untimestampedCount > 0 && !showUntimestamped && (
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => setShowUntimestamped(true)}
                >
                  Ver {untimestampedCount} comandos recentes sem data
                </button>
              )}
            </div>
          ) : (
            visibleEntries.map((entry) => {
              const checked = selectedIds.has(entry.id);
              return (
                <label
                  key={entry.id}
                  className={`shell-command-row ${checked ? "selected" : ""} ${
                    entry.sensitive ? "sensitive" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    className="browser-visit-checkbox"
                    checked={checked}
                    onChange={() => handleToggleEntry(entry.id)}
                  />
                  <span
                    className={`shell-command-time ${
                      entry.timeLabel ? "" : "shell-command-time--empty"
                    }`}
                  >
                    {entry.timeLabel ?? "sem data"}
                  </span>
                  <div className="shell-command-main">
                    <code className="shell-command-code">{entry.command}</code>
                  </div>
                  <div className="shell-command-badges">
                    {activeShell === "all" && (
                      <span className="shell-source-badge">{entry.shell}</span>
                    )}
                    {entry.sensitive && (
                      <span
                        className="shell-sensitive-badge"
                        title="Este comando pode conter tokens, senhas ou credenciais. Não é marcado automaticamente."
                      >
                        <ShieldAlert size={12} />
                        Possível segredo
                      </span>
                    )}
                  </div>
                </label>
              );
            })
          )}
        </div>
      </div>

      <footer className="dialog-footer browser-dialog-footer">
        <div className="shell-footer-hint">
          <span>
            Será inserido como bloco <code>```bash</code> com comentários de horário
          </span>
        </div>

        <div className="browser-footer-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmInsert}
            disabled={selectedIds.size === 0}
          >
            {selectedIds.size === 0
              ? "Inserir bloco bash"
              : selectedIds.size === 1
                ? "Inserir 1 comando"
                : `Inserir ${selectedIds.size} comandos`}
          </button>
        </div>
      </footer>
    </dialog>,
    document.body
  );
}
