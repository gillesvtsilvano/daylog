import type { ShellHistoryEntry, ShellOption } from "../types";

export const FALLBACK_SHELL_OPTIONS: ShellOption[] = [
  { name: "zsh", label: "Zsh", isDefault: true, detected: false },
  { name: "fish", label: "Fish", isDefault: false, detected: false },
  { name: "bash", label: "Bash", isDefault: false, detected: false },
  { name: "powershell", label: "PowerShell", isDefault: false, detected: false },
  { name: "cmd", label: "CMD", isDefault: false, detected: false },
];

/**
 * Remove comandos duplicados mantendo a ocorrência mais recente (preservando a ordem cronológica).
 */
export function deduplicateShellEntries(
  entries: ShellHistoryEntry[],
  enabled: boolean
): ShellHistoryEntry[] {
  if (!enabled) return entries;
  const seen = new Set<string>();
  const keptReversed: ShellHistoryEntry[] = [];

  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const key = `${entry.shell}::${entry.command.trim()}`;
    if (!seen.has(key)) {
      seen.add(key);
      keptReversed.push(entry);
    }
  }

  return keptReversed.reverse();
}

/**
 * Formata comandos selecionados sempre como um bloco de código ```bash com comentários de horário.
 */
export function formatShellHistoryAsBashBlock(entries: ShellHistoryEntry[]): string {
  if (entries.length === 0) return "";

  const distinctShells = new Set(entries.map((e) => e.shell));
  const includeShellInComment = distinctShells.size > 1;

  const blocks = entries.map((entry) => {
    const cmd = entry.command.trimEnd();
    let comment: string;
    if (entry.timeLabel) {
      comment = includeShellInComment
        ? `# ${entry.timeLabel} (${entry.shell})`
        : `# ${entry.timeLabel}`;
    } else {
      comment = `# sem horário (${entry.shell})`;
    }
    return `${comment}\n${cmd}`;
  });

  const body = blocks.join("\n\n");

  // Evita quebrar o bloco cercado caso algum comando contenha crases triplas
  let fence = "```";
  while (body.includes(fence)) {
    fence += "`";
  }

  return `${fence}bash\n${body}\n${fence}`;
}
