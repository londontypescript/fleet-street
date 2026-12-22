#!/usr/bin/env bash
# Link this repo into Claude Code's mods folder as the fleet-street plugin, and make settings.json load it.
#
#   ./install.sh                   link the repo at ~/.claude/mods/fleet-street and add it to settings.json;
#                                  after --dev, run from the main checkout, this points the link back
#   ./install.sh --dev <worktree>  point the installed link at another checkout of this repo, to try a branch
#   ./install.sh --uninstall       remove that link and that settings.json entry (nothing else is touched)
#
# CLAUDE_MODS_DIR overrides ~/.claude/mods (used for testing).
set -euo pipefail
# With CDPATH set, cd can take a bare relative path somewhere other than the folder that was checked.
unset CDPATH

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
MODS_DIR="${CLAUDE_MODS_DIR:-$HOME/.claude/mods}"
TARGET="$MODS_DIR/fleet-street"
BACKUP_DIR="$HOME/.claude/backups"
SETTINGS="$HOME/.claude/settings.json"

resolves_to() {
  [ -d "$1" ] && [ "$(cd "$1" && pwd -P)" = "$2" ]
}

# The top folder of a clone or worktree of fleet-street.
is_checkout() {
  [ -e "$1/.git" ] && [ -f "$1/hooks/hooks.json" ] \
    && jq -e '.name == "fleet-street"' "$1/.claude-plugin/plugin.json" >/dev/null 2>&1
}

# The banner's link is this script's to move or remove when it leads to a fleet-street checkout, or when it's broken,
# as after the worktree --dev pointed it at is deleted, and settings.json still loads it. Any other link belongs to
# someone else.
is_our_link() {
  [ -L "$TARGET" ] || return 1
  if [ -e "$TARGET" ]; then is_checkout "$TARGET"; else in_settings; fi
}

leave_alone() {
  local what="is not a link"
  if [ -L "$TARGET" ]; then
    what="is a link to $(readlink "$TARGET")"
    [ -e "$TARGET" ] || what="$what, which doesn't exist, and settings.json doesn't load it"
  fi
  echo "$TARGET $what; leaving it alone." >&2
  exit 1
}

# $1 is the checkout to load from now on.
point_link_at() {
  if resolves_to "$TARGET" "$1"; then
    echo "Already installed: $TARGET -> $1"
  else
    echo "$TARGET pointed at $(readlink "$TARGET")"
    ln -sfn "$1" "$TARGET"
    echo "Linked $TARGET -> $1"
  fi
}

