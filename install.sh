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

# ── Atalhos (hotkeys.json) ────────────────────────────────────────────────────
#
# Dois atalhos do plugin já têm dono no Obsidian, e o comando nativo sempre
# vence o do plugin:
#   Ctrl/Cmd + D      → "Delete paragraph"
#   Ctrl/Cmd + Enter  → "Open link under cursor in new tab"
# Para o plugin funcionar logo após a instalação, liberamos essas duas teclas
# no hotkeys.json do vault.

HOTKEYS_FILE="$VAULT_PATH/.obsidian/hotkeys.json"
HOTKEYS_IDS=("editor:delete-paragraph" "editor:open-link-in-new-leaf")
HOTKEYS_CONTENT='{
  "editor:delete-paragraph": [],
  "editor:open-link-in-new-leaf": []
}'

show_hotkeys_snippet() {
  echo ""
  echo "  Adicione estas duas entradas dentro do { } de:"
  echo "  $HOTKEYS_FILE"
  echo ""
  echo '    "editor:delete-paragraph": [],'
  echo '    "editor:open-link-in-new-leaf": []'
  echo ""
  echo "  (ou, no Obsidian: Settings → Hotkeys → remova o atalho de"
  echo "   \"Delete paragraph\" e de \"Open link under cursor in new tab\")"
}

hotkeys_already_set() {
  local id
  for id in "${HOTKEYS_IDS[@]}"; do
    grep -qF "\"$id\"" "$HOTKEYS_FILE" || return 1
  done
}

echo ""
echo "Configurando atalhos..."

if [[ ! -s "$HOTKEYS_FILE" ]] || [[ "$(tr -d '[:space:]' < "$HOTKEYS_FILE")" == "{}" ]]; then
  # Não existe (ou está vazio): nada a perder
  printf '%s\n' "$HOTKEYS_CONTENT" > "$HOTKEYS_FILE"
  echo "  ✔  hotkeys.json criado (Ctrl/Cmd+D e Ctrl/Cmd+Enter liberados para o plugin)"
elif hotkeys_already_set; then
  echo "  ✔  hotkeys.json já trata os atalhos em conflito (nada foi alterado)"
else
  echo "  O vault já tem um hotkeys.json com atalhos personalizados."
  echo "  O plugin precisa liberar Ctrl/Cmd+D e Ctrl/Cmd+Enter, que o Obsidian"
  echo "  usa por padrão para outros comandos."
  echo ""
  echo "    [s] Sobrescrever (seus atalhos atuais vão para um backup)"
  echo "    [m] Mostrar o conteúdo para eu colar/mesclar manualmente"
  echo "    [p] Pular"
  choice=""
  read -r -p "  O que deseja fazer? [s/M/p] " choice || true
  case "$choice" in
    [sS])
      backup="$HOTKEYS_FILE.bak-$(date +%Y%m%d-%H%M%S)"
      cp "$HOTKEYS_FILE" "$backup"
      printf '%s\n' "$HOTKEYS_CONTENT" > "$HOTKEYS_FILE"
      echo "  ✔  hotkeys.json sobrescrito"
      echo "     backup: $backup"
      ;;
    [pP])
      echo "  –  hotkeys.json não foi alterado."
      echo "     Ctrl/Cmd+D e Ctrl/Cmd+Enter não vão acionar o plugin até você"
      echo "     ajustar os atalhos em Settings → Hotkeys."
      ;;
    *)
      show_hotkeys_snippet
      ;;
  esac
fi

echo ""
echo "Instalação concluída!"
echo ""
echo "Próximos passos:"
echo "  1. Recarregue o Obsidian (ou use 'Reload app without saving' na Command Palette)."
echo "  2. Vá em Settings → Community plugins e ative o plugin 'PlainTasks'."
