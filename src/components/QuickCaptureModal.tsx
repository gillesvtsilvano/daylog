import { useEffect, useId, useRef, useState } from "react";
import { Clock, X } from "lucide-react";
import { currentTimeHHMM } from "../utils/date";

interface QuickCaptureModalProps {
  open: boolean;
  defaultIncludeTimestamp?: boolean;
  onClose: () => void;
  onSubmit: (text: string, includeTimestamp: boolean) => Promise<void>;
}

export function QuickCaptureModal({
  open,
  defaultIncludeTimestamp = true,
  onClose,
  onSubmit,
}: QuickCaptureModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const [text, setText] = useState("");
  const [includeTimestamp, setIncludeTimestamp] = useState(defaultIncludeTimestamp);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setIncludeTimestamp(defaultIncludeTimestamp);
    }
  }, [open, defaultIncludeTimestamp]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(text.trim(), includeTimestamp);
      setText("");
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="dialog-sm"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={onClose}
    >
      <div className="dialog-header">
        <h1 id={titleId} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Clock size={18} /> Nota Rápida ({currentTimeHHMM()})
        </h1>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Fechar">
          <X size={16} />
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="dialog-body">
          <div className="field">
            <label htmlFor="quick-note-text">O que você realizou agora?</label>
            <textarea
              id="quick-note-text"
              className="input-box"
              rows={4}
              autoFocus
              placeholder="Ex.: Finalizei revisão do relatório mensal #homeoffice usando @app[Visual Studio Code]"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  void handleSubmit(e);
                }
              }}
            />
          </div>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={includeTimestamp}
              onChange={(e) => setIncludeTimestamp(e.target.checked)}
            />
            Incluir horário atual ({currentTimeHHMM()}) automaticamente
          </label>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim() || submitting}>
            Adicionar à nota de hoje
          </button>
        </div>
      </form>
    </dialog>
  );
}
