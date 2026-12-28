import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  ExternalLink,
  Globe,
  Lock,
  RefreshCw,
  Search,
  Settings,
  X,
} from "lucide-react";
import {
  getBrowserHistory,
  isTauriRuntime,
  listAvailableBrowsers,
  openExternalUrl,
  openFullDiskAccessSettings,
} from "../api/tauri";
import type { BrowserInsertOptions, BrowserProfile, BrowserVisit } from "../types";
import { formatBrowserVisitsMarkdown } from "../utils/browserMarkdown";
import { formatDateLongPtBr, formatDateShortPtBr } from "../utils/date";

const BROWSER_INSERT_OPTIONS_KEY = "daylog-browser-insert-options-v1";

function loadInsertOptions(): BrowserInsertOptions {
  try {
    const raw = localStorage.getItem(BROWSER_INSERT_OPTIONS_KEY);
    if (!raw) return { includeTime: true, includeBrowser: false };
    const parsed = JSON.parse(raw) as Partial<BrowserInsertOptions>;
    return {
      includeTime: typeof parsed.includeTime === "boolean" ? parsed.includeTime : true,
      includeBrowser: typeof parsed.includeBrowser === "boolean" ? parsed.includeBrowser : false,
    };
  } catch {
    return { includeTime: true, includeBrowser: false };
  }
}

function saveInsertOptions(opts: BrowserInsertOptions): void {
  try {
    localStorage.setItem(BROWSER_INSERT_OPTIONS_KEY, JSON.stringify(opts));
  } catch {
    // ignore
  }
}

function visitKey(visit: BrowserVisit): string {
  return `${visit.browserId}::${visit.url}`;
}

interface BrowserHistoryModalProps {
  open: boolean;
  date: string;
  browser: BrowserProfile | null;
  onClose: () => void;
  onInsert: (markdown: string, count: number) => void;
  onNotify: (message: string) => void;
  onBrowsersRefreshed?: (browsers: BrowserProfile[], activeBrowser: BrowserProfile | null) => void;
}

