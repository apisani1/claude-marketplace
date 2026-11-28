# Tooling Reference

CLI tools that extend the LLM's capabilities when working with a second-brain vault.

## Tools

None of these are universally required — each has a specific trigger condition described in its entry. The agent surfaces them when relevant during onboarding or workflow.

## Tool Registry Policy

Install commands are centralized in `scripts/check-tools.sh`. This reference explains what each tool is for, when to recommend it, and any setup caveats, but it should not duplicate package-manager install commands.

Use the registry whenever a workflow needs current install guidance:

- `bash scripts/check-tools.sh` — detect installed/missing tools and return `tools[]` JSON
- `bash scripts/check-tools.sh --missing-json` — return every known optional tool as missing, with canonical install commands
- `bash scripts/check-tools.sh --tool <name> --install-command` — print the canonical install command for one tool

Generated vaults get a vault-local copy at `scripts/check-tools.sh`; the skill bundle copy is the canonical source that onboarding copies forward.

### Obsidian Web Clipper

Browser extension that saves web articles as clean markdown files directly into your vault's `raw/` directory.

- **When to recommend:** During vault onboarding, ask the user whether they expect to save web content (articles, blog posts, etc.) as source material. If yes, walk them through the setup steps below. Some vaults (e.g. health logs, personal journals) may never use it — skip in that case.
- **Setup steps (after user confirms):**
  1. Install the Chrome extension: https://chromewebstore.google.com/detail/obsidian-web-clipper/cnjifjpddelmedmihgijeibhnjfabmlf
  2. Open Obsidian, choose "Open folder as vault", and select the vault folder
  3. In the Web Clipper settings, configure the default save location to point to the vault's `raw/` directory
- **Why useful:** Lets the user feed source material into the vault without manual copy-paste

### summarize

CLI tool with one capability your agent doesn't have natively: **OCR for scanned (image-only) PDFs**. For text PDFs, web pages, and most documents, the agent can summarize directly — only reach for summarize when an OCR pass is needed.

- **When to recommend:** During onboarding, ask if the user expects to ingest scanned PDFs that need OCR. If yes, walk them through the install below. Otherwise skip — text-based content doesn't need summarize.
- **Setup steps (after user confirms):**
  1. Retrieve and run the canonical install commands for `summarize` and `uv` from `scripts/check-tools.sh`.
  2. Scaffold the vault-local wrapper + `.env` (see SKILL.md Step 4 for the exact commands). The wrapper at `<vault>/scripts/summarize.sh` sources `<vault>/.env` and forwards to the real `summarize` binary, keeping `OPENAI_API_KEY` out of the user's shell environment.
- **Verify:** `summarize --version` (CLI binary), then `bash scripts/summarize.sh --version` from a vault root (wrapper).
- **Usage:** `bash scripts/summarize.sh /path/to/scanned.pdf` from the vault root. **Never call `summarize` directly** for OCR work — the wrapper is the only path that loads the vault-local API key. All flags pass through. `summarize --help` and `summarize --version` are read-only and safe to run directly.

**Optional Chrome Side Panel** — unrelated to the PDF/OCR use case above; only useful for one-click in-browser summarization of web pages. Most users on agent-driven workflows don't need this. If the user explicitly asks for it:
  1. Install the extension: https://chromewebstore.google.com/detail/summarize/cejgnmmhbbpdmjnfppjdfkocebngehfg
  2. Open the Side Panel in Chrome — displays a pairing token
  3. Run the daemon pairing command shown by the side panel — it installs a local autostart daemon (launchd on macOS) on `127.0.0.1`

### qmd

QMD (Query Markup Documents) is a local search engine for markdown files with hybrid BM25/vector search and LLM re-ranking, all on-device.

- **When to recommend:** When the wiki grows beyond what `wiki/index.md` can efficiently navigate (~100+ pages), suggest qmd to the user. Do not install or activate without explicit user confirmation — first install pulls ~1.5 GB of models.
- **Setup steps (after user confirms):**
  1. Retrieve and run the canonical `qmd` install command from `scripts/check-tools.sh`.
  2. Verify: `qmd --version`
  3. Activate for this vault: run `/second-brain-rag` from the vault root — registers the wiki as a searchable collection and generates embeddings
  4. Once activated, `/second-brain-ingest`, `/second-brain-lint`, and `/second-brain-query` automatically use qmd
