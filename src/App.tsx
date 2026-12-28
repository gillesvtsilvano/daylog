import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  Search,
  SlidersHorizontal,
  StickyNote,
  X,
} from "lucide-react";
import {
  appendQuickNote,
  attachFileToNote,
  beginHideOverlay,
  deleteNote,
  getNote,
  getNoteStyles,
  getOnboardingStatus,
  getOverlayState,
  getVaultConfig,
  hideOverlay,
  isTauriRuntime,
  type OverlayStatePayload,
  listNoteYears,
  listNotes,
  listReferencedApps,
  listSystemApps,
  listTags,
  openPaperNote,
  pickFileToAttach,
  pickVaultFolder,
  reindexVault,
  replaceNoteStyles,
  saveNote,
  setOnboardingCompleted,
  setVaultPath,
  takeScreenshot,
} from "./api/tauri";
import { CustomizationDrawer } from "./components/CustomizationDrawer";
import { NoteCard } from "./components/NoteCard";
import { NoteDetailModal } from "./components/NoteDetailModal";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { ReportModal } from "./components/ReportModal";
import { WelcomeModal } from "./components/WelcomeModal";
import type {
  AppCount,
  DaylogPreferences,
  NoteStyleMap,
  NoteSummary,
  SystemApp,
  TagCount,
} from "./types";
import {
  MONTH_NAMES_PT_BR,
  currentYearMonth,
  daysInMonth,
  makeIsoDate,
  todayIso,
} from "./utils/date";
import {
  loadLocalOnboardingCompleted,
  saveLocalOnboardingCompleted,
} from "./utils/onboarding";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_STORAGE_KEY,
  applyPreferencesToDocument,
  buildNoteStyleSnapshot,
  loadPreferences,
  pruneLegacyDefaultNoteStyles,
  resolveEffectiveNoteStyle,
  savePreferences,
} from "./utils/preferences";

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

function buildDemoNotes(): Record<string, string> {
  const { year, month } = currentYearMonth();
  const maxDay = daysInMonth(year, month);
  const todayDay = Math.min(new Date().getDate(), maxDay);
  const d1 = makeIsoDate(year, month, Math.max(1, todayDay - 3));
  const d2 = makeIsoDate(year, month, Math.max(1, todayDay - 2));
  const d3 = makeIsoDate(year, month, Math.max(1, todayDay - 1));
  const d4 = makeIsoDate(year, month, todayDay);

  return {
    [d4]: `# Revisão da nova interface em overlay\n\n- Ajustei o mural translúcido acionado pela barra de menus #ui #design\n- Testei exportação em PDF e Markdown usando @app[Visual Studio Code]\n\n\`\`\`ts\nexport const status = "pronto para uso";\n\`\`\``,
    [d3]: `# Planejamento da semana\n\n- Alinhar prioridades com o time #planejamento #reuniao\n- Revisar pendências de documentação no @app[Notion]\n- Preparar resumo mensal para envio`,
    [d2]: `# Pesquisa de estilo de papelaria\n\n- Definir variações de blocos: rasgado, pautado, fichário, post-it dobrado e checklist #inspiracao\n- Ajustar contraste das fitas washi tape e fontes manuscritas`,
    [d1]: `# Notas rápidas de arquitetura\n\n- Banco SQLite indexando títulos, tags e apps mencionados #rust #tauri\n- Overlay sem janela principal, acessível com um clique na tray`,
  };
}

function loadDemoStore(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Record<string, string>;
  } catch {
    // ignore
  }
  const initial = buildDemoNotes();
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(initial));
  } catch {
    // ignore
  }
  return initial;
}

