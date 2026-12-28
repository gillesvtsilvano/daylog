import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarPlus,
  Check,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  getSystemPermissions,
  isTauriRuntime,
  openSystemPermissionSettings,
  requestSystemPermission,
} from "../api/tauri";
import shortcutMuralImg from "../assets/onboarding/shortcut-mural.svg";
import shortcutPaperImg from "../assets/onboarding/shortcut-paper.svg";
import shortcutPasteImg from "../assets/onboarding/shortcut-paste.svg";
import shortcutScreenshotImg from "../assets/onboarding/shortcut-screenshot.svg";
import type { PermissionId, PermissionInfo, SystemPermissionsSnapshot } from "../types";
import {
  PERMISSION_LABELS,
  WELCOME_STEPS,
  buildDemoPermissionsSnapshot,
  formatShortcutLabel,
  getPermissionStatusMeta,
  isPermissionReady,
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

  // Mantém a rolagem no topo ao avançar ou voltar de passo
  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [stepIndex]);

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

  const shortcutCards = useMemo(() => {
    const muralKey = formatShortcutLabel("CmdOrCtrl+Shift+M", os);
    const paperKey = formatShortcutLabel("CmdOrCtrl+Shift+D", os);
    const shotKey = formatShortcutLabel("CmdOrCtrl+Shift+S", os);
    const pasteKey = os === "macos" ? "⌘V" : "Ctrl+V";

    return [
      {
        id: "mural",
        shortcut: muralKey,
        title: "Abrir ou ocultar o mural",
        description:
          "Exibe todas as suas notas do mês em um mural translúcido sobre qualquer janela.",
        image: shortcutMuralImg,
        alt: "Ilustração do mural translúcido do Daylog exibindo cartões de notas organizados em grade",
      },
      {
        id: "paper",
        shortcut: paperKey,
        title: "Folha de papel flutuante",
        description:
          "Abre rapidamente a nota de hoje destacada sobre os outros aplicativos para anotar sem sair do foco.",
        image: shortcutPaperImg,
        alt: "Ilustração de uma folha de papel flutuante do Daylog aberta sobre outra janela",
      },
      {
        id: "screenshot",
        shortcut: shotKey,
        title: "Capturar print de região",
        description:
          "Seleciona uma área da tela e insere o print automaticamente na nota de hoje.",
        image: shortcutScreenshotImg,
        alt: "Ilustração da seleção de área na tela sendo salva como imagem na nota do dia",
      },
      {
        id: "paste",
        shortcut: pasteKey,
        title: "Colar imagem na nota",
        description:
          "Cola prints da área de transferência direto no editor Markdown, salvando nos anexos locais.",
        image: shortcutPasteImg,
        alt: "Ilustração de uma imagem colada da área de transferência dentro de uma nota Markdown",
      },
    ];
  }, [os]);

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

  const renderPermissionItem = (
    info: PermissionInfo,
    options: {
      primaryLabel?: string;
      settingsLabel?: string;
      extraAction?: React.ReactNode;
    }
  ) => {
    const meta = getPermissionStatusMeta(info.state);
    const labelInfo = PERMISSION_LABELS[info.id];
    const ready = isPermissionReady(info.state);
    const isBusy = busyPermission === info.id;

    return (
      <li key={info.id} className={`welcome-perm-card welcome-perm-card--${meta.tone}`}>
        <div className="welcome-perm-header">
          <div className="welcome-perm-title-row">
            {ready ? (
              <CheckCircle2 size={17} className="welcome-perm-icon--ok" aria-hidden="true" />
            ) : (
              <AlertCircle size={17} className="welcome-perm-icon--warn" aria-hidden="true" />
            )}
            <h2>
              {labelInfo.title}
              {labelInfo.optional && !ready && (
                <span className="welcome-optional-tag">Opcional</span>
              )}
            </h2>
          </div>
          <span className={`welcome-status-badge welcome-status-badge--${meta.tone}`}>
            {meta.label}
          </span>
        </div>

        <p className="welcome-perm-desc">{labelInfo.feature}</p>
        <p className="welcome-perm-detail">{info.detail}</p>

        {info.requiresRestart && !ready && (
          <p className="welcome-perm-restart-note">
            No macOS, após ativar nos Ajustes do Sistema, pode ser necessário reiniciar o Daylog.
          </p>
        )}

        <div className="welcome-perm-actions">
          {info.canRequest && options.primaryLabel && (
            <button
              type="button"
              className={ready ? "btn btn-compact" : "btn btn-primary btn-compact"}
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
              className={!info.canRequest && !ready ? "btn btn-primary btn-compact" : "btn btn-compact"}
              onClick={() => void handleOpenSettings(info.id)}
            >
              <ExternalLink size={14} aria-hidden="true" />
              {options.settingsLabel ?? "Abrir Ajustes"}
            </button>
          )}

          {options.extraAction}
        </div>
      </li>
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
      {/* Cabeçalho com progresso e etapas */}
      <header className="welcome-header">
        <div className="welcome-header-top">
          <div className="welcome-brand-row">
            <span className="welcome-brand-badge">
              <Sparkles size={14} aria-hidden="true" />
              Passo {stepIndex + 1} de {WELCOME_STEPS.length}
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
          {currentStep.id !== "intro" && <p>{currentStep.subtitle}</p>}
        </div>

        <div className="welcome-progress-wrap">
          <progress
            id={progressId}
            className="welcome-progress"
            value={stepIndex + 1}
            max={WELCOME_STEPS.length}
            aria-label={`Progresso: passo ${stepIndex + 1} de ${WELCOME_STEPS.length}`}
          />
          <nav className="welcome-stepper-nav" aria-label="Etapas de boas-vindas">
            <ol className="welcome-stepper-list" role="list">
              {WELCOME_STEPS.map((step, idx) => {
                const isActive = idx === stepIndex;
                const isCompleted = idx < stepIndex;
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
                        {isCompleted ? <Check size={11} /> : idx + 1}
                      </span>
                      <span className="welcome-step-label">{step.shortLabel}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        </div>
      </header>

      {/* Conteúdo de cada um dos 3 passos */}
      <div ref={bodyRef} className="welcome-body">
        {currentStep.id === "intro" && (
          <div className="welcome-intro-stage">
            <div className="welcome-intro-card">
              <div className="welcome-intro-emblem" aria-hidden="true">
                <span className="welcome-intro-dot" />
                <span>Daylog</span>
              </div>

              <p className="welcome-intro-paragraph">
                O Daylog é o seu diário de atividades 100% offline na barra de menus. Ele organiza
                uma nota em Markdown por dia na sua pasta local, permite capturar prints da tela,
                anexar arquivos e trazer contexto do seu dia com comandos{" "}
                <code>@app</code>, <code>@browser</code>, <code>@git</code>, <code>@shell</code> e{" "}
                <code>#tags</code> — além de gerar relatórios prontos em PDF e Markdown sempre que
                precisar.
              </p>

              <div className="welcome-privacy-chip">
                <Lock size={14} aria-hidden="true" />
                <span>Tudo salvo localmente no seu computador</span>
              </div>
            </div>
          </div>
        )}

        {currentStep.id === "shortcuts" && (
          <div className="welcome-step-content">
            <ol className="welcome-shortcut-cards" role="list">
              {shortcutCards.map((card) => (
                <li key={card.id} className="welcome-shortcut-card">
                  <div className="welcome-shortcut-media">
                    <img
                      src={card.image}
                      alt={card.alt}
                      className="welcome-shortcut-img"
                      loading="eager"
                    />
                    <kbd className="welcome-shortcut-key">{card.shortcut}</kbd>
                  </div>
                  <div className="welcome-shortcut-copy">
                    <h2>{card.title}</h2>
                    <p>{card.description}</p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="welcome-tip-line">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                Pressione <kbd className="welcome-kbd welcome-kbd--sm">Esc</kbd> a qualquer momento
                para fechar a nota aberta ou ocultar o mural.
              </span>
            </p>
          </div>
        )}

        {currentStep.id === "permissions" && (
          <div className="welcome-step-content">
            <div className="welcome-perms-toolbar">
              <span className="welcome-perm-summary-pill">
                <ShieldCheck size={13} aria-hidden="true" />
                {summary.readyCount} de {summary.totalCount} permissões prontas
              </span>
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
                Verificar novamente
              </button>
            </div>

            <ul className="welcome-perms-list" role="list">
              {renderPermissionItem(permissions.storage, {
                primaryLabel: "Solicitar acesso",
                settingsLabel: "Abrir Arquivos e Pastas",
                extraAction: (
                  <button
                    type="button"
                    className="btn btn-compact"
                    onClick={() => void handlePickVault()}
                  >
                    <FolderOpen size={13} aria-hidden="true" /> Alterar pasta
                  </button>
                ),
              })}

              {renderPermissionItem(permissions.shortcuts, {
                primaryLabel: "Ativar atalhos",
                settingsLabel: "Abrir Acessibilidade",
              })}

              {renderPermissionItem(permissions.screenRecording, {
                primaryLabel: "Solicitar Gravação de Tela",
                settingsLabel: "Abrir Gravação de Tela",
              })}

              {renderPermissionItem(permissions.fullDiskAccess, {
                settingsLabel: "Abrir Acesso Total ao Disco",
              })}

              {renderPermissionItem(permissions.appsDiscovery, {
                primaryLabel: "Atualizar lista de apps",
              })}
            </ul>
          </div>
        )}

        <div className="sr-only-live" role="status" aria-live="polite">
          {liveMessage}
        </div>
      </div>

      {/* Rodapé de navegação */}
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
              Pular
            </button>
          )}
        </div>

        <div className="welcome-footer-right">
          {!isLastStep ? (
            <button
              type="button"
              className="btn btn-primary"
              autoFocus
              onClick={() => setStepIndex((i) => Math.min(WELCOME_STEPS.length - 1, i + 1))}
            >
              Próximo
              <ArrowRight size={14} aria-hidden="true" />
            </button>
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
                <Check size={15} aria-hidden="true" /> Finalizar
              </button>
            </>
          )}
        </div>
      </footer>
    </dialog>
  );
}
