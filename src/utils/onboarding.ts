import type {
  PermissionId,
  PermissionInfo,
  PermissionState,
  SystemPermissionsSnapshot,
} from "../types";

export const ONBOARDING_STORAGE_KEY = "daylog-onboarding-completed-v1";

export type WelcomeStepId = "intro" | "shortcuts" | "permissions";

export interface WelcomeStepDefinition {
  id: WelcomeStepId;
  shortLabel: string;
  title: string;
  subtitle: string;
  permissionIds: PermissionId[];
}

export const WELCOME_STEPS: readonly WelcomeStepDefinition[] = [
  {
    id: "intro",
    shortLabel: "Boas-vindas",
    title: "Bem-vindo ao Daylog",
    subtitle: "Seu diário de atividades direto na barra de menus.",
    permissionIds: [],
  },
  {
    id: "shortcuts",
    shortLabel: "Atalhos",
    title: "Atalhos de teclado",
    subtitle: "Veja como abrir o mural, anotar rápido e capturar prints em segundos.",
    permissionIds: [],
  },
  {
    id: "permissions",
    shortLabel: "Permissões",
    title: "Permissões do sistema",
    subtitle: "Conceda as permissões para os recursos que deseja usar e finalize.",
    permissionIds: [
      "storage",
      "shortcuts",
      "screen_recording",
      "apps_discovery",
      "full_disk_access",
    ],
  },
];

export const PERMISSION_LABELS: Record<
  PermissionId,
  { title: string; feature: string; optional: boolean }
> = {
  storage: {
    title: "Arquivos e Pastas",
    feature: "Salvar notas Markdown e anexos na sua pasta local",
    optional: false,
  },
  shortcuts: {
    title: "Atalhos Globais",
    feature: "Acionar o mural, a folha flutuante e prints de qualquer app",
    optional: true,
  },
  screen_recording: {
    title: "Gravação de Tela",
    feature: "Capturar prints de região com atalho ou botão da câmera",
    optional: true,
  },
  apps_discovery: {
    title: "Aplicativos Instalados",
    feature: "Sugerir programas instalados no autocomplete @app",
    optional: true,
  },
  full_disk_access: {
    title: "Acesso Total ao Disco",
    feature: "Importar histórico do Safari com @browser (macOS)",
    optional: true,
  },
};

export function loadLocalOnboardingCompleted(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveLocalOnboardingCompleted(completed: boolean): void {
  try {
    localStorage.setItem(ONBOARDING_STORAGE_KEY, completed ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

export function isPermissionReady(state: PermissionState): boolean {
  return state === "granted" || state === "not_required";
}

export function getPermissionStatusMeta(state: PermissionState): {
  label: string;
  tone: "ok" | "warn" | "muted";
} {
  switch (state) {
    case "granted":
      return { label: "Concedida", tone: "ok" };
    case "not_required":
      return { label: "Pronta", tone: "ok" };
    case "denied":
      return { label: "Pendente", tone: "warn" };
    case "not_determined":
      return { label: "Verificar", tone: "warn" };
    case "unavailable":
      return { label: "Indisponível", tone: "muted" };
  }
}

export function listAllPermissions(snapshot: SystemPermissionsSnapshot): PermissionInfo[] {
  return [
    snapshot.storage,
    snapshot.shortcuts,
    snapshot.screenRecording,
    snapshot.fullDiskAccess,
    snapshot.appsDiscovery,
  ];
}

export function summarizePermissions(snapshot: SystemPermissionsSnapshot): {
  readyCount: number;
  totalCount: number;
  pendingIds: PermissionId[];
  allReady: boolean;
} {
  const all = listAllPermissions(snapshot);
  const pendingIds = all
    .filter((item) => !isPermissionReady(item.state))
    .map((item) => item.id);
  const readyCount = all.length - pendingIds.length;
  return {
    readyCount,
    totalCount: all.length,
    pendingIds,
    allReady: pendingIds.length === 0,
  };
}

export function formatShortcutLabel(shortcut: string, os: string): string {
  const isMac = os === "macos";
  if (isMac) {
    return shortcut
      .replace("CmdOrCtrl+", "⌘")
      .replace("Shift+", "⇧")
      .replace("Alt+", "⌥")
      .replace(/\+/g, "");
  }
  return shortcut.replace("CmdOrCtrl+", "Ctrl+");
}

export function findStepIndexForPermission(permissionId: PermissionId): number {
  const idx = WELCOME_STEPS.findIndex((step) => step.permissionIds.includes(permissionId));
  return idx >= 0 ? idx : WELCOME_STEPS.length - 1;
}

export function buildDemoPermissionsSnapshot(
  vaultPath = "~/Documents/Daylog"
): SystemPermissionsSnapshot {
  const isMac =
    typeof navigator !== "undefined" && /mac/i.test(navigator.platform || navigator.userAgent);
  const os = isMac ? "macos" : "linux";

  return {
    os,
    vaultPath: vaultPath || "~/Documents/Daylog",
    storage: {
      id: "storage",
      state: "granted",
      detail: `Leitura e escrita simuladas em ${vaultPath || "~/Documents/Daylog"} (modo navegador).`,
      canRequest: false,
      canOpenSettings: false,
      requiresRestart: false,
    },
    shortcuts: {
      id: "shortcuts",
      state: "granted",
      detail: isMac
        ? "Atalhos globais (⌘⇧M, ⌘⇧D e ⌘⇧S) disponíveis no aplicativo desktop."
        : "Atalhos globais (Ctrl+Shift+M, Ctrl+Shift+D e Ctrl+Shift+S) disponíveis no aplicativo desktop.",
      canRequest: false,
      canOpenSettings: false,
      requiresRestart: false,
    },
    screenRecording: {
      id: "screen_recording",
      state: isMac ? "denied" : "not_required",
      detail: isMac
        ? "No macOS desktop, o Daylog solicita permissão de Gravação de Tela para capturar prints."
        : "Captura de tela disponível no aplicativo desktop.",
      canRequest: isMac,
      canOpenSettings: isMac,
      requiresRestart: isMac,
    },
    fullDiskAccess: {
      id: "full_disk_access",
      state: isMac ? "denied" : "not_required",
      detail: isMac
        ? "Chrome, Arc e Firefox funcionam direto; Safari requer Acesso Total ao Disco no macOS."
        : "Leitura de histórico de navegadores disponível no aplicativo desktop.",
      canRequest: false,
      canOpenSettings: isMac,
      requiresRestart: isMac,
    },
    appsDiscovery: {
      id: "apps_discovery",
      state: "granted",
      detail: "Autocomplete @app pronto para listar aplicativos instalados no desktop.",
      canRequest: true,
      canOpenSettings: false,
      requiresRestart: false,
    },
    browsersTotal: 3,
    browsersAccessible: isMac ? 2 : 3,
    safariBlocked: isMac,
    detectedAppsCount: 24,
    shortcutsRegistered: ["CmdOrCtrl+Shift+M", "CmdOrCtrl+Shift+D", "CmdOrCtrl+Shift+S"],
  };
}
