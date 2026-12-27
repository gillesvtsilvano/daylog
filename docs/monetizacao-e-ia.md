# Daylog — Estratégias de Monetização e Plano de Integração de IA

> Documento de referência futura com estratégias comerciais e desenho técnico para monetização e integração de IA multimodal no **Daylog**.

---

## Parte 1: Estratégias de Monetização

O **Daylog** combina dois diferenciais fortes em uma arquitetura **100% local-first** (Tauri + Rust + Markdown + SQLite, com custo de servidor zero):
- **Produtividade séria / Worklog:** atalhos globais de captura e print, referências `@app` e `@arquivo`, código com syntax highlight e relatórios offline em PDF/Markdown/HTML.
- **Apelo visual / Papelaria digital:** overlay translúcido na barra de menus, nota flutuante e sistema rico de customização (papéis, paletas, *washi tapes* e fontes).

### 1. Licença Vitalícia (Pagamento Único + Trial) — *Melhor encaixe inicial*
O público de apps desktop local-first (especialmente macOS e devs) prefere pagar uma vez por ferramentas offline em vez de manter assinaturas recorrentes (referências: *Typora*, *SideNotes*, *Tot*, *CleanShot X*).
- **Formato:** Trial gratuito de 14 dias → licença vitalícia (**US$ 15–29** no mercado global / **R$ 49–99** no Brasil).
- **Variação *Perpetual Fallback* (modelo CleanShot / TablePlus):** paga uma vez, mantém a versão adquirida para sempre e recebe **1 ano de atualizações**; após 1 ano, renova apenas se quiser versões futuras.
- **Gateway / Merchant of Record:** **Lemon Squeezy**, **Paddle** ou **Polar.sh** — gerenciam impostos internacionais (VAT/Sales Tax), pagamentos globais e fornecem API pronta de **License Keys** para validação no backend Rust.

### 2. Freemium (Core Grátis + Daylog Pro)
Reduz fricção para adoção e compartilhamento orgânico, convertendo usuários recorrentes.
- **Versão Grátis:** notas diárias em Markdown, busca local, atalhos globais, exportação básica em Markdown e 2–3 estilos de papel.
- **Versão Pro (pagamento único ou assinatura acessível):**
  - **Relatórios profissionais:** relatórios em PDF/HTML com marca própria (logo, capa, cabeçalho), remoção de marca d'água/rodapé e templates (*Relatório Semanal*, *Brag Document*, *Evidências de QA*).
  - **Produtividade avançada:** múltiplos *vaults* (Trabalho / Pessoal / por Cliente), anotação rápida em prints (setas, destaque, borramento de dados sensíveis) e templates diários automáticos.
  - **Papelaria completa:** acesso total a estilos de papel, paletas, fitas *washi tape* e fontes.

### 3. Assinatura com Valor Contínuo (IA e/ou Sync)
Receita recorrente (MRR) justificada por custo de nuvem/API e valor contínuo:
- **Daylog AI (add-on mensal, ex.: US$ 5–9/mês):** créditos inclusos para resumir notas, analisar prints/arquivos e gerar relatórios prontos (status semanal, *standup*, e-mail para cliente, *brag doc*).
  - *Complemento:* oferecer modo **BYOK (Bring Your Own Key)** e **Ollama local** na licença Pro para usuários que priorizam privacidade absoluta.
- **Daylog Sync (ex.: US$ 4–6/mês):** sincronização criptografada ponta-a-ponta dos arquivos `.md` e `assets/` entre macOS, Windows, Linux e eventual app mobile (modelo *Obsidian Sync*).

### 4. Pacotes de Papelaria Digital (Cosméticos)
Aproveita o sistema já existente em `src/types.ts` (`paperStyle`, `paperPalette`, `tapeStyle`, `tapeColor`, `fontFamily`) para atingir públicos de *desk setup*, *cozy productivity* e *digital stationery* (TikTok, Reels, YouTube).
- **Formato:** pacotes temáticos avulsos (**US$ 3–7** cada) ou incluídos no plano Pro (ex.: *Vintage Journal*, *Kawaii Stationery*, *Minimalist Architect*, *Dark Dev*).

### 5. Posicionamento B2B / Profissional (Ticket Maior)
Posicionar o Daylog como ferramenta de **registro de atividades e evidências 100% offline**:
- **Freelancers e Consultores:** prestação de contas visual em PDF para clientes com prints e datas.
- **QA / Testers / Suporte Técnico:** registro rápido de evidências de testes e bugs com prints e código embarcado.
- **Empresas com compliance/privacidade rígido (finanças, saúde, jurídico, governo):** muitas organizações restringem ferramentas em nuvem; um app 100% local permite cobrar **Licença Comercial por assento** (ex.: US$ 39–59/ano por usuário, como o Obsidian).

