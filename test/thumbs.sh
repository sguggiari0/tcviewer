#!/usr/bin/env bash
# Checks the small pictures the plugin hands Total Commander for its thumbnail view (in the
# test harness, build first: ./build.sh test):
#   - a picture is in it whole: its outermost pixels (the pictures in test/thumbs have a red
#     line around them, a green one inside that and a blue one inside that) are the edges of
#     the thumbnail, on all four sides
#   - a picture smaller than the thumbnail is not enlarged
#   - a photo that says how it is to be turned is turned
#   - a 3D model is in the picture with all of it, with room around, and fills it in one direction
cd "$(dirname "$0")/.."
T="$(pwd -W | tr / '\\')\\test\\thumbs"
S="$(pwd -W | tr / '\\')\\test\\samples"
out=$(bash test/run.sh "thumb:$T\\border-129x97.png,128,128" "thumb:$T\\border-200x120.png,128,128" "thumb:$T\\border-64x64.png,128,128" "thumb:$T\\turned-6.jpg,128,128" \
    "thumb:$S\\models\\scene.glb,128,128" "thumb:$S\\models\\rigged.gltf,128,128" "thumb:$S\\models\\scene.obj,128,128" "thumb:$S\\models\\scene.stl,200,100" \
    "thumb:$S\\models\\scene.fbx,96,160" 2>&1)

fail=0
say() { printf '%-4s %-20s %s\n' "$1" "$2" "$3"; [ "$1" = ok ] || fail=1; }
line() { echo "$out" | grep -A1 -F "$1," | sed -n 2p | sed 's/^ *//'; }   # what the harness says of this file's thumbnail

# picture <file> <size> [red]: the thumbnail is of that size; red: with the red line on all four sides.
picture() {
    local got
    got=$(line "$1")
    if echo "$got" | awk -v size="$2" -v red="${3:-}" '{
            split($0, part, "; ")
            ok = part[1] == "thumb " size
            n = split(part[2], word, " ")   # edges top AARRGGBB right AARRGGBB bottom AARRGGBB left AARRGGBB
            for (i = 3; red && i <= n; i += 2) {
                r = strtonum("0x" substr(word[i], 3, 2)); g = strtonum("0x" substr(word[i], 5, 2)); b = strtonum("0x" substr(word[i], 7, 2))
                if (!(r >= 144 && r > g && b <= 32)) ok = 0
            }
            exit !ok
        }'; then say ok "$1" "$got"; else say FAIL "$1" "${got:-nothing} (expected $2${3:+, with red edges})"; fi
}

# model <file> <width> <height>: nothing is drawn at the edges, and the model fills most of the width or of the height.
model() {
    local got
    got=$(line "$1")
    if echo "$got" | awk -v w="$2" -v h="$3" '{
            split($0, part, "; ")
            ok = part[1] == "thumb " w "x" h && part[2] == "edges top 00000000 right 00000000 bottom 00000000 left 00000000"
            split(part[4], word, /[ ,]/)   # drawn on x0,y0 to x1,y1
            x0 = word[3] + 0; y0 = word[4] + 0; x1 = word[6] + 0; y1 = word[7] + 0
            if (!(x0 >= 1 && y0 >= 1 && x1 <= w - 2 && y1 <= h - 2)) ok = 0
            if (!(x1 - x0 + 1 >= 0.85 * w || y1 - y0 + 1 >= 0.85 * h)) ok = 0
            exit !ok
        }'; then say ok "$1" "$got"; else say FAIL "$1" "${got:-nothing} (expected all of the model inside ${2}x$3, filling one direction)"; fi
}

picture border-129x97.png 128x96 red    # hardly smaller: every line of pixels still counts
picture border-200x120.png 128x77 red   # two thirds: the edge is mostly the red line
picture border-64x64.png 64x64 red      # smaller than the thumbnail: as it is
picture turned-6.jpg 80x128             # 800 x 500 in the file, to be turned a quarter
model scene.glb 128 128
model rigged.gltf 128 128               # tall and narrow
model scene.obj 128 128
model scene.stl 200 100
model scene.fbx 96 160
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
