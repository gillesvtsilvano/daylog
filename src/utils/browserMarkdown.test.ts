import { describe, expect, it } from "vitest";
import type { BrowserVisit } from "../types";
import {
  escapeMarkdownLinkLabel,
  formatBrowserVisitsMarkdown,
  sanitizeMarkdownLinkUrl,
} from "./browserMarkdown";

function makeVisit(overrides: Partial<BrowserVisit> = {}): BrowserVisit {
  return {
    url: "https://github.com/org/daylog/pulls",
    title: "Pull Requests · daylog",
    domain: "github.com",
    visitedAt: "2026-12-27T14:32:00-03:00",
    timeHhmm: "14:32",
    visitEpochMs: 1798392720000,
    visitCount: 2,
    browserId: "chrome:Default",
    browserName: "Google Chrome",
    profileName: null,
    ...overrides,
  };
}

describe("browserMarkdown", () => {
  it("formats visits with timestamp by default and without browser mention", () => {
    const md = formatBrowserVisitsMarkdown([makeVisit()], {
      includeTime: true,
      includeBrowser: false,
    });
    expect(md).toBe(
      "- **14:32** — [Pull Requests · daylog](https://github.com/org/daylog/pulls)"
    );
  });

  it("omits timestamp and appends @app mention when toggled", () => {
    const md = formatBrowserVisitsMarkdown(
      [
        makeVisit({ browserName: "Arc" }),
        makeVisit({
          url: "https://v2.tauri.app/",
          title: "Tauri 2.0",
          domain: "v2.tauri.app",
          timeHhmm: "11:15",
          browserName: "Safari",
        }),
      ],
      {
        includeTime: false,
        includeBrowser: true,
      }
    );

    expect(md).toBe(
      [
        "- [Pull Requests · daylog](https://github.com/org/daylog/pulls) (@app[Arc])",
        "- [Tauri 2.0](https://v2.tauri.app/) (@app[Safari])",
      ].join("\n")
    );
  });

  it("escapes brackets/newlines in titles and parentheses/spaces in URLs", () => {
    expect(escapeMarkdownLinkLabel("Docs [Beta]\nGuia\tRápido")).toBe(
      "Docs \\[Beta\\] Guia Rápido"
    );
    expect(
      sanitizeMarkdownLinkUrl("https://en.wikipedia.org/wiki/Rust_(programming language)")
    ).toBe("https://en.wikipedia.org/wiki/Rust_%28programming%20language%29");

    const md = formatBrowserVisitsMarkdown(
      [
        makeVisit({
          title: "[WIP] Nota (v2)",
          url: "https://example.com/path_(1)",
        }),
      ],
      { includeTime: true, includeBrowser: false }
    );
    expect(md).toBe(
      "- **14:32** — [\\[WIP\\] Nota (v2)](https://example.com/path_%281%29)"
    );
  });
});
