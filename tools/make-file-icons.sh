#!/usr/bin/env bash
# Makes the icons of kinds of file for Total Commander's file lists (see file-icons.sh):
#
#   icons/<sign>.ico   a sheet of paper with the sign of a kind on it, 16 to 48 pixels: the signs in
#                      app/vendor/file-icons, the ones the thumbnails of such files carry
#   icons/empty.ico    a blank sheet, faded: no kind of file carries it; it is there to be given to
#                      files that are to stand back (an association of one's own in wincmd.ini)
#   icons/kinds.txt    which kinds of file carry which sign: "<mask> <sign>" per line
#
# The page draws them, in the test harness: build first (./build.sh test), and again afterwards
# (the build puts the icons into the plugin's folder).
#
#     tools/make-file-icons.sh
#
# The results are kept in the tree; run again after changing FILE_SIGNS in app/app.js and
# tools/fetch-deps.sh.
set -u
cd "$(dirname "$0")/.."
mkdir -p icons
rm -f icons/*.ico icons/kinds.txt
names=($(grep -o "^const FILE_SIGNS = .*" app/app.js | grep -o "[a-z0-9_'-]*: '" | tr -d "': "))   # the signs and shapes app/app.js names
names+=(empty)   # and the icon that stands for no kind (FILE_BASES in app/app.js)
actions=('view:@S\text\plain.txt' 'wait:500' "eval:'kinds '+tcv.fileMasks().split(String.fromCharCode(10)).join(';')")
for n in "${names[@]}"; do
    actions+=("until:(window.__icons=window.__icons||{},window.__icons['$n']===undefined&&(window.__icons['$n']=null,tcv.iconFile('$n').then(text=>{window.__icons['$n']=text||'-'})),!!window.__icons['$n'])")
    actions+=("eval:'$n '+window.__icons['$n']")
done
made=0
while read -r name data; do
    if [ "$name" = kinds ]; then
        echo "$name $data" | sed 's/^kinds //' | tr ';' '\n' > icons/kinds.txt
    elif [ "$data" = "-" ]; then
        echo "no sign: $name"
    else
        echo "$data" | base64 -d > "icons/$name.ico" && made=$((made + 1))
    fi
done < <(bash test/run.sh "${actions[@]}" close | sed -n 's/^  = "\(.*\)"$/\1/p')
echo "made $made of ${#names[@]} icons and $(wc -l < icons/kinds.txt) kinds in icons/ ($(du -sh icons | cut -f1))"
