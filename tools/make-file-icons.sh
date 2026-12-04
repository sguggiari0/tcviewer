#!/usr/bin/env bash
# Makes icons/<sign>.ico (16 to 32 pixels) from the signs in app/vendor/file-icons, the ones the
# thumbnails of text and code files carry. Total Commander's file lists can show them too
# (tools/file-icons.sh). The page draws them, in the test harness: build first (./build.sh test).
#
#     tools/make-file-icons.sh
#
# The results are kept in the tree; run again after changing FILE_ICONS in app/app.js and
# tools/fetch-deps.sh.
set -u
cd "$(dirname "$0")/.."
mkdir -p icons
names=()
for f in app/vendor/file-icons/*.svg; do n="${f##*/}"; names+=("${n%.svg}"); done
actions=('view:@S\text\plain.txt' 'wait:500')
for n in "${names[@]}"; do
    actions+=("until:(window.__icons=window.__icons||{},window.__icons['$n']===undefined&&(window.__icons['$n']=null,tcv.iconFile('$n').then(text=>{window.__icons['$n']=text||'-'})),!!window.__icons['$n'])")
    actions+=("eval:'$n '+window.__icons['$n']")
done
made=0
while read -r name data; do
    [ "$data" = "-" ] && { echo "no sign: $name"; continue; }
    echo "$data" | base64 -d > "icons/$name.ico" && made=$((made + 1))
done < <(bash test/run.sh "${actions[@]}" close | sed -n 's/^  = "\([a-z0-9_]* [A-Za-z0-9+\/=-]*\)"$/\1/p')
echo "made $made of ${#names[@]} icons in icons/ ($(du -sh icons | cut -f1))"
