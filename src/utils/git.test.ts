import { beforeEach, describe, expect, it } from "vitest";
import type { GitCommitItem, RecentGitRepo } from "../types";
import {
  RECENT_GIT_REPOS_STORAGE_KEY,
  filterRecentGitRepos,
  formatGitCommitLine,
  formatGitCommitsMarkdown,
  isCommitAlreadyInNote,
  loadRecentGitRepos,
  rememberGitRepo,
  removeRecentGitRepo,
} from "./git";

const sampleCommits: GitCommitItem[] = [
  {
    hash: "1111111111111111111111111111111111111111",
    shortHash: "1111111",
    dateIso: "2026-12-27",
    timeHm: "09:15",
    timestamp: "2026-12-27T09:15:00-03:00",
    authorName: "Alice",
    authorEmail: "alice@example.com",
    subject: "feat: adicionar comando @git",
    isMerge: false,
  },
  {
    hash: "2222222222222222222222222222222222222222",
    shortHash: "2222222",
    dateIso: "2026-12-27",
    timeHm: "14:40",
    timestamp: "2026-12-27T14:40:00-03:00",
    authorName: "Bob",
    authorEmail: "bob@example.com",
    subject: "fix: ajustar   quebra\nde linha na mensagem",
    isMerge: false,
  },
];

describe("git utils", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
      configurable: true,
    });
  });

  it("formats single and multiple commits as Daylog markdown bullets", () => {
    expect(formatGitCommitLine(sampleCommits[0], "daylog")).toBe(
      "- **27/12/2026 09:15** · `daylog` — feat: adicionar comando @git"
    );

    expect(formatGitCommitsMarkdown(sampleCommits, "my`repo")).toBe(
      [
        "- **27/12/2026 09:15** · `my'repo` — feat: adicionar comando @git",
        "- **27/12/2026 14:40** · `my'repo` — fix: ajustar quebra de linha na mensagem",
      ].join("\n")
    );
  });

  it("detects commits already inserted in the note content", () => {
    const note = [
      "# Atividades",
      "",
      "- **27/12/2026 09:15** · `daylog` — feat: adicionar comando @git",
    ].join("\n");

    expect(isCommitAlreadyInNote(note, sampleCommits[0], "daylog")).toBe(true);
    expect(isCommitAlreadyInNote(note, sampleCommits[1], "daylog")).toBe(false);
  });

  it("remembers, deduplicates, caps, filters and removes recent git repositories", () => {
    for (let i = 1; i <= 10; i++) {
      rememberGitRepo(`/repos/proj-${i}`, `proj-${i}`);
    }
    const list = loadRecentGitRepos();
    expect(list.length).toBe(8);
    expect(list[0].projectName).toBe("proj-10");

    // Re-adding an older repo moves it to the top without duplicating
    const reordered = rememberGitRepo("/repos/proj-5", "proj-5");
    expect(reordered.length).toBe(8);
    expect(reordered[0].projectName).toBe("proj-5");

    const filtered = filterRecentGitRepos(reordered, "proj-9");
    expect(filtered.map((r: RecentGitRepo) => r.projectName)).toEqual(["proj-9"]);

    const afterRemove = removeRecentGitRepo("/repos/proj-5");
    expect(afterRemove.some((r) => r.repoRoot === "/repos/proj-5")).toBe(false);
    expect(localStorage.getItem(RECENT_GIT_REPOS_STORAGE_KEY)).toBeTruthy();
  });
});
