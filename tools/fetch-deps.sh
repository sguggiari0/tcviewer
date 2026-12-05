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
THREE_VER=0.187.0
OCCT_VER=0.0.23
JSZIP_VER=3.10.2
DOCX_PREVIEW_VER=0.4.1
SHEETJS_VER=0.20.3
MATERIAL_ICONS_VER=5.40.0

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

# 3D models: three.js with the loaders used, the orbit controls and what those import. three.js
# comes as modules that import each other as 'three', which a browser only understands with
# an import map; here the references are rewritten to relative paths instead.
npm three "$THREE_VER"
H="$DL/three/x/package"
mkdir -p "$VENDOR/three"
cp "$H/build/three.module.js" "$H/build/three.core.js" "$H/LICENSE" "$VENDOR/three/"
for f in controls/OrbitControls.js curves/NURBSCurve.js curves/NURBSUtils.js environments/RoomEnvironment.js \
         libs/chevrotain.module.min.js libs/fflate.module.js utils/BufferGeometryUtils.js utils/SkeletonUtils.js \
         loaders/3MFLoader.js loaders/ColladaLoader.js loaders/EXRLoader.js loaders/FBXLoader.js loaders/GLTFLoader.js \
         loaders/MTLLoader.js loaders/OBJLoader.js loaders/PLYLoader.js loaders/STLLoader.js loaders/TDSLoader.js \
         loaders/TGALoader.js loaders/USDLoader.js loaders/VRMLLoader.js \
         loaders/collada/ColladaComposer.js loaders/collada/ColladaParser.js \
         loaders/usd/USDAParser.js loaders/usd/USDCParser.js loaders/usd/USDComposer.js; do
  mkdir -p "$VENDOR/three/jsm/$(dirname "$f")"
  up="$(dirname "$f" | sed 's|[^/]*|..|g')/.."   # from the file's folder back to vendor/three
  sed "s|from 'three'|from '$up/three.module.js'|" "$H/examples/jsm/$f" > "$VENDOR/three/jsm/$f"
done
# Patch: the reader of binary USD files does not know that vectors of doubles (and of half
# floats) whose components are small whole numbers are stored in place, as vectors of floats
# are; it hands back a bare number for them, and a file with such a position fails to load.
sed -i -e 's/^\(\s*\)case TypeEnum\.Vec2i: {$/\1case TypeEnum.Vec2d:\n&/' \
       -e 's/^\(\s*\)case TypeEnum\.Vec3i: {$/\1case TypeEnum.Vec3d:\n\1case TypeEnum.Vec3h:\n&/' \
       -e 's/^\(\s*\)case TypeEnum\.Vec4i: {$/\1case TypeEnum.Vec4d:\n\1case TypeEnum.Vec4h:\n&/' \
       "$VENDOR/three/jsm/loaders/usd/USDCParser.js"
grep -q "case TypeEnum.Vec3h:$" "$VENDOR/three/jsm/loaders/usd/USDCParser.js"   # the patch must have found its place
# Patch: texture coordinates given per corner of a face ("faceVarying") are mistaken for
# coordinates per point when a mesh happens to have as many points as corners (a single
# quad, say), which shears the texture. Per corner is what exporters write: prefer it.
sed -i 's/} else if ( indices \&\& uvs\.length \/ 2 === points\.length \/ 3 ) {/} else if ( indices \&\& uvs.length \/ 2 === points.length \/ 3 \&\& ! ( triPattern \&\& uvs.length \/ 2 === numFaceVertices ) ) {/' \
    "$VENDOR/three/jsm/loaders/usd/USDComposer.js"
grep -q "! ( triPattern && uvs.length / 2 === numFaceVertices )" "$VENDOR/three/jsm/loaders/usd/USDComposer.js"
# Patch: the 3D Studio loader takes the points of a mesh to be in scene coordinates and its
# matrix to say where the object's own axes are. Some exporters (Blender's) write the points
# relative to the object instead; then every object ended up at the origin. Which it is shows
# in where the points lie: around the place the matrix names, or around the origin.
sed -i 's/^\(\s*\)geometry\.applyMatrix4( inverse );$/\1geometry.computeBoundingSphere();\n\1const tcvPlace = new Vector3( values[ 9 ], values[ 10 ], values[ 11 ] ), tcvMiddle = geometry.boundingSphere.center;\n\1if ( tcvMiddle.distanceTo( tcvPlace ) <= tcvMiddle.length() ) geometry.applyMatrix4( inverse );\n\1else matrix.set( values[ 0 ], values[ 3 ], values[ 6 ], values[ 9 ], values[ 1 ], values[ 4 ], values[ 7 ], values[ 10 ], values[ 2 ], values[ 5 ], values[ 8 ], values[ 11 ], 0, 0, 0, 1 );   \/\/ the matrix as it is in the file, like the points/' "$VENDOR/three/jsm/loaders/TDSLoader.js"
grep -q "tcvPlace" "$VENDOR/three/jsm/loaders/TDSLoader.js"
grep -q "Vector3," "$VENDOR/three/jsm/loaders/TDSLoader.js" || sed -i '0,/^import {$/s//import {\n\tVector3,/' "$VENDOR/three/jsm/loaders/TDSLoader.js"

# STEP files (CAD): OpenCascade's reader compiled to WebAssembly. Large (7 MB); loaded only for
# such a file, in a worker.
npm occt-import-js "$OCCT_VER"
mkdir -p "$VENDOR/occt"
O="$DL/occt-import-js/x/package"
cp "$O/dist/occt-import-js.js" "$O/dist/occt-import-js.wasm" "$O"/LICENSE* "$VENDOR/occt/"

# Thumbnails of text and code files: a sheet of paper with the sign of the language on it.
# The signs are those of the Material Icon Theme (one style for all languages); only the
# ones app/app.js names (FILE_SIGNS) are taken.
npm material-icon-theme "$MATERIAL_ICONS_VER"
mkdir -p "$VENDOR/file-icons"
M="$DL/material-icon-theme/x/package"
cp "$M"/LICENSE* "$VENDOR/file-icons/"
for icon in $(grep -o "^const FILE_SIGNS = .*" "$ROOT/app/app.js" | grep -o "[a-z0-9_'-]*: '" | tr -d "': " | sort -u); do
  if [ -f "$M/icons/$icon.svg" ]; then cp "$M/icons/$icon.svg" "$VENDOR/file-icons/"; fi   # a name that is no icon of the pack is a shape the page draws itself
done

cat > "$VENDOR/VERSIONS.txt" <<EOF
ace-builds $ACE_VER (BSD-3-Clause)
marked $MARKED_VER (MIT)
dompurify $DOMPURIFY_VER (MPL-2.0 OR Apache-2.0)
papaparse $PAPAPARSE_VER (MIT)
tabulator-tables $TABULATOR_VER (MIT)
github-markdown-css $GHMD_VER (MIT)
ag-psd $AGPSD_VER (MIT)
three $THREE_VER (MIT)
occt-import-js $OCCT_VER (LGPL-2.1; OpenCascade Technology)
jszip $JSZIP_VER (MIT OR GPL-3.0-or-later)
docx-preview $DOCX_PREVIEW_VER (Apache-2.0)
xlsx (SheetJS) $SHEETJS_VER (Apache-2.0)
material-icon-theme $MATERIAL_ICONS_VER (MIT)
EOF
echo "vendor: $(du -sh "$VENDOR" | cut -f1) in $(find "$VENDOR" -type f | wc -l) files"