# settings.json names the plugin folders in env.CLAUDE_CODE_PLUGIN_DIRS, separated by ':'.
# Other entries in that list, and everything else in the file, are left as they are.
JQ_DIRS='def dirs: ((.env.CLAUDE_CODE_PLUGIN_DIRS // "") | split(":") | map(select(length > 0)));'
JQ_ADD="$JQ_DIRS"'
  .env = ((.env // {}) + {CLAUDE_CODE_PLUGIN_DIRS: ((dirs | if any(.[]; . == $t) then . else . + [$t] end) | join(":"))})'
JQ_REMOVE="$JQ_DIRS"'
  (dirs | map(select(. != $t))) as $d
  | if ($d | length) > 0 then .env.CLAUDE_CODE_PLUGIN_DIRS = ($d | join(":")) else del(.env.CLAUDE_CODE_PLUGIN_DIRS) end'

in_settings() {
  [ -f "$SETTINGS" ] && jq -e --arg t "$TARGET" "$JQ_DIRS"' any(dirs[]; . == $t)' "$SETTINGS" >/dev/null 2>&1
}

# True when there's no settings.json yet, or it's one JSON object whose plugin folders can be read.
settings_readable() {
  if [ ! -e "$SETTINGS" ] && [ ! -L "$SETTINGS" ]; then return 0; fi
  jq -es "$JQ_DIRS"' length == 1 and (.[0] | type == "object" and (dirs | type == "array"))' "$SETTINGS" >/dev/null 2>&1
}

# The file settings.json is, past any links.
real_settings() {
  local file="$SETTINGS" to
  while [ -L "$file" ]; do
    to="$(readlink "$file")"
    case "$to" in
      /*) file="$to" ;;
      *) file="$(dirname "$file")/$to" ;;
    esac
  done
  echo "$file"
}

# $1 is the jq program. Backs settings.json up first, then replaces it in one step: the new one is written beside it,
# on a copy that has its mode.
NEW_SETTINGS=""
trap '[ -z "$NEW_SETTINGS" ] || rm -f "$NEW_SETTINGS"' EXIT
edit_settings() {
  mkdir -p "$BACKUP_DIR"
  local saved="$BACKUP_DIR/settings.json.$(date +%Y%m%d-%H%M%S)" real
  cp "$SETTINGS" "$saved"
  real="$(real_settings)"
  NEW_SETTINGS="$(mktemp "$real.XXXXXX")"
  if ! { cp -p "$real" "$NEW_SETTINGS" && jq --arg t "$TARGET" "$1" "$real" > "$NEW_SETTINGS" && mv "$NEW_SETTINGS" "$real"; }; then
    echo "Could not edit $real; left it as it was." >&2
    exit 1
  fi
  NEW_SETTINGS=""
  echo "Backed up settings.json to $saved"
}

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is needed to edit settings.json (brew install jq)." >&2
  exit 1
fi

case "${1:-}" in
  '' | --dev | --uninstall) ;;
  *)
    echo "Unknown option $1. Usage: ./install.sh [--dev <worktree> | --uninstall]" >&2
    exit 1
    ;;
esac

# Before anything changes, so a settings.json this can't edit never leaves the job half done.
if ! settings_readable; then
  echo "Could not read $SETTINGS as JSON; nothing was changed." >&2
  exit 1
fi

if [ "${1:-}" = "--dev" ]; then
  if [ -z "${2:-}" ] || ! is_checkout "$2"; then
    echo "--dev needs the top folder of a fleet-street checkout; '${2:-}' isn't one." >&2
    exit 1
  fi
  if { [ -e "$TARGET" ] || [ -L "$TARGET" ]; } && ! is_our_link; then leave_alone; fi
  if [ ! -L "$TARGET" ] || ! in_settings; then
    echo "The banner isn't installed yet; run ./install.sh from the main checkout first." >&2
    exit 1
  fi
  point_link_at "$(cd "$2" && pwd -P)"
  echo "Quit and reopen Claude Code to load it. To go back, run ./install.sh from the main checkout and restart again."
  exit 0
fi

if [ "${1:-}" = "--uninstall" ]; then
  if is_our_link; then
    rm "$TARGET"
    echo "Removed link $TARGET"
  elif [ -e "$TARGET" ] || [ -L "$TARGET" ]; then
    leave_alone
  else
    echo "Nothing to remove: $TARGET does not exist."
  fi
  if in_settings; then
    edit_settings "$JQ_REMOVE"
    echo "Removed $TARGET from CLAUDE_CODE_PLUGIN_DIRS in settings.json."
  fi
  exit 0
fi

mkdir -p "$MODS_DIR"

if [ -L "$TARGET" ]; then
  is_our_link || leave_alone
  point_link_at "$REPO"
else
  if [ -e "$TARGET" ]; then
    # A real folder is in the way: move it aside, outside the mods folder, never delete it.
    mkdir -p "$BACKUP_DIR"
    SAVED="$BACKUP_DIR/fleet-street.$(date +%Y%m%d-%H%M%S)"
    mv "$TARGET" "$SAVED"
    echo "Moved the existing folder to $SAVED"
  fi
  ln -s "$REPO" "$TARGET"
  echo "Linked $TARGET -> $REPO"
fi

if in_settings; then
  echo "settings.json already loads $TARGET."
else
  [ -f "$SETTINGS" ] || { mkdir -p "$(dirname "$SETTINGS")"; echo '{}' > "$SETTINGS"; }
  edit_settings "$JQ_ADD"
  echo "Added $TARGET to CLAUDE_CODE_PLUGIN_DIRS in settings.json."
fi
echo "Start a new Claude Code session to pick it up."
