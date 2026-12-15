#!/usr/bin/env bash
# Checks the ways a 3D model is drawn (in the test harness, build first: ./build.sh test):
#   - which are on offer: Textured and Textured wire only for a model with materials, Lit
#     only with lights of the file's own
#   - Solid wire and Textured wire draw the surfaces as Solid and Textured do, and the lines
#     of the wireframe over them, for which the surfaces stand back a little; in the other
#     ways they do not
#   - what is chosen is how all models are drawn; a model without materials is drawn plain
#     where Textured was chosen, and plain with its lines where Textured wire was
cd "$(dirname "$0")/.."
M="$(pwd -W | tr / '\\')\\test\\samples\\models"

shown() { echo "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='$1'&&!!tcv.model"; }
pick() { echo "eval:(document.getElementById('st-model').click(),[...document.querySelectorAll('#st-menu div')].find(entry=>entry.textContent==='$1').click(),1)"; }
# The ways on offer, the one that is on marked; and what the status bar calls it.
menu="(()=>{const button=document.getElementById('st-model');button.click();const names=[...document.querySelectorAll('#st-menu div')].map(entry=>entry.textContent+(entry.classList.contains('on')?'*':'')).join('/');button.click();return names+' ('+button.textContent+')'})()"
# One picture is drawn and counted: whether there are surfaces in it (triangles), whether there
# are the lines of a wireframe (many lines), whether the surfaces stand back for lines, and
# what the surfaces are drawn with (the model's own materials, plain grey, or the wireframe's).
draw="eval:(()=>{const info=tcv.model.renderer.info;info.autoReset=false;info.reset();tcv.model.draw();return 1})()"
drawn="(()=>{const info=tcv.model.renderer.info,meshes=[];tcv.model.root.traverse(node=>{if(node.isMesh)meshes.push(node)});const with_=[].concat(meshes[0].material)[0];\
const said=[info.render.triangles>100?'surfaces':'none',info.render.lines>1000?'lines':'few',with_.polygonOffset?'back':'level',with_===tcv.model.solid?'plain':with_===tcv.model.wire?'wires':'own'].join(' ');info.autoReset=true;return said})()"

out=$(bash test/run.sh 'size:900,560' "load:$M\\scene.obj" "$(shown scene.obj)" "eval:(localStorage.setItem('model.mode','textured'),1)" \
    "next:$M\\scene.glb" "$(shown scene.glb)" 'wait:500' "eval:'offered '+$menu" "$draw" 'wait:300' "eval:'textured '+$drawn" \
    "$(pick 'Textured wire')" "$draw" 'wait:300' "eval:'lined '+$menu+' '+$drawn" \
    "next:$M\\scene.stl" "$(shown scene.stl)" 'wait:400' "$draw" 'wait:300' "eval:'plain '+$menu+' '+$drawn" \
    "next:$M\\scene.fbx" "$(shown scene.fbx)" 'wait:400' "eval:'lights '+$menu" \
    "$(pick 'Solid wire')" "$draw" 'wait:300' "eval:'grey '+$menu+' '+$drawn" \
    "$(pick Textured)" "$draw" 'wait:300' "eval:'back '+$menu+' '+$drawn" \
    "next:$M\\scene.stl" "$(shown scene.stl)" 'wait:400' "eval:'none '+$menu" \
    "$(pick Wire)" "$draw" 'wait:300' "eval:'wire '+$drawn" \
    "$(pick Solid)" "$draw" 'wait:300' "eval:'solid '+$drawn" \
    "eval:(localStorage.removeItem('model.mode'),1)" close 2>&1)   # (the other tests find models drawn as they are at first)

values=$(echo "$out" | sed -n 's/^  = "\(.*\)"$/\1/p')
fail=0
check() {   # check <what> <expected>
    local got
    got=$(echo "$values" | sed -n "s/^$1 //p")
    [ "$got" = "$2" ] && [ -n "$got" ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %-8s %s\n' "$status" "$1" "${got:-nothing} (expected $2)"
}
check offered "Wire/Solid/Solid wire/Textured*/Textured wire (Textured)"                                 # a model with materials and no lights of its own
check textured "surfaces few level own"
check lined "Wire/Solid/Solid wire/Textured/Textured wire* (Textured wire) surfaces lines back own"      # its surfaces, and its lines over them
check plain "Wire/Solid/Solid wire* (Solid wire) surfaces lines back plain"                              # the next model has no materials: plain, with its lines
check lights "Wire/Solid/Solid wire/Textured/Textured wire*/Lit (Textured wire)"                         # and the one after has, and lights
check grey "Wire/Solid/Solid wire*/Textured/Textured wire/Lit (Solid wire) surfaces lines back plain"    # plain with its lines, of a model that has materials
check back "Wire/Solid/Solid wire/Textured*/Textured wire/Lit (Textured) surfaces few level own"         # without the lines, the surfaces are where they are
check none "Wire/Solid*/Solid wire (Solid)"                                                              # Textured, of a model without materials: plain
check wire "none lines level wires"
check solid "surfaces few level plain"
echo "$out" | grep -E "TIMEOUT|^ *[0-9]+  page: .*error" && fail=1
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
