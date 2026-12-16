#!/usr/bin/env bash
# Checks how files are looked at from one to the next (in the test harness, build first:
# ./build.sh test):
#   - nothing is kept per file: a text one comes back to starts at its beginning, and a picture
#     is sized and looked at as all pictures are, whatever was done to it before
#   - the view carries from one picture to the next: in Zoom the place in the picture (also
#     over files of other kinds), and where a fitted picture was zoomed into by hand, that zoom
#     as well, until a click on the percentage goes back to fitting
#   - the camera stays from one 3D model to the next, exactly, whether or not it was moved by
#     hand and however large the next model is; Home gives the model at hand its first view,
#     which the next ones are then seen from; a model that is written anew at another size
#     stays as it is looked at
#   - what is set while looking at a model (playing its animation, hiding its skin) is set for
#     the models that follow
#   - closing the view ends both: the next picture and model begin afresh
#   - a file that changes while it is shown is shown anew, as it was being looked at
cd "$(dirname "$0")/.."
S="$(pwd -W | tr / '\\')\\test\\samples"
B="$(pwd -W | tr / '\\')\\build\\views"
mkdir -p build/views
cp test/samples/text/guide.md build/views/changing.md
cp test/samples/images/sample.png build/views/changing.png
# The sample scene a hundred times as large (and without its materials, which lie elsewhere), and as it is.
awk '$1 == "v" { printf "v %.6f %.6f %.6f\n", $2 * 100, $3 * 100, $4 * 100; next } $1 == "mtllib" || $1 == "usemtl" { next } { print }' test/samples/models/scene.obj > build/views/big.obj
grep -v -E '^(mtllib|usemtl)' test/samples/models/scene.obj > build/views/changing.obj
: > build/views/out.txt   # what the harness says; emptied here, before anything looks into it

shown() { echo "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='$1'"; }
anew="until:tcv.state.id>window.__id&&tcv.state.loadedId===tcv.state.id"   # the file was handed over once more, and is shown
picture="tcv.state.scale+' '+document.getElementById('st-scale').textContent+' '+document.getElementById('st-zoom').textContent+' '+document.getElementById('image').scrollLeft+','+document.getElementById('image').scrollTop"
zoom="eval:document.getElementById('picture').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true,clientX:100,clientY:100})),1"
choose() { echo "eval:(document.getElementById('st-scale').click(),[...document.querySelectorAll('#st-menu div')].find(entry=>entry.textContent==='$1').click(),1)"; }
camera="tcv.model.camera.position.toArray().map(n=>+n.toFixed(2)).join(' ')"
move() { echo "eval:(()=>{const m=tcv.model;m.camera.position.set($1);m.controls.target.set($2);m.controls.update();m.controls.dispatchEvent({type:'start'});return 1})()"; }
view="tcv.model.camera.position.toArray().concat(tcv.model.controls.target.toArray()).map(n=>+n.toFixed(3)).join(' ')"   # where the camera stands, and what it looks at
show() { echo "eval:(document.getElementById('st-show').click(),[...document.querySelectorAll('#st-menu div')].find(entry=>entry.textContent==='$1').click(),document.getElementById('st-show').click(),1)"; }

