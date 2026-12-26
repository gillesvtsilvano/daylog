import {
  FolderOpen,
  Minus,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Type,
  X,
} from "lucide-react";
import type {
  CardSizeOption,
  DaylogPreferences,
  DefaultNoteMode,
  FontFamilyOption,
  LineHeightOption,
  OverlayTone,
  ThemePreference,
} from "../types";
import {
  DEFAULT_PREFERENCES,
  FLOATING_PAPER_STYLE_OPTIONS,
  FONT_FAMILY_OPTIONS,
  PAPER_PALETTE_OPTIONS,
  PAPER_STYLE_OPTIONS,
  TAPE_COLOR_OPTIONS,
  TAPE_POSITION_OPTIONS,
  TAPE_STYLE_OPTIONS,
} from "../utils/preferences";

interface CustomizationDrawerProps {
  open: boolean;
  onClose: () => void;
  preferences: DaylogPreferences;
  onUpdate: <K extends keyof DaylogPreferences>(key: K, value: DaylogPreferences[K]) => void;
  onReset: () => void;
  vaultPath: string;
  onChangeVaultFolder: () => Promise<void>;
  onReindex: () => Promise<void>;
}

export function CustomizationDrawer({
  open,
  onClose,
  preferences,
  onUpdate,
  onReset,
  vaultPath,
  onChangeVaultFolder,
  onReindex,
}: CustomizationDrawerProps) {
  if (!open) return null;

  const opacityPercent = Math.round(preferences.overlayOpacity * 100);

  return (
    <aside
      className="customizer-drawer"
      aria-label="Personalização e configurações do overlay"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="customizer-header">
        <div className="customizer-title">
          <SlidersHorizontal size={16} />
          <h2>Personalização & Ajustes</h2>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          onClick={onClose}
          aria-label="Fechar painel de personalização"
        >
          <X size={16} />
        </button>
      </div>

      <div className="customizer-scroll">
        {/* 1. Estilo das notas */}
        <section className="customizer-section">
          <h3 className="customizer-section-title">
            <Palette size={13} /> Estilo das Notas
          </h3>

          <div className="paper-style-grid" role="radiogroup" aria-label="Estilo de papel das notas">
            {PAPER_STYLE_OPTIONS.map((opt) => {
              const selected = preferences.noteStyle === opt.value;
              return (
                <label
                  key={opt.value}
                  className={`style-choice-card ${selected ? "selected" : ""}`}
                  title={opt.hint}
                >
                  <input
                    type="radio"
                    name="noteStyle"
                    value={opt.value}
                    checked={selected}
                    onChange={() => onUpdate("noteStyle", opt.value)}
                    className="sr-only-input"
                  />
                  <span
                    className={`mini-paper-preview mini-paper-preview--${opt.value}`}
                    aria-hidden="true"
                  />
                  <span className="style-choice-label">{opt.label}</span>
                </label>
              );
            })}
          </div>

          <div className="field">
            <label htmlFor="pref-floating-paper">Papel da nota rápida flutuante (⌘⇧D)</label>
            <select
              id="pref-floating-paper"
              className="input-box"
              value={preferences.floatingPaperStyle}
              onChange={(e) =>
                onUpdate(
                  "floatingPaperStyle",
                  e.target.value as DaylogPreferences["floatingPaperStyle"]
                )
              }
            >
              {FLOATING_PAPER_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label>Cor do papel</label>
            <div className="palette-row">
              {PAPER_PALETTE_OPTIONS.map((pal) => (
                <button
                  key={pal.value}
                  type="button"
                  className={`palette-pill ${preferences.paperPalette === pal.value ? "active" : ""}`}
                  onClick={() => onUpdate("paperPalette", pal.value)}
                  title={pal.label}
                >
                  <span className="palette-dot" style={{ background: pal.swatch }} />
                  <span>{pal.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Data no topo — Estilo</label>
            <div className="paper-style-grid" role="radiogroup" aria-label="Estilo da data no topo">
              {TAPE_STYLE_OPTIONS.map((t) => {
                const selected = preferences.tapeStyle === t.value;
                return (
                  <label
                    key={t.value}
                    className={`style-choice-card ${selected ? "selected" : ""}`}
                    title={t.label}
                  >
                    <input
                      type="radio"
                      name="tapeStyle"
                      value={t.value}
                      checked={selected}
                      onChange={() => onUpdate("tapeStyle", t.value)}
                      className="sr-only-input"
                    />
                    <span className="mini-tape-stage" aria-hidden="true">
                      <span className={`mini-tape-preview mini-tape-preview--${t.value}`} />
                    </span>
                    <span className="style-choice-label">{t.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {preferences.tapeStyle !== "none" && (
            <>
              <div className="field">
                <label>Data no topo — Cor</label>
                <div className="palette-row">
                  {TAPE_COLOR_OPTIONS.map((col) => (
                    <button
                      key={col.value}
                      type="button"
                      className={`palette-pill ${preferences.tapeColor === col.value ? "active" : ""}`}
                      onClick={() => onUpdate("tapeColor", col.value)}
                      title={col.label}
                    >
                      <span className="palette-dot" style={{ background: col.swatch }} />
                      <span>{col.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Data no topo — Posição</label>
                <div className="segmented-control segmented-control--full">
                  {TAPE_POSITION_OPTIONS.map((pos) => (
                    <button
                      key={pos.value}
                      type="button"
                      className={`seg-btn ${preferences.tapePosition === pos.value ? "active" : ""}`}
                      onClick={() => onUpdate("tapePosition", pos.value)}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>

        {/* 2. Translucidez do fundo do overlay */}
        <section className="customizer-section">
          <h3 className="customizer-section-title">
            <Sparkles size={13} /> Translucidez do Overlay
          </h3>

          <div className="field">
            <div className="slider-label-row">
              <label htmlFor="pref-opacity">Opacidade do fundo</label>
              <span className="slider-value">{opacityPercent}%</span>
            </div>
            <input
              id="pref-opacity"
              type="range"
              min={15}
              max={96}
              step={1}
              value={opacityPercent}
              onChange={(e) => onUpdate("overlayOpacity", Number(e.target.value) / 100)}
            />
          </div>

          <div className="field">
            <div className="slider-label-row">
              <label htmlFor="pref-blur">Desfoque (vidro fosco)</label>
              <span className="slider-value">{preferences.overlayBlur}px</span>
            </div>
            <input
              id="pref-blur"
              type="range"
              min={0}
              max={28}
              step={1}
              value={preferences.overlayBlur}
              onChange={(e) => onUpdate("overlayBlur", Number(e.target.value))}
            />
          </div>

          <div className="field">
            <label>Tom do fundo translúcido</label>
            <div className="segmented-control segmented-control--full">
              {(
                [
                  { value: "light", label: "Claro" },
                  { value: "warm", label: "Areia" },
                  { value: "dark", label: "Escuro" },
                  { value: "auto", label: "Auto" },
                ] as Array<{ value: OverlayTone; label: string }>
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-btn ${preferences.overlayTone === opt.value ? "active" : ""}`}
                  onClick={() => onUpdate("overlayTone", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* 3. Tipografia */}
        <section className="customizer-section">
          <h3 className="customizer-section-title">
            <Type size={13} /> Tipografia
          </h3>

          <div className="field">
            <label htmlFor="pref-font">Fonte das notas</label>
            <select
              id="pref-font"
              className="input-box"
              value={preferences.fontFamily}
              onChange={(e) => onUpdate("fontFamily", e.target.value as FontFamilyOption)}
            >
              {FONT_FAMILY_OPTIONS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <div className="slider-label-row">
              <label htmlFor="pref-font-size">Tamanho da fonte</label>
              <span className="slider-value">{preferences.fontSize}px</span>
            </div>
            <div className="font-size-stepper">
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Diminuir fonte"
                onClick={() => onUpdate("fontSize", Math.max(12, preferences.fontSize - 1))}
              >
                <Minus size={13} />
              </button>
              <input
                id="pref-font-size"
                type="range"
                min={12}
                max={22}
                step={1}
                value={preferences.fontSize}
                onChange={(e) => onUpdate("fontSize", Number(e.target.value))}
              />
              <button
                type="button"
                className="btn btn-icon"
                aria-label="Aumentar fonte"
                onClick={() => onUpdate("fontSize", Math.min(22, preferences.fontSize + 1))}
              >
                <Plus size={13} />
              </button>
            </div>
          </div>

          <div className="field">
            <label>Espaçamento entre linhas</label>
            <div className="segmented-control segmented-control--full">
              {(
                [
                  { value: "compact", label: "Compacto" },
                  { value: "comfortable", label: "Normal" },
                  { value: "relaxed", label: "Amplo" },
                ] as Array<{ value: LineHeightOption; label: string }>
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-btn ${preferences.lineHeight === opt.value ? "active" : ""}`}
                  onClick={() => onUpdate("lineHeight", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* 4. Configurações do App de Notas */}
        <section className="customizer-section">
          <h3 className="customizer-section-title">Mural & Editor</h3>

          <div className="field">
            <label>Tamanho dos cartões no mural</label>
            <div className="segmented-control segmented-control--full">
              {(
                [
                  { value: "compact", label: "Compacto" },
                  { value: "medium", label: "Médio" },
                  { value: "large", label: "Grande" },
                ] as Array<{ value: CardSizeOption; label: string }>
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-btn ${preferences.cardSize === opt.value ? "active" : ""}`}
                  onClick={() => onUpdate("cardSize", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label>Ao clicar em uma nota</label>
            <div className="segmented-control segmented-control--full">
              {(
                [
                  { value: "read", label: "Visualizar" },
                  { value: "edit", label: "Editar direto" },
                ] as Array<{ value: DefaultNoteMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-btn ${preferences.defaultNoteMode === opt.value ? "active" : ""}`}
                  onClick={() => onUpdate("defaultNoteMode", opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="toggle-list">
            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.showCardPreview}
                onChange={(e) => onUpdate("showCardPreview", e.target.checked)}
              />
              <span>Mostrar prévia do conteúdo nos cartões</span>
            </label>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.showCardTags}
                onChange={(e) => onUpdate("showCardTags", e.target.checked)}
              />
              <span>Mostrar #tags e @apps nos cartões</span>
            </label>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.showAllMonthDays}
                onChange={(e) => onUpdate("showAllMonthDays", e.target.checked)}
              />
              <span>Exibir todos os dias do mês (mesmo vazios)</span>
            </label>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.autoSave}
                onChange={(e) => onUpdate("autoSave", e.target.checked)}
              />
              <span>Salvamento automático ao digitar</span>
            </label>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.spellCheck}
                onChange={(e) => onUpdate("spellCheck", e.target.checked)}
              />
              <span>Verificação ortográfica no editor</span>
            </label>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={preferences.quickNoteTimestamp}
                onChange={(e) => onUpdate("quickNoteTimestamp", e.target.checked)}
              />
              <span>Inserir horário nas notas rápidas</span>
            </label>
          </div>

          <div className="field">
            <label htmlFor="pref-theme">Tema dos controles</label>
            <select
              id="pref-theme"
              className="input-box"
              value={preferences.theme}
              onChange={(e) => onUpdate("theme", e.target.value as ThemePreference)}
            >
              <option value="system">Seguir sistema operacional</option>
              <option value="light">Claro</option>
              <option value="dark">Escuro</option>
            </select>
          </div>
        </section>

        {/* 5. Armazenamento & Atalhos */}
        <section className="customizer-section">
          <h3 className="customizer-section-title">Pasta das Notas & Atalhos</h3>

          <div className="field">
            <label>Pasta local (.md + anexos + SQLite)</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                className="input-box"
                value={vaultPath || "Modo demonstração (navegador)"}
                readOnly
              />
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => void onChangeVaultFolder()}
                title="Alterar pasta das notas"
                aria-label="Alterar pasta das notas"
              >
                <FolderOpen size={15} />
              </button>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => void onReindex()}>
              <RefreshCw size={14} /> Reindexar
            </button>
            <button
              type="button"
              className="btn"
              onClick={onReset}
              disabled={JSON.stringify(preferences) === JSON.stringify(DEFAULT_PREFERENCES)}
            >
              <RotateCcw size={14} /> Restaurar padrões
            </button>
          </div>

          <div className="shortcuts-box">
            <div>
              <strong>Clique na Tray / ⌘⇧M</strong> — Abrir ou ocultar mural
            </div>
            <div>
              <strong>⌘⇧D</strong> — Abrir papel flutuante da nota (sem overlay)
            </div>
            <div>
              <strong>⌘⇧S</strong> — Capturar print da região
            </div>
            <div>
              <strong>Esc</strong> — Fechar nota / ocultar overlay
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
