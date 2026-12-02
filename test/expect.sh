# Sourced by the tests: what the plugin must do with a file or folder.
IMAGES='png|apng|jpg|jpeg|jfif|gif|bmp|ico|webp|avif|svg|tif|tiff|heic|heif|jxr|wdp|psd|psb'
MEDIA='mp3|wav|flac|ogg|oga|opus|m4a|aac|weba|mp4|m4v|webm|mov|mkv|ogv|avi|wmv|mpg|mpeg'
MATERIALS='mtl'
MODELS='blocks.csv|map.csv|obj|stl|ply|gltf|glb|fbx|dae|3mf|3ds|usd|usda|usdc|usdz|x3d|x|wrl|step|stp'
PROGRAMS='exe|dll|sys|ocx|cpl|scr|wlx|wlx64'
ARCHIVES='zip|cbz|jar|7z|rar|tar|gz|tgz|bz2|xz|cab|iso'

# expected <path>: the start of the harness's result line for the item, "DECLINED" if the plugin
# must leave it to Total Commander (little is: any other binary file is shown as a dump).
# Files under build/corpus/ are fakes (not what their extension
# says) and must be declined.
expected() {
    local f="$1" name="${1##*/}" ext=""
    case "$name" in *.blocks.csv) ext=blocks.csv ;; *.map.csv) ext=map.csv ;; *.*) ext="${name##*.}" ;; esac
    if [ -d "$f" ]; then
        echo 'SHOWN "folder '
    elif [ "${f#build/corpus/}" != "$f" ]; then
        echo DECLINED
    elif echo "$ext" | grep -qiE "^($IMAGES)$"; then
        echo 'SHOWN "image '
    elif echo "$ext" | grep -qiE "^($MEDIA)$"; then
        echo 'SHOWN "media '
    elif echo "$ext" | grep -qiE "^($MATERIALS)$"; then
        echo 'SHOWN "material '
    elif echo "$ext" | grep -qiE "^($MODELS)$"; then
        echo 'SHOWN "model '
    elif echo "$ext" | grep -qiE "^($PROGRAMS)$"; then
        echo 'SHOWN "program '
    elif echo "$ext" | grep -qiE "^($ARCHIVES)$"; then
        echo 'SHOWN "archive '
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
    elif echo "$ext" | grep -qiE "^(wma|mid|midi|asf|3gp|flv|vob|m2ts|mts|ts)$"; then
        echo DECLINED   # binary, and of a kind Total Commander plays itself
    else
        echo 'SHOWN "binary '
    fi
}

# Real files of kinds the samples lack: a program, and archives that are not zip files.
make_extras() {   # make_extras <folder>
    mkdir -p "$1"
    cp "$(cygpath -u "$SYSTEMROOT")/notepad.exe" "$1/"
    local out; out="$(cygpath -w "$PWD/$1")"   # a Windows path: tar.exe is not an MSYS program
    (cd test/samples && "$(cygpath -S)/tar.exe" -a -cf "$out\samples.7z" text/*.md code/*.py && "$(cygpath -S)/tar.exe" -czf "$out\samples.tar.gz" text/*.md code/*.py)
}
