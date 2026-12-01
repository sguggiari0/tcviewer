#!/usr/bin/env bash
# Runs everything in test/samples and test/preview_samples through the plugin (in the test
# harness, build first: ./build.sh test) and checks what it does with each item:
#
#   folders                                                 -> must be shown in the folder view
#   images (by extension)                                   -> must be shown in the image view
#   audio and video (AVI, WMV, MPEG as a still)             -> must be shown in the player view
#   PDF and HTML                                            -> must be shown as documents
#   Word, OpenDocument Text, PowerPoint, RTF                -> must be shown as pages
#   Excel, OpenDocument Spreadsheet                         -> must be shown as tables
#   fonts                                                   -> must be shown as a specimen
#   text (a UTF-16 BOM, or no NUL byte in the first 8 KB)   -> must be shown
#   anything else (archives, ...)                           -> must be declined, so that Total
#                                                              Commander shows it itself
#
# Nothing is played: the player only gets the file ready.
#
# plus a few made-up files that must be declined although their extension is one of ours, and
# that the page reported no script errors. Prints one line per item.
cd "$(dirname "$0")/.."
R="$(pwd -W | tr / '\\')"
IMAGES='png|apng|jpg|jpeg|jfif|gif|bmp|ico|webp|avif|svg|tif|tiff|heic|heif|jxr|wdp|psd|psb'
MEDIA='mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|mp4|m4v|webm|mov|mkv|ogv|avi|wmv|mpg|mpeg'

# Files that are not what their extension says.
mkdir -p build/corpus
echo "this is text, not a PNG" > build/corpus/not-an-image.png
echo "this is text, not a Photoshop file" > build/corpus/not-an-image.psd
echo "this is text, not a Word file" > build/corpus/not-a-document.docx
echo "this is text, not a font" > build/corpus/not-a-font.ttf
printf 'G@\0\020\0\0\0\0 binary, like an MPEG transport stream' > build/corpus/video.ts

# What the plugin must answer for an item (the start of the harness's result line).
expected() {
    local f="$1" name="${1##*/}" ext=""
    case "$name" in *.*) ext="${name##*.}" ;; esac
    if [ -d "$f" ]; then
        echo 'SHOWN "folder '
    elif [ "${f#build/corpus/}" != "$f" ]; then
        echo DECLINED
    elif echo "$ext" | grep -qiE "^($IMAGES)$"; then
        echo 'SHOWN "image '
    elif echo "$ext" | grep -qiE "^($MEDIA)$"; then
        echo 'SHOWN "media '
    elif echo "$ext" | grep -qiE "^(docx|docm|odt|pptx|rtf)$"; then
        echo 'SHOWN "office '
    elif echo "$ext" | grep -qiE "^(xlsx|xlsm|ods)$"; then
        echo 'SHOWN "table '
    elif echo "$ext" | grep -qiE "^(ttf|otf|woff|woff2)$"; then
        echo 'SHOWN "font '
    elif echo "$ext" | grep -qiE "^(pdf|html|htm|xhtml)$"; then
        echo 'SHOWN "document '
    elif head -c 2 "$f" | od -An -tx1 | grep -qE "ff fe|fe ff"; then
        echo SHOWN
    elif [ "$(head -c 5 "$f" | tr -d '\0')" != "%PDF-" ] && ! head -c 8192 "$f" | grep -qaP '\x00'; then
        echo SHOWN
    else
        echo DECLINED
    fi
}

mapfile -t items < <({ find test/samples test/preview_samples build/corpus -type f; find test/preview_samples -type d; } | sort)
actions=()
for f in "${items[@]}"; do
    path="$R\\${f//\//\\}"
    [ -d "$f" ] && path="$path\\"   # as Total Commander passes a folder
    actions+=("view:$path")
done

out=$(bash test/run.sh "${actions[@]}" close)
fail=0
for f in "${items[@]}"; do
    path="$R\\${f//\//\\}"
    [ -d "$f" ] && path="$path\\"
    # The result line that follows this item's "> view:" line.
    result=$(echo "$out" | grep -F -x -A1 "> view:$path" | tail -1 | sed 's/^  //')
    case "$result" in "$(expected "$f")"*) status=ok ;; *) status=FAIL; fail=1 ;; esac
    printf '%-4s %-46s %s\n' "$status" "${f#test/}$([ -d "$f" ] && echo /)" "${result//\"/}"
done
errors=$(echo "$out" | grep -c "page: .*error")
echo "$out" | grep "page: .*error"
echo "${#items[@]} items, script errors: $errors, $([ $fail = 0 ] && [ "$errors" = 0 ] && echo PASS || echo FAIL)"
[ $fail = 0 ] && [ "$errors" = 0 ]
