#!/usr/bin/env bash
# Checks how files are looked at from one to the next (in the test harness, build first:
# ./build.sh test):
#   - nothing is kept per file: a text one comes back to starts at its beginning, and a picture
#     is sized and looked at as all pictures are, whatever was done to it before
#   - the view carries from one picture to the next: in Zoom the place in the picture (also
#     over files of other kinds), and where a fitted picture was zoomed into by hand, that zoom
#     as well, until a click on the percentage goes back to fitting
#   - the camera stays from one 3D model to the next
#   - closing the view ends both: the next picture and model begin afresh
#   - a file that changes while it is shown is shown anew, as it was being looked at
cd "$(dirname "$0")/.."
S="$(pwd -W | tr / '\\')\\test\\samples"
B="$(pwd -W | tr / '\\')\\build\\views"
mkdir -p build/views
cp test/samples/text/guide.md build/views/changing.md
cp test/samples/images/sample.png build/views/changing.png
: > build/views/out.txt   # what the harness says; emptied here, before anything looks into it

shown() { echo "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='$1'"; }
anew="until:tcv.state.id>window.__id&&tcv.state.loadedId===tcv.state.id"   # the file was handed over once more, and is shown
picture="tcv.state.scale+' '+document.getElementById('st-scale').textContent+' '+document.getElementById('st-zoom').textContent+' '+document.getElementById('image').scrollLeft+','+document.getElementById('image').scrollTop"
zoom="eval:document.getElementById('picture').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true,clientX:100,clientY:100})),1"
choose() { echo "eval:(document.getElementById('st-scale').click(),[...document.querySelectorAll('#st-menu div')].find(entry=>entry.textContent==='$1').click(),1)"; }
camera="tcv.model.camera.position.toArray().map(n=>+n.toFixed(2)).join(' ')"
move() { echo "eval:(()=>{const m=tcv.model;m.camera.position.set($1);m.controls.target.set($2);m.controls.update();m.controls.dispatchEvent({type:'start'});return 1})()"; }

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
    "next:$S\\models\\scene.obj" "$(shown scene.obj)&&!!tcv.model" "$(move 3,2,9 1,0,1)" \
    "next:$S\\models\\scene.stl" "$(shown scene.stl)&&!!tcv.model" "eval:'model '+$camera" "$(move -5,5,5 1,0,1)" \
    "next:$S\\models\\scene.obj" "$(shown scene.obj)&&!!tcv.model" "eval:'modelback '+$camera" \
    close "load:$S\\models\\scene.stl" "$(shown scene.stl)&&!!tcv.model" "eval:'modelreopened '+($camera==='-5 5 5'?'as before':'afresh')" \
    "next:$B\\changing.md" "$(shown changing.md)" "eval:(document.getElementById('preview').scrollTop=240,window.__id=tcv.state.id,'READY text')" \
    "$anew" "eval:'text '+(tcv.state.id>window.__id?'anew ':'AS IT WAS ')+document.getElementById('preview').scrollTop+' '+tcv.state.text.includes('ADDED LATER')" \
    close > build/views/out.txt 2>&1 &
harness=$!
# The files change while they are shown: once the harness says it is ready for that.
ready() { for _ in $(seq 150); do grep -q "READY $1" build/views/out.txt 2>/dev/null && return; kill -0 $harness 2>/dev/null || return; sleep 0.2; done; }
ready picture; printf 'more' >> build/views/changing.png   # what follows the end of a PNG is not looked at: the same picture, another file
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
case "$byhand" in "zoom Fit 100% "*) echo "ok   byhand        $byhand" ;; *) echo "FAIL byhand        ${byhand:-nothing} (expected zoom Fit 100% ...)"; fail=1 ;; esac   # zoomed into by hand: the sizing chosen stays
check other "$byhand"                 # the next picture is looked at the same way
check home fit                        # a click on the percentage: fitted again
check again fit                       # and so are the pictures that follow
check picture "anew $(echo "$out" | sed -n 's/^READY picture //p')"   # a picture that changed: as it was being looked at
check model "3 2 9"                   # the next model: seen from the same place
check modelback "-5 5 5"
check modelreopened afresh            # the view was closed: the model has its own first view
check text "anew 240 true"            # a text that changed: shown anew, scrolled as far
grep -E "TIMEOUT|^ *[0-9]+  page: .*error" build/views/out.txt && fail=1
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
