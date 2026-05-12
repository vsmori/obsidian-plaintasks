#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
# install.sh — Instalação local do plugin PlainTasks para Obsidian
#
# Uso:
#   ./install.sh <caminho-do-vault>
#
# Exemplo:
#   ./install.sh ~/Documents/MyVault
#   ./install.sh "/Users/joao/Obsidian Vault"
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

PLUGIN_ID="obsidian-plaintasks"
FILES=("main.js" "styles.css" "manifest.json")

# ── Verificação de argumentos ─────────────────────────────────────────────────

if [[ $# -lt 1 ]]; then
  echo "Erro: caminho do vault não informado." >&2
  echo ""
  echo "Uso: $0 <caminho-do-vault>"
  echo ""
  echo "Exemplo:"
  echo "  $0 ~/Documents/MyVault"
  exit 1
fi

VAULT_PATH="$1"

# ── Verificação do vault ──────────────────────────────────────────────────────

if [[ ! -d "$VAULT_PATH" ]]; then
  echo "Erro: o diretório '$VAULT_PATH' não existe." >&2
  exit 1
fi

OBSIDIAN_DIR="$VAULT_PATH/.obsidian"
if [[ ! -d "$OBSIDIAN_DIR" ]]; then
  echo "Aviso: '$OBSIDIAN_DIR' não encontrado. Este diretório parece não ser um vault do Obsidian."
  read -r -p "Deseja continuar mesmo assim? [s/N] " confirm
  if [[ ! "$confirm" =~ ^[sS]$ ]]; then
    echo "Instalação cancelada."
    exit 0
  fi
fi

# ── Verificação dos arquivos de origem ────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

for file in "${FILES[@]}"; do
  if [[ ! -f "$SCRIPT_DIR/$file" ]]; then
    echo "Erro: arquivo '$file' não encontrado em '$SCRIPT_DIR'." >&2
    echo "Execute 'npm run build' antes de instalar." >&2
    exit 1
  fi
done

# ── Instalação ────────────────────────────────────────────────────────────────

PLUGIN_DIR="$VAULT_PATH/.obsidian/plugins/$PLUGIN_ID"

echo "Instalando PlainTasks em: $PLUGIN_DIR"
echo ""

mkdir -p "$PLUGIN_DIR"

for file in "${FILES[@]}"; do
  cp "$SCRIPT_DIR/$file" "$PLUGIN_DIR/$file"
  echo "  ✔  $file"
done

echo ""
echo "Instalação concluída!"
echo ""
echo "Próximos passos:"
echo "  1. Recarregue o Obsidian (ou use 'Reload app without saving' na Command Palette)."
echo "  2. Vá em Settings → Community plugins e ative o plugin 'PlainTasks'."
