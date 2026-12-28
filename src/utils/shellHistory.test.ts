import { describe, expect, it } from "vitest";
import type { ShellHistoryEntry } from "../types";
import {
  deduplicateShellEntries,
  formatShellHistoryAsBashBlock,
} from "./shellHistory";

function makeEntry(overrides: Partial<ShellHistoryEntry> = {}): ShellHistoryEntry {
  return {
    id: overrides.id ?? "zsh-1",
    shell: overrides.shell ?? "zsh",
    command: overrides.command ?? "git status",
    timestamp: overrides.timestamp !== undefined ? overrides.timestamp : 1735290000,
    timeLabel: overrides.timeLabel !== undefined ? overrides.timeLabel : "09:14:22",
    sensitive: overrides.sensitive ?? false,
  };
}

describe("deduplicateShellEntries", () => {
  it("returns original list when deduplication is disabled", () => {
    const list = [
      makeEntry({ id: "1", command: "git status", timeLabel: "09:00:00" }),
      makeEntry({ id: "2", command: "git status", timeLabel: "09:10:00" }),
    ];
    expect(deduplicateShellEntries(list, false)).toHaveLength(2);
  });

  it("keeps the latest occurrence of duplicated commands in chronological order", () => {
    const list = [
      makeEntry({ id: "1", command: "git status", timeLabel: "09:00:00" }),
      makeEntry({ id: "2", command: "npm test", timeLabel: "09:05:00" }),
      makeEntry({ id: "3", command: "git status", timeLabel: "09:10:00" }),
    ];
    const result = deduplicateShellEntries(list, true);
    expect(result.map((e) => e.id)).toEqual(["2", "3"]);
  });
});

describe("formatShellHistoryAsBashBlock", () => {
  it("returns empty string for empty selection", () => {
    expect(formatShellHistoryAsBashBlock([])).toBe("");
  });

  it("formats single-shell timestamped commands into a ```bash block with time comments", () => {
    const md = formatShellHistoryAsBashBlock([
      makeEntry({ id: "1", command: "git checkout -b feat/shell", timeLabel: "09:14:22" }),
      makeEntry({ id: "2", command: "cargo test", timeLabel: "09:18:05" }),
    ]);

    expect(md).toBe(
      [
        "```bash",
        "# 09:14:22",
        "git checkout -b feat/shell",
        "",
        "# 09:18:05",
        "cargo test",
        "```",
      ].join("\n")
    );
  });

  it("annotates shell name when commands from multiple shells or untimestamped entries are mixed", () => {
    const md = formatShellHistoryAsBashBlock([
      makeEntry({ id: "1", shell: "zsh", command: "npm run build", timeLabel: "10:00:00" }),
      makeEntry({
        id: "2",
        shell: "powershell",
        command: "Get-Process",
        timestamp: null,
        timeLabel: null,
      }),
    ]);

    expect(md).toBe(
      [
        "```bash",
        "# 10:00:00 (zsh)",
        "npm run build",
        "",
        "# sem horário (powershell)",
        "Get-Process",
        "```",
      ].join("\n")
    );
  });

  it("expands code fence backticks when a command contains triple backticks", () => {
    const md = formatShellHistoryAsBashBlock([
      makeEntry({ id: "1", command: "echo '```hello```'", timeLabel: "11:30:00" }),
    ]);

    expect(md.startsWith("````bash\n")).toBe(true);
    expect(md.endsWith("\n````")).toBe(true);
  });
});
