#!/usr/bin/env bash
# Downloads the pinned third-party dependencies and copies the files the plugin
# needs into third_party/ and app/vendor/. Run from Git Bash / MSYS2:
#
#     tools/fetch-deps.sh
#
# The results are kept in the tree, so this only needs to be re-run to change a
# version. Downloads are cached in .deps/ (safe to delete).
set -euo pipefail

WEBVIEW2_VER=1.0.4370.26
ACE_VER=1.45.2
MARKED_VER=18.4.0
DOMPURIFY_VER=3.5.0
PAPAPARSE_VER=5.7.1
TABULATOR_VER=6.7.1
GHMD_VER=5.9.0
AGPSD_VER=34.2.3
THREE_VER=0.147.0   # the last release with loaders that are plain scripts (examples/js)
JSZIP_VER=3.10.2
DOCX_PREVIEW_VER=0.4.1
SHEETJS_VER=0.20.3

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DL="$ROOT/.deps"
VENDOR="$ROOT/app/vendor"
# --ssl-revoke-best-effort: certificates are still validated; only an
# unreachable revocation server (common behind corporate proxies) is tolerated.
CURL=(curl -fsSL --ssl-revoke-best-effort --retry 2 -m 300)

fetch() { # fetch <name> <url> <archive-file> -> extracts into $DL/<name>/x
  local name=$1 url=$2 file=$3 dir="$DL/$1"
  if [ ! -f "$dir/$file" ]; then
    rm -rf "$dir"; mkdir -p "$dir"
    echo "downloading $name"
    "${CURL[@]}" -o "$dir/$file" "$url"
  fi
  rm -rf "$dir/x"; mkdir -p "$dir/x"
  case "$file" in
    *.tgz) tar -xzf "$dir/$file" -C "$dir/x" ;;
    *)     unzip -q "$dir/$file" -d "$dir/x" ;;
  esac
}
npm() { fetch "$1" "https://registry.npmjs.org/$1/-/$1-$2.tgz" "$1-$2.tgz"; }

# --- WebView2 SDK (header + loader DLL) --------------------------------------
fetch webview2 "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$WEBVIEW2_VER/microsoft.web.webview2.$WEBVIEW2_VER.nupkg" "webview2-$WEBVIEW2_VER.zip"
W="$ROOT/third_party/webview2"
rm -rf "$W"; mkdir -p "$W"
cp "$DL/webview2/x/build/native/include/WebView2.h" "$W/"
cp "$DL/webview2/x/build/native/x64/WebView2Loader.dll" "$W/"
cp "$DL/webview2/x/LICENSE.txt" "$W/"
echo "$WEBVIEW2_VER" > "$W/VERSION"
# MinGW has no __declspec(uuid): generate __uuidof() support for every interface.
awk '
  /MIDL_INTERFACE\("/ { split($0, q, "\""); guid = q[2]; next }
  guid != "" && /^[ \t]*[A-Za-z_0-9]+ : public/ {
    name = $1; g = guid; guid = ""; gsub(/-/, "", g)
    printf "__CRT_UUID_DECL(%s, 0x%s, 0x%s, 0x%s", name, substr(g,1,8), substr(g,9,4), substr(g,13,4)
    for (i = 17; i <= 31; i += 2) printf ", 0x%s", substr(g,i,2)
    print ")"
  }
' "$W/WebView2.h" > "$W/WebView2Iids.h"
echo "webview2: $(grep -c . "$W/WebView2Iids.h") interface ids"

# --- JS libraries ------------------------------------------------------------
rm -rf "$VENDOR"; mkdir -p "$VENDOR"

npm ace-builds "$ACE_VER"
mkdir -p "$VENDOR/ace"
A="$DL/ace-builds/x/package"
cp "$A"/src-min-noconflict/ace.js "$A"/src-min-noconflict/ext-*.js \
   "$A"/src-min-noconflict/mode-*.js "$A"/src-min-noconflict/theme-*.js "$VENDOR/ace/"
cp "$A/LICENSE" "$VENDOR/ace/"

npm marked "$MARKED_VER"
mkdir -p "$VENDOR/marked"
cp "$DL/marked/x/package/lib/marked.umd.js" "$DL/marked/x/package/LICENSE" "$VENDOR/marked/"

