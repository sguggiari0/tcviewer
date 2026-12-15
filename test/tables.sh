#!/usr/bin/env bash
# Checks the tables that text files are shown as (in the test harness, build first:
# ./build.sh test):
#   - the tables found in JSON texts, and the rows of CSV texts: the cases are in
#     test/table-cases.js. Whatever a text is like, all of it must be in what is shown.
#   - a JSON file that is mostly tables is shown as tables, any other as text; Table, Formatted
#     and Raw in the status bar choose, for all JSON files and for none by itself: Table chosen
#     on a file that is not mostly tables shows every JSON file as tables, until Formatted is
#     chosen; a text that cannot be read as JSON says why it is no table
#   - several tables are on tabs, what is in no table stands over them
#   - a CSV file with rows that are not as the others shows all of them, and marks them
#   - a JSON file that changes while its tables are shown stays as it is looked at, also
#     while it cannot be read (it is being written)
cd "$(dirname "$0")/.."
S="$(pwd -W | tr / '\\')\\test\\samples"
B="$(pwd -W | tr / '\\')\\build\\tables"
mkdir -p build/tables
printf '[{"a": 1}, {"a": ]\n' > build/tables/broken.json
awk 'BEGIN { printf "{\"rows\": ["; for (i = 0; i < 400; i++) printf "%s{\"id\": %d, \"name\": \"row %d\"}", i ? ", " : "", i, i; print "]}" }' > build/tables/changing.json
: > build/tables/out.txt   # what the harness says; emptied here, before anything looks into it

shown() { echo "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='$1'"; }
click() { echo "eval:([...document.querySelectorAll('#st-view button')].find(b=>b.textContent==='$1').click(),1)"; }
tab() { echo "eval:([...document.querySelectorAll('#sheets button')][$1].click(),1)"; }
anew="until:tcv.state.id>window.__id&&tcv.state.loadedId===tcv.state.id"   # the file was handed over once more, and is shown
view="[tcv.state.pane,[...document.querySelectorAll('#st-view button')].filter(b=>!b.hidden).map(b=>b.textContent+(b.classList.contains('on')?'*':'')).join('/'),tcv.state.info].join(' ')"
tabs="[...document.querySelectorAll('#sheets button')].map(b=>b.firstChild.textContent+(b.classList.contains('on')?'*':'')).join(',')+' | '+[...document.querySelectorAll('#notes span')].map(n=>n.textContent).join(',')"
cells="tcv.table.getData().slice(0,2).map(r=>Object.keys(r).filter(k=>/^[cn][0-9]+\$/.test(k)&&r[k]!==undefined).sort((a,b)=>a.slice(1)-b.slice(1)).map(k=>r[k]).join('|')).join(' ; ')"
holder="document.querySelector('#grid .tabulator-tableholder')"

bash test/run.sh 'size:1000,500' \
    "load:$S\\text\\ragged.csv" "$(shown ragged.csv)" "eval:'csv '+$view+' / '+document.querySelectorAll('#grid .tabulator-row.uneven').length+' marked'" \
    "eval:(localStorage.removeItem('json.table'),localStorage.removeItem('raw.json'),1)" \
    "next:$S\\code\\world.json" "$(shown world.json)" "eval:$(tr '\n' ' ' < test/table-cases.js)" \
    "eval:'tabular '+$view" "eval:'tabs '+$tabs" "eval:'cells '+$cells" \
    "$(tab 2)" "until:tcv.state.tableTitle==='enemies.*.drops'&&tcv.table&&tcv.table.built&&tcv.table.getDataCount()===3" "eval:'inner '+($tabs).split(' | ')[0]+' = '+$cells" \
    "next:$S\\code\\config.json" "$(shown config.json)" "eval:'plain '+$view" \
    "$(click Table)" "until:tcv.state.tabled" "eval:'asked '+$view+' = '+$cells" \
    "next:$S\\code\\minified.json" "$(shown minified.json)" "eval:'every '+$view" \
    "next:$S\\code\\events.jsonl" "$(shown events.jsonl)" "eval:'lines '+$view" \
    "$(click Formatted)" "until:tcv.state.pane==='editor'" "eval:'formatted '+$view+' '+tcv.editor.session.getLine(1).trim()" \
    "next:$S\\code\\world.json" "$(shown world.json)" "eval:'stays '+$view" \
    "$(click Raw)" "until:tcv.state.raw" "eval:'raw '+$view" \
    "$(click Table)" "until:tcv.state.tabled" "eval:'back '+$view" \
    "next:$S\\code\\config.json" "$(shown config.json)" "eval:'taken '+$view" \
    "next:$B\\broken.json" "$(shown broken.json)" "eval:'broken '+$view" \
    "$(click Table)" "wait:300" "eval:'why '+tcv.state.pane+' '+document.getElementById('st-flash').textContent" \
    "next:$B\\changing.json" "$(shown changing.json)&&tcv.state.tabled&&tcv.table.built&&tcv.table.getDataCount()===400" "eval:($holder.scrollTop=2000,1)" 'wait:200' \
    "eval:(window.__id=tcv.state.id,'READY half '+$holder.scrollTop)" "$anew" "eval:'half '+tcv.state.pane+' '+tcv.state.tabled+' '+$holder.scrollTop+' '+tcv.table.getDataCount()" \
    "eval:(window.__id=tcv.state.id,'READY whole')" "$anew" "wait:300" "eval:'whole '+tcv.state.pane+' '+tcv.state.tabled+' '+$holder.scrollTop+' '+tcv.table.getDataCount()" \
    close > build/tables/out.txt 2>&1 &
