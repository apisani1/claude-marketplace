#!/bin/bash
set -e

# Second Brain — Onboarding Script
# Scaffolds vault directory structure and verifies CLI tooling.
#
# Usage: bash onboarding.sh <vault-path> [--memory]
#   --memory   also scaffold the optional current-state layer (memory/MEMORY.md)
# Output: JSON summary to stdout. Progress messages to stderr.
# Re-running is safe: existing files are never overwritten.

VAULT_ROOT="."
WITH_MEMORY=0
for arg in "$@"; do
  case "$arg" in
    --memory) WITH_MEMORY=1 ;;
    *) VAULT_ROOT="$arg" ;;
  esac
done

echo "=== Second Brain Onboarding ===" >&2

# 1. Create directory structure
echo "Creating directory structure..." >&2
mkdir -p "$VAULT_ROOT/raw/assets"
mkdir -p "$VAULT_ROOT/wiki/sources"
mkdir -p "$VAULT_ROOT/wiki/entities"
mkdir -p "$VAULT_ROOT/wiki/concepts"
mkdir -p "$VAULT_ROOT/wiki/synthesis"
mkdir -p "$VAULT_ROOT/artifacts"
mkdir -p "$VAULT_ROOT/output"
mkdir -p "$VAULT_ROOT/scripts"
[ "$WITH_MEMORY" = 1 ] && mkdir -p "$VAULT_ROOT/memory"

# 2. Create wiki/index.md if it doesn't exist
if [ ! -f "$VAULT_ROOT/wiki/index.md" ]; then
  cat > "$VAULT_ROOT/wiki/index.md" << 'EOF'
# Index

Master catalog of all wiki pages. Updated on every page create or delete.

## Sources

## Entities

## Concepts

## Synthesis
EOF
  echo "Created wiki/index.md" >&2
else
  echo "wiki/index.md already exists, skipping" >&2
fi

# 3. Create wiki/log.md if it doesn't exist
if [ ! -f "$VAULT_ROOT/wiki/log.md" ]; then
  cat > "$VAULT_ROOT/wiki/log.md" << 'EOF'
# Log

Chronological record of all operations. Newest entries first.

EOF
  echo "Created wiki/log.md" >&2
else
  echo "wiki/log.md already exists, skipping" >&2
fi

# 4. Create .second-brain.yml (vault settings) if it doesn't exist
if [ ! -f "$VAULT_ROOT/.second-brain.yml" ]; then
  cat > "$VAULT_ROOT/.second-brain.yml" << 'EOF'
# Second Brain vault settings — read by the second-brain-* skills.
auto_commit: false
log_order: newest-first
artifact_name: YYMMDD_<Title_With_Underscores>
EOF
  echo "Created .second-brain.yml" >&2
else
  echo ".second-brain.yml already exists, skipping" >&2
fi

# 5. Create memory/MEMORY.md if memory is enabled and it doesn't exist
if [ "$WITH_MEMORY" = 1 ]; then
  if [ ! -f "$VAULT_ROOT/memory/MEMORY.md" ]; then
    cat > "$VAULT_ROOT/memory/MEMORY.md" << 'EOF'
# Memory

Current-state snapshot — what is true now. One line per memory file:
`- [Title](file.md) — what it holds`

EOF
    echo "Created memory/MEMORY.md" >&2
  else
    echo "memory/MEMORY.md already exists, skipping" >&2
  fi
fi

# 6. Check tooling (delegated to check-tools.sh — single source of truth)
echo "" >&2
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required to emit onboarding JSON." >&2
  exit 1
fi
cp "$SCRIPT_DIR/check-tools.sh" "$VAULT_ROOT/scripts/check-tools.sh"
chmod +x "$VAULT_ROOT/scripts/check-tools.sh"
echo "Created scripts/check-tools.sh" >&2
TOOLS_JSON=$(bash "$SCRIPT_DIR/check-tools.sh" --verbose)

echo "" >&2
echo "Onboarding complete." >&2

# 7. Output JSON result to stdout
VAULT_ABS=$(cd "$VAULT_ROOT" && pwd)
VAULT_ABS="$VAULT_ABS" TOOLS_JSON="$TOOLS_JSON" WITH_MEMORY="$WITH_MEMORY" python3 - << 'PY'
import json
import os

memory = os.environ["WITH_MEMORY"] == "1"
directories = [
    "raw/",
    "raw/assets/",
    "wiki/",
    "wiki/sources/",
    "wiki/entities/",
    "wiki/concepts/",
    "wiki/synthesis/",
    "artifacts/",
    "output/",
    "scripts/",
] + (["memory/"] if memory else [])
files = [
    "wiki/index.md",
    "wiki/log.md",
    ".second-brain.yml",
    "scripts/check-tools.sh",
] + (["memory/MEMORY.md"] if memory else [])

print(json.dumps({
    "status": "complete",
    "vault_root": os.environ["VAULT_ABS"],
    "memory": memory,
    "directories": directories,
    "files": files,
    "tools": json.loads(os.environ["TOOLS_JSON"]),
}, indent=2))
PY
