#!/usr/bin/env bash
# Checks that an OBJ model finds its material libraries and their textures however they are
# named (in the test harness, build first: ./build.sh test). Makes the cases in build/mtl:
#
#   a  the library in another folder (../), its texture with ../ relative to the library
#   b  the same with backslashes
#   c  a texture statement with options (-s, -o) and a name with spaces
#   d  a whole path that does not exist (where the file lay on another machine); the picture
#      lies next to the library
#   e  a whole path that exists
#   f  a library whose name has a space in it
#   g  two libraries on one mtllib line
#
# Each must end up with its material carrying a texture whose picture arrived.
cd "$(dirname "$0")/.."
T=build/mtl
rm -rf $T
mkdir -p $T/materials $T/textures "$T/my textures" $T/model/sub
cp test/samples/models/checker.png $T/textures/checker.png
cp test/samples/models/checker.png "$T/my textures/wood grain.png"
cp test/samples/models/checker.png $T/model/sub/stale.png
model() {   # model <name> <the rest of its mtllib line>
    { printf 'mtllib %s\n' "$2"; printf 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\nusemtl M\nf 1/1 2/2 3/3 4/4\n'; } > "$T/model/$1.obj"
}
library() {   # library <file> <the texture as it names it>
    printf 'newmtl M\nKd 1 1 1\nmap_Kd %s\n' "$2" > "$1"
}
model a '../materials/a.mtl';      library $T/materials/a.mtl '../textures/checker.png'
model b '..\materials\b.mtl';      library $T/materials/b.mtl '..\textures\checker.png'
model c 'c.mtl';                   library $T/model/c.mtl '-s 2 2 1 -o 0 0 0 ../my textures/wood grain.png'
model d 'sub/d.mtl';               library $T/model/sub/d.mtl 'D:\old\project\tex\stale.png'
model e 'e.mtl';                   library $T/model/e.mtl "$(cygpath -w "$(pwd)/$T/textures/checker.png")"
model f 'my lib.mtl';              library "$T/model/my lib.mtl" '../textures/checker.png'
model g 'none.mtl g.mtl';          library $T/model/g.mtl '../textures/checker.png'
printf 'newmtl Other\nKd 1 0 0\n' > $T/model/none.mtl

CHECK="(()=>{const out=[];tcv.model.root.traverse(n=>{for(const m of [].concat(n.userData.material||[])){const i=m.map&&m.map.image;out.push(m.map?(i&&i.width?'texture':'texture missing'):'no texture')}});return out.join(', ')||'no materials'})()"
actions=()
for n in a b c d e f g; do actions+=("view:@B\\mtl\\model\\$n.obj" "wait:1500" "eval:'$n '+$CHECK"); done
out=$(bash test/run.sh "${actions[@]}" close 2>&1 | sed -n 's/^  = "\(.*\)"$/\1/p')
fail=0
for n in a b c d e f g; do
    result=$(echo "$out" | sed -n "s/^$n //p")
    [ "$result" = texture ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %s.obj  %s\n' "$status" "$n" "${result:-not shown}"
done
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
