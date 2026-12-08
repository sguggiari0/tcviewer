#!/usr/bin/env bash
# Checks that a file is shown where it was left when one comes back to it within the same view
# (as when moving through files with Quick View open), and afresh after the view was closed
# (in the test harness, build first: ./build.sh test).
cd "$(dirname "$0")/.."
S="$(pwd -W | tr / '\\')\\test\\samples"
ZOOM="eval:document.getElementById('picture').dispatchEvent(new WheelEvent('wheel',{deltaY:-100,ctrlKey:true,bubbles:true,cancelable:true,clientX:100,clientY:100})),1"
out=$(bash test/run.sh 'size:800,400' \
    "load:$S\\code\\inventory.py" 'wait:1500' "eval:tcv.editor.session.setScrollTop(130),1" \
    "next:$S\\text\\guide.md" 'wait:900' "eval:document.getElementById('preview').scrollTop=240,1" \
    "next:$S\\images\\sample.png" 'wait:800' "$ZOOM" "$ZOOM" "eval:document.getElementById('image').scrollTo(60,40),'left '+document.getElementById('st-zoom').textContent+' 60,40'" \
    "next:$S\\models\\scene.obj" 'wait:1500' "eval:(()=>{const m=tcv.model;m.camera.position.set(3,2,9);m.controls.target.set(1,0,1);m.controls.update();m.controls.dispatchEvent({type:'start'});return 1})()" \
    "next:$S\\models\\scene.stl" 'wait:1200' "eval:(()=>{const m=tcv.model;m.camera.position.set(-5,5,5);m.controls.update();m.controls.dispatchEvent({type:'start'});return 1})()" \
    "next:$S\\code\\inventory.py" 'wait:700' "eval:'code '+tcv.editor.session.getScrollTop()" \
    "next:$S\\text\\guide.md" 'wait:1300' "eval:'markdown '+document.getElementById('preview').scrollTop" \
    "next:$S\\images\\sample.png" 'wait:1300' "eval:'image '+document.getElementById('st-zoom').textContent+' '+document.getElementById('image').scrollLeft+','+document.getElementById('image').scrollTop" \
    "next:$S\\models\\scene.obj" 'wait:1500' "eval:'model '+tcv.model.camera.position.toArray().map(n=>+n.toFixed(2)).join(' ')" \
    "next:$S\\images\\sample.png" 'wait:800' "eval:document.getElementById('st-zoom').click(),1" \
    close "load:$S\\code\\inventory.py" 'wait:1200' "eval:'closed '+tcv.editor.session.getScrollTop()" close 2>&1 | sed -n 's/^  = "\(.*\)"$/\1/p')
fail=0
check() {   # check <what> <expected>
    local got
    got=$(echo "$out" | sed -n "s/^$1 //p")
    [ "$got" = "$2" ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %-9s %s\n' "$status" "$1" "${got:-nothing} (expected $2)"
}
check code 130
check markdown 240
check image "$(echo "$out" | sed -n 's/^left //p')"   # the zoom and place it was left with (the zoom is put back to 100 % at the end)
check model "3 2 9"
check closed 0
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
