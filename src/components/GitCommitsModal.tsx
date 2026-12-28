import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { isTauriRuntime, listGitCommits, pickGitRepoFolder } from "../api/tauri";
import type { GitCommitsResult, RecentGitRepo } from "../types";
import { formatDateLongPtBr, formatDateShortPtBr } from "../utils/date";
import {
  formatGitCommitsMarkdown,
  isCommitAlreadyInNote,
  loadRecentGitRepos,
  rememberGitRepo,
  removeRecentGitRepo,
} from "../utils/git";

interface GitCommitsModalProps {
  open: boolean;
  date: string;
  initialRepoPath: string | null;
  noteContent: string;
  onClose: () => void;
  onInsert: (markdown: string, count: number, projectName: string) => void;
  onNotify: (message: string) => void;
}

export function GitCommitsModal({
  open,
  date,
  initialRepoPath,
  noteContent,
  onClose,
  onInsert,
  onNotify,
}: GitCommitsModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const noteContentRef = useRef(noteContent);
  noteContentRef.current = noteContent;

  const [repoPath, setRepoPath] = useState<string | null>(initialRepoPath);
  const [recentRepos, setRecentRepos] = useState<RecentGitRepo[]>([]);
  const [allBranches, setAllBranches] = useState(true);
  const [authorFilter, setAuthorFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [result, setResult] = useState<GitCommitsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedHashes, setSelectedHashes] = useState<Set<string>>(() => new Set());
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

  // Sincroniza estado inicial ao abrir o modal
  useEffect(() => {
    if (!open) return;
    const loadedRecent = loadRecentGitRepos();
    setRecentRepos(loadedRecent);
    setAllBranches(true);
    setAuthorFilter("all");
    setSearch("");
    setError(null);
    setResult(null);
    setSelectedHashes(new Set());
    setRepoPath(initialRepoPath ?? loadedRecent[0]?.repoRoot ?? null);
  }, [open, initialRepoPath, date]);

  // Consulta commits do repositório na data da nota
  useEffect(() => {
    if (!open || !isTauriRuntime() || !repoPath) return;

    let active = true;
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await listGitCommits(repoPath, date, allBranches);
        if (!active) return;
        setResult(res);
        setRecentRepos(rememberGitRepo(res.repoRoot, res.projectName));

        const initialSelected = new Set<string>();
        for (const commit of res.commits) {
          if (!isCommitAlreadyInNote(noteContentRef.current, commit, res.projectName)) {
            initialSelected.add(commit.hash);
          }
        }
        setSelectedHashes(initialSelected);
      } catch (err) {
        if (!active) return;
        setResult(null);
        setSelectedHashes(new Set());
        setError(String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [open, repoPath, date, allBranches, reloadTick]);

  const handlePickFolder = useCallback(async () => {
    if (!isTauriRuntime()) {
      onNotify("Comando @git disponível apenas no aplicativo desktop Daylog.");
      return;
    }
    try {
      const picked = await pickGitRepoFolder();
      if (!picked) return;
      setAuthorFilter("all");
      setSearch("");
      setRepoPath(picked);
      setReloadTick((n) => n + 1);
    } catch (err) {
      onNotify(`Erro ao selecionar diretório: ${String(err)}`);
    }
  }, [onNotify]);

  const handleRemoveRecent = (targetRoot: string) => {
    const updated = removeRecentGitRepo(targetRoot);
    setRecentRepos(updated);
  };

  const distinctAuthors = useMemo(() => {
    if (!result) return [];
    const byKey = new Map<string, { key: string; label: string; count: number }>();
    for (const c of result.commits) {
      const key = (c.authorEmail || c.authorName).toLowerCase();
      const existing = byKey.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        byKey.set(key, {
          key,
          label: c.authorName || c.authorEmail || "Autor desconhecido",
          count: 1,
        });
      }
    }
    return Array.from(byKey.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label)
    );
  }, [result]);

  const currentUserEmailLower = result?.currentUserEmail?.toLowerCase() ?? null;
  const myCommitsCount = useMemo(() => {
    if (!result || !currentUserEmailLower) return 0;
    return result.commits.filter(
      (c) => c.authorEmail.toLowerCase() === currentUserEmailLower
    ).length;
  }, [result, currentUserEmailLower]);

  const duplicateHashes = useMemo(() => {
    const set = new Set<string>();
    if (!result) return set;
    for (const c of result.commits) {
      if (isCommitAlreadyInNote(noteContent, c, result.projectName)) {
        set.add(c.hash);
      }
    }
    return set;
  }, [result, noteContent]);

  const filteredCommits = useMemo(() => {
    if (!result) return [];
    const q = search.trim().toLowerCase();
    return result.commits.filter((c) => {
      if (authorFilter === "mine" && currentUserEmailLower) {
        if (c.authorEmail.toLowerCase() !== currentUserEmailLower) return false;
      } else if (authorFilter !== "all") {
        const key = (c.authorEmail || c.authorName).toLowerCase();
        if (key !== authorFilter) return false;
      }
      if (!q) return true;
      return (
        c.subject.toLowerCase().includes(q) ||
        c.shortHash.toLowerCase().includes(q) ||
        c.authorName.toLowerCase().includes(q) ||
        c.authorEmail.toLowerCase().includes(q)
      );
    });
  }, [result, authorFilter, currentUserEmailLower, search]);

  const allVisibleSelected =
    filteredCommits.length > 0 &&
    filteredCommits.every((c) => selectedHashes.has(c.hash));

  const handleToggleCommit = (hash: string) => {
    setSelectedHashes((prev) => {
      const next = new Set(prev);
      if (next.has(hash)) next.delete(hash);
      else next.add(hash);
      return next;
    });
  };

  const handleToggleAllVisible = () => {
    setSelectedHashes((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const c of filteredCommits) next.delete(c.hash);
      } else {
        for (const c of filteredCommits) next.add(c.hash);
      }
      return next;
    });
  };

  const selectedCount = useMemo(() => {
    if (!result) return 0;
    return result.commits.filter((c) => selectedHashes.has(c.hash)).length;
  }, [result, selectedHashes]);

  const handleConfirmInsert = () => {
    if (!result || selectedCount === 0) return;
    const chosen = result.commits.filter((c) => selectedHashes.has(c.hash));
    if (chosen.length === 0) return;
    const markdown = formatGitCommitsMarkdown(chosen, result.projectName);
    onInsert(markdown, chosen.length, result.projectName);
    onClose();
  };

  const activeRepoRoot = result?.repoRoot ?? repoPath;

  return (
    <dialog
      ref={dialogRef}
      className="git-commits-dialog"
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
            <GitCommitHorizontal size={17} /> Commits Git
          </h1>
          <span className="browser-dialog-date" title={formatDateLongPtBr(date)}>
            {formatDateShortPtBr(date)}
          </span>
        </div>

        <div className="browser-dialog-header-actions">
          {repoPath && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => setReloadTick((n) => n + 1)}
              title="Recarregar commits do repositório"
              aria-label="Recarregar commits"
              disabled={loading}
            >
              <RefreshCw size={15} className={loading ? "browser-spin" : undefined} />
            </button>
          )}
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
            <FolderGit2 size={28} />
            <p>
              A importação de commits Git está disponível no aplicativo desktop Daylog.
            </p>
          </div>
        ) : (
          <>
            {/* Barra do repositório selecionado */}
            <section className="git-repo-bar">
              <div className="git-repo-info">
                <FolderGit2 size={16} className="git-repo-icon" />
                {activeRepoRoot ? (
                  <div className="git-repo-text">
                    <span className="git-repo-name">
                      {result?.projectName ??
                        activeRepoRoot.split(/[\\/]/).filter(Boolean).pop() ??
                        "Repositório"}
                    </span>
                    <span className="git-repo-path" title={activeRepoRoot}>
                      {activeRepoRoot}
                    </span>
                  </div>
                ) : (
                  <span className="git-repo-placeholder">
                    Nenhum repositório Git selecionado
                  </span>
                )}
              </div>

              <button
                type="button"
                className="btn btn-compact"
                onClick={() => void handlePickFolder()}
              >
                <FolderGit2 size={13} /> Escolher pasta...
              </button>
            </section>

            {/* Repositórios recentes */}
            {recentRepos.length > 0 && (
              <div className="git-recent-row" aria-label="Repositórios recentes">
                <span className="git-recent-label">Recentes:</span>
                {recentRepos.map((repo) => {
                  const isActive = activeRepoRoot === repo.repoRoot;
                  return (
                    <span
                      key={repo.repoRoot}
                      className={`git-recent-chip ${isActive ? "active" : ""}`}
                    >
                      <button
                        type="button"
                        className="git-recent-chip-btn"
                        title={repo.repoRoot}
                        onClick={() => {
                          setAuthorFilter("all");
                          setSearch("");
                          setRepoPath(repo.repoRoot);
                        }}
                      >
                        {repo.projectName}
                      </button>
                      <button
                        type="button"
                        className="git-recent-chip-remove"
                        aria-label={`Remover ${repo.projectName} dos recentes`}
                        title="Remover dos recentes"
                        onClick={() => handleRemoveRecent(repo.repoRoot)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Filtros e busca */}
            {repoPath && !error && (
              <section className="browser-controls-row">
                <div className="browser-search-wrap">
                  <Search size={14} className="browser-search-icon" />
                  <input
                    type="search"
                    className="input-box browser-search-input"
                    placeholder="Filtrar por mensagem, hash ou autor..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                {distinctAuthors.length > 0 && (
                  <select
                    className="input-box git-author-select"
                    aria-label="Filtrar por autor"
                    value={authorFilter}
                    onChange={(e) => setAuthorFilter(e.target.value)}
                  >
                    <option value="all">
                      Todos os autores ({result?.commits.length ?? 0})
                    </option>
                    {currentUserEmailLower && myCommitsCount > 0 && (
                      <option value="mine">
                        Somente meus commits ({myCommitsCount})
                      </option>
                    )}
                    {distinctAuthors.map((author) => (
                      <option key={author.key} value={author.key}>
                        {author.label} ({author.count})
                      </option>
                    ))}
                  </select>
                )}

                <label className="git-branch-toggle" title="Incluir commits de todas as branches locais (--all)">
                  <input
                    type="checkbox"
                    checked={allBranches}
                    onChange={(e) => setAllBranches(e.target.checked)}
                  />
                  <GitBranch size={13} />
                  <span>Todas as branches</span>
                </label>

                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={handleToggleAllVisible}
                  disabled={filteredCommits.length === 0}
                >
                  {allVisibleSelected ? "Desmarcar visíveis" : "Selecionar visíveis"}
                </button>
              </section>
            )}

            {/* Lista de commits / Estados */}
            <div className="browser-visits-list" role="region" aria-label="Commits encontrados">
              {!repoPath ? (
                <div className="browser-empty-state">
                  <FolderGit2 size={26} />
                  <p>Escolha um diretório versionado pelo Git para listar os commits do dia.</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handlePickFolder()}
                  >
                    <FolderGit2 size={14} /> Selecionar repositório Git
                  </button>
                </div>
              ) : loading ? (
                <div className="browser-empty-state">
                  <RefreshCw size={22} className="browser-spin" />
                  <p>Buscando commits de {formatDateShortPtBr(date)}...</p>
                </div>
              ) : error ? (
                <div className="git-error-state" role="alert">
                  <AlertTriangle size={24} />
                  <p>{error}</p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handlePickFolder()}
                  >
                    <FolderGit2 size={14} /> Escolher outra pasta
                  </button>
                </div>
              ) : filteredCommits.length === 0 ? (
                <div className="browser-empty-state">
                  <GitCommitHorizontal size={24} />
                  <p>
                    {result && result.commits.length === 0
                      ? `Nenhum commit encontrado em ${result.projectName} na data ${formatDateShortPtBr(date)}.`
                      : "Nenhum commit corresponde ao filtro atual."}
                  </p>
                  {result && result.commits.length === 0 && !allBranches && (
                    <button
                      type="button"
                      className="btn btn-compact"
                      onClick={() => setAllBranches(true)}
                    >
                      Buscar em todas as branches
                    </button>
                  )}
                </div>
              ) : (
                filteredCommits.map((commit) => {
                  const checked = selectedHashes.has(commit.hash);
                  const alreadyInNote = duplicateHashes.has(commit.hash);
                  return (
                    <label
                      key={commit.hash}
                      className={`browser-visit-row ${checked ? "selected" : ""}`}
                    >
                      <input
                        type="checkbox"
                        className="browser-visit-checkbox"
                        checked={checked}
                        onChange={() => handleToggleCommit(commit.hash)}
                      />
                      <span className="browser-visit-time">{commit.timeHm}</span>
                      <div className="browser-visit-main">
                        <div className="browser-visit-title-line">
                          <span className="browser-visit-title">{commit.subject}</span>
                          {commit.isMerge && (
                            <span className="git-badge git-badge--merge">merge</span>
                          )}
                          {alreadyInNote && (
                            <span
                              className="git-badge git-badge--dup"
                              title="Este commit já aparece formatado nesta nota"
                            >
                              Já na nota
                            </span>
                          )}
                        </div>
                        <div className="git-commit-meta">
                          <code className="git-commit-hash">{commit.shortHash}</code>
                          <span>·</span>
                          <span>{commit.authorName}</span>
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      <footer className="dialog-footer browser-dialog-footer">
        <div className="git-footer-summary">
          {result && !error ? (
            <span>
              Projeto: <code>{result.projectName}</code> · {selectedCount} de{" "}
              {result.commits.length} selecionado(s)
            </span>
          ) : (
            <span>Formato: Data/Hora · Projeto — Mensagem</span>
          )}
        </div>

        <div className="browser-footer-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirmInsert}
            disabled={!result || selectedCount === 0 || loading}
            autoFocus
          >
            {selectedCount === 0
              ? "Adicionar à nota"
              : selectedCount === 1
                ? "Adicionar 1 commit à nota"
                : `Adicionar ${selectedCount} commits à nota`}
          </button>
        </div>
      </footer>
    </dialog>
  );
}
