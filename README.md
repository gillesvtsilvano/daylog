# Daylog

Aplicativo desktop multiplataforma (**Tauri + Rust + React/TypeScript**) para documentar diariamente suas atividades no computador em **Markdown** com **Live Preview**, referências com `@`, tags com `#` e geração de relatórios 100% offline em **PDF** e **Markdown**.

## Principais Recursos

- **Uma nota por dia em Markdown livre (`YYYY-MM-DD.md`)**: seus dados ficam em uma pasta local legível (`~/Documents/Daylog` por padrão), com arquivos `.md` reais, pasta `notes/assets/<data>/` para anexos/prints e índice **SQLite** em `.daylog/index.sqlite` para busca instantânea.
- **Editor Live Preview (estilo Obsidian/Typora)**: painel único com renderização inline de imagens/prints, chips de `@app`, chips de `@arquivo`, `#tags` e blocos visuais de código com *syntax highlight* (tanto para blocos `` ```lang `` quanto para arquivos de código referenciados).
- **Autocomplete inteligente (`@` e `#`)**:
  - `@arquivo`: abre o seletor de arquivos, **copia o arquivo para a pasta de anexos da nota** e exibe inline quando embarcável (imagens ou código) ou como chip clicável.
  - `@app`: lista aplicativos instalados no sistema operacional.
  - `@snippet:<linguagem>`: insere bloco de código com destaque de sintaxe.
  - `#tag`: sugere tags já usadas no seu histórico.
- **Captura rápida no dia a dia**:
  - Ícone na **barra de menus (tray)**;
  - Atalho global `⌘⇧D` (`Ctrl+Shift+D`) para **nota rápida com horário**;
  - Atalho global `⌘⇧S` (`Ctrl+Shift+S`) para **capturar print de região** e inserir direto na nota de hoje;
  - `⌘V` (`Ctrl+V`) no editor para colar prints da área de transferência.
- **Relatórios offline e determinísticos**:
  - Filtro por período (Hoje, Últimos 7 dias, Este mês ou intervalo personalizado), `#tags` e `@apps`;
  - Agrupamento por data ou por `#tag`, trazendo a nota completa de cada dia correspondente;
  - Exportação em **PDF** (via impressão nativa com prints embutidos), **Markdown** (com cópia dos anexos) e **HTML**.

## Instalação no macOS

Como os instaladores ainda não são assinados com um certificado **Apple Developer ID**, o Gatekeeper do macOS pode exibir o aviso *"Daylog.app está danificado e não pode ser aberto"* ao baixar o app da internet.

Após mover o `Daylog.app` para a pasta **Aplicativos** (`/Applications`), execute no Terminal para remover o atributo de quarentena:

```bash
xattr -cr /Applications/Daylog.app
```

Se ainda houver erro de assinatura de bundle ao abrir, aplique a assinatura ad-hoc no bundle inteiro:

```bash
codesign --force --deep --sign - /Applications/Daylog.app
```

## Desenvolvimento Local

```bash
# Instalar dependências do frontend
npm install

# (Opcional) Regerar ícones a partir de assets/icon-source.png
npm run icons

# Rodar em modo desenvolvimento (janela desktop Tauri)
npm run tauri dev

# Rodar testes (Frontend + Rust)
npm test
cargo test --manifest-path src-tauri/Cargo.toml

# Gerar build de produção local
npm run tauri build
```

## Build no GitHub Actions

O workflow [`.github/workflows/build.yml`](.github/workflows/build.yml) executa automaticamente:
1. Testes de frontend (`vitest` + `tsc` + `vite build`) e testes unitários Rust (`cargo test`);
2. Geração dos ícones (`npm run icons`);
3. Compilação multiplataforma (**macOS Apple Silicon & Intel**, **Windows** e **Linux**) com upload dos instaladores como artefatos — e criação automática de *Release Draft* ao publicar uma tag `v*` (ex.: `git tag v0.1.0 && git push --tags`).
