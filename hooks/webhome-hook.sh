#!/bin/bash
# WebHome hook for Claude Code: posts a trimmed, secret-masked event to the
# WebHome server. Never blocks, never prints on stdout, always exits 0.
# Config: ~/.config/webhome/{url,token}; env overrides WEBHOME_URL, WEBHOME_TOKEN_FILE.

cfg="${HOME:-/nonexistent}/.config/webhome"
url="${WEBHOME_URL:-}"
if [ -z "$url" ] && [ -r "$cfg/url" ]; then url=$(<"$cfg/url"); fi
token_file="${WEBHOME_TOKEN_FILE:-$cfg/token}"
token=""
if [ -r "$token_file" ]; then token=$(<"$token_file"); fi
url="${url//[[:space:]]/}"
url="${url%/}"
token="${token//[[:space:]]/}"
if [ -z "$url" ] || [ -z "$token" ]; then exit 0; fi

input=$(cat)

(
  command -v jq >/dev/null 2>&1 || exit 0
  command -v curl >/dev/null 2>&1 || exit 0

  cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
  event=$(printf '%s' "$input" | jq -r '.hook_event_name // empty')
  branch=""
  case "$event" in
    SessionStart|UserPromptSubmit)
      if [ -n "$cwd" ] && command -v git >/dev/null 2>&1; then
        branch=$(git -C "$cwd" branch --show-current 2>/dev/null)
      fi
      ;;
  esac

  payload=$(printf '%s' "$input" | jq -c --arg branch "$branch" '
    def mask:
      if type == "string" then
        gsub("sk-[A-Za-z0-9_-]{16,}"; "[masqué]")
        | gsub("gh[pousr]_[A-Za-z0-9]{20,}"; "[masqué]")
        | gsub("github_pat_[A-Za-z0-9_]{20,}"; "[masqué]")
        | gsub("AKIA[0-9A-Z]{16}"; "[masqué]")
        | gsub("(?i)bearer\\s+[A-Za-z0-9._~+/-]+=*"; "[masqué]")
        | gsub("(?i)(password|passwd|pwd|token|secret|api[_-]?key)\\s*[=:]\\s*\\S+"; "[masqué]")
        | gsub("[A-Fa-f0-9]{33,}"; "[masqué]")
        | gsub("[A-Za-z0-9+/_-]{33,}={0,2}"; "[masqué]")
      else . end;
    def cut($n): if type == "string" then .[0:$n] else . end;
    (.cwd // "") as $cwd
    | (.tool_input // {}) as $ti
    | (.tool_name // "") as $tool
    | (if   ($tool | IN("Read","Edit","Write","MultiEdit","NotebookEdit"))
              then ($ti.file_path // $ti.notebook_path // "" | ltrimstr($cwd + "/"))
       elif $tool == "Bash"      then ($ti.command // "")
       elif ($tool | IN("Grep","Glob")) then ($ti.pattern // "")
       elif $tool == "WebFetch"  then (($ti.url // "") | (try capture("^[A-Za-z][A-Za-z0-9+.-]*://(?<h>[^/:?#]+)").h catch "") // "")
       elif $tool == "WebSearch" then ($ti.query // "")
       elif ($tool | IN("Task","Agent")) then ($ti.description // "")
       else "" end) as $rawTarget
    | (if ($tool | IN("Bash","WebSearch")) then ($rawTarget | mask | cut(80))
       else ($rawTarget | mask | cut(120)) end) as $target
    | .hook_event_name as $ev
    | if (($ev | IN("SessionStart","UserPromptSubmit","PreToolUse","PostToolUse",
                    "Notification","Stop","SubagentStop","SessionEnd")) | not)
         or ((.session_id // "") == "") then empty
      else
        {
          session_id: .session_id,
          event: $ev,
          ts: (now * 1000 | floor),
          project: ($cwd | split("/") | map(select(. != "")) | last // ""),
          cwd: ($cwd | cut(300))
        }
        + (if $branch != "" then {branch: ($branch | cut(100))} else {} end)
        + (if $ev == "UserPromptSubmit" and ((.prompt // "") != "")
             then {prompt: (.prompt | mask | cut(200))} else {} end)
        + (if ($ev | IN("PreToolUse","PostToolUse")) and $tool != ""
             then {tool: ($tool | cut(100))} else {} end)
        + (if ($ev | IN("PreToolUse","PostToolUse")) and $target != ""
             then {target: $target} else {} end)
        + (if ($ev | IN("PreToolUse","PostToolUse")) and ((.tool_use_id // "") != "")
             then {tool_use_id: .tool_use_id} else {} end)
        + (if $ev == "Notification" and ((.message // "") != "")
             then {message: (.message | mask | cut(200))} else {} end)
        + (if $ev == "Notification" and ((.notification_type // "") != "")
             then {notification_type: (.notification_type | cut(100))} else {} end)
      end
  ' 2>/dev/null)

  [ -n "$payload" ] || exit 0

  # Token goes through a config on a pipe so it never shows up in `ps`.
  printf '%s' "$payload" | curl -sS --max-time 3 \
    --config <(printf 'header = "Authorization: Bearer %s"\n' "$token") \
    -H 'Content-Type: application/json' \
    --data-binary @- "$url/api/events"
) </dev/null >/dev/null 2>&1 &

exit 0
