import type { BrowserInsertOptions, BrowserVisit } from "../types";

export function escapeMarkdownLinkLabel(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]");
}

export function sanitizeMarkdownLinkUrl(raw: string): string {
  return raw
    .trim()
    .replace(/\s/g, "%20")
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
}

export function formatBrowserVisitLine(
  visit: BrowserVisit,
  options: BrowserInsertOptions
): string {
  const safeLabel = escapeMarkdownLinkLabel(visit.title || visit.domain || visit.url);
  const safeUrl = sanitizeMarkdownLinkUrl(visit.url);
  const link = `[${safeLabel}](${safeUrl})`;

  const timePrefix =
    options.includeTime && visit.timeHhmm && visit.timeHhmm !== "--:--"
      ? `**${visit.timeHhmm}** — `
      : "";

  const browserSuffix = options.includeBrowser
    ? ` (@app[${visit.browserName}])`
    : "";

  return `- ${timePrefix}${link}${browserSuffix}`;
}

export function formatBrowserVisitsMarkdown(
  visits: BrowserVisit[],
  options: BrowserInsertOptions
): string {
  return visits.map((visit) => formatBrowserVisitLine(visit, options)).join("\n");
}
