#!/bin/bash
set -e

# Second Brain — Tool Detection
# Checks which optional CLI tools are installed and emits JSON to stdout.
#
# Usage:
#   bash check-tools.sh [--verbose]
#   bash check-tools.sh --missing-json
#   bash check-tools.sh --tool <name> --install-command
# Output:
#   stdout: JSON array — [{"name": "...", "status": "installed|missing", "install": "..."}]
#   stderr: progress messages (only when --verbose is passed)
#
# Single source of truth for which tools the second-brain workflow knows about,
# including canonical install commands.
# Both onboarding.sh and second-brain-ingest call this to decide what to install
# or which routing branch to take.

VERBOSE=0
MODE="detect"
TOOL_QUERY=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --verbose)
      VERBOSE=1
      shift
      ;;
    --missing-json)
      MODE="missing-json"
      shift
      ;;
    --tool)
      if [ -z "${2:-}" ]; then
        echo "Error: --tool requires a tool name." >&2
        exit 2
      fi
      TOOL_QUERY="${2:-}"
      shift 2
      ;;
    --install-command)
      MODE="install-command"
      shift
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

# --tool only means something with --install-command
if [ -n "$TOOL_QUERY" ] && [ "$MODE" != "install-command" ]; then
  echo "Error: --tool requires --install-command." >&2
  exit 2
fi
# --install-command needs a tool name
if [ "$MODE" = "install-command" ] && [ -z "$TOOL_QUERY" ]; then
  echo "Error: --install-command requires --tool <name>." >&2
  exit 2
fi

log() {
  if [ "$VERBOSE" = "1" ]; then
    echo "$@" >&2
  fi
}

TOOLS_JSON="[]"
FOUND_TOOL=0

check_tool() {
  local name="$1"
  local cmd="$2"
  local install_cmd="$3"
  local status="missing"

  if [ "$MODE" = "install-command" ]; then
    if [ "$name" = "$TOOL_QUERY" ]; then
      echo "$install_cmd"
      FOUND_TOOL=1
    fi
    return
  fi

  if [ "$MODE" = "missing-json" ]; then
    status="missing"
  elif command -v "$cmd" &> /dev/null; then
    status="installed"
    log "  [ok] $name"
  else
    log "  [missing] $name — install with: $install_cmd"
  fi

  TOOLS_JSON=$(echo "$TOOLS_JSON" | TOOL_NAME="$name" TOOL_STATUS="$status" TOOL_INSTALL="$install_cmd" python3 -c '
import sys, json, os
tools = json.load(sys.stdin)
tools.append({
    "name": os.environ["TOOL_NAME"],
    "status": os.environ["TOOL_STATUS"],
    "install": os.environ["TOOL_INSTALL"],
})
print(json.dumps(tools))
' 2>/dev/null || echo "$TOOLS_JSON")
}

log "Checking tooling..."

if [ "$MODE" != "install-command" ] && ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required to emit tool-detection JSON." >&2
  exit 1
fi

emit_registry() {
  # KEEP IN SYNC: this tool list is mirrored in the absent-script fallback in
  # second-brain-ingest/SKILL.md — add/remove tools in both places together.
  # Existing tools
  check_tool "summarize" "summarize" "npm i -g @steipete/summarize"
  check_tool "uv" "uv" "brew install uv"
  check_tool "qmd" "qmd" "npm i -g @tobilu/qmd"
  check_tool "agent-browser" "agent-browser" "npm i -g agent-browser && agent-browser install"

  # Document conversion
  check_tool "pandoc" "pandoc" "brew install pandoc"
  check_tool "marker" "marker_single" "brew install pango && uv tool install 'marker-pdf[full]' && uv tool update-shell"
}

emit_registry

if [ "$MODE" = "install-command" ]; then
  # (empty --tool already rejected upfront, before emit_registry ran)
  if [ "$FOUND_TOOL" != "1" ]; then
    echo "Error: unknown tool '$TOOL_QUERY'." >&2
    exit 1
  fi
  exit 0
fi

echo "$TOOLS_JSON"
