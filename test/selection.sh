#!/usr/bin/env bash
# Checks the view of several selected files at once (in the test harness, which says what is
# selected in place of Total Commander's file list; build first: ./build.sh test):
#   - several pictures are the tiles of a sheet: all of them, none over another, every one
#     with as many screen pixels to a pixel
#   - the sheet is sized as pictures are: Fit brings all of it into view, Zoom is 100 %
#   - a picture that is added leaves the ones on the sheet as they are; one that cannot be
#     read has its place and is counted
#   - several models stand in one scene, each with its name over it, all of them in view
#   - a file that the cursor comes to by selecting leaves the selection on screen; one that it
#     comes to by being moved is shown alone, though the others are still selected, until the
#     selection changes
#   - when the selection ends, the file under the cursor is shown again
# What Total Commander itself says about a selection is tried in a real one: see the README.
cd "$(dirname "$0")/.."
S="$(pwd -W | tr / '\\')\\test\\samples"
B="$(pwd -W | tr / '\\')\\build\\selection"
mkdir -p build/selection
printf 'not a picture' > build/selection/broken.png
I="$S\\images" M="$S\\models"

shown() { echo "until:tcv.state.loadedId===tcv.state.id&&tcv.state.name==='$1'"; }
choose() { echo "eval:(document.getElementById('st-scale').click(),[...document.querySelectorAll('#st-menu div')].find(entry=>entry.textContent==='$1').click(),1)"; }
# The tiles: how many, whether each is as large as its picture times the zoom, whether none lies over another, whether all are in view.
sheet="(()=>{const box=document.getElementById('tiles').getBoundingClientRect(),all=tcv.tiles.items,at=all.map(i=>i.element.getBoundingClientRect()),zoom=tcv.state.shownZoom;\
return [tcv.state.pane,document.getElementById('st-lang').textContent,all.length,\
all.every((i,n)=>i.missing||Math.abs(at[n].width*devicePixelRatio-Math.max(1,Math.floor(i.width*zoom)))<0.51&&Math.abs(at[n].height*devicePixelRatio-Math.max(1,Math.floor(i.height*zoom)))<0.51)?'alike':'UNLIKE',\
at.every((a,n)=>at.every((b,m)=>m<=n||a.right<=b.left+0.01||b.right<=a.left+0.01||a.bottom<=b.top+0.01||b.bottom<=a.top+0.01))?'apart':'OVERLAPPING',\
at.every(a=>a.left>=box.left-0.01&&a.top>=box.top-0.01&&a.right<=box.right+0.01&&a.bottom<=box.bottom+0.01)?'inview':'beyond',\
tcv.state.scale,document.getElementById('st-zoom').textContent,tcv.state.info].join(' ')})()"
# The scene: the names over the models, and whether each is in the view.
scene="(()=>{const box=document.getElementById('model').getBoundingClientRect(),names=[...tcv.model.labels.children];\
return [tcv.state.pane,document.getElementById('st-lang').textContent,names.map(n=>n.textContent).join('+'),\
names.every(n=>{const a=n.getBoundingClientRect();return !n.hidden&&a.left>=box.left&&a.top>=box.top&&a.right<=box.right&&a.bottom<=box.bottom})?'inview':'BEYOND',tcv.state.info.split(',')[0]].join(' ')})()"
selected="until:tcv.state.kind==='selection'&&tcv.state.loadedId===tcv.state.id&&tcv.state.id>window.__id"
mark="eval:window.__id=tcv.state.id"

