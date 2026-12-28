import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AppWindow,
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  Camera,
  Check,
  CheckCircle2,
  Command,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  Hash,
  Keyboard,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Terminal,
  X,
} from "lucide-react";
import {
  getSystemPermissions,
  isTauriRuntime,
  openSystemPermissionSettings,
  requestSystemPermission,
} from "../api/tauri";
import type { PermissionId, PermissionInfo, SystemPermissionsSnapshot } from "../types";
import {
  PERMISSION_LABELS,
  WELCOME_STEPS,
  buildDemoPermissionsSnapshot,
  findStepIndexForPermission,
  formatShortcutLabel,
  getPermissionStatusMeta,
  isPermissionReady,
  listAllPermissions,
  summarizePermissions,
} from "../utils/onboarding";

interface WelcomeModalProps {
  open: boolean;
  vaultPath: string;
  onComplete: (options?: { openTodayNote?: boolean }) => Promise<void> | void;
  onChangeVaultFolder: () => Promise<void>;
  onRefreshSystemApps?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function WelcomeModal({
  open,
  vaultPath,
  onComplete,
  onChangeVaultFolder,
  onRefreshSystemApps,
  onNotify,
}: WelcomeModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const progressId = useId();

  const [stepIndex, setStepIndex] = useState(0);
  const [permissions, setPermissions] = useState<SystemPermissionsSnapshot>(() =>
    buildDemoPermissionsSnapshot(vaultPath)
  );
  const [loadingPermissions, setLoadingPermissions] = useState(false);
  const [busyPermission, setBusyPermission] = useState<PermissionId | null>(null);
  const [liveMessage, setLiveMessage] = useState("");

  const refreshPermissions = useCallback(
    async (silent = false) => {
      if (!isTauriRuntime()) {
        setPermissions(buildDemoPermissionsSnapshot(vaultPath));
        return;
      }
      if (!silent) setLoadingPermissions(true);
      try {
        const snapshot = await getSystemPermissions();
        setPermissions(snapshot);
      } catch (err) {
        if (!silent) {
          onNotify(`Erro ao verificar permissões: ${String(err)}`);
        }
      } finally {
        if (!silent) setLoadingPermissions(false);
      }
    },
    [vaultPath, onNotify]
  );

  // Abrir/fechar <dialog> nativo via showModal()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setStepIndex(0);
      setLiveMessage("");
      dialog.showModal();
      void refreshPermissions();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, refreshPermissions]);

  // Atualiza permissões automaticamente ao voltar dos Ajustes do Sistema
  useEffect(() => {
    if (!open || !isTauriRuntime()) return;
    const onFocus = () => {
      void refreshPermissions(true);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [open, refreshPermissions]);

  // Mantém a área de rolagem no topo ao mudar de etapa
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [stepIndex]);

  // Atualiza caminho do vault no modo demonstração quando alterado
  useEffect(() => {
    if (!isTauriRuntime()) {
      setPermissions(buildDemoPermissionsSnapshot(vaultPath));
    }
  }, [vaultPath]);

  const currentStep = WELCOME_STEPS[stepIndex] ?? WELCOME_STEPS[0];
  const summary = useMemo(() => summarizePermissions(permissions), [permissions]);
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === WELCOME_STEPS.length - 1;
  const os = permissions.os;

  const shortcutMural = formatShortcutLabel("CmdOrCtrl+Shift+M", os);
  const shortcutPaper = formatShortcutLabel("CmdOrCtrl+Shift+D", os);
  const shortcutShot = formatShortcutLabel("CmdOrCtrl+Shift+S", os);
  const shortcutPaste = os === "macos" ? "⌘V" : "Ctrl+V";

  const handleRequestPermission = async (id: PermissionId) => {
    if (!isTauriRuntime()) {
      onNotify("Solicitação nativa de permissões disponível no aplicativo desktop Daylog.");
      return;
    }
    setBusyPermission(id);
    try {
      const updated = await requestSystemPermission(id);
      setPermissions(updated);
      if (id === "apps_discovery") {
        await onRefreshSystemApps?.();
      }
      const label = PERMISSION_LABELS[id].title;
      if (id === "full_disk_access") {
        setLiveMessage("Ajustes de Acesso Total ao Disco abertos.");
        onNotify("Ative o Daylog em Acesso Total ao Disco e volte aqui para verificar.");
      } else if (id === "screen_recording" && !isPermissionReady(updated.screenRecording.state)) {
        setLiveMessage("Solicitação de Gravação de Tela enviada.");
        onNotify("Conceda Gravação de Tela ao Daylog nos Ajustes do Sistema.");
      } else {
        setLiveMessage(`Status de ${label} atualizado.`);
      }
    } catch (err) {
      onNotify(`Não foi possível solicitar permissão: ${String(err)}`);
    } finally {
      setBusyPermission(null);
    }
  };

  const handleOpenSettings = async (id: PermissionId) => {
    if (!isTauriRuntime()) {
      onNotify("Abertura direta dos Ajustes do Sistema disponível no app desktop.");
      return;
    }
    try {
      await openSystemPermissionSettings(id);
      onNotify("Ajustes do Sistema abertos. Ao retornar, o status será atualizado automaticamente.");
    } catch (err) {
      onNotify(String(err));
    }
  };

  const handlePickVault = async () => {
    await onChangeVaultFolder();
    await refreshPermissions();
  };

  const renderPermissionCard = (
    info: PermissionInfo,
    options: {
      title: string;
      description: string;
      primaryLabel?: string;
      settingsLabel?: string;
      extraAction?: React.ReactNode;
    }
  ) => {
    const meta = getPermissionStatusMeta(info.state);
    const ready = isPermissionReady(info.state);
    const isBusy = busyPermission === info.id;

    return (
      <div className={`welcome-perm-card welcome-perm-card--${meta.tone}`}>
        <div className="welcome-perm-header">
          <div className="welcome-perm-title-row">
            {ready ? (
              <CheckCircle2 size={17} className="welcome-perm-icon--ok" aria-hidden="true" />
            ) : (
              <AlertCircle size={17} className="welcome-perm-icon--warn" aria-hidden="true" />
            )}
            <h3>{options.title}</h3>
          </div>
          <span className={`welcome-status-badge welcome-status-badge--${meta.tone}`}>
            {meta.label}
          </span>
        </div>

        <p className="welcome-perm-desc">{options.description}</p>
        <p className="welcome-perm-detail">{info.detail}</p>

        {info.requiresRestart && !ready && (
          <p className="welcome-perm-restart-note">
            No macOS, após ativar esta permissão nos Ajustes do Sistema, pode ser necessário
            reiniciar o Daylog para que o sistema a reconheça.
          </p>
        )}

        <div className="welcome-perm-actions">
          {info.canRequest && options.primaryLabel && (
            <button
              type="button"
              className={ready ? "btn" : "btn btn-primary"}
              disabled={isBusy}
              onClick={() => void handleRequestPermission(info.id)}
            >
              <ShieldCheck size={14} aria-hidden="true" />
              {isBusy ? "Verificando..." : options.primaryLabel}
            </button>
          )}

          {info.canOpenSettings && (!ready || info.id === "full_disk_access") && (
            <button
              type="button"
              className={!info.canRequest && !ready ? "btn btn-primary" : "btn"}
              onClick={() => void handleOpenSettings(info.id)}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {options.settingsLabel ?? "Abrir Ajustes do Sistema"}
            </button>
          )}

          {options.extraAction}

          {!ready && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={loadingPermissions}
              onClick={() => void refreshPermissions()}
            >
              <RefreshCw
                size={13}
                className={loadingPermissions ? "browser-spin" : undefined}
                aria-hidden="true"
              />
              Verificar novamente
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="welcome-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "closerequest" } as Record<string, string>)}
      onClose={(e) => {
        if (e.target !== e.currentTarget) return;
        if (open) {
          void onComplete();
        }
      }}
    >
      {/* Cabeçalho com marca, progresso e botão de fechar */}
      <header className="welcome-header">
        <div className="welcome-header-top">
          <div className="welcome-brand-row">
            <span className="welcome-brand-badge">
              <Sparkles size={14} aria-hidden="true" />
              Passo {stepIndex + 1} de {WELCOME_STEPS.length}
            </span>
            <span className="welcome-perm-summary-pill">
              <ShieldCheck size={13} aria-hidden="true" />
              {summary.readyCount}/{summary.totalCount} permissões prontas
            </span>
          </div>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => void onComplete()}
            aria-label="Fechar boas-vindas"
            title="Fechar guia"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="welcome-title-block">
          <h1 id={titleId}>{currentStep.title}</h1>
          <p>{currentStep.subtitle}</p>
        </div>

        <div className="welcome-progress-wrap">
          <progress
            id={progressId}
            className="welcome-progress"
            value={stepIndex + 1}
            max={WELCOME_STEPS.length}
            aria-label={`Progresso do guia: passo ${stepIndex + 1} de ${WELCOME_STEPS.length}`}
          />
          <nav className="welcome-stepper-nav" aria-label="Etapas do guia de boas-vindas">
            <ol className="welcome-stepper-list" role="list">
              {WELCOME_STEPS.map((step, idx) => {
                const isActive = idx === stepIndex;
                const isCompleted = idx < stepIndex;
                const stepPermsReady =
                  step.permissionIds.length > 0 &&
                  step.permissionIds.every((pid) => {
                    const p = listAllPermissions(permissions).find((item) => item.id === pid);
                    return p ? isPermissionReady(p.state) : true;
                  });
                const stepHasPending =
                  step.permissionIds.length > 0 && !stepPermsReady;

                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      className={`welcome-step-pill ${isActive ? "active" : ""} ${
                        isCompleted ? "completed" : ""
                      }`}
                      aria-current={isActive ? "step" : undefined}
                      onClick={() => setStepIndex(idx)}
                    >
                      <span className="welcome-step-num" aria-hidden="true">
                        {isCompleted || stepPermsReady ? <Check size={11} /> : idx + 1}
                      </span>
                      <span className="welcome-step-label">{step.shortLabel}</span>
                      {stepHasPending && (
                        <span
                          className="welcome-step-dot"
                          title="Permissão pendente nesta etapa"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        </div>
      </header>

      {/* Conteúdo principal da etapa atual */}
      <div ref={bodyRef} className="welcome-body">
        {currentStep.id === "intro" && (
          <div className="welcome-step-content">
            <div className="welcome-hero-banner">
              <div className="welcome-hero-copy">
                <h2>Documente seu dia sem sair do fluxo</h2>
                <p>
                  Em menos de 2 minutos vamos passar pelas principais funcionalidades do Daylog e
                  habilitar apenas as permissões que você quiser usar.
                </p>
              </div>
              <div className="welcome-privacy-chip">
                <Lock size={14} aria-hidden="true" />
                <span>100% offline · seus arquivos ficam só no seu computador</span>
              </div>
            </div>

            <ol className="welcome-overview-grid" role="list">
              <li className="welcome-feature-tile welcome-feature-tile--cream">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <FolderOpen size={18} />
                </span>
                <div>
                  <h3>1. Notas locais em Markdown</h3>
                  <p>Um arquivo .md por dia com anexos organizados e busca SQLite instantânea.</p>
                </div>
              </li>

              <li className="welcome-feature-tile welcome-feature-tile--mint">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <StickyNote size={18} />
                </span>
                <div>
                  <h3>2. Mural e folha flutuante</h3>
                  <p>Acesse tudo pela barra de menus ou com atalhos globais de qualquer app.</p>
                </div>
              </li>

              <li className="welcome-feature-tile welcome-feature-tile--rose">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <Camera size={18} />
                </span>
                <div>
                  <h3>3. Prints instantâneos</h3>
                  <p>Capture regiões da tela com {shortcutShot} ou cole imagens com {shortcutPaste}.</p>
                </div>
              </li>

              <li className="welcome-feature-tile welcome-feature-tile--sky">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <Globe size={18} />
                </span>
                <div>
                  <h3>4. Comandos @ e #tags</h3>
                  <p>
                    Use @arquivo, @app, @browser, @git, @shell e @snippet direto no editor.
                  </p>
                </div>
              </li>

              <li className="welcome-feature-tile welcome-feature-tile--peach">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <FileText size={18} />
                </span>
                <div>
                  <h3>5. Relatórios em PDF e MD</h3>
                  <p>Filtre por período, #tags ou @apps e exporte resumos prontos offline.</p>
                </div>
              </li>

              <li className="welcome-feature-tile welcome-feature-tile--lavender">
                <span className="welcome-tile-icon" aria-hidden="true">
                  <ShieldCheck size={18} />
                </span>
                <div>
                  <h3>6. Permissões sob controle</h3>
                  <p>Você decide o que liberar agora — e pode ajustar tudo depois quando quiser.</p>
                </div>
              </li>
            </ol>
          </div>
        )}

        {currentStep.id === "vault" && (
          <div className="welcome-step-content">
            <div className="welcome-guide-card">
              <h2>Como suas notas são armazenadas</h2>
              <ul className="welcome-checklist" role="list">
                <li>
                  <HardDrive size={15} aria-hidden="true" />
                  <span>
                    Cada dia gera um arquivo real <code>YYYY-MM-DD.md</code> dentro da sua pasta
                    local — fácil de abrir em qualquer editor ou fazer backup.
                  </span>
                </li>
                <li>
                  <FolderOpen size={15} aria-hidden="true" />
                  <span>
                    Imagens, prints e arquivos anexados são copiados automaticamente para{" "}
                    <code>notes/assets/&lt;data&gt;/</code> para nunca quebrarem.
                  </span>
                </li>
                <li>
                  <Sparkles size={15} aria-hidden="true" />
                  <span>
                    Um índice SQLite local em <code>.daylog/index.sqlite</code> acelera buscas por
                    texto, <code>#tags</code> e <code>@apps</code>.
                  </span>
                </li>
              </ul>

              <div className="welcome-vault-box">
                <span className="welcome-vault-label">Pasta atual das notas</span>
                <div className="welcome-vault-row">
                  <code className="welcome-vault-path">
                    {vaultPath || permissions.vaultPath || "~/Documents/Daylog"}
                  </code>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void handlePickVault()}
                  >
                    <FolderOpen size={14} aria-hidden="true" /> Alterar pasta
                  </button>
                </div>
              </div>
            </div>

            {renderPermissionCard(permissions.storage, {
              title: "Permissão: Arquivos e Pastas",
              description:
                "Necessária para criar, ler e salvar seus arquivos Markdown, anexos e índice local na pasta escolhida.",
              primaryLabel: "Solicitar acesso à pasta",
              settingsLabel: "Abrir Arquivos e Pastas",
            })}
          </div>
        )}

        {currentStep.id === "overlay" && (
          <div className="welcome-step-content">
            <div className="welcome-guide-card">
              <h2>Acesso instantâneo pela barra de menus</h2>
              <p className="welcome-guide-lead">
                O Daylog roda discretamente na barra de menus (sem poluir o Dock) e pode ser aberto
                em segundos por clique ou atalho global:
              </p>

              <div className="welcome-shortcuts-grid">
                <div className="welcome-shortcut-item">
                  <kbd className="welcome-kbd">{shortcutMural}</kbd>
                  <div>
                    <strong>Abrir ou ocultar Mural</strong>
                    <span>Mostra todas as notas do mês em um mural translúcido sobre a tela.</span>
                  </div>
                </div>

                <div className="welcome-shortcut-item">
                  <kbd className="welcome-kbd">{shortcutPaper}</kbd>
                  <div>
                    <strong>Folha de papel flutuante</strong>
                    <span>
                      Abre a nota de hoje destacada sobre seus aplicativos, pronta para anotar.
                    </span>
                  </div>
                </div>

                <div className="welcome-shortcut-item">
                  <kbd className="welcome-kbd">Esc</kbd>
                  <div>
                    <strong>Fechar e voltar ao trabalho</strong>
                    <span>Oculta o mural instantaneamente e retorna o foco ao app anterior.</span>
                  </div>
                </div>
              </div>

              <p className="welcome-tip-line">
                <Sparkles size={14} aria-hidden="true" />
                <span>
                  Dica: use o botão <strong>Estilo</strong> no topo do mural para personalizar tipos
                  de papel, fitas washi tape, tipografia e translucidez.
                </span>
              </p>
            </div>

            {renderPermissionCard(permissions.shortcuts, {
              title: "Permissão: Atalhos Globais",
              description:
                "Permite acionar o mural, a folha flutuante e a captura de tela mesmo quando o Daylog está em segundo plano.",
              primaryLabel: "Ativar atalhos globais",
              settingsLabel: "Abrir Acessibilidade",
              extraAction: (
                <span className="welcome-inline-stat">
                  <Keyboard size={13} aria-hidden="true" />
                  {permissions.shortcutsRegistered.length}/3 ativos
                </span>
              ),
            })}
          </div>
        )}

        {currentStep.id === "capture" && (
          <div className="welcome-step-content">
            <div className="welcome-guide-card">
              <h2>Capturas de tela direto na nota do dia</h2>
              <ul className="welcome-checklist" role="list">
                <li>
                  <Camera size={15} aria-hidden="true" />
                  <span>
                    Pressione <kbd className="welcome-kbd welcome-kbd--sm">{shortcutShot}</kbd> em
                    qualquer lugar (ou clique no ícone de câmera dentro da nota) para selecionar uma
                    região da tela.
                  </span>
                </li>
                <li>
                  <Sparkles size={15} aria-hidden="true" />
                  <span>
                    O Daylog oculta automaticamente suas próprias janelas durante o print e reabre
                    com a imagem já inserida em Markdown.
                  </span>
                </li>
                <li>
                  <Command size={15} aria-hidden="true" />
                  <span>
                    Também é possível colar prints copiados na área de transferência pressionando{" "}
                    <kbd className="welcome-kbd welcome-kbd--sm">{shortcutPaste}</kbd> dentro do
                    editor.
                  </span>
                </li>
              </ul>
            </div>

            {renderPermissionCard(permissions.screenRecording, {
              title: "Permissão: Gravação de Tela",
              description:
                "Permite que o utilitário nativo do sistema capture a área escolhida da sua tela e salve o print na nota do dia.",
              primaryLabel: "Solicitar Gravação de Tela",
              settingsLabel: "Abrir Gravação de Tela",
            })}
          </div>
        )}

        {currentStep.id === "editor" && (
          <div className="welcome-step-content">
            <div className="welcome-guide-card">
              <h2>Editor Live Preview com comandos @ e #</h2>
              <p className="welcome-guide-lead">
                Escreva livremente em Markdown com visualização inline e use o autocomplete para
                enriquecer suas notas:
              </p>

              <div className="welcome-commands-grid">
                <div className="welcome-command-chip">
                  <FolderOpen size={14} aria-hidden="true" />
                  <div>
                    <code>@arquivo</code>
                    <span>Copia e embute imagens, código ou links</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <AppWindow size={14} aria-hidden="true" />
                  <div>
                    <code>@app</code>
                    <span>Menciona apps instalados no sistema</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <Globe size={14} aria-hidden="true" />
                  <div>
                    <code>@browser:</code>
                    <span>Importa páginas visitadas no dia</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <GitCommitHorizontal size={14} aria-hidden="true" />
                  <div>
                    <code>@git:caminho</code>
                    <span>Importa commits do dia de um repositório</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <Terminal size={14} aria-hidden="true" />
                  <div>
                    <code>@shell</code>
                    <span>Importa comandos do terminal usados no dia</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <FileCode2 size={14} aria-hidden="true" />
                  <div>
                    <code>@snippet:lang</code>
                    <span>Bloco de código com syntax highlight</span>
                  </div>
                </div>
                <div className="welcome-command-chip">
                  <Hash size={14} aria-hidden="true" />
                  <div>
                    <code>#tag</code>
                    <span>Organiza temas para filtros e relatórios</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="welcome-perms-stack">
              {renderPermissionCard(permissions.appsDiscovery, {
                title: "Permissão: Aplicativos Instalados (@app)",
                description:
                  "Lê os nomes dos aplicativos instalados no computador para sugerir @app[Nome] enquanto você digita.",
                primaryLabel: "Atualizar lista de apps",
              })}

              {renderPermissionCard(permissions.fullDiskAccess, {
                title: "Permissão: Acesso Total ao Disco (@browser — Safari)",
                description:
                  "Chrome, Arc, Brave, Edge e Firefox funcionam sem configuração extra. No macOS, apenas o Safari exige Acesso Total ao Disco para ler o histórico local.",
                settingsLabel: "Abrir Acesso Total ao Disco",
                extraAction:
                  permissions.browsersTotal > 0 ? (
                    <span className="welcome-inline-stat">
                      <Globe size={13} aria-hidden="true" />
                      {permissions.browsersAccessible}/{permissions.browsersTotal} navegadores
                      prontos
                    </span>
                  ) : undefined,
              })}
            </div>
          </div>
        )}

        {currentStep.id === "ready" && (
          <div className="welcome-step-content">
            <div className="welcome-guide-card">
              <h2>Relatórios offline prontos para compartilhar</h2>
              <ul className="welcome-checklist" role="list">
                <li>
                  <FileText size={15} aria-hidden="true" />
                  <span>
                    Filtre suas notas por período (Hoje, 7 dias, Mês ou personalizado),{" "}
                    <code>#tags</code> e <code>@apps</code>.
                  </span>
                </li>
                <li>
                  <Sparkles size={15} aria-hidden="true" />
                  <span>
                    Agrupe por data ou por <code>#tag</code> e exporte em <strong>PDF</strong>{" "}
                    (com prints embutidos), <strong>Markdown</strong> ou <strong>HTML</strong>.
                  </span>
                </li>
              </ul>
            </div>

            <div className="welcome-summary-card">
              <div className="welcome-summary-header">
                <h3>Resumo das permissões</h3>
                <button
                  type="button"
                  className="btn btn-ghost btn-compact"
                  disabled={loadingPermissions}
                  onClick={() => void refreshPermissions()}
                >
                  <RefreshCw
                    size={13}
                    className={loadingPermissions ? "browser-spin" : undefined}
                    aria-hidden="true"
                  />
                  Atualizar tudo
                </button>
              </div>

              <ul className="welcome-summary-list" role="list">
                {listAllPermissions(permissions).map((perm) => {
                  const meta = getPermissionStatusMeta(perm.state);
                  const ready = isPermissionReady(perm.state);
                  const info = PERMISSION_LABELS[perm.id];
                  return (
                    <li key={perm.id} className="welcome-summary-row">
                      <div className="welcome-summary-info">
                        {ready ? (
                          <CheckCircle2
                            size={16}
                            className="welcome-perm-icon--ok"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertCircle
                            size={16}
                            className="welcome-perm-icon--warn"
                            aria-hidden="true"
                          />
                        )}
                        <div>
                          <strong>
                            {info.title}
                            {info.optional && !ready && (
                              <span className="welcome-optional-tag">Opcional</span>
                            )}
                          </strong>
                          <span>{info.feature}</span>
                        </div>
                      </div>

                      <div className="welcome-summary-right">
                        <span className={`welcome-status-badge welcome-status-badge--${meta.tone}`}>
                          {meta.label}
                        </span>
                        {!ready && (
                          <button
                            type="button"
                            className="btn btn-compact"
                            onClick={() => setStepIndex(findStepIndexForPermission(perm.id))}
                          >
                            Configurar
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>

              <p className="welcome-reopen-hint">
                Você pode continuar mesmo com permissões opcionais pendentes e reabrir este guia
                quando quiser pelo ícone <strong>?</strong> no topo, em{" "}
                <strong>Estilo → Guia de boas-vindas</strong> ou no menu da barra de menus.
              </p>
            </div>
          </div>
        )}

        <div className="sr-only-live" role="status" aria-live="polite">
          {liveMessage}
        </div>
      </div>

      {/* Rodapé de navegação do passo a passo */}
      <footer className="welcome-footer">
        <div className="welcome-footer-left">
          {!isFirstStep ? (
            <button
              type="button"
              className="btn"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              <ArrowLeft size={14} aria-hidden="true" /> Anterior
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void onComplete()}
            >
              Pular por agora
            </button>
          )}
        </div>

        <div className="welcome-footer-right">
          {!isLastStep ? (
            <>
              {!isFirstStep && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => void onComplete()}
                >
                  Pular guia
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                autoFocus
                onClick={() => setStepIndex((i) => Math.min(WELCOME_STEPS.length - 1, i + 1))}
              >
                {isFirstStep ? "Começar configuração" : "Próximo"}
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-mint"
                onClick={() => void onComplete({ openTodayNote: true })}
              >
                <CalendarPlus size={14} aria-hidden="true" /> Abrir nota de hoje
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void onComplete()}
              >
                <Check size={15} aria-hidden="true" /> Começar a usar
              </button>
            </>
          )}
        </div>
      </footer>
    </dialog>
  );
}