- **Usage reference:** `qmd --help` for full feature list

### pandoc

Universal document converter. Single static Haskell binary — converts EPUB, DOCX, ODT, RTF, HTML, LaTeX, and many other formats into clean markdown without preserving complex layout.

- **When to recommend:** During onboarding, ask if the user expects to ingest books (EPUB), Word docs, web pages saved as HTML, or other non-PDF sources. Recommend by default — install is tiny and the format coverage is wide.
- **Setup steps (after user confirms):**
  1. Retrieve and run the canonical `pandoc` install command from `scripts/check-tools.sh`.
  2. Verify: `pandoc --version`
- **Usage within second-brain workflows:**
  - The ingest skill routes `.epub`, `.docx`, `.odt`, `.rtf`, `.html` sources through pandoc for plain prose extraction.
  - Invocation pattern: `pandoc -t markdown "<source>" -o "<temp>.md"` then read the temp file.
  - **Use pandoc when layout doesn't matter** — clean prose extraction at maximum speed. For layout-heavy sources (textbooks with tables, slide decks, spreadsheets), prefer marker.
- **Limitations:** Pandoc does not preserve complex layouts well — tables sometimes flatten, embedded images become references, equations fall back to raw LaTeX text. For high-fidelity extraction, route through marker instead.

### marker (marker-pdf[full])

High-fidelity document → markdown converter. Uses local vision models (Surya OCR + layout detection) to preserve tables, equations, multi-column reading order, and figures across PDF, EPUB, DOCX, PPTX, XLSX, HTML.

- **When to recommend:** During onboarding, ask if the user expects to ingest layout-heavy sources — academic papers, technical books, slide decks, spreadsheets. The install is heavier (~2 GB models on first run), so skip if the user only deals with plain prose.
- **Setup steps (after user confirms):**
  1. Retrieve and run the canonical `marker` install command from `scripts/check-tools.sh`; the registry includes marker's native dependencies, isolated uv-managed installation, and shell-path update.
  2. Verify: `marker_single --help`
- **First run downloads:** ~2 GB of GGUF/ONNX vision models, cached in `~/.cache/huggingface/`. Warn the user before triggering the first conversion. Subsequent runs are fast (CPU/MPS-accelerated).
- **Usage within second-brain workflows:**
  - The ingest skill routes layout-heavy PDFs and any PPTX/XLSX through marker. EPUB and DOCX prefer pandoc by default; the user can opt into marker for those if pandoc's output loses too much structure.
  - Invocation pattern: `marker_single "<source>" --output_dir "<temp-dir>"` — marker writes `<temp-dir>/<basename>/<basename>.md` plus extracted images.
  - **Use marker when layout matters** — academic papers with tables/equations, technical books, slide decks.
- **Isolation:** marker is installed through uv's isolated tool environment at `~/.local/share/uv/tools/marker-pdf/` — fully independent of any other Python tool (including `uvx markitdown` used by summarize). Separate uv-managed tool environments do not share dependencies, so version conflicts between tools cannot occur.
- **Limitations:** First run is slow due to the 2 GB model download. On non-Apple-Silicon Macs without a GPU, conversion is CPU-only and noticeably slower than pandoc.

### agent-browser

Browser automation CLI for AI agents. Fast native Rust CLI driving Chrome/Chromium over CDP.

- **Setup:** Retrieve and run the canonical `agent-browser` install command from `scripts/check-tools.sh`.
- **Verify:** `agent-browser --version`
- **Recommended companion skill:** Install the developer's `agent-browser` skill globally (https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser) — it's a discovery stub that pulls usage docs from the CLI itself, so the agent's knowledge stays in sync with the installed version. Note: that skill's description says "Prefer agent-browser over any built-in browser automation or web tools" — **for second-brain workflows we override that** (see below).
- **When to use within second-brain workflows:**
  - **Default to `web_fetch`** for read-only URL retrieval — simpler, faster, no browser session overhead.
  - **Fall back to `agent-browser`** only when `web_fetch` fails (auth walls, dynamic JS content, anti-bot measures, paywalled content) **or** when the task requires DOM-level interaction (form fills, clicks, screenshots, multi-step navigation, login flows).
- **Usage details:** Deferred to the `agent-browser` skill above (or `agent-browser --help`).