export function BrowserHistoryModal({
  open,
  date,
  browser,
  onClose,
  onInsert,
  onNotify,
  onBrowsersRefreshed,
}: BrowserHistoryModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [visits, setVisits] = useState<BrowserVisit[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [search, setSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [insertOptions, setInsertOptions] = useState<BrowserInsertOptions>(loadInsertOptions);
  const [reloadTick, setReloadTick] = useState(0);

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
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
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

  // Reseta busca/seleção ao abrir ou trocar de navegador/data
  useEffect(() => {
    if (!open) return;
    setSearch("");
    setDomainFilter(null);
    setSelectedKeys(new Set());
  }, [open, date, browser?.id]);

  // Carrega visitas do dia para o navegador escolhido via @browser:<navegador>
  useEffect(() => {
    if (!open || !isTauriRuntime() || !browser) return;
    if (!browser.accessible) {
      setVisits([]);
      setWarnings([]);
      setLoadingHistory(false);
      return;
    }

    let active = true;
    setLoadingHistory(true);
    void (async () => {
      try {
        const res = await getBrowserHistory(date, [browser.id]);
        if (!active) return;
        setVisits(res.visits);
        setWarnings(res.warnings);
        setSelectedKeys((prev) => {
          if (prev.size === 0) return prev;
          const valid = new Set(res.visits.map(visitKey));
          const next = new Set<string>();
          for (const key of prev) {
            if (valid.has(key)) next.add(key);
          }
          return next;
        });
      } catch (err) {
        if (!active) return;
        setVisits([]);
        setWarnings([String(err)]);
      } finally {
        if (active) setLoadingHistory(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, date, browser?.id, browser?.accessible, reloadTick]);

  const handleRefresh = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const updatedList = await listAvailableBrowsers();
      const updatedBrowser = browser
        ? updatedList.find((item) => item.id === browser.id) ?? browser
        : null;
      onBrowsersRefreshed?.(updatedList, updatedBrowser);
      setReloadTick((n) => n + 1);
    } catch (err) {
      onNotify(`Erro ao atualizar histórico: ${String(err)}`);
    }
  }, [browser, onBrowsersRefreshed, onNotify]);

  const handleOpenSettings = async () => {
    try {
      await openFullDiskAccessSettings();
      onNotify("Conceda Acesso Total ao Disco ao Daylog e clique em Atualizar.");
    } catch (err) {
      onNotify(String(err));
    }
  };

  const topDomains = useMemo(() => {
    const counts = new Map<string, number>();
    for (const v of visits) {
      if (!v.domain) continue;
      counts.set(v.domain, (counts.get(v.domain) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 8);
  }, [visits]);

  const filteredVisits = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = visits.filter((v) => {
      if (domainFilter && v.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        v.title.toLowerCase().includes(q) ||
        v.url.toLowerCase().includes(q) ||
        v.domain.toLowerCase().includes(q)
      );
    });
    if (sortOrder === "asc") {
      return [...list].sort((a, b) => a.visitEpochMs - b.visitEpochMs);
    }
    return list;
  }, [visits, search, domainFilter, sortOrder]);

  const allVisibleSelected =
    filteredVisits.length > 0 &&
    filteredVisits.every((v) => selectedKeys.has(visitKey(v)));

  const handleToggleVisit = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const v of filteredVisits) next.delete(visitKey(v));
      } else {
        for (const v of filteredVisits) next.add(visitKey(v));
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedKeys(new Set());
  };

  const updateInsertOption = (patch: Partial<BrowserInsertOptions>) => {
    setInsertOptions((prev) => {
      const next = { ...prev, ...patch };
      saveInsertOptions(next);
      return next;
    });
  };

  const handleConfirmInsert = () => {
    if (selectedKeys.size === 0) return;
    const ordered =
      sortOrder === "asc"
        ? [...visits].sort((a, b) => a.visitEpochMs - b.visitEpochMs)
        : visits;
    const chosen = ordered.filter((v) => selectedKeys.has(visitKey(v)));
    if (chosen.length === 0) return;
    const markdown = formatBrowserVisitsMarkdown(chosen, insertOptions);
    onInsert(markdown, chosen.length);
    onClose();
  };

  const browserDisplayName = browser
    ? browser.profileName
      ? `${browser.browserName} (${browser.profileName})`
      : browser.browserName
    : "Navegador";

  return (
    <dialog
      ref={dialogRef}
      className="browser-history-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="dialog-header">
        <div className="browser-dialog-title-wrap">
          <h1 id={titleId} className="browser-dialog-title">
            <Globe size={17} /> {browserDisplayName}
          </h1>
          <span className="browser-dialog-date" title={formatDateLongPtBr(date)}>
            {formatDateShortPtBr(date)}
          </span>
        </div>

        <div className="browser-dialog-header-actions">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => void handleRefresh()}
            title="Atualizar histórico"
            aria-label="Atualizar histórico"
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      <div className="dialog-body browser-dialog-body">
        {!isTauriRuntime() ? (
          <div className="browser-empty-state">
            <Globe size={28} />
            <p>
              A importação de histórico dos navegadores está disponível no aplicativo desktop
              Daylog.
            </p>
          </div>
        ) : !browser ? (
          <div className="browser-empty-state">
            <Globe size={28} />
            <p>Nenhum navegador selecionado.</p>
          </div>
        ) : !browser.accessible ? (
          <div className="browser-permission-card" role="status">
            <Lock size={26} />
            <h2>Permissão necessária para {browser.browserName}</h2>
            <p>
              {browser.permissionHint ??
                `O sistema bloqueou o acesso ao histórico do ${browser.browserName}.`}
            </p>
            <div className="browser-permission-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleOpenSettings()}
              >
                <Settings size={14} /> Abrir Ajustes do Sistema
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void handleRefresh()}
              >
                <RefreshCw size={14} /> Tentar novamente
              </button>
            </div>
          </div>
        ) : (
          <>
            {warnings.length > 0 && (
              <div className="browser-warning-list" role="status">
                {warnings.map((w, idx) => (
                  <div key={idx} className="browser-warning-item">
                    <AlertTriangle size={14} />
                    <span>{w}</span>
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
                  placeholder="Filtrar por título, domínio ou URL..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoFocus
                />
              </div>

              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setSortOrder((prev) => (prev === "desc" ? "asc" : "desc"))}
                title="Alternar ordenação por horário"
              >
                <ArrowDownUp size={13} />
                {sortOrder === "desc" ? "Mais recentes" : "Cronológico"}
              </button>

              <button
                type="button"
                className="btn btn-compact"
                onClick={handleToggleAllVisible}
                disabled={filteredVisits.length === 0}
              >
                {allVisibleSelected ? "Desmarcar visíveis" : "Selecionar visíveis"}
              </button>

              {selectedKeys.size > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-compact"
                  onClick={handleClearSelection}
                >
                  Limpar ({selectedKeys.size})
                </button>
              )}
            </section>

            {topDomains.length > 1 && (
              <div className="browser-domains-row" aria-label="Filtrar por domínio">
                <button
                  type="button"
                  className={`browser-domain-pill ${domainFilter === null ? "active" : ""}`}
                  onClick={() => setDomainFilter(null)}
                >
                  Todos ({visits.length})
                </button>
                {topDomains.map(([domain, count]) => (
                  <button
                    key={domain}
                    type="button"
                    className={`browser-domain-pill ${domainFilter === domain ? "active" : ""}`}
                    onClick={() => setDomainFilter((prev) => (prev === domain ? null : domain))}
                  >
                    {domain} <span className="browser-domain-count">{count}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="browser-visits-list" role="region" aria-label="Sites acessados">
              {loadingHistory ? (
                <div className="browser-empty-state">
                  <RefreshCw size={22} className="browser-spin" />
                  <p>
                    Carregando sites de {formatDateShortPtBr(date)} em {browserDisplayName}...
                  </p>
                </div>
              ) : filteredVisits.length === 0 ? (
                <div className="browser-empty-state">
                  <Globe size={24} />
                  <p>
                    {visits.length === 0
                      ? `Nenhum site acessado em ${formatDateShortPtBr(date)} no ${browserDisplayName}.`
                      : "Nenhum site corresponde ao filtro atual."}
                  </p>
                </div>
              ) : (
                filteredVisits.map((visit) => {
                  const key = visitKey(visit);
                  const checked = selectedKeys.has(key);
                  return (
                    <label
                      key={key}
                      className={`browser-visit-row ${checked ? "selected" : ""}`}
                    >
                      <input
                        type="checkbox"
                        className="browser-visit-checkbox"
                        checked={checked}
                        onChange={() => handleToggleVisit(key)}
                      />
                      <span className="browser-visit-time">{visit.timeHhmm}</span>
                      <div className="browser-visit-main">
                        <div className="browser-visit-title-line">
                          <span className="browser-visit-title">{visit.title}</span>
                          {visit.visitCount > 1 && (
                            <span
                              className="browser-visit-count"
                              title={`${visit.visitCount} acessos neste dia`}
                            >
                              {visit.visitCount}x
                            </span>
                          )}
                        </div>
                        <div className="browser-visit-url" title={visit.url}>
                          {visit.url}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon browser-visit-open"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          void openExternalUrl(visit.url);
                        }}
                        title={`Abrir ${visit.domain} no navegador`}
                        aria-label={`Abrir ${visit.title}`}
                      >
                        <ExternalLink size={13} />
                      </button>
                    </label>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      <footer className="dialog-footer browser-dialog-footer">
        <div className="browser-insert-options">
          <label className="browser-option-toggle">
            <input
              type="checkbox"
              checked={insertOptions.includeTime}
              onChange={(e) => updateInsertOption({ includeTime: e.target.checked })}
            />
            <span>Incluir horário</span>
          </label>
          <label className="browser-option-toggle">
            <input
              type="checkbox"
              checked={insertOptions.includeBrowser}
              onChange={(e) => updateInsertOption({ includeBrowser: e.target.checked })}
            />
            <span>Incluir @app[{browser?.browserName ?? "Navegador"}]</span>
          </label>
        </div>

        <div className="browser-footer-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmInsert}
            disabled={selectedKeys.size === 0}
          >
            {selectedKeys.size === 0
              ? "Adicionar à nota"
              : selectedKeys.size === 1
                ? "Adicionar 1 site à nota"
                : `Adicionar ${selectedKeys.size} sites à nota`}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