out=$(bash test/run.sh 'size:900,640' \
    "load:$I\\sample.png" "$(shown sample.png)" "eval:localStorage.setItem('image.scale','zoom'),localStorage.setItem('image.zoom','1'),1" \
    "next:$I\\sample.jpg" "$(shown sample.jpg)" "$mark" \
    "select:$I\\sample.png|$I\\sample.jpg|$I\\transparent.png|$I\\animated.gif|$I\\icon.ico" "$selected" "eval:'zoom '+$sheet" \
    "$(choose Fit)" "eval:'fit '+$sheet" "eval:(window.__tile=tcv.tiles.items[0].element,1)" "$mark" \
    "select:$I\\sample.png|$I\\sample.jpg|$I\\transparent.png|$I\\animated.gif|$I\\icon.ico|$I\\sample.webp|$B\\broken.png" "$selected" \
    "eval:'more '+(window.__tile===tcv.tiles.items[0].element?'kept ':'MADE ANEW ')+tcv.tiles.items.filter(i=>i.missing).length+' '+$sheet" \
    "$(choose Zoom)" "eval:'again '+tcv.state.scale+' '+document.getElementById('st-zoom').textContent" \
    'caret:4' "next:$I\\sample.webp" "$(shown sample.webp)" "eval:'aside '+tcv.state.pane+' '+tcv.state.kind+' '+(tcv.tiles?'SHEET':'none')" "$mark" \
    "select:$I\\sample.png|$I\\sample.jpg|$I\\transparent.png|$I\\animated.gif|$I\\icon.ico|$I\\sample.webp" "$selected" "eval:'shown '+tcv.state.pane+' '+tcv.tiles.items.length" \
    'select:' "$(shown sample.webp)" "eval:'single '+tcv.state.pane+' '+tcv.state.kind+' '+(tcv.tiles?'SHEET':'none')" "$mark" \
    "select:$M\\scene.glb|$M\\scene.stl|$M\\rigged.gltf" "$selected&&!!tcv.model" "eval:'models '+$scene" "$mark" \
    "select:$M\\rigged.gltf|$M\\gltf-separate\\scene.gltf" "$selected&&!!tcv.model" "eval:'scale '+$scene" \
    "next:$M\\scene.obj" 'wait:300' "eval:'cursor '+tcv.state.kind+' '+tcv.state.name" \
    'caret:9' "next:$M\\scene.stl" "$(shown scene.stl)&&!!tcv.model" "eval:'moved '+tcv.state.kind+' '+tcv.state.name+' '+(tcv.model.labels?'NAMES':'alone')" "$mark" \
    "select:$M\\rigged.gltf|$M\\gltf-separate\\scene.gltf|$M\\scene.glb" "$selected&&!!tcv.model" "eval:'changed '+tcv.state.kind+' '+tcv.state.name" \
    'select:' "$(shown scene.stl)&&!!tcv.model" "eval:'model '+tcv.state.pane+' '+tcv.state.kind+' '+(tcv.model.labels?'NAMES':'none')" \
    close 2>&1)

values=$(echo "$out" | sed -n 's/^  = "\(.*\)"$/\1/p')
fail=0
check() {   # check <what> <expected>
    local got
    got=$(echo "$values" | sed -n "s/^$1 //p")
    [ "$got" = "$2" ] && [ -n "$got" ] && status=ok || { status=FAIL; fail=1; }
    printf '%-4s %-7s %s\n' "$status" "$1" "${got:-nothing} (expected $2)"
}
check zoom "tiles Pictures 5 alike apart beyond zoom 100% 5 pictures"            # at 100 %, they do not all fit the view
check fit "tiles Pictures 5 alike apart inview fit 55% 5 pictures"               # fitted: all of them in view, still as large to each other
check more "kept 1 tiles Pictures 7 alike apart inview fit 41% 7 pictures, 1 cannot be shown"   # two more, one of them no picture
check again "zoom 100%"
check aside "image image none"                                                    # the cursor is moved to another file: that one, alone, though seven are selected
check shown "tiles 6"                                                             # the selection changes: all of it again
check single "image image none"                                                   # nothing is selected any more: the file under the cursor
check models "model Models scene.glb+scene.stl+rigged.gltf inview 3 models (not to scale)"   # an STL does not say how large it is
check scale "model Models rigged+scene inview 2 models"                           # both in meters: as large as they are; of one format: named without it
check cursor "selection 2 models"                                                 # the file that selecting left the cursor on is asked for: the selection stays on screen
check moved "model scene.stl alone"                                               # the cursor is moved from there: the model it comes to, alone
check changed "selection 3 models"                                                # one more is selected: all of them
check model "model model none"
echo "$out" | grep -E "TIMEOUT|^ *[0-9]+  page: .*error" && fail=1
[ $fail = 0 ] && echo PASS || echo FAIL
exit $fail
