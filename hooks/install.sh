#!/bin/bash
# Installs the WebHome hook for Claude Code on this machine.
# Usage: hooks/install.sh [WEBHOME_URL]   (e.g. https://hub.kevinjovene.fr)
# Appends one entry per event to ~/.claude/settings.json (existing hooks are kept).
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash: jq gets its arguments untouched, and files on stdin only

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) jq_hint="winget install jqlang.jq, puis rouvrez Git Bash"; paste_cmd="cat /dev/clipboard" ;;
  Darwin) jq_hint="brew install jq"; paste_cmd="pbpaste" ;;
  *) jq_hint="sudo apt install jq"; paste_cmd="cat" ;;
esac

command -v jq >/dev/null 2>&1 || { echo "jq est requis ($jq_hint)" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl est requis" >&2; exit 1; }

src_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
claude_dir="$HOME/.claude"
hook_dest="$claude_dir/hooks/webhome-hook.sh"
settings="$claude_dir/settings.json"
cfg_dir="$HOME/.config/webhome"

url="${1:-}"
if [ -z "$url" ] && [ -t 0 ]; then
  read -r -p "URL de WebHome (ex. https://hub.kevinjovene.fr) : " url
fi
if [ -n "$url" ]; then
  case "$url" in
    https://*|http://localhost|http://localhost[:/]*|http://127.0.0.1|http://127.0.0.1[:/]*) ;;
    *) echo "URL refusée : utilisez https:// (http:// n'est accepté que pour localhost / 127.0.0.1)." >&2; exit 1 ;;
  esac
fi

mkdir -p "$claude_dir/hooks"
cp "$src_dir/webhome-hook.sh" "$hook_dest"
chmod 755 "$hook_dest"
echo "Hook copié : $hook_dest"

[ -f "$settings" ] || echo '{}' > "$settings"
jq -e 'type == "object"' < "$settings" >/dev/null 2>&1 \
  || { echo "$settings n'est pas un JSON valide, abandon (rien modifié)." >&2; exit 1; }

tmp=$(mktemp "$settings.XXXXXX")
trap 'rm -f "$tmp"' EXIT
cmd=$(printf '%s' "$hook_dest" | jq -Rr @sh | tr -d '\r')
jq --arg cmd "$cmd" '
  ["SessionStart","UserPromptSubmit","PreToolUse","PostToolUse",
   "Notification","Stop","SubagentStop","SessionEnd"] as $events
  | reduce $events[] as $e (.;
      .hooks[$e] = ((.hooks[$e] // [])
        | if any(.[]; any((.hooks // [])[]; (.command // "") | contains("webhome-hook.sh")))
          then .
          else . + [{matcher: "*", hooks: [{type: "command", command: $cmd, async: true}]}]
          end))
' < "$settings" | tr -d '\r' > "$tmp"

if cmp -s "$tmp" "$settings" || [ "$(jq -S . < "$tmp")" = "$(jq -S . < "$settings")" ]; then
  echo "settings.json déjà configuré, rien à changer."
else
  backup="$settings.bak-webhome-$(date +%Y%m%d-%H%M%S)"
  cp -p "$settings" "$backup"
  cat "$tmp" > "$settings"
  echo "settings.json mis à jour (sauvegarde : $backup)"
fi

mkdir -p "$cfg_dir"
chmod 700 "$cfg_dir"

if [ -n "$url" ]; then
  printf '%s\n' "${url%/}" > "$cfg_dir/url"
  chmod 600 "$cfg_dir/url"
  echo "URL enregistrée dans $cfg_dir/url"
elif [ ! -f "$cfg_dir/url" ]; then
  echo "Aucune URL enregistrée : écrivez-la dans $cfg_dir/url" >&2
fi

echo
echo "Dernière étape (à faire vous-même) : copiez AGENT_TOKEN dans le presse-papiers, puis"
[ "$paste_cmd" != "cat" ] || echo "  (collez le jeton, Entrée, puis Ctrl+D)"
echo "  $paste_cmd > $cfg_dir/token && chmod 600 $cfg_dir/token"
