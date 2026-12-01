#!/usr/bin/env bash
# Runs every file in test/samples and test/preview_samples through the plugin (in the test
# harness, build first: ./build.sh test) and checks what it does with each:
#
#   images (by extension)                                   -> must be shown in the image view
#   text (a UTF-16 BOM, or no NUL byte in the first 8 KB    -> must be shown
#         and not a PDF)
#   anything else (audio, video, archives, documents, ...)  -> must be declined, so that Total
#                                                              Commander shows it itself
#
# plus a few made-up files that must be declined although their extension is one of ours, and
# that the page reported no script errors. Prints one line per file.
cd "$(dirname "$0")/.."
R="$(pwd -W | tr / '\\')"
IMAGES='png|apng|jpg|jpeg|jfif|gif|bmp|ico|webp|avif|svg|tif|tiff|heic|heif|jxr|wdp|psd|psb'

# Files that are not what their extension says.
mkdir -p build/corpus
echo "this is text, not a PNG" > build/corpus/not-an-image.png
echo "this is text, not a Photoshop file" > build/corpus/not-an-image.psd
printf 'G@\0\020\0\0\0\0 binary, like an MPEG transport stream' > build/corpus/video.ts

mapfile -t files < <(find test/samples test/preview_samples build/corpus -type f | sort)
actions=()
for f in "${files[@]}"; do actions+=("view:$R\\${f//\//\\}"); done

out=$(bash test/run.sh "${actions[@]}" close)
fail=0
for f in "${files[@]}"; do
    # The result line that follows this file's "> view:" line.
    result=$(echo "$out" | grep -F -A1 "> view:$R\\${f//\//\\}" | tail -1 | sed 's/^  //')
    name="${f##*/}"
    ext=""; case "$name" in *.*) ext="${name##*.}" ;; esac
    if [ "${f#build/corpus/}" != "$f" ]; then
        expect=DECLINED
    elif echo "$ext" | grep -qiE "^($IMAGES)$"; then
        expect='SHOWN "image '
    elif head -c 2 "$f" | od -An -tx1 | grep -qE "ff fe|fe ff"; then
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
