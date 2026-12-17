#!/usr/bin/env bash
# Builds the one-step Windows installer, Muelle_<version>_x64-setup.exe, from
# Linux by cross-compiling for x86_64-pc-windows-gnu, then opens the installer
# and checks that it carries exactly the programs and companion models built.
# Usage: scripts/build-installer.sh   (from any folder)
#
# Needs: rustup target x86_64-pc-windows-gnu, mingw-w64, node + pnpm, makensis,
# 7z, strings, sha256sum and python3. scripts/build-installer.ps1 is the
# Windows (MSVC) equivalent used by the release workflow.
#
# With TAURI_SIGNING_PRIVATE_KEY (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD) set,
# it also writes the updater signature (<installer>.sig). Without them it
# builds an unsigned installer, fine for local testing.
set -Eeuo pipefail

triple=x86_64-pc-windows-gnu
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)

fail() {
    echo "build-installer: ERROR: $*" >&2
    exit 1
}
trap 'fail "step failed (line $LINENO): $BASH_COMMAND"' ERR
step() { printf '\n==> %s\n' "$*"; }

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
# Anything older than this file is a leftover from an earlier build.
stamp="$work/started"
touch "$stamp"

step "Checking tools and sources"
for tool in cargo rustup pnpm node makensis 7z strings sha256sum python3 x86_64-w64-mingw32-gcc; do
    command -v "$tool" >/dev/null || fail "missing tool: $tool"
done
rustup target list --installed | grep -xF -- "$triple" >/dev/null ||
    fail "missing Rust target $triple (rustup target add $triple)"

settings="$root/apps/settings"
mate="$root/apps/mate"
characters="$mate/characters"
binaries="$settings/src-tauri/binaries"
models=(cutegirl.vrm chloe.vrm plu.vrm)
for file in "$mate/src-tauri/Cargo.toml" "$settings/src-tauri/tauri.bundle.conf.json" \
    "${models[@]/#/$characters/}" "$characters/CREDITS.md"; do
    [[ -s $file ]] || fail "missing $file"
done

cd "$root"
{ read -r target && read -r version; } < <(
    cargo metadata --format-version 1 --no-deps --offline | python3 -I -c '
import json, sys
meta = json.load(sys.stdin)
print(meta["target_directory"])
print(next(p["version"] for p in meta["packages"] if p["name"] == "muelle-settings"))
'
) || fail "could not read the target folder and version from cargo metadata"
release="$target/$triple/release"
echo "Version $version, building into $release"

step "Building the Dock (muelle.exe)"
cargo build --release -p muelle --target "$triple" --locked

step "Building the companions' front end (apps/mate/dist)"
[[ -d $mate/node_modules ]] || pnpm --dir "$mate" install --frozen-lockfile
pnpm --dir "$mate" exec vite build
[[ $mate/dist/index.html -nt $stamp ]] || fail "vite did not write $mate/dist/index.html"

step "Building the companions (muelle-mate.exe)"
cargo build --release -p muelle-mate --target "$triple" --locked

# Tauri bundles sidecars from src-tauri/binaries/<name>-<target triple>.exe.
step "Copying the sidecars into $binaries"
mkdir -p "$binaries"
for name in muelle muelle-mate; do
    [[ -s $release/$name.exe ]] || fail "cargo did not write $release/$name.exe"
    cp -f -- "$release/$name.exe" "$binaries/$name-$triple.exe"
done

