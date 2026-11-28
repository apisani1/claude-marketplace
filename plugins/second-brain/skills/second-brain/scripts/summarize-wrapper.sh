#!/usr/bin/env bash
# summarize wrapper — loads vault-local .env then forwards to the real summarize binary.
# Invoke from the vault root (or anywhere — the script locates the vault by its own path).

set -euo pipefail

VAULT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ -f "$VAULT_ROOT/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$VAULT_ROOT/.env"
  set +a
fi

if [ -z "${OPENAI_API_KEY:-}" ]; then
  echo "Error: OPENAI_API_KEY not set." >&2
  echo "Add it to $VAULT_ROOT/.env (see .env.example for the format)." >&2
  exit 1
fi

exec summarize "$@"
