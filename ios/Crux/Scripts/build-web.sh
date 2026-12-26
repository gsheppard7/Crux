#!/bin/bash
# Xcode build phase: build the web app and copy dist into the app bundle as "web".
# Never installs anything. Set CRUX_NODE_DIR (environment or Xcode build setting)
# to the folder containing node and npm to choose a specific Node.
set -euo pipefail

fail() {
  # Xcode shows lines starting with "error:" in its issue list.
  echo "error: $*" >&2
  exit 1
}

# Xcode's background indexing does not need the web files.
if [ "${ACTION:-build}" = "indexbuild" ]; then exit 0; fi

: "${SRCROOT:?error: run this script from an Xcode build}"
: "${TARGET_BUILD_DIR:?error: run this script from an Xcode build}"
: "${UNLOCALIZED_RESOURCES_FOLDER_PATH:?error: run this script from an Xcode build}"

repo_root="$(cd "$SRCROOT/.." && pwd)"
cd "$repo_root"
[ -f package.json ] || fail "package.json not found in $repo_root."

# --- Find Node. Apps opened from the Dock do not get the shell's PATH. ---

is_usable() {
  local major
  [ -x "$1/node" ] && [ -x "$1/npm" ] || return 1
  major="$("$1/node" -p 'process.versions.node.split(".")[0]' 2>/dev/null)" || return 1
  [ "$major" -ge 20 ] 2>/dev/null
}

node_candidates() {
  printf '%s\n' "$PATH" | tr ':' '\n'
  printf '%s\n' \
    /opt/homebrew/bin \
    /usr/local/bin \
    /opt/local/bin \
    "$HOME/.volta/bin" \
    "$HOME/.local/share/mise/shims" \
    "$HOME/.asdf/shims" \
    "$HOME/.local/share/fnm/aliases/default/bin" \
    "$HOME/Library/Application Support/fnm/aliases/default/bin"
  # nvm: newest installed version first.
  ls -d "$HOME"/.nvm/versions/node/v*/bin 2>/dev/null | sort -rV || true
}

node_dir=""
if [ -n "${CRUX_NODE_DIR:-}" ]; then
  is_usable "$CRUX_NODE_DIR" || fail "CRUX_NODE_DIR is '$CRUX_NODE_DIR', but it has no working node 20+ and npm."
  node_dir="$CRUX_NODE_DIR"
else
  while IFS= read -r dir; do
    if [ -n "$dir" ] && is_usable "$dir"; then
      node_dir="$dir"
      break
    fi
  done < <(node_candidates)
fi
[ -n "$node_dir" ] || fail "Node.js 20 or newer was not found. Install it, or set the CRUX_NODE_DIR build setting to the folder containing node and npm."

export PATH="$node_dir:$PATH"
echo "Using node $(node --version) from $node_dir"

# --- Build ---

[ -d node_modules ] || fail "node_modules is missing. Run 'npm ci' in $repo_root, then build again."
for tool in tsc vite; do
  [ -x "node_modules/.bin/$tool" ] || fail "node_modules is incomplete ($tool is missing). Run 'npm ci' in $repo_root, then build again."
done

# Keep npm from contacting the registry to look for a newer npm.
export npm_config_update_notifier=false
npm run build || fail "'npm run build' failed. See the build log above."

[ -f dist/index.html ] || fail "dist/index.html is missing after 'npm run build'."
while IFS= read -r path; do
  [ -f "dist$path" ] || fail "dist/index.html refers to $path, but dist$path does not exist."
done < <(grep -Eo '(src|href)="/[^"?#]+' dist/index.html | sed 's/^[^"]*"//')

# --- Copy, replacing the previous build so old hashed files do not pile up ---

destination="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/web"
rm -rf "$destination"
mkdir -p "$destination"
cp -RX dist/. "$destination/"
echo "Copied dist to $destination"