function summarizeDemoContent(date: string, content: string): NoteSummary {
  const lines = content
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("```") && !l.startsWith("!["));
  const cleanLine = (l: string) =>
    l
      .replace(/^#+\s*/, "")
      .replace(/^[-*>]\s*/, "")
      .replace(/\*\*/g, "")
      .trim();
  const title = lines[0] ? cleanLine(lines[0]).slice(0, 72) : "Sem título";
  const preview = lines
    .slice(1, 3)
    .map(cleanLine)
    .filter(Boolean)
    .join(" · ")
    .slice(0, 140);
  const tags = Array.from(
    new Set(
      Array.from(content.matchAll(/(?:^|[\s(\[,;])#([\p{L}\p{N}_/-]{1,64})/gu)).map((m) =>
        m[1].toLowerCase()
      )
    )
  );
  const apps = Array.from(
    new Set(Array.from(content.matchAll(/@app\[([^\]]+)\]/g)).map((m) => m[1]))
  );
  return { date, title, preview, tags, apps, updatedAt: new Date().toISOString() };
}

export function App() {
  const initialYM = useMemo(() => currentYearMonth(), []);
  const [selectedYear, setSelectedYear] = useState<number>(initialYM.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialYM.month);
  const [availableYears, setAvailableYears] = useState<number[]>([initialYM.year]);

  const [searchQuery, setSearchQuery] = useState("");
  const [notes, setNotes] = useState<NoteSummary[]>([]);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [apps, setApps] = useState<AppCount[]>([]);
  const [systemApps, setSystemApps] = useState<SystemApp[]>([]);
  const [vaultPath, setVaultPathState] = useState<string>("");

  // Nota atualmente aberta no visualizador/editor
  const [activeNoteDate, setActiveNoteDate] = useState<string | null>(null);
  const [activeContent, setActiveContent] = useState<string>("");
  const [saveStatus, setSaveStatus] = useState<"salvo" | "salvando" | "pendente">("salvo");

  // Painéis e modais
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [newDayPickerOpen, setNewDayPickerOpen] = useState(false);
  const [newDayValue, setNewDayValue] = useState<number>(() => new Date().getDate());
  const [toast, setToast] = useState<string | null>(null);

  // Preferências de customização
  const [preferences, setPreferences] = useState<DaylogPreferences>(() => loadPreferences());
  const [noteStyles, setNoteStyles] = useState<NoteStyleMap>(() =>
    isTauriRuntime() ? {} : loadDemoNoteStyles()
  );

  // Estado de transição suave do overlay (inicia oculto no Tauri para evitar flash ao abrir)
  const [overlayVisible, setOverlayVisible] = useState<boolean>(() => !isTauriRuntime());
  const overlayVisibleRef = useRef<boolean>(overlayVisible);
  overlayVisibleRef.current = overlayVisible;
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const overlaySeqRef = useRef<number>(0);
  const overlayTransitionTokenRef = useRef<number>(0);
  const overlayRafRef = useRef<number | null>(null);
  const overlayClosingRef = useRef<boolean>(false);

  // Armazenamento em memória para preview no navegador (fora do Tauri)
  const demoStoreRef = useRef<Record<string, string>>(loadDemoStore());

  const saveTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const activeDateRef = useRef<string | null>(activeNoteDate);
  activeDateRef.current = activeNoteDate;
  const activeContentRef = useRef<string>(activeContent);
  activeContentRef.current = activeContent;
  const preferencesRef = useRef<DaylogPreferences>(preferences);
  preferencesRef.current = preferences;
  const noteStylesRef = useRef<NoteStyleMap>(noteStyles);
  noteStylesRef.current = noteStyles;

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const syncNoteStyles = useCallback(async (snapshotPrefs?: DaylogPreferences) => {
    const basePrefs = snapshotPrefs ?? preferencesRef.current;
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
      // ignore style sync errors
    }
  }, []);

  const updatePreference = useCallback(
    <K extends keyof DaylogPreferences>(key: K, value: DaylogPreferences[K]) => {
      const prev = preferencesRef.current;
      const next: DaylogPreferences = { ...prev, [key]: value };

      preferencesRef.current = next;
      setPreferences(next);
      savePreferences(next);
      if (isTauriRuntime()) {
        void emit("daylog:preferences-updated", next);
      }
    },
    []
  );

  const resetPreferences = useCallback(() => {
    const next: DaylogPreferences = { ...DEFAULT_PREFERENCES };

    preferencesRef.current = next;
    setPreferences(next);
    savePreferences(next);
    if (isTauriRuntime()) {
      void emit("daylog:preferences-updated", next);
    }
    notify("Personalização restaurada para os padrões.");
  }, [notify]);

  // Aplicar tema e variáveis CSS de tipografia e translucidez no :root
  useEffect(() => {
    applyPreferencesToDocument(preferences);
  }, [preferences]);

  // Fallback de light-dismiss para <dialog closedby="any"> em engines WebKit/Safari
  useEffect(() => {
    if ("closedBy" in HTMLDialogElement.prototype) return;
    const isOutside = (e: PointerEvent, dialog: HTMLDialogElement) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside: HTMLDialogElement | null = null;
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof HTMLDialogElement && target.getAttribute("closedby") === "any") {
        pressedOutside = isOutside(e, target) ? target : null;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e, pressedOutside)) {
        pressedOutside.close();
      }
      pressedOutside = null;
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerup", onUp);
    };
  }, []);

  const refreshMural = useCallback(async () => {
    if (!isTauriRuntime()) {
      const store = demoStoreRef.current;
      const prefix = `${String(selectedYear).padStart(4, "0")}-${String(selectedMonth).padStart(2, "0")}-`;
      const q = searchQuery.trim().toLowerCase();
      const summaries = Object.entries(store)
        .filter(([date, text]) => {
          if (!date.startsWith(prefix)) return false;
          if (!q) return true;
          return text.toLowerCase().includes(q) || date.includes(q);
        })
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([date, text]) => summarizeDemoContent(date, text));

      const yearsSet = new Set<number>([initialYM.year, selectedYear]);
      for (const d of Object.keys(store)) {
        const y = Number(d.slice(0, 4));
        if (y) yearsSet.add(y);
      }
      setAvailableYears(Array.from(yearsSet).sort((a, b) => b - a));
      setNotes(summaries);
      return;
    }

    const [n, yrs, t, a] = await Promise.all([
      listNotes({
        year: selectedYear,
        month: selectedMonth,
        query: searchQuery || undefined,
      }),
      listNoteYears(),
      listTags(),
      listReferencedApps(),
    ]);
    const yearsSet = new Set<number>([...yrs, initialYM.year, selectedYear]);
    setAvailableYears(Array.from(yearsSet).sort((x, y) => y - x));
    setNotes(n);
    setTags(t);
    setApps(a);
  }, [selectedYear, selectedMonth, searchQuery, initialYM.year]);

  // Inicialização
  useEffect(() => {
    if (!isTauriRuntime()) {
      void syncNoteStyles();
      void refreshMural();
      if (!loadLocalOnboardingCompleted()) {
        setWelcomeOpen(true);
      }
      return;
    }
    void (async () => {
      const [cfg, onboardingDone] = await Promise.all([
        getVaultConfig(),
        getOnboardingStatus().catch(() => true),
      ]);
      setVaultPathState(cfg.vaultPath);
      if (!onboardingDone) {
        setWelcomeOpen(true);
      }
      const sysApps = await listSystemApps(false);
      setSystemApps(sysApps);
      await syncNoteStyles();
      await refreshMural();
    })();
  }, []);

  useEffect(() => {
    void refreshMural();
  }, [refreshMural]);

  const cancelOverlayRaf = useCallback(() => {
    if (overlayRafRef.current !== null) {
      window.cancelAnimationFrame(overlayRafRef.current);
      overlayRafRef.current = null;
    }
  }, []);

  const startOverlayShow = useCallback(
    (seq: number) => {
      if (seq < overlaySeqRef.current) return;
      overlaySeqRef.current = seq;
      overlayClosingRef.current = false;
      const token = ++overlayTransitionTokenRef.current;
      cancelOverlayRaf();

      if (overlayVisibleRef.current) {
        return;
      }

      // Aguarda o frame inicial em opacity: 0 antes de acionar a transição de entrada
      overlayRafRef.current = window.requestAnimationFrame(() => {
        overlayRafRef.current = window.requestAnimationFrame(() => {
          overlayRafRef.current = null;
          if (overlayTransitionTokenRef.current !== token) return;
          overlayVisibleRef.current = true;
          setOverlayVisible(true);
        });
      });
    },
    [cancelOverlayRaf]
  );

  const runOverlayHide = useCallback(
    async (incomingSeq: number | null) => {
      if (!isTauriRuntime()) return;
      if (incomingSeq !== null) {
        if (incomingSeq < overlaySeqRef.current) return;
        overlaySeqRef.current = incomingSeq;
      } else if (overlayClosingRef.current) {
        return;
      }

      overlayClosingRef.current = true;
      const token = ++overlayTransitionTokenRef.current;
      cancelOverlayRaf();

      const seqPromise = incomingSeq !== null ? Promise.resolve(incomingSeq) : beginHideOverlay();

      overlayVisibleRef.current = false;
      setOverlayVisible(false);

      // Aguarda o React aplicar o estado oculto e o compositor iniciar a transição CSS
      await new Promise<void>((resolve) => {
        overlayRafRef.current = window.requestAnimationFrame(() => {
          overlayRafRef.current = window.requestAnimationFrame(() => {
            overlayRafRef.current = null;
            resolve();
          });
        });
      });

      if (overlayTransitionTokenRef.current !== token) return;

      const el = backdropRef.current;
      const animations = el?.getAnimations?.({ subtree: false }) ?? [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise<void>((resolve) => window.setTimeout(resolve, 180)),
        ]);
      } else {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 135));
      }

      const finalSeq = await seqPromise;
      overlaySeqRef.current = Math.max(overlaySeqRef.current, finalSeq);

      if (overlayTransitionTokenRef.current !== token) return;
      overlayClosingRef.current = false;
      await hideOverlay(finalSeq);
    },
    [cancelOverlayRaf]
  );

  const closeOverlay = useCallback(async () => {
    await runOverlayHide(null);
  }, [runOverlayHide]);

  useEffect(() => () => cancelOverlayRaf(), [cancelOverlayRaf]);

  // Atalho Esc para fechar drawer ou ocultar overlay (quando nenhum dialog modal está aberto)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (activeNoteDate || quickOpen || reportOpen || welcomeOpen) return;
      if (newDayPickerOpen) {
        setNewDayPickerOpen(false);
        return;
      }
      if (customizerOpen) {
        setCustomizerOpen(false);
        return;
      }
      void closeOverlay();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeNoteDate, quickOpen, reportOpen, welcomeOpen, newDayPickerOpen, customizerOpen, closeOverlay]);

  const persistNote = useCallback(
    async (date: string, text: string) => {
      if (!isTauriRuntime()) {
        demoStoreRef.current = { ...demoStoreRef.current, [date]: text };
        try {
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoStoreRef.current));
        } catch {
          // ignore
        }
        setSaveStatus("salvo");
        await refreshMural();
        return;
      }
      setSaveStatus("salvando");
      try {
        await saveNote(date, text);
        setSaveStatus("salvo");
        await refreshMural();
      } catch (err) {
        notify(`Erro ao salvar nota: ${String(err)}`);
      }
    },
    [refreshMural, notify]
  );

  const openNoteForDate = useCallback(
    async (date: string) => {
      setNewDayPickerOpen(false);
      setActiveNoteDate(date);
      setSaveStatus("salvo");
      if (!isTauriRuntime()) {
        setActiveContent(demoStoreRef.current[date] ?? "");
        return;
      }
      try {
        const text = await getNote(date);
        setActiveContent(text);
      } catch (err) {
        notify(`Erro ao carregar nota: ${String(err)}`);
      }
    },
    [notify]
  );

  const handleCloseNote = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      if (activeDateRef.current && preferencesRef.current.autoSave) {
        void persistNote(activeDateRef.current, activeContentRef.current);
      }
    }
    setActiveNoteDate(null);
  }, [persistNote]);

  const handleContentChange = useCallback(
    (next: string) => {
      setActiveContent(next);
      const targetDate = activeDateRef.current;
      if (!targetDate) return;

      if (!preferencesRef.current.autoSave) {
        setSaveStatus("pendente");
        return;
      }

      setSaveStatus("salvando");
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void persistNote(targetDate, next);
      }, 420);
    },
    [persistNote]
  );

  const handleForceSave = useCallback(async () => {
    if (!activeDateRef.current) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await persistNote(activeDateRef.current, activeContentRef.current);
  }, [persistNote]);

  const handleDeleteNote = useCallback(
    async (date: string) => {
      if (!isTauriRuntime()) {
        const copy = { ...demoStoreRef.current };
        delete copy[date];
        demoStoreRef.current = copy;
        try {
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(copy));
        } catch {
          // ignore
        }
        const nextStyles = { ...noteStylesRef.current };
        delete nextStyles[date];
        noteStylesRef.current = nextStyles;
        setNoteStyles(nextStyles);
        saveDemoNoteStyles(nextStyles);
        await refreshMural();
        notify(`Nota de ${date} excluída.`);
        return;
      }
      try {
        await deleteNote(date);
        const nextStyles = { ...noteStylesRef.current };
        delete nextStyles[date];
        noteStylesRef.current = nextStyles;
        setNoteStyles(nextStyles);
        await refreshMural();
        notify(`Nota de ${date} excluída.`);
      } catch (err) {
        notify(`Erro ao excluir nota: ${String(err)}`);
      }
    },
    [refreshMural, notify]
  );

  const handleCaptureScreenshot = useCallback(
    async (interactive: boolean, targetOverride?: string) => {
      if (!isTauriRuntime()) {
        notify("Captura de tela disponível no app desktop.");
        return;
      }
      const targetDate = targetOverride || activeDateRef.current || todayIso();
      try {
        if (saveTimerRef.current && activeDateRef.current === targetDate) {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
          await persistNote(targetDate, activeContentRef.current);
        }
        const res = await takeScreenshot(targetDate, interactive);
        if (!res) return;
        const updated = await appendQuickNote(targetDate, res.markdownSnippet, false);
        if (activeDateRef.current === targetDate) {
          setActiveContent(updated);
        }
        await emit("daylog:notes-updated", targetDate);
        await refreshMural();
        notify(`Print inserido na nota de ${targetDate}`);
      } catch (err) {
        notify(`Erro ao capturar tela: ${String(err)}`);
      }
    },
    [persistNote, refreshMural, notify]
  );

  const handleQuickNoteSubmit = useCallback(
    async (text: string, includeTimestamp: boolean) => {
      const targetDate = todayIso();
      if (!isTauriRuntime()) {
        const prev = demoStoreRef.current[targetDate] ?? "";
        const entry = includeTimestamp ? `- **Agora** — ${text}` : text;
        const updated = prev ? `${prev}\n\n${entry}\n` : `# Notas do dia\n\n${entry}\n`;
        demoStoreRef.current = { ...demoStoreRef.current, [targetDate]: updated };
        try {
          localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(demoStoreRef.current));
        } catch {
          // ignore
        }
        if (activeDateRef.current === targetDate) setActiveContent(updated);
        await refreshMural();
        notify("Nota rápida adicionada!");
        return;
      }
      const updated = await appendQuickNote(targetDate, text, includeTimestamp);
      if (activeDateRef.current === targetDate) {
        setActiveContent(updated);
      }
      await refreshMural();
      notify("Nota rápida adicionada!");
    },
    [refreshMural, notify]
  );

  const handleAttachFile = useCallback(async () => {
    const targetDate = activeDateRef.current;
    if (!targetDate) return;
    if (!isTauriRuntime()) {
      notify("Anexar arquivos locais disponível no app desktop.");
      return;
    }
    try {
      const picked = await pickFileToAttach();
      if (!picked) return;
      const res = await attachFileToNote(targetDate, picked);
      const updated = await appendQuickNote(targetDate, res.markdownSnippet, false);
      setActiveContent(updated);
      await refreshMural();
      notify(`Arquivo anexado: ${res.fileName}`);
    } catch (err) {
      notify(`Erro ao anexar arquivo: ${String(err)}`);
    }
  }, [refreshMural, notify]);

  // Listeners dos eventos da barra de menus (tray), papel flutuante e atalhos globais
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
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    void (async () => {
      const register = async <T,>(event: string, handler: (payload: T) => void) => {
        const unlisten = await listen<T>(event, (ev) => handler(ev.payload));
        if (cancelled) {
          unlisten();
        } else {
          unlisteners.push(unlisten);
        }
      };

      await register<OverlayStatePayload>("daylog:overlay-show", (payload) => {
        if (payload) startOverlayShow(payload.seq);
        void refreshMural();
      });
      await register<OverlayStatePayload>("daylog:overlay-hide", (payload) => {
        if (payload) void runOverlayHide(payload.seq);
      });
      await register("daylog:overlay-opened", () => void refreshMural());
      await register("daylog:notes-updated", () => void refreshMural());
      await register<NoteStyleMap>("daylog:note-styles-updated", (payload) => {
        if (payload) {
          noteStylesRef.current = payload;
          setNoteStyles(payload);
        }
      });
      await register<DaylogPreferences>("daylog:preferences-updated", (payload) => {
        if (payload) setPreferences(payload);
      });
      await register("daylog:quick-note", () => setQuickOpen(true));
      await register("daylog:open-report", () => setReportOpen(true));
      await register("daylog:open-welcome", () => setWelcomeOpen(true));
      await register<boolean>("daylog:capture-screenshot", (payload) => {
        void handleCaptureScreenshot(payload ?? true, todayIso());
      });

      if (!cancelled) {
        const st = await getOverlayState();
        if (!cancelled && st.open) {
          startOverlayShow(st.seq);
        }
      }
    })();
    return () => {
      cancelled = true;
      window.removeEventListener("storage", onStorage);
      for (const unlisten of unlisteners) unlisten();
    };
  }, [handleCaptureScreenshot, refreshMural, startOverlayShow, runOverlayHide]);

  const handleRefreshSystemApps = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const refreshed = await listSystemApps(true);
      setSystemApps(refreshed);
    } catch {
      // ignore refresh error
    }
  }, []);

  const handleCompleteWelcome = useCallback(
    async (options?: { openTodayNote?: boolean }) => {
      setWelcomeOpen(false);
      saveLocalOnboardingCompleted(true);
      if (isTauriRuntime()) {
        try {
          await setOnboardingCompleted(true);
        } catch {
          // ignore persistence error
        }
      }
      if (options?.openTodayNote) {
        await openNoteForDate(todayIso());
      }
    },
    [openNoteForDate]
  );

  const handleChangeVaultFolder = async () => {
    if (!isTauriRuntime()) {
      notify("Seleção de pasta disponível no app desktop.");
      return;
    }
    const folder = await pickVaultFolder();
    if (!folder) return;
    const cfg = await setVaultPath(folder);
    setVaultPathState(cfg.vaultPath);
    await syncNoteStyles();
    await refreshMural();
    notify(`Pasta alterada para ${cfg.vaultPath}`);
  };

  const handleReindex = async () => {
    if (!isTauriRuntime()) {
      await syncNoteStyles();
      await refreshMural();
      notify("Mural atualizado.");
      return;
    }
    const count = await reindexVault();
    await syncNoteStyles();
    await refreshMural();
    notify(`Índice atualizado (${count} nota(s))`);
  };

  const stepMonth = (delta: number) => {
    let nextMonth = selectedMonth + delta;
    let nextYear = selectedYear;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
  };

  const goToTodayMonth = () => {
    const { year, month } = currentYearMonth();
    setSelectedYear(year);
    setSelectedMonth(month);
  };

  // Montar itens do mural (apenas dias com notas ou todos os dias do mês)
  const muralEntries = useMemo(() => {
    if (!preferences.showAllMonthDays || searchQuery.trim()) {
      return notes.map((note) => ({ date: note.date, note }));
    }
    const byDate = new Map(notes.map((n) => [n.date, n]));
    const totalDays = daysInMonth(selectedYear, selectedMonth);
    const items: Array<{ date: string; note?: NoteSummary }> = [];
    for (let day = totalDays; day >= 1; day--) {
      const iso = makeIsoDate(selectedYear, selectedMonth, day);
      items.push({ date: iso, note: byDate.get(iso) });
    }
    return items;
  }, [notes, preferences.showAllMonthDays, searchQuery, selectedYear, selectedMonth]);

  const maxDayInSelectedMonth = useMemo(
    () => daysInMonth(selectedYear, selectedMonth),
    [selectedYear, selectedMonth]
  );

  const clampedNewDay = Math.min(Math.max(1, newDayValue), maxDayInSelectedMonth);

  const handleCreateSelectedDayNote = () => {
    const iso = makeIsoDate(selectedYear, selectedMonth, clampedNewDay);
    void openNoteForDate(iso);
  };

  const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) {
      if (customizerOpen) {
        setCustomizerOpen(false);
      } else {
        void closeOverlay();
      }
    }
  };

  const activeNoteStyle = activeNoteDate
    ? resolveEffectiveNoteStyle(noteStyles[activeNoteDate], preferences, activeNoteDate)
    : buildNoteStyleSnapshot(preferences, todayIso());

  const isViewingCurrentMonth =
    selectedYear === initialYM.year && selectedMonth === initialYM.month;

  return (
    <div
      ref={backdropRef}
      className={`overlay-backdrop ${overlayVisible ? "overlay-backdrop--visible" : ""} ${customizerOpen ? "overlay-backdrop--drawer-open" : ""}`}
      onClick={handleBackdropClick}
    >
      {/* Barra superior translúcida com filtros de Ano e Mês + Ações */}
      <header className="overlay-topbar" onClick={(e) => e.stopPropagation()}>
        <div className="topbar-left">
          <div className="overlay-brand" title="Daylog — Mural na Tray">
            <span className="brand-dot" />
            <span>Daylog</span>
          </div>

          <div className="month-year-filters" role="group" aria-label="Filtros de ano e mês">
            <select
              className="filter-select filter-select--year"
              aria-label="Selecionar ano"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            <div className="month-stepper">
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => stepMonth(-1)}
                aria-label="Mês anterior"
                title="Mês anterior"
              >
                <ChevronLeft size={15} />
              </button>

              <select
                className="filter-select filter-select--month"
                aria-label="Selecionar mês"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
              >
                {MONTH_NAMES_PT_BR.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => stepMonth(1)}
                aria-label="Próximo mês"
                title="Próximo mês"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            {!isViewingCurrentMonth && (
              <button
                type="button"
                className="btn btn-ghost btn-compact"
                onClick={goToTodayMonth}
                title="Voltar ao mês atual"
              >
                Mês atual
              </button>
            )}
          </div>
        </div>

        <div className="topbar-center">
          <div className="overlay-search">
            <Search size={14} className="overlay-search-icon" />
            <input
              type="search"
              className="overlay-search-input"
              placeholder={`Buscar em ${MONTH_NAMES_PT_BR[selectedMonth - 1]}...`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="overlay-search-clear"
                onClick={() => setSearchQuery("")}
                aria-label="Limpar busca"
              >
                <X size={13} />
              </button>
            )}
          </div>
          <span className="mural-count-pill">
            {notes.length} {notes.length === 1 ? "nota" : "notas"}
          </span>
        </div>

        <div className="topbar-right">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void openNoteForDate(todayIso())}
            title="Abrir ou criar a nota de hoje"
          >
            <CalendarPlus size={15} /> Hoje
          </button>

          <button
            type="button"
            className="btn btn-mint"
            onClick={() => {
              if (isTauriRuntime()) {
                void closeOverlay().then(() => openPaperNote(todayIso()));
              } else {
                setQuickOpen(true);
              }
            }}
            title="Abrir folha de papel flutuante sem overlay (⌘⇧D)"
          >
            <StickyNote size={15} /> Papel
          </button>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setReportOpen(true)}
            title="Gerar relatório do período"
          >
            <FileText size={15} /> Relatórios
          </button>

          <button
            type="button"
            className={`btn ${customizerOpen ? "btn-active" : "btn-ghost"}`}
            onClick={() => setCustomizerOpen((v) => !v)}
            title="Customizar estilo das notas, fonte e translucidez"
            aria-expanded={customizerOpen}
          >
            <SlidersHorizontal size={15} /> Estilo
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => {
              setCustomizerOpen(false);
              setWelcomeOpen(true);
            }}
            title="Guia de boas-vindas e permissões"
            aria-label="Abrir guia de boas-vindas e permissões"
          >
            <HelpCircle size={16} />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            onClick={() => void closeOverlay()}
            title="Ocultar overlay (Esc)"
            aria-label="Ocultar overlay"
          >
            <X size={17} />
          </button>
        </div>
      </header>

      {/* Área principal do Mural de Notas */}
      <main className="mural-stage" onClick={handleBackdropClick}>
        <div className="mural-container" onClick={handleBackdropClick}>
          {muralEntries.length === 0 ? (
            <div className="mural-empty-wrap" onClick={(e) => e.stopPropagation()}>
              <div
                className="mural-empty-paper"
                data-paper={
                  preferences.noteStyle === "mixed" ? "curled" : preferences.noteStyle
                }
                data-palette={preferences.paperPalette}
              >
                <h2>
                  {searchQuery
                    ? "Nenhuma nota encontrada para esta busca"
                    : `Sem notas em ${MONTH_NAMES_PT_BR[selectedMonth - 1]} de ${selectedYear}`}
                </h2>
                <p>
                  {searchQuery
                    ? "Tente outro termo ou limpe a busca para ver todas as notas do mês."
                    : "Crie sua primeira nota deste mês ou ative 'Exibir todos os dias' nas configurações de estilo."}
                </p>
                <div className="mural-empty-actions">
                  {searchQuery ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => setSearchQuery("")}
                    >
                      Limpar busca
                    </button>
                  ) : (
                    <>
                      {isViewingCurrentMonth && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => void openNoteForDate(todayIso())}
                        >
                          <CalendarPlus size={15} /> Criar nota de hoje
                        </button>
                      )}
                      <div className="inline-day-creator">
                        <label htmlFor="empty-day-num">Dia:</label>
                        <input
                          id="empty-day-num"
                          type="number"
                          className="input-box day-num-input"
                          min={1}
                          max={maxDayInSelectedMonth}
                          value={clampedNewDay}
                          onChange={(e) => setNewDayValue(Number(e.target.value))}
                        />
                        <button
                          type="button"
                          className="btn"
                          onClick={handleCreateSelectedDayNote}
                        >
                          Abrir dia {String(clampedNewDay).padStart(2, "0")}/
                          {String(selectedMonth).padStart(2, "0")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div
              className={`mural-grid mural-grid--${preferences.cardSize}`}
              onClick={handleBackdropClick}
            >
              {muralEntries.map(({ date, note }) => {
                const effectiveStyle = resolveEffectiveNoteStyle(
                  note ? noteStyles[date] : undefined,
                  preferences,
                  date
                );
                return (
                  <NoteCard
                    key={date}
                    date={date}
                    note={note}
                    paperStyle={effectiveStyle.paperStyle}
                    palette={effectiveStyle.paperPalette}
                    tapeStyle={effectiveStyle.tapeStyle}
                    tapeColor={effectiveStyle.tapeColor}
                    tapePosition={effectiveStyle.tapePosition}
                    showPreview={preferences.showCardPreview}
                    showTags={preferences.showCardTags}
                    onSelect={(d) => void openNoteForDate(d)}
                  />
                );
              })}

              {/* Cartão discreto para criar/abrir qualquer dia do mês filtrado */}
              {!preferences.showAllMonthDays && !searchQuery && (
                <div
                  className="add-day-card"
                  onClick={(e) => e.stopPropagation()}
                >
                  {newDayPickerOpen ? (
                    <div className="add-day-picker">
                      <span className="add-day-picker-title">
                        Abrir dia em {MONTH_NAMES_PT_BR[selectedMonth - 1]}
                      </span>
                      <div className="add-day-picker-row">
                        <input
                          type="number"
                          aria-label="Dia do mês"
                          className="input-box day-num-input"
                          min={1}
                          max={maxDayInSelectedMonth}
                          value={clampedNewDay}
                          onChange={(e) => setNewDayValue(Number(e.target.value))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleCreateSelectedDayNote();
                          }}
                          autoFocus
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={handleCreateSelectedDayNote}
                        >
                          Abrir
                        </button>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-compact"
                        onClick={() => setNewDayPickerOpen(false)}
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="add-day-trigger"
                      onClick={() => {
                        setNewDayValue(
                          isViewingCurrentMonth ? new Date().getDate() : 1
                        );
                        setNewDayPickerOpen(true);
                      }}
                    >
                      <CalendarPlus size={22} />
                      <span>Nova nota em {MONTH_NAMES_PT_BR[selectedMonth - 1]}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Painel lateral ao vivo de Customização & Configurações no Overlay */}
      <CustomizationDrawer
        open={customizerOpen}
        onClose={() => setCustomizerOpen(false)}
        preferences={preferences}
        onUpdate={updatePreference}
        onReset={resetPreferences}
        vaultPath={vaultPath}
        onChangeVaultFolder={handleChangeVaultFolder}
        onReindex={handleReindex}
        onOpenWelcome={() => {
          setCustomizerOpen(false);
          setWelcomeOpen(true);
        }}
      />

      {/* Modal de Visualização / Edição / Exportação (PDF & Markdown) da Nota */}
      <NoteDetailModal
        open={activeNoteDate !== null}
        date={activeNoteDate}
        content={activeContent}
        saveStatus={saveStatus}
        paperStyle={activeNoteStyle.paperStyle}
        paperPalette={activeNoteStyle.paperPalette}
        preferences={preferences}
        tags={tags}
        systemApps={systemApps}
        onClose={handleCloseNote}
        onChangeContent={handleContentChange}
        onForceSave={handleForceSave}
        onAttachFile={handleAttachFile}
        onCaptureScreenshot={() => handleCaptureScreenshot(true, activeNoteDate ?? undefined)}
        onDeleteNote={handleDeleteNote}
        onPopOutPaper={
          isTauriRuntime()
            ? (dateToPop) => {
                handleCloseNote();
                void closeOverlay().then(() => openPaperNote(dateToPop));
              }
            : undefined
        }
        onNotify={notify}
      />

      <QuickCaptureModal
        open={quickOpen}
        defaultIncludeTimestamp={preferences.quickNoteTimestamp}
        onClose={() => setQuickOpen(false)}
        onSubmit={handleQuickNoteSubmit}
      />

      <ReportModal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        availableTags={tags}
        availableApps={apps}
        onNotify={notify}
      />

      <WelcomeModal
        open={welcomeOpen}
        vaultPath={vaultPath}
        onComplete={handleCompleteWelcome}
        onChangeVaultFolder={handleChangeVaultFolder}
        onRefreshSystemApps={handleRefreshSystemApps}
        onNotify={notify}
      />

      {toast && (
        <div className="status-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
