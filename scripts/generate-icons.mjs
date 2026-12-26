#!/usr/bin/env node
/**
 * Gera todos os ícones de aplicativo (macOS .icns, Windows .ico, Linux .png e tray)
 * a partir de assets/icon-source.png usando `tauri icon`.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const sourceIcon = resolve(root, "assets/icon-source.png");

if (!existsSync(sourceIcon)) {
  console.error(`Ícone-fonte não encontrado em: ${sourceIcon}`);
  process.exit(1);
}

console.log(`Gerando ícones do Daylog a partir de ${sourceIcon}...`);
execFileSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["tauri", "icon", sourceIcon],
  {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  }
);
console.log("Ícones gerados com sucesso em src-tauri/icons/.");
