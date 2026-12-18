// Cursor over the 3D view in the axe modes. It tells what a click does: an
// axe where the click strikes, a spinner there while a blow is computed, a
// hand elsewhere, where dragging turns the view.
//
// "over(e)" returns "" off the wood, or the name of the cursor
// (data-cursor, styled in index.html). Call update() on every frame: the
// answer also changes when the camera moves or when a blow ends.
// "turns()" is false while a press does something else than move the view.
export function strikeCursor(canvas,over,turns=()=>true) {
  let at=null, down=null, turning=false, moved=false;
  const place=e=>{at={clientX:e.clientX,clientY:e.clientY};};
  canvas.addEventListener("pointerdown",e=>{place(e); down=at; turning=moved=false;});
  canvas.addEventListener("pointermove",e=>{
    place(e);
    // Same 5 px threshold as the click that strikes.
    if(down && turns() && Math.hypot(at.clientX-down.clientX,at.clientY-down.clientY)>5) turning=moved=true;
  });
  for(const n of ["pointerup","pointercancel"]) canvas.addEventListener(n,()=>{down=null; turning=false;});
  canvas.addEventListener("pointerleave",()=>{if(!down) at=null;});
  return {
    // True if the last press turned the view, even when it came back to
    // where it started: its release must not strike.
    moved:()=>moved,
    // True when the pointer is on the view but a click would not strike.
    away:()=>!!at && (turning || !over(at)),
    update() {
      const name=turning?"turn":at?over(at):"";
      if((canvas.dataset.cursor||"")===name) return false;
      if(name) canvas.dataset.cursor=name; else delete canvas.dataset.cursor;
      return true;
    },
    clear() {delete canvas.dataset.cursor;}
  };
}