step "Bundling the installer (Settings + NSIS)"
configs=(--config src-tauri/tauri.bundle.conf.json)
if [[ -z ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then
    echo "warning: TAURI_SIGNING_PRIVATE_KEY is not set: building without the updater signature." >&2
    echo '{ "bundle": { "createUpdaterArtifacts": false } }' >"$work/unsigned.conf.json"
    configs+=(--config "$work/unsigned.conf.json")
fi
[[ -d $settings/node_modules ]] || pnpm --dir "$settings" install --frozen-lockfile
pnpm --dir "$settings" tauri build --target "$triple" --bundles nsis "${configs[@]}"

installer="$release/bundle/nsis/Muelle_${version}_x64-setup.exe"
[[ -f $installer ]] || fail "the bundler did not write $installer"
[[ $installer -nt $stamp ]] || fail "$installer is left over from an earlier build"
if [[ -n ${TAURI_SIGNING_PRIVATE_KEY:-} ]]; then
    [[ $installer.sig -nt $stamp ]] || fail "missing updater signature $installer.sig"
fi

step "Checking what the installer carries"
extracted="$work/extracted"
7z x -y -bd -o"$extracted" -- "$installer" >"$work/7z.log" || {
    cat "$work/7z.log" >&2
    fail "7z could not open $installer"
}
# Tauri marks the Settings program it bundles as installed by NSIS; apart
# from that marker it must be the program just built.
same_program() {
    python3 -I -c '
import sys
marker = b"__TAURI_BUNDLE_TYPE_VAR_"
def read(path):
    data = open(path, "rb").read()
    for kind in (b"NSS", b"MSI", b"DEB", b"RPM", b"APP"):
        data = data.replace(marker + kind, marker + b"UNK")
    return data
sys.exit(read(sys.argv[1]) != read(sys.argv[2]))
' "$1" "$2"
}
[[ -f $extracted/muelle-settings.exe ]] || fail "the installer does not carry muelle-settings.exe"
same_program "$extracted/muelle-settings.exe" "$release/muelle-settings.exe" ||
    fail "the installer's muelle-settings.exe differs from $release/muelle-settings.exe"
echo "ok  muelle-settings.exe"
# Installed file (relative to the install folder) | the file it must match.
checks=(
    "muelle.exe|$release/muelle.exe"
    "muelle-mate.exe|$release/muelle-mate.exe"
    "companions/CREDITS.md|$characters/CREDITS.md"
)
for model in "${models[@]}"; do
    checks+=("companions/$model|$characters/$model")
done
for check in "${checks[@]}"; do
    installed=${check%%|*}
    source=${check#*|}
    if [[ ! -f $extracted/$installed ]]; then
        (cd "$extracted" && find . -type f | sort) >&2
        fail "the installer does not carry $installed"
    fi
    cmp -s -- "$extracted/$installed" "$source" ||
        fail "the installer's $installed differs from $source"
    echo "ok  $installed"
done
# The Settings build copies the sidecars next to itself, over the cargo
# outputs; they must still be the programs built above.
for name in muelle muelle-mate; do
    cmp -s -- "$binaries/$name-$triple.exe" "$release/$name.exe" ||
        fail "$release/$name.exe changed while bundling"
done

# The uninstaller must remove the models and the companions program too, and
# both installer and uninstaller must close muelle-mate.exe before touching it.
script="$release/nsis/x64/installer.nsi"
[[ $script -nt $stamp ]] || fail "missing the generated NSIS script $script"
expected=(
    'Delete "$INSTDIR\muelle-mate.exe"'
    'Delete "$INSTDIR\companions\CREDITS.md"'
    'RMDir /REBOOTOK "$INSTDIR\companions"'
    'CreateDirectory "$INSTDIR\companions"'
)
for model in "${models[@]}"; do
    expected+=("Delete \"\$INSTDIR\\companions\\$model\"")
done
for line in "${expected[@]}"; do
    grep -qF -- "$line" "$script" || fail "the NSIS script lacks: $line"
done
grep -qF -- 'FindProcessCurrentUser "muelle-mate.exe"' "$settings/src-tauri/installer/hooks.nsh" ||
    fail "the installer hooks do not close muelle-mate.exe"
# Lists a program's 8-bit and UTF-16 strings. grep reads them all (no -q):
# with pipefail, a grep that quits early would fail the pipe.
program_strings() { strings -a -- "$1" && strings -a -el -- "$1"; }
# The Dock tells the companions about settings changes through their window
# class; both programs must agree on it.
for program in muelle.exe muelle-mate.exe; do
    program_strings "$extracted/$program" | grep -F -- MuelleMateWindow >/dev/null ||
        fail "$program lacks the companions' window class MuelleMateWindow"
done
# Every program must carry the workspace version (its Windows version info).
for program in muelle-settings.exe muelle.exe muelle-mate.exe; do
    program_strings "$extracted/$program" | grep -xF -- "$version" >/dev/null ||
        fail "$program does not carry version $version"
done

step "Done"
echo "Installer: $installer"
echo "Size:      $(du -h -- "$installer" | cut -f1)"
echo "SHA-256:   $(sha256sum -- "$installer" | cut -d' ' -f1)"
