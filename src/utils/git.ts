import type { GitCommitItem, RecentGitRepo } from "../types";
import { formatDateShortPtBr } from "./date";

export const RECENT_GIT_REPOS_STORAGE_KEY = "daylog-recent-git-repos-v1";
const MAX_RECENT_GIT_REPOS = 8;

function sanitizeProjectName(projectName: string): string {
  const cleaned = projectName.replace(/`/g, "'").replace(/\s+/g, " ").trim();
  return cleaned || "repositorio";
}

function sanitizeCommitSubject(subject: string): string {
  const cleaned = subject.replace(/\s+/g, " ").trim();
  return cleaned || "(sem mensagem)";
}

/**
 * Formata um commit Git no padrão Markdown do Daylog:
 * `- **DD/MM/YYYY HH:MM** · \`projeto\` — mensagem do commit`
 */
export function formatGitCommitLine(commit: GitCommitItem, projectName: string): string {
  const dateShort = formatDateShortPtBr(commit.dateIso);
  const project = sanitizeProjectName(projectName);
  const message = sanitizeCommitSubject(commit.subject);
  return `- **${dateShort} ${commit.timeHm}** · \`${project}\` — ${message}`;
}

export function formatGitCommitsMarkdown(
  commits: GitCommitItem[],
  projectName: string
): string {
  return commits.map((commit) => formatGitCommitLine(commit, projectName)).join("\n");
}

export function isCommitAlreadyInNote(
  noteContent: string,
  commit: GitCommitItem,
  projectName: string
): boolean {
  if (!noteContent) return false;
  const line = formatGitCommitLine(commit, projectName);
  return noteContent.includes(line);
}

export function loadRecentGitRepos(): RecentGitRepo[] {
  try {
    const raw = localStorage.getItem(RECENT_GIT_REPOS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentGitRepo =>
        typeof item === "object" &&
        item !== null &&
        typeof item.repoRoot === "string" &&
        item.repoRoot.trim().length > 0 &&
        typeof item.projectName === "string"
    );
  } catch {
    return [];
  }
}

function saveRecentGitRepos(repos: RecentGitRepo[]): void {
  try {
    localStorage.setItem(RECENT_GIT_REPOS_STORAGE_KEY, JSON.stringify(repos));
  } catch {
    // ignore storage errors
  }
}

export function rememberGitRepo(repoRoot: string, projectName: string): RecentGitRepo[] {
  const normalizedRoot = repoRoot.trim();
  if (!normalizedRoot) return loadRecentGitRepos();
  const nextEntry: RecentGitRepo = {
    repoRoot: normalizedRoot,
    projectName: sanitizeProjectName(projectName),
    lastUsedAt: new Date().toISOString(),
  };
  const existing = loadRecentGitRepos().filter((r) => r.repoRoot !== normalizedRoot);
  const updated = [nextEntry, ...existing].slice(0, MAX_RECENT_GIT_REPOS);
  saveRecentGitRepos(updated);
  return updated;
}

export function removeRecentGitRepo(repoRoot: string): RecentGitRepo[] {
  const updated = loadRecentGitRepos().filter((r) => r.repoRoot !== repoRoot);
  saveRecentGitRepos(updated);
  return updated;
}

export function filterRecentGitRepos(
  repos: RecentGitRepo[],
  rawQuery: string
): RecentGitRepo[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return repos;
  return repos.filter(
    (repo) =>
      repo.projectName.toLowerCase().includes(q) ||
      repo.repoRoot.toLowerCase().includes(q)
  );
}
