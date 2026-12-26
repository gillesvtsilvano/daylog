import type {
  ConcretePaperStyle,
  ConcreteTapeStyle,
  NotePaperPalette,
  NoteSummary,
  NoteTapeColor,
  NoteTapePosition,
} from "../types";
import { formatCardDayParts, formatDateShortPtBr, todayIso } from "../utils/date";

interface NoteCardProps {
  note?: NoteSummary;
  date: string;
  paperStyle: ConcretePaperStyle;
  palette: NotePaperPalette;
  tapeStyle: ConcreteTapeStyle | null;
  tapeColor: NoteTapeColor;
  tapePosition: NoteTapePosition;
  showPreview: boolean;
  showTags: boolean;
  onSelect: (date: string) => void;
}

export function NoteCard({
  note,
  date,
  paperStyle,
  palette,
  tapeStyle,
  tapeColor,
  tapePosition,
  showPreview,
  showTags,
  onSelect,
}: NoteCardProps) {
  const { dayNum, weekdayShort, monthShort } = formatCardDayParts(date);
  const isToday = date === todayIso();
  const isEmpty = !note;
  const fullDate = formatDateShortPtBr(date);

  return (
    <article
      className={`paper-card ${isEmpty ? "paper-card--empty" : ""} ${isToday ? "paper-card--today" : ""} ${tapeStyle ? "paper-card--has-tape" : ""}`}
      data-paper={paperStyle}
      data-palette={palette}
    >
      {/* Camada de fundo do papel isolada: clip-path nunca corta a data no topo */}
      <div className="paper-surface-wrap" aria-hidden="true">
        <div className="paper-surface">
          {paperStyle === "spiral-top" && (
            <div className="paper-deco-spiral-top">
              {Array.from({ length: 10 }).map((_, idx) => (
                <span key={idx} className="paper-hole" />
              ))}
            </div>
          )}

          {paperStyle === "notched-left" && (
            <div className="paper-deco-notches-left">
              {Array.from({ length: 7 }).map((_, idx) => (
                <span key={idx} className="paper-notch" />
              ))}
            </div>
          )}

          {paperStyle === "perforated-torn" && (
            <div className="paper-deco-holes-left">
              {Array.from({ length: 8 }).map((_, idx) => (
                <span key={idx} className="paper-hole-sm" />
              ))}
            </div>
          )}

          {paperStyle === "checklist" && (
            <div className="paper-deco-check-col">
              {Array.from({ length: 6 }).map((_, idx) => (
                <span key={idx} className="paper-check-sq" />
              ))}
            </div>
          )}
        </div>
        {paperStyle === "curled" && <span className="paper-curl-corner" />}
      </div>

      {/* Data/Fita no topo fora do clip-path — nunca é cortada */}
      {tapeStyle && (
        <div
          className={`washi-tape washi-tape--${tapeStyle} washi-tape--pos-${tapePosition}`}
          data-tape-color={tapeColor}
          aria-hidden="true"
        >
          <span className="washi-tape-label">
            {dayNum} {monthShort}
          </span>
        </div>
      )}

      <button
        type="button"
        className="paper-card-trigger"
        onClick={() => onSelect(date)}
        aria-label={
          note
            ? `Abrir nota de ${fullDate}: ${note.title}`
            : `Criar nota para ${fullDate}`
        }
      >
        <header className="paper-card-header">
          <div className="paper-date-block">
            <span className="paper-day-num">{dayNum}</span>
            <span className="paper-day-meta">
              <span>{weekdayShort}</span>
              <span className="paper-date-full">{fullDate}</span>
            </span>
          </div>
          {isToday && <span className="paper-today-pill">Hoje</span>}
        </header>

        <h3 className="paper-card-title">
          {note ? note.title : "Dia livre — clique para anotar"}
        </h3>

        {note && showPreview && note.preview && (
          <p className="paper-card-preview">{note.preview}</p>
        )}

        {note && showTags && (note.tags.length > 0 || note.apps.length > 0) && (
          <footer className="paper-card-footer">
            {note.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="paper-mini-chip paper-mini-chip--tag">
                #{tag}
              </span>
            ))}
            {note.apps.slice(0, 2).map((app) => (
              <span key={app} className="paper-mini-chip paper-mini-chip--app">
                @{app}
              </span>
            ))}
          </footer>
        )}
      </button>
    </article>
  );
}
