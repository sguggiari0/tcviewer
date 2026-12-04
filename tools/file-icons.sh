#!/usr/bin/env bash
# Gives Total Commander's file lists the signs that the plugin's thumbnails of text and code
# files carry (Python, JSON, Markdown, ...), in place of the icons of whatever programs are
# installed. Total Commander takes an icon for a kind of file from its "internal associations"
# (wincmd.ini, section [Associations]: FilterN=<masks> and FilterN.icon=<icon file>); an entry
# with an icon alone changes the icon and nothing else: what opens the file stays as it is.
#
#     tools/file-icons.sh lines <icons folder> [<wincmd.ini>]   print the entries (numbered after those in the ini)
#     tools/file-icons.sh install [<wincmd.ini>]                add them, the icons being those of the installed plugin
#     tools/file-icons.sh remove [<wincmd.ini>]                 take them out again
#
# Without a path, the ini is %APPDATA%\GHISLER\wincmd.ini. Close Total Commander first. The ini
# is copied to <ini>.before-file-icons before it is changed. Kinds of file that already have an
# internal association of their own are left alone.
set -eu
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1
action="${1:-}"
[ "$action" = lines ] && { folder="${2:?the icons folder (a Windows path)}"; ini="${3:-}"; } || ini="${2:-$(cygpath -u "${APPDATA}")/GHISLER/wincmd.ini}"

# The entries: one per kind of file, with the sign it carries.
#   $1 the icons folder as Total Commander is to read it, $2 the ini to number after (may be empty)
entries() {
    ICONS="$1" LC_ALL=C awk '
        BEGIN { ORS = "\r\n"; icons = ENVIRON["ICONS"]; names["dockerfile"] = "Dockerfile"; names["makefile"] = "Makefile"; names["license"] = "LICENSE"; names["readme"] = "README"; names["changelog"] = "CHANGELOG" }
        FNR == 1 { file++ }
        file == 1 {   # app/app.js: the line that says which sign a kind of file carries
            if ($0 !~ /^const FILE_ICONS = /) next
            line = $0
            while (match(line, /[a-z0-9_]+: \x27[a-z0-9_]+\x27/)) {
                pair = substr(line, RSTART, RLENGTH); line = substr(line, RSTART + RLENGTH)
                split(pair, part, ": "); kind = part[1]; sign = substr(part[2], 2, length(part[2]) - 2)
                if (!(sign in count)) order[++signs] = sign
                wanted[sign, ++count[sign]] = (kind in names) ? names[kind] : "*." kind
            }
            next
        }
        {   # the ini: the masks that have an entry already, and the highest number in use
            sub(/\r$/, "")
            if ($0 ~ /^\[/) { inside = (tolower($0) == "[associations]"); next }
            if (!inside || $0 !~ /^Filter[0-9]+=/) next
            number = substr($0, 7, index($0, "=") - 7) + 0
            if (number > last) last = number
            list = tolower(substr($0, index($0, "=") + 1))
            gsub(/[ \t]/, "", list)
            total = split(list, mask, /[,;]/)
            for (i = 1; i <= total; i++) taken[mask[i]] = 1
        }
        END {
            for (s = 1; s <= signs; s++) {
                sign = order[s]
                for (i = 1; i <= count[sign]; i++) {   # one entry per mask: Total Commander takes the icon of an entry with a single mask only
                    if (tolower(wanted[sign, i]) in taken) continue
                    print "Filter" ++last "=" wanted[sign, i]
                    print "Filter" last ".icon=" icons "\\" sign ".ico"
                }
            }
        }' app/app.js ${2:+"$2"}
}

# Whether the ini can be changed here: plain bytes (ANSI or UTF-8), not UTF-16.
plain() { [ "$(head -c 2 "$1" | od -An -tx1 | tr -d ' \n')" != fffe ] && [ "$(head -c 2 "$1" | od -An -tx1 | tr -d ' \n')" != feff ]; }

case "$action" in
lines)
    entries "$folder" "$ini"
    ;;
install)
    [ -f "$ini" ] || { echo "no such file: $ini"; exit 1; }
    plain "$ini" || { echo "$ini is stored as UTF-16, which this script does not rewrite"; exit 1; }
    # The installed plugin: the folder of tcviewer.wlx64 as the ini names it, with its icons.
    plugin="$(tr -d '\r' < "$ini" | grep -ai '^[0-9]*=.*tcviewer\.wlx64$' | head -1 | sed 's/^[0-9]*=//; s/\\[^\\]*$//')"
    [ -n "$plugin" ] || { echo "the plugin is not installed in $ini (no tcviewer.wlx64 among the lister plugins)"; exit 1; }
    grep -qaiF "$plugin\\icons\\" "$ini" && { echo "the icons are in $ini already (tools/file-icons.sh remove takes them out)"; exit 0; }
    cp "$ini" "$ini.before-file-icons"
    entries "$plugin\\icons" "$ini" > build/file-icons.lines
    grep -qai '^\[Associations\]' "$ini" || printf '[Associations]\r\n' >> "$ini"
    LC_ALL=C awk 'BEGIN { ORS = "\r\n" } { sub(/\r$/, "") }
        function add(   line) { while ((getline line < "build/file-icons.lines") > 0) { sub(/\r$/, "", line); print line } }
        /^\[/ { if (inside) add(); inside = (tolower($0) == "[associations]") }
        { print }
        END { if (inside) add() }' "$ini.before-file-icons" > build/file-icons.ini
    grep -qai '^\[Associations\]' "$ini.before-file-icons" || { cat "$ini" build/file-icons.lines > build/file-icons.ini; }
    [ "$(wc -c < build/file-icons.ini)" -gt "$(wc -c < "$ini.before-file-icons")" ] || { echo "nothing was added"; exit 1; }
    cp build/file-icons.ini "$ini"
    echo "added $(grep -c '\.icon=' build/file-icons.lines) icons to $ini (the ini as it was: $ini.before-file-icons)"
    ;;
remove)
    [ -f "$ini" ] || { echo "no such file: $ini"; exit 1; }
    plain "$ini" || { echo "$ini is stored as UTF-16, which this script does not rewrite"; exit 1; }
    cp "$ini" "$ini.before-file-icons"
    # Out go the entries whose icon is one of the plugin's: FilterN and all FilterN.* / FilterN_* lines.
    LC_ALL=C awk 'BEGIN { ORS = "\r\n" } { sub(/\r$/, "") }
        NR == FNR { if (tolower($0) ~ /^filter[0-9]+\.icon=.*\\tcviewer\\icons\\[a-z0-9_]+\.ico$/ || tolower($0) ~ /^filter[0-9]+\.icon=.*\\icons\\[a-z0-9_]+\.ico$/ && tolower($0) ~ /tcviewer|tcplugin/) ours[substr($0, 1, index($0, ".") - 1)] = 1; next }
        { key = $0; sub(/[=._].*$/, "", key); if (key in ours && $0 ~ /^Filter[0-9]+[=._]/) next; print }' "$ini.before-file-icons" "$ini.before-file-icons" > build/file-icons.ini
    [ -s build/file-icons.ini ] || { echo "nothing was written"; exit 1; }
    cp build/file-icons.ini "$ini"
    echo "removed $(( ($(wc -l < "$ini.before-file-icons") - $(wc -l < "$ini")) / 2 )) icons from $ini (the ini as it was: $ini.before-file-icons)"
    ;;
*)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    ;;
esac