bash test/run.sh 'size:800,400' \
    "load:$S\\code\\inventory.py" "$(shown inventory.py)" "eval:tcv.editor.session.setScrollTop(130),1" \
    "next:$S\\text\\guide.md" "$(shown guide.md)" "eval:document.getElementById('preview').scrollTop=240,1" \
    "next:$S\\code\\inventory.py" "$(shown inventory.py)" "eval:'code '+tcv.editor.session.getScrollTop()" \
    "next:$S\\text\\guide.md" "$(shown guide.md)" "eval:'markdown '+document.getElementById('preview').scrollTop" \
    "eval:localStorage.setItem('image.scale','zoom'),localStorage.setItem('image.zoom','1'),1" \
    "next:$S\\images\\sample.png" "$(shown sample.png)" "$zoom" "$zoom" "eval:document.getElementById('image').scrollTo(60,40),1" \
    "next:$S\\images\\sample.jpg" "$(shown sample.jpg)" "eval:'next '+$picture" "eval:document.getElementById('image').scrollTo(90,70),1" \
    "next:$S\\images\\sample.png" "$(shown sample.png)" "eval:'back '+$picture" \
    "next:$S\\text\\guide.md" "$(shown guide.md)" "next:$S\\images\\sample.jpg" "$(shown sample.jpg)" "eval:'over '+$picture" \
    close "load:$S\\images\\sample.png" "$(shown sample.png)" "eval:'reopened '+$picture" \
    "$(choose Fit)" "eval:'fitted '+tcv.state.scale" "$zoom" "$zoom" "eval:(document.getElementById('image').scrollTo(8,30),'byhand '+$picture)" \
    "next:$S\\images\\sample.jpg" "$(shown sample.jpg)" "eval:'other '+$picture" \
    "eval:(document.getElementById('st-zoom').click(),'home '+tcv.state.scale)" \
    "next:$S\\images\\sample.png" "$(shown sample.png)" "eval:'again '+tcv.state.scale" \
    "next:$B\\changing.png" "$(shown changing.png)" "$zoom" "$zoom" "eval:document.getElementById('image').scrollTo(8,20),1" \
    "eval:(window.__id=tcv.state.id,'READY picture '+$picture)" "$anew" "eval:'picture '+(tcv.state.id>window.__id?'anew ':'AS IT WAS ')+$picture" \
    "$(choose Zoom)" \
    "next:$S\\models\\scene.obj" "$(shown scene.obj)&&!!tcv.model" "eval:(window.__first=$view,'first '+window.__first.split(' ').length)" \
    "next:$S\\models\\rigged.gltf" "$(shown rigged.gltf)&&!!tcv.model" "eval:'untouched '+($view===window.__first?'same':'OTHER '+$view)" \
    "next:$B\\big.obj" "$(shown big.obj)&&!!tcv.model" 'wait:300' "eval:'larger '+($view===window.__first?'same':'OTHER '+$view)+' '+(tcv.model.camera.far>40000?'reaches':'TOO SHORT')" \
    "$(move 3,2,9 1,0,1)" \
    "next:$S\\models\\scene.stl" "$(shown scene.stl)&&!!tcv.model" "eval:'model '+$camera" "$(move -5,5,5 1,0,1)" \
    "next:$S\\models\\scene.obj" "$(shown scene.obj)&&!!tcv.model" "eval:'modelback '+$camera" \
    "eval:(tcv.model.home(),window.__home=$view,'modelhome '+(window.__home===window.__first?'as at first':'OTHER '+window.__home))" \
    "next:$S\\models\\rigged.gltf" "$(shown rigged.gltf)&&!!tcv.model" "eval:'afterhome '+($view===window.__home?'same':'OTHER '+$view)" \
    "eval:(document.getElementById('st-play').click(),'plays '+tcv.model.playing)" "$(show Skin)" "eval:'skin '+tcv.state.showSkin+' '+tcv.state.showSkeleton" \
    "next:$S\\models\\scene.glb" "$(shown scene.glb)&&!!tcv.model" "eval:'playsnext '+tcv.model.playing" "eval:(document.getElementById('st-play').click(),1)" \
    "next:$S\\models\\rigged.gltf" "$(shown rigged.gltf)&&!!tcv.model" "eval:'set '+tcv.model.playing+' '+tcv.state.showSkin+' '+tcv.state.showSkeleton" "$(show Skin)" "$(show Skeleton)" \
    "next:$B\\changing.obj" "$(shown changing.obj)&&!!tcv.model" "eval:(window.__id=tcv.state.id,'READY model')" "$anew&&!!tcv.model" \
    "eval:'modelanew '+($view===window.__home?'same':'OTHER '+$view)+' '+tcv.state.info.split(', ').pop()" \
    "$(move -5,5,5 1,0,1)" "eval:(['model.play','model.skin','model.skeleton'].forEach(key=>localStorage.removeItem(key)),1)" \
    close "load:$S\\models\\scene.stl" "$(shown scene.stl)&&!!tcv.model" "eval:'modelreopened '+($camera==='-5 5 5'?'as before':'afresh')" \
    "next:$B\\changing.md" "$(shown changing.md)" "eval:(document.getElementById('preview').scrollTop=240,window.__id=tcv.state.id,'READY text')" \
    "$anew" "eval:'text '+(tcv.state.id>window.__id?'anew ':'AS IT WAS ')+document.getElementById('preview').scrollTop+' '+tcv.state.text.includes('ADDED LATER')" \
    close > build/views/out.txt 2>&1 &
