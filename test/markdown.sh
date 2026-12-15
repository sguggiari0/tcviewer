#!/usr/bin/env bash
# Checks what the Markdown preview makes of HTML written into a file (in the test harness, build
# first: ./build.sh test): a stray tag, a comment that never ends and the like must not make
# what follows them disappear, and HTML that is meant as HTML must go on working. The cases are
# in test/markdown-cases.js. Also checks that a long file is shown to its last line.
cd "$(dirname "$0")/.."
mkdir -p build/markdown
# A long file: 1,500 sections of several kinds of content, some 13,500 lines.
awk 'BEGIN {
    print "# Long document\n"
    for (s = 1; s <= 1500; s++) printf "## Section %d\n\nWords of section %d.\n\n- item\n\n```js\nreturn %d;\n```\n", s, s, s
    print "\nLAST LINE OF THE FILE"
}' > build/markdown/long.md
LAST="(()=>{const p=document.getElementById('preview'),a=document.getElementById('article');p.scrollTop=1e9;const r=a.lastElementChild.getBoundingClientRect(),v=p.getBoundingClientRect();return 'long '+a.lastElementChild.textContent+', '+document.getElementById('st-info').textContent.split(',').slice(0,2).join('')+', '+(r.bottom<=v.bottom+1?'in view':'out of view')})()"
out=$(bash test/run.sh 'size:900,700' 'load:@B\markdown\long.md' "until:tcv.state.loadedId===tcv.state.id&&tcv.state.pane==='preview'" "eval:$LAST" \
    'next:@S\text\guide.md' "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='guide.md'" "eval:$(tr '\n' ' ' < test/markdown-cases.js)" close 2>&1)
fail=0
long=$(echo "$out" | sed -n 's/^  = "long \(.*\)"$/\1/p')
want="LAST LINE OF THE FILE, $(( $(wc -l < build/markdown/long.md) + 1 )) lines, in view"
[ "$long" = "$want" ] && echo "ok   long file: $long" || { echo "FAIL long file: ${long:-nothing} (expected: $want)"; fail=1; }
cases=$(echo "$out" | sed -n 's/^  = "\(ok [0-9]* cases\|FAILED .*\)"$/\1/p')
case "$cases" in ok*) echo "ok   HTML in Markdown: ${cases#ok }" ;; *) echo "FAIL HTML in Markdown: ${cases:-no result}" | sed 's/; /\n       /g'; fail=1 ;; esac
errors=$(echo "$out" | grep -cE "^ *[0-9]+  page: .*error")
echo "$out" | grep -E "^ *[0-9]+  page: .*error"
[ $fail = 0 ] && [ "$errors" = 0 ] && echo PASS || echo FAIL
[ $fail = 0 ] && [ "$errors" = 0 ]
