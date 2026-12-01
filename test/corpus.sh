#!/usr/bin/env bash
# Runs every file in test/samples and test/preview_samples through the plugin (in the test
# harness, build first: ./build.sh test) and checks what it does with each:
#
#   text (a UTF-16 BOM, or no NUL byte in the first 8 KB and not a PDF)  -> must be shown
#   anything else (images, audio, video, archives, ...)  -> must be declined, so that Total
#                                                           Commander shows it itself
#
# and that the page reported no script errors. Prints one line per file.
cd "$(dirname "$0")/.."
R="$(pwd -W | tr / '\\')"

mapfile -t files < <(find test/samples test/preview_samples -type f | sort)
actions=()
for f in "${files[@]}"; do actions+=("view:$R\\${f//\//\\}"); done

out=$(bash test/run.sh "${actions[@]}" close)
fail=0
for i in "${!files[@]}"; do
    f="${files[$i]}"
    # The result line that follows this file's "> view:" line.
    result=$(echo "$out" | grep -F -A1 "> view:$R\\${f//\//\\}" | tail -1 | sed 's/^  //')
    if head -c 2 "$f" | od -An -tx1 | grep -qE "ff fe|fe ff"; then
        expect=SHOWN
    elif [ "$(head -c 5 "$f" | tr -d '\0')" != "%PDF-" ] && ! head -c 8192 "$f" | grep -qaP '\x00'; then
        expect=SHOWN
    else
        expect=DECLINED
    fi
    case "$result" in "$expect"*) status=ok ;; *) status=FAIL; fail=1 ;; esac
    printf '%-4s %-46s %s\n' "$status" "${f#test/}" "${result//\"/}"
done
errors=$(echo "$out" | grep -c "page: .*error")
echo "$out" | grep "page: .*error"
echo "${#files[@]} files, script errors: $errors, $([ $fail = 0 ] && [ "$errors" = 0 ] && echo PASS || echo FAIL)"
[ $fail = 0 ] && [ "$errors" = 0 ]