### 6. Canais de Distribuição
- **Venda direta (site próprio + Product Hunt / Reddit / X / TikTok):** maior margem líquida (~90%+) e controle total.
- **Setapp (macOS):** receita recorrente proporcional ao uso ativo + aquisição orgânica de usuários macOS.
- **Microsoft Store / Mac App Store:** atenção ao detalhe técnico atual em `src-tauri/tauri.conf.json`: o app usa `"macOSPrivateApi": true` (além de acesso amplo a pastas e captura global de tela), o que normalmente impede aprovação na **Mac App Store**. A distribuição direta fora da MAS (assinada com Apple Developer ID) é o caminho mais compatível com a arquitetura atual.

### Pré-requisitos Práticos Antes de Vender
1. **Assinatura de código (Code Signing e Notarization):** eliminar a necessidade de `xattr -cr` e `codesign` manual no macOS (Apple Developer Program — US$ 99/ano) e assinar o binário Windows para evitar bloqueios de Gatekeeper/SmartScreen.
2. **Internacionalização (EN + PT-BR):** adicionar inglês na interface para acessar o mercado global (USD/EUR).
3. **Posicionamento claro:** testar qual narrativa converte melhor na landing page (*Worklog & Relatórios Offline para Devs/Freelancers* vs. *Mural de Papelaria Digital na Barra de Menus*).

### Caminho Recomendado para Começar
1. Lançar **Freemium + Licença Vitalícia Pro (US$ 19)** usando Lemon Squeezy ou Polar.sh.
2. Manter o registro diário grátis e colocar no Pro: relatórios PDF customizados/sem marca d'água, papelaria completa e múltiplos vaults.
3. Divulgar com vídeos curtos mostrando o fluxo completo: *atalho de print → nota flutuante estilizada → relatório PDF gerado em 1 clique*.

---

## Parte 2: Arquitetura de Integração de IA Multimodal

A arquitetura atual do Daylog facilita muito a integração de IA multimodal:
- `src-tauri/src/vault.rs` já classifica e resolve anexos (`Image`, `Code`, `Link`) e lê arquivos de texto/código (`read_attachment_text`).
- `src-tauri/src/reports.rs` já possui `expand_embeds_for_export`, que resolve `![alt](assets/...)` para base64 e blocos de código.
- `src-tauri/src/db.rs` já indexa e filtra notas por período, `#tags`, `@apps` e busca.
- `src/components/MarkdownEditor.tsx` já usa **CodeMirror 6** com autocomplete (`@` e `#`).

### 1. Backend Rust e 3 Modos de Provedor (`src-tauri/src/ai.rs`)
Manter todas as chamadas HTTP no backend Rust (evitando exposição de chaves no frontend e relaxamento do CSP em `tauri.conf.json`), com uma abstração única (`trait AiProvider`) suportando:
1. **Daylog AI (Cloud Proxy):** app chama um backend leve (Cloudflare Worker / Supabase Edge Function) que valida licença/créditos e encaminha para Gemini / OpenAI / Anthropic.
2. **BYOK (*Bring Your Own Key*):** o usuário informa sua própria chave de API, armazenada no cofre nativo do SO via crate `keyring` (macOS Keychain / Windows Credential Manager).
3. **100% Local / Offline (Ollama / LM Studio):** endpoint `http://localhost:11434` com modelos multimodais locais (`gemma3`, `qwen2.5-vl`, `llama3.2-vision`).

> **Modelos recomendados:** modelos nativamente multimodais com janela de contexto grande (Gemini 2.5 Flash/Pro, Claude Sonnet, GPT-4o/4.1). Modelos como Gemini também aceitam PDFs nativamente.

### 2. Context Builder Multimodal (`src-tauri/src/ai_context.rs`)
Evolução direta de `expand_embeds_for_export` para montar payloads com partes de texto e partes de imagem:

```text
Fontes selecionadas:
- Nota atual (ou trecho selecionado)
- Notas por período / #tag / @app (consultadas no IndexDb)
- Prints específicos ou anexos de imagem (![alt](assets/...))
- Arquivos de código/texto anexados ou referenciados pelo usuário
          │
          ▼
   Context Builder (Rust)
   ├── Notas (.md)              → texto com cabeçalho de data e metadados (#tags, @apps)
   ├── Código / Texto anexado   → read_attachment_text() com limite seguro (ex.: 50 KB)
   ├── Prints (EmbedKind::Image)→ resolve_asset_path() + redimensionamento (máx. 1280px,
   │                              JPEG/WebP via crate `image`) + codificação base64
   └── PDFs (opcional)          → extração de texto (`pdf-extract`) ou envio nativo
          │
          ▼
   Payload Multimodal → AiProvider (streaming)
```

