#!/usr/bin/env bash
# Creates .venv with the SDK installed in editable mode and prints the path of its interpreter.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
command -v cygpath >/dev/null && root="$(cygpath -m "$root")"  # native Windows Python needs C:/ paths
find_python() {
  for candidate in "py -3.13" "py -3.12" "py -3.11" python3.13 python3.12 python3.11 python3 python; do
    if $candidate -c 'import sys; sys.exit(sys.version_info < (3, 11))' >/dev/null 2>&1; then echo "$candidate"; return; fi
  done
  echo "Python 3.11+ is required" >&2; exit 1
}
venv="${CONTEXTFENCE_VENV:-$root/.venv}"
[ -d "$venv" ] || $(find_python) -m venv "$venv"
python="$venv/bin/python"; [ -x "$python" ] || python="$venv/Scripts/python.exe"
stamp="$venv/.installed"
packages=(-e "$root/sdk/python[dev]")
[ -f "$root/integrations/mcp/pyproject.toml" ] && packages+=(-e "$root/integrations/mcp[dev]")
wanted="$(find "$root/sdk/python/pyproject.toml" "$root/integrations" -name pyproject.toml -exec cat {} + 2>/dev/null | cksum || true)"
if [ "$(cat "$stamp" 2>/dev/null)" != "$wanted" ]; then
  "$python" -m pip install -q --disable-pip-version-check "${packages[@]}" >&2
  echo "$wanted" > "$stamp"
fi
echo "$python"