npm dompurify "$DOMPURIFY_VER"
mkdir -p "$VENDOR/dompurify"
cp "$DL/dompurify/x/package/dist/purify.min.js" "$DL/dompurify/x/package/LICENSE" "$VENDOR/dompurify/"

npm papaparse "$PAPAPARSE_VER"
mkdir -p "$VENDOR/papaparse"
cp "$DL/papaparse/x/package/papaparse.min.js" "$DL/papaparse/x/package/LICENSE" "$VENDOR/papaparse/"

npm tabulator-tables "$TABULATOR_VER"
mkdir -p "$VENDOR/tabulator"
T="$DL/tabulator-tables/x/package"
cp "$T/dist/js/tabulator.min.js" "$T/dist/css/tabulator_simple.min.css" "$T/LICENSE" "$VENDOR/tabulator/"

npm github-markdown-css "$GHMD_VER"
mkdir -p "$VENDOR/github-markdown-css"
G="$DL/github-markdown-css/x/package"
cp "$G/github-markdown-dark.css" "$G/github-markdown-light.css" "$G/license" "$VENDOR/github-markdown-css/"

npm ag-psd "$AGPSD_VER"
mkdir -p "$VENDOR/ag-psd"
cp "$DL/ag-psd/x/package/dist/bundle.js" "$DL/ag-psd/x/package/LICENSE" "$VENDOR/ag-psd/"

# Office documents: Word (docx-preview, which needs JSZip) and spreadsheets (SheetJS; its current
# releases are published on its own CDN, not on npm; the "mini" build reads xlsx and ods).
# Not rtf.js: at 2 MB it weighs more than RTF is worth; app/office.js reads RTF itself.
npm jszip "$JSZIP_VER"
mkdir -p "$VENDOR/jszip"
cp "$DL/jszip/x/package/dist/jszip.min.js" "$DL/jszip/x/package/LICENSE.markdown" "$VENDOR/jszip/"

npm docx-preview "$DOCX_PREVIEW_VER"
mkdir -p "$VENDOR/docx-preview"
cp "$DL/docx-preview/x/package/dist/docx-preview.min.js" "$DL/docx-preview/x/package/LICENSE" "$VENDOR/docx-preview/"

fetch xlsx "https://cdn.sheetjs.com/xlsx-$SHEETJS_VER/xlsx-$SHEETJS_VER.tgz" "xlsx-$SHEETJS_VER.tgz"
mkdir -p "$VENDOR/xlsx"
cp "$DL/xlsx/x/package/dist/xlsx.mini.min.js" "$DL/xlsx/x/package/LICENSE" "$VENDOR/xlsx/"

# 3D models: three.js with its loaders and orbit controls (fflate is what the FBX and 3MF
# loaders unpack with).
npm three "$THREE_VER"
mkdir -p "$VENDOR/three"
H="$DL/three/x/package"
cp "$H/build/three.min.js" "$H/LICENSE" "$H/examples/js/controls/OrbitControls.js" "$H/examples/js/libs/fflate.min.js" "$VENDOR/three/"
for loader in OBJ MTL STL PLY GLTF FBX Collada 3MF TDS; do
  cp "$H/examples/js/loaders/${loader}Loader.js" "$VENDOR/three/"
done
cp "$H/examples/js/curves/NURBSCurve.js" "$H/examples/js/curves/NURBSUtils.js" "$VENDOR/three/"   # used by the FBX loader
cp "$H/examples/js/environments/RoomEnvironment.js" "$VENDOR/three/"   # soft light from all around, for shiny materials

cat > "$VENDOR/VERSIONS.txt" <<EOF
ace-builds $ACE_VER (BSD-3-Clause)
marked $MARKED_VER (MIT)
dompurify $DOMPURIFY_VER (MPL-2.0 OR Apache-2.0)
papaparse $PAPAPARSE_VER (MIT)
tabulator-tables $TABULATOR_VER (MIT)
github-markdown-css $GHMD_VER (MIT)
ag-psd $AGPSD_VER (MIT)
three $THREE_VER (MIT)
jszip $JSZIP_VER (MIT OR GPL-3.0-or-later)
docx-preview $DOCX_PREVIEW_VER (Apache-2.0)
xlsx (SheetJS) $SHEETJS_VER (Apache-2.0)
EOF
echo "vendor: $(du -sh "$VENDOR" | cut -f1) in $(find "$VENDOR" -type f | wc -l) files"