#### Otimizações Essenciais de Custo e Performance
- **Redimensionamento de imagens no Rust:** reduzir prints Retina (3–6 MB) para largura máxima de `1280px`–`1568px` em JPEG/WebP antes de enviar economiza latência e tokens de visão sem perda relevante de legibilidade.
- **Cache de visão no SQLite (`.daylog/index.sqlite`):** salvar `asset_sha256 -> descrição/OCR` localmente. Em relatórios mensais com dezenas de prints, reutiliza as descrições cacheadas em vez de reenviar todas as imagens repetidamente.
- **Map-Reduce para períodos longos:** quando o volume de notas ultrapassar o limite de contexto (ex.: ~60k caracteres), resumir blocos menores (semanas) antes de gerar a síntese final.

### 3. Experiência de Uso (UX)

#### A) Dentro das Notas (`src/components/MarkdownEditor.tsx`)
- **Barra de IA inline (`⌘K` ou comando `/ia` no autocomplete):**
  - Abre um popover próximo ao cursor exibindo **chips de contexto removíveis** (nota atual, prints próximos, arquivos anexados) e permitindo incluir mais contexto via `@nota:YYYY-MM-DD`, `@arquivo`, `@print` ou `#tag`.
  - Ações rápidas: *Organizar em tópicos*, *Melhorar redação*, *Extrair tarefas*, *Explicar código/print*.
  - **Streaming + Preview com confirmação:** exibe a resposta antes de modificar o `.md`, com botões **Inserir**, **Substituir seleção** ou **Descartar**.
- **Ação direta nos cards de imagem (`ImageEmbedWidget`):**
  - Adicionar botão **"✨ Analisar / Descrever"** ao lado de `"Abrir imagem"` para gerar legenda, resumo de erro ou OCR daquele print e inserir logo abaixo.
- **Ações sobre seleção de texto:** reescrever, resumir, traduzir ou converter um trecho selecionado em atualização de status/e-mail.

#### B) Dentro dos Relatórios (`src/components/ReportModal.tsx`)
Adicionar o modo **"Sintetizar com IA"** reaproveitando os filtros já existentes (`startDate`, `endDate`, `tags`, `apps`) + templates prontos:
- **Resumo Executivo / Cliente**
- **Daily / Weekly Standup** (*Feito / Em andamento / Bloqueios / Próximos passos*)
- **Brag Document** (entregas e impacto para avaliação de desempenho)
- **Relatório de QA / Evidências** (combinando notas e análise de prints)
- **Prompt personalizado**

> **Como preservar os prints originais no PDF gerado pela IA:**
> 1. Informar no *system prompt* os caminhos relativos exatos de cada print enviado (`assets/YYYY-MM-DD/arquivo.png`).
> 2. Instruir o modelo a referenciar as evidências visuais nos pontos relevantes usando Markdown padrão: `![legenda descritiva](assets/...)`.
> 3. Passar o Markdown gerado pela IA na função `expand_embeds_for_export` de `src-tauri/src/reports.rs` — garantindo que o PDF/HTML exportado venha redigido pela IA e com os prints reais embutidos no lugar certo.

### 4. Streaming, Cancelamento e Dependências Tauri
- **Dependências sugeridas em `src-tauri/Cargo.toml`:**
  - `reqwest = { version = "0.12", features = ["json", "stream", "rustls-tls"] }`
  - `futures-util = "0.3"`
  - `image = { version = "0.25", default-features = false, features = ["png", "jpeg", "webp"] }`
  - `keyring = "3"` (armazenamento seguro de API keys no modo BYOK)
- **Comandos Tauri em `src-tauri/src/lib.rs`:**
  - `ai_generate(request_id, prompt, context_refs, mode)` → executa stream assíncrono e emite:
    - `daylog:ai-chunk` (`{ requestId, delta }`)
    - `daylog:ai-done` (`{ requestId, fullText, usage }`)
    - `daylog:ai-error` (`{ requestId, message }`)
  - `ai_cancel(request_id)` → sinaliza cancelamento via `AtomicBool` no `AppState` para interromper a geração imediatamente.

### 5. Roadmap de Implementação em Fases
1. **Fase 1 (MVP):** implementar `ai.rs` + `ai_context.rs` (BYOK Gemini/OpenAI + Ollama) e botão **"Gerar resumo com IA"** no `ReportModal`, mantendo os prints embarcados na exportação PDF.
2. **Fase 2 (Editor interativo):** adicionar `⌘K` / `/ia` no `MarkdownEditor` com seleção de contexto (`@print`, `@arquivo`, `@nota`, `#tag`), streaming com confirmação e botão **"✨ Analisar print"** no `ImageEmbedWidget`.
3. **Fase 3 (Escala & Monetização):** adicionar modo **Cloud Proxy** (Worker com validação de licença e cota mensal), cache de descrição de prints no SQLite e, opcionalmente, busca semântica (RAG local com embeddings) sobre todo o histórico do vault.