harness=$!
# The file changes while it is shown: once the harness says it is ready for that.
ready() { for _ in $(seq 150); do grep -q "READY $1" build/tables/out.txt 2>/dev/null && return; kill -0 $harness 2>/dev/null || return; sleep 0.2; done; }
ready half; head -c 3000 build/tables/changing.json > build/tables/half.tmp && cp build/tables/half.tmp build/tables/changing.json   # cut off in the middle: no JSON any more
ready whole; awk 'BEGIN { printf "{\"rows\": ["; for (i = 0; i < 500; i++) printf "%s{\"id\": %d, \"name\": \"row %d\"}", i ? ", " : "", i, i; print "]}" }' > build/tables/changing.json   # whole again, with more rows
wait $harness

out=$(sed -n 's/^  = "\(.*\)"$/\1/p' build/tables/out.txt | sed 's/\\"/"/g')
fail=0
check() {   # check <what> <expected>
    local got
    got=$(echo "$out" | sed -n "s/^$1 //p")
    [ "$got" = "$2" ] && [ -n "$got" ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %-9s %s\n' "$status" "$1" "${got:-nothing} (expected $2)"
}
cases=$(echo "$out" | grep -E '^(ok [0-9]+ cases|SHOWN|FAILED)')
case "$cases" in ok*) echo "ok   cases     ${cases#ok }" ;; *) echo "FAIL cases     ${cases:-no result}" | sed 's/ @@ /\n               /g'; fail=1 ;; esac
check csv "table Table*/Raw 11 rows × 6 columns, 3 rows with more or fewer cells / 3 marked"   # all rows and cells, the odd rows marked
check tabular "table Table*/Formatted/Raw 4 rows × 12 columns, table 1 of 3"                   # mostly tables: shown as tables
check tabs 'items*,enemies,enemies.*.drops | version 3,generated "2026-12-01T10:00:00Z"'       # its tables, and what is in none
check cells '0|1|Sword|epic|49.99|1.5|0|-3|12|1.10|["melee", "metal"] ; 1|2|Potion|common|1.25|0|0.5|2|0|1|[]'   # numbers as written, a column for each part of a vector and of an object
check inner "items,enemies,enemies.*.drops* = orc|0|1|0.05 ; orc|1|2|0.5"      # the tables inside the rows of a table
check plain "editor Table/Formatted*/Raw 22 lines"                                             # little of it is a table: shown as text
check asked "table Table*/Formatted/Raw 9 rows × 2 columns = name|tc-preview-samples ; version|1.0.0"   # asked for: what is in it, by its paths
check every "table Table*/Formatted/Raw 2 rows × 5 columns, table 1 of 2"                      # and with that, every JSON file is shown as tables: none has a way of its own
check lines "table Table*/Formatted/Raw 5 rows × 10 columns"                                   # one value to a line: a row each
check formatted 'editor Table/Formatted*/Raw 57 lines "time": "2026-12-01T10:00:00Z",'         # as text, set out in lines
check stays "editor Table/Formatted*/Raw 107 lines"                                            # which is then how JSON files are shown
check raw "editor Table/Formatted/Raw* 16 lines"
check back "table Table*/Formatted/Raw 4 rows × 12 columns, table 1 of 3"                      # Table, chosen on a file that is mostly tables
check taken "editor Table/Formatted*/Raw 22 lines"                                             # is tables for such files again, and text for the others
check broken "editor Table/Formatted*/Raw 7 lines"                                             # cannot be read as JSON: its text
check why 'editor No table: "]" where a value belongs (line 1, column 18)'
check half "table true 2000 400"                                                               # cut off while it is shown: the table stays
check whole "table true 2000 500"                                                              # whole again: its rows, where it was scrolled to
grep -E "TIMEOUT|^ *[0-9]+  page: .*error" build/tables/out.txt && fail=1
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