harness=$!
# The files change while they are shown: once the harness says it is ready for that.
ready() { for _ in $(seq 150); do grep -q "READY $1" build/views/out.txt 2>/dev/null && return; kill -0 $harness 2>/dev/null || return; sleep 0.2; done; }
ready picture; printf 'more' >> build/views/changing.png   # what follows the end of a PNG is not looked at: the same picture, another file
ready model; cp build/views/big.obj build/views/changing.obj   # written anew, a hundred times as large
ready text; printf '\nADDED LATER\n' >> build/views/changing.md
wait $harness

out=$(sed -n 's/^  = "\(.*\)"$/\1/p' build/views/out.txt)
fail=0
check() {   # check <what> <expected>
    local got
    got=$(echo "$out" | sed -n "s/^$1 //p")
    [ "$got" = "$2" ] && [ -n "$got" ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %-13s %s\n' "$status" "$1" "${got:-nothing} (expected $2)"
}
check code 0                          # a file one comes back to starts at its beginning
check markdown 0
check next "zoom Zoom 200% 60,40"     # the next picture: zoomed as much, in the same place
check back "zoom Zoom 200% 90,70"     # and back, where the second one was moved to
check over "zoom Zoom 200% 90,70"     # also with another kind of file in between
check reopened "zoom Zoom 200% 0,0"   # the view was closed: the zoom is the setting, the place begins afresh
check fitted fit
byhand=$(echo "$out" | sed -n 's/^byhand //p')
# (Two steps larger than fitted: which zoom that is depends on the scaling of the screen the test runs on.)
case "$byhand" in "zoom Fit "[0-9]*"% "*) echo "ok   byhand        $byhand" ;; *) echo "FAIL byhand        ${byhand:-nothing} (expected zoom Fit ...% ...)"; fail=1 ;; esac   # zoomed into by hand: the sizing chosen stays
check other "$byhand"                 # the next picture is looked at the same way
check home fit                        # a click on the percentage: fitted again
check again fit                       # and so are the pictures that follow
check picture "anew $(echo "$out" | sed -n 's/^READY picture //p')"   # a picture that changed: as it was being looked at
check first 6                         # the first model of a view: its first view
check untouched same                  # the next model: seen from the very same place, though nobody moved the camera
check larger "same reaches"           # so is a model a hundred times as large, and all of it is drawn
check model "3 2 9"                   # a camera moved by hand: the next model is seen from the same place
check modelback "-5 5 5"
check modelhome "as at first"         # Home: the first view of the model at hand
check afterhome same                  # which the next model is then seen from
check plays true
check skin "false true"               # its skin hidden: its skeleton shows
check playsnext true                  # the next model that moves plays as well
check set "false false true"          # paused there: paused here; and the skin is still hidden
check modelanew "same 800 × 180 × 800"   # written anew a hundred times as large: the camera stays where it is
check modelreopened afresh            # the view was closed: the model has its own first view
check text "anew 240 true"            # a text that changed: shown anew, scrolled as far
grep -E "TIMEOUT|^ *[0-9]+  page: .*error" build/views/out.txt && fail=1
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
