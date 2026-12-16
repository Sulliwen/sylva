import * as T from "three";
import {Timber,DT,WIDTH,HEIGHT,N,maxTilt} from "./physics.js";
import {apparatus} from "./live-geometry.js";

const el=id=>document.getElementById(id);
const set=(id,text)=>{el(id).textContent=text;};
const number=(n,d=1)=>n.toFixed(d).replace(".",",");
const actions={
  impact:["Impact","Clique sur le bois pour lancer la bille à cet endroit. Maintiens Ctrl et déplace la souris pour l’orienter, comme une fronde : la bille part à l’opposé de la souris. Les impacts se cumulent."],
  press:["Pression","Maintiens le clic et déplace la bille sur le bois. Un clic court effectue une pression complète."],
  grip:["Traction","Saisis le panneau ou un morceau détaché et glisse pour le déplacer. Relâche pour le laisser libre."],
  hammer:["Marteau en acier","Maintiens le clic gauche pour charger la frappe, puis relâche-le. Plus tu le gardes enfoncé, plus le coup est rapide. Clique à droite pour rappeler le marteau à tout moment. La tête suit la souris, même pendant la frappe ou le retour."],
  orbit:["Caméra","Glisse pour tourner autour du panneau. Zoome avec la molette ou pince avec deux doigts."]
};

export function sandbox(scene,camera,controls,canvas,redraw) {
  const sim=new Timber();
  const view=apparatus(sim);
  scene.add(view.root);
  const ray=new T.Raycaster(), point=new T.Vector3(), plane=new T.Plane(new T.Vector3(0,0,1),-sim.thickness/2);
  const trace=[], capacity=60*120;
  let mode="hammer",paused=false,carry=0,steps=0,drag=null,autoRelease=false,hover=false;
  let fitted=true,active=false;
  const buttons=document.querySelectorAll("#actions [data-action]");
  const lock=el("lock-target");
  let hammerDown=null, hammerPointer=null;
  // Launch steering while Ctrl is held: the target stays fixed and the
  // pointer offset sets the tilt. "pull" is the travel offset implied by
  // the current direction, so pressing Ctrl again resumes from it.
  let steer=null, lastPointer=null;
  const steerScale=.15;
  function showDirection() {
    const [dx,dy]=sim.ball.dir, s=Math.hypot(dx,dy);
    const degrees=Math.round(Math.asin(Math.min(1,s))*180/Math.PI);
    el("direction-reset").disabled=s===0;
    if(!degrees) {set("direction-value",s?"Presque perpendiculaire":"Perpendiculaire");return;}
    // The ball comes from the side opposite to its travel.
    const cx=-dx/s, cy=-dy/s;
    const side=Math.abs(cx)>.38?(cx>0?"droite":"gauche"):"";
    const level=Math.abs(cy)>.38?(cy>0?"haut":"bas"):"";
    const from=level?"le "+level+(side?" à "+side:""):"la "+side;
    set("direction-value",degrees+"° · depuis "+from);
  }
  function steerTo(e) {
    if(!locate(e,true)) return;
    const ox=steer.pull[0]+steer.from[0]-point.x, oy=steer.pull[1]+steer.from[1]-point.y;
    const d=Math.hypot(ox,oy);
    if(d<1e-4) sim.direct(0,0);
    else {
      const s=Math.sin(Math.min(maxTilt,Math.atan(d/steerScale)));
      sim.direct(ox/d*s,oy/d*s);
    }
    showDirection();
  }
  function startSteer() {
    if(steer || !active || mode!=="impact" || sim.ball.state!=="idle" || !hover || !lastPointer) return;
    if(!locate(lastPointer,true)) return;
    const [dx,dy]=sim.ball.dir, s=Math.hypot(dx,dy);
    const d=s?steerScale*Math.tan(Math.asin(Math.min(s,Math.sin(maxTilt)))):0;
    steer={from:[point.x,point.y],pull:s?[dx/s*d,dy/s*d]:[0,0]};
    sync();
  }
  function stopSteer() {
    if(!steer) return;
    steer=null;
    if(active) sync();
  }
  window.addEventListener("keydown",e=>{if(e.key==="Control" && !e.repeat) startSteer();});
  window.addEventListener("keyup",e=>{if(e.key==="Control") stopSteer();});
  // A short click strikes at the base speed. Holding adds up to 2.5 m/s.
  const chargeSpeed=duration=>sim.settings.hammerBase+2.5*Math.min(1,Math.max(0,duration)/1.2);
  function showCharge(duration=0) {
    const power=Math.round(100*Math.min(1,duration/1.2));
    el("hammer-power-fill").style.width=power+"%";
    set("hammer-power-value",hammerDown===null?"Relâché":number(chargeSpeed(duration),2)+" m/s");
  }
  function showAim() {
    return hover || sim.time===0 || (mode==="hammer" && lock.checked);
  }

  function home() {
    // Fit both side clamps on narrow screens. Use a mild three-quarter
    // view so the direction of motion is visible before orbiting.
    const size=Math.max(.88,1.075/camera.aspect);
    controls.target.set(0,-.068,0);
    camera.up.set(0,1,0);
    camera.position.set(.38,.14,1).normalize()
      .multiplyScalar(size/(2*Math.tan(camera.fov*Math.PI/360))).add(controls.target);
    controls.update();
    fitted=true;
    redraw();
  }
  controls.addEventListener("start",()=>{fitted=false;});
  function record() {
    const h=sim.hammer;
    trace.push([sim.time,sim.deflection,sim.peak,sim.broken,sim.loose*2*sim.partMass,
      sim.ball.x,sim.ball.y,sim.ball.z,sim.ball.state,sim.settings.grain,sim.settings.stiffness,
      sim.settings.strength,Number(sim.settings.fracture),sim.settings.radius,sim.settings.mass,
      sim.settings.speed,sim.settings.depth,sim.thickness,sim.settings.gap,h.x,h.y,h.depth,h.speed,
      h.count,h.state,Number(h.passed),Number(h.caught),Number(h.assist),h.dragImpulse,h.mass,...sim.ball.dir].join(","));
    if(trace.length>capacity) trace.shift();
  }
  function csv() {
    return "time_s,deflection_m,peak_m,broken,detached_kg,ball_x_m,ball_y_m,ball_z_m,ball_state,grain_vertical,stiffness_factor,strength_factor,fracture,radius_m,mass_kg,launch_m_s,depth_m,thickness_m,launch_gap_m,"+
      "hammer_x_m,hammer_y_m,hammer_depth_m,hammer_velocity_m_s,hammer_hits,hammer_state,hammer_passed,hammer_caught,hammer_assist,hammer_drag_impulse_Ns,hammer_mass_kg,ball_dir_x,ball_dir_y,ball_dir_z\n"+trace.join("\n")+"\n";
  }
  function hammerStatus() {
    const h=sim.hammer, busy=h.state!=="idle";
    for(const button of buttons)
      button.disabled=busy && !["hammer","orbit"].includes(button.dataset.action);
    el("hammer-settings").hidden=mode!=="hammer" && !busy;
    if(el("hammer-settings").hidden) return;
    const slowed=h.dragImpulse>.01;
    const withdrawal=h.assist?"Dégagement":slowed?"Retour freiné":"Retour";
    const phase={idle:"Prêt",strike:"Frappe",hold:"En appui",return:withdrawal,stuck:"Tête coincée"}[h.state];
    const label=phase+" · "+h.count+(h.count===1?" coup":" coups");
    if(el("hammer-status").textContent!==label) set("hammer-status",label);
    el("hammer-readout").dataset.state=h.state;
    el("extract").hidden=h.state!=="stuck";
    let result=h.passed?"Tête passée":"Avance max. "+number(h.peak*1000,0)+" mm";
    if(!busy && h.count) {
      if(h.assist) result+=" · Dégagement assisté";
      else if(h.passed || slowed) result+=slowed?" · Retour freiné":" · Retour libre";
    }
    set("hammer-note",h.count?result:"Tête de 50 mm de diamètre");
    showCharge(hammerDown===null?0:Math.min(1.2,(performance.now()-hammerDown)/1000));
    if(mode==="hammer") {
      const title={idle:lock.checked?"Clique pour frapper la cible":"Vise et clique pour frapper",
        strike:"Frappe en cours",hold:"Relâche pour retirer la tête",
        return:withdrawal,stuck:"Tête coincée dans le bois"};
      set("title",sim.ball.state!=="idle"?"Retour de la bille":title[h.state]);
    }
  }
  function sync() {
    if(!active) return;
    const wear=el("wear").checked;
    view.wire.visible=el("live-grid").checked;
    view.update(mode,wear,showAim(),steer!==null);
    hammerStatus();
    el("legend").hidden=!wear;
    set("limit","100 %");
    set("flex",number(1000*sim.deflection));
    set("flex-peak",number(1000*sim.peak));
    set("live-broken",sim.broken);
    set("loose",number(sim.loose*2*sim.partMass*1000));
    set("clock",paused?"Pause":sim.sleeping?(sim.time?"Au repos":"Prêt"):number(sim.time,2)+" s");
    set("live-meta","Temps simulé "+number(sim.time,3)+" s · 1 080 points · Pas de "+number(DT*1000,2)+" ms");
    redraw();
  }
  function pause(on) {
    paused=on;
    set("freeze",on?"▶ Reprendre":"Ⅱ Pause");
    el("freeze").setAttribute("aria-pressed",on);
    sync();
  }
  function advance(count) {
    for(let i=0;i<count && !sim.sleeping;i++) {
      sim.step();
      if(autoRelease && sim.ball.state==="press" &&
          sim.ball.z<=sim.home()-.042-sim.settings.depth+1e-8) {
        sim.release();autoRelease=false;
      }
      if(++steps%4===0 || sim.sleeping) record();
    }
    sync();
  }
  function tick(seconds) {
    // The gauge follows real time, even while the solver rests or is paused.
    if(active && hammerDown!==null) showCharge(Math.min(1.2,(performance.now()-hammerDown)/1000));
    if(!active || paused || sim.sleeping) return;
    // Limit catch-up after a stall without changing the stability step.
    carry=Math.min(8*DT,carry+seconds*Number(el("pace").value));
    const count=Math.floor(carry/DT);
    carry-=count*DT;
    if(count) advance(count);
  }

  function cancel() {
    if(drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    drag=null;
    autoRelease=false;
    sim.release();
  }
  function choose(action) {
    cancel();
    steer=null;
    mode=action;
    canvas.dataset.tool=mode;
    for(const button of buttons) button.setAttribute("aria-pressed",button.dataset.action===mode);
    set("hint",actions[mode][1]);
    set("action-label",actions[mode][0]);
    if(mode!=="hammer") set("title",({impact:"Clique pour lancer la bille",press:"Appuie et glisse sur le bois",
      grip:"Tire sur le panneau",orbit:"Glisse pour faire tourner la vue"})[mode]);
    el("ball-settings").hidden=mode!=="impact" && mode!=="press";
    el("launch-settings").hidden=mode!=="impact";
    el("press-settings").hidden=mode!=="press";
    sync();
  }
  function show() {
    active=view.root.visible=true;
    updateDimensions();
    set("help","Clic molette pour tourner · Molette pour zoomer");
    choose(mode);
    home();
  }
  function hide() {
    cancel();
    active=view.root.visible=false;
    delete canvas.dataset.tool;
    set("help","Glisser pour tourner · Molette pour zoomer");
  }

  // Without "anywhere", only hits on the panel count. The hammer may aim
  // at any point of the panel plane.
  function locate(event,anywhere=false) {
    const rect=canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(event.clientX-rect.left)/rect.width-1,
                       y:1-2*(event.clientY-rect.top)/rect.height},camera);
    if(!ray.ray.intersectPlane(plane,point)) return false;
    return anywhere || Math.abs(point.x)<=WIDTH/2 && Math.abs(point.y)<=HEIGHT/2;
  }
  function pull(e) {
    const g=sim.grip;
    if(!g) return;
    // Drag on a camera-parallel plane. The initial lift lets the user
    // pull outward from a head-on view, too.
    ray.setFromCamera({x:2*(e.clientX-drag.left)/drag.w-1,y:1-2*(e.clientY-drag.top)/drag.h},camera);
    if(!ray.ray.intersectPlane(drag.plane,point)) return;
    point.sub(drag.origin).clampLength(0,.27).add(drag.base);
    g.target.set([point.x,point.y,point.z+.023]);
  }
  canvas.addEventListener("pointerdown",e=>{
    if(!active || mode==="orbit") return;
    if(mode==="hammer" && e.button===2) {
      e.preventDefault();
      e.stopImmediatePropagation();
      hammerDown=null;
      hammerPointer=null;
      sim.release();
      if(sim.hammer.state==="idle") sim.hammer.speed=0;
      sync();
      return;
    }
    if(mode==="hammer" && e.button===0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const inside=locate(e,true);
      if(!inside && !lock.checked) return;
      hammerDown=performance.now();
      hammerPointer=e.pointerId;
      if(lock.checked) point.set(sim.hammer.x,sim.hammer.y,sim.thickness/2);
      sim.aimHammer(point.x,point.y);
      hover=true;
      canvas.setPointerCapture(e.pointerId);
      showCharge(0);
      sync();
      return;
    }
    if(e.button!==0 || e.shiftKey) return;
    e.stopImmediatePropagation();
    if(drag) return;
    const inside=locate(e);
    let selected=-1;
    if(mode==="grip") {
      selected=view.pick(ray);
      if(selected<0) return;
      point.fromArray(sim.x,6*selected);
    } else if(mode==="hammer" && lock.checked) {
      point.set(sim.hammer.x,sim.hammer.y,sim.thickness/2);
    } else if(mode==="impact" && steer) {
      // Ctrl held: launch at the fixed target, not under the pointer.
      point.set(sim.ball.tx,sim.ball.ty,sim.thickness/2);
    } else if(!inside) return;
    e.preventDefault();
    if(!sim.act(mode,point.x,point.y,selected)) return;
    autoRelease=false;
    hover=mode!=="impact";
    if(mode!=="impact") {
      canvas.setPointerCapture(e.pointerId);
      drag={id:e.pointerId};
      if(sim.grip) {
        const rect=canvas.getBoundingClientRect();
        const normal=camera.getWorldDirection(new T.Vector3());
        const dragPlane=new T.Plane().setFromNormalAndCoplanarPoint(normal,point);
        const origin=ray.ray.intersectPlane(dragPlane,new T.Vector3());
        if(!origin) {cancel();return;}
        Object.assign(drag,{plane:dragPlane,
          origin,base:new T.Vector3().fromArray(sim.grip.target),
          left:rect.left,top:rect.top,w:rect.width,h:rect.height});
        pull(e);
      }
    }
    sync();
  },true);
  canvas.addEventListener("pointermove",e=>{
    const charging=mode==="hammer" && hammerDown!==null && e.pointerId===hammerPointer;
    if(!active || mode==="orbit" || (e.buttons && !drag && !charging)) return;
    if(drag && e.pointerId!==drag.id) return;
    lastPointer={clientX:e.clientX,clientY:e.clientY};
    if(steer && mode==="impact") {
      if(!e.ctrlKey) stopSteer();
      else {
        steerTo(e);
        view.moveTool(mode,true,true);
        redraw();
        return;
      }
    }
    hover=locate(e,mode==="hammer");
    if(drag && sim.grip) pull(e);
    else if(mode==="hammer") {
      if(hover && !lock.checked) sim.aimHammer(point.x,point.y);
    }
    else if(hover && (!autoRelease || drag)) sim.aim(point.x,point.y);
    // Ctrl may already be down when the pointer reaches the panel.
    if(e.ctrlKey && hover && mode==="impact") startSteer();
    view.moveTool(mode,showAim(),steer!==null);
    redraw();
  });
  function up(e) {
    if(mode==="hammer" && hammerDown!==null && e.pointerId===hammerPointer) {
      const duration=Math.max(0,(performance.now()-hammerDown)/1000);
      const speed=chargeSpeed(duration);
      const inside=locate(e,true);
      if(inside && !lock.checked) sim.aimHammer(point.x,point.y);
      const h=sim.hammer;
      const x=lock.checked?(h.lastX??0):h.x,y=lock.checked?(h.lastY??0):h.y;
      sim.settings.hammerSpeed=speed;
      if(sim.act("hammer",x,y)) {
        autoRelease=false;
        if(canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      }
      hammerDown=null; hammerPointer=null;
      drag=null;
      sync();
      return;
    }
    if(!drag || drag.id!==e.pointerId) return;
    drag=null;
    if(e.type==="pointerup" && sim.ball.state==="press") autoRelease=true;
    else if(mode!=="hammer") sim.release();
    sync();
  }
  for(const name of ["pointerup","pointercancel","lostpointercapture"]) canvas.addEventListener(name,up);
  window.addEventListener("blur",()=>{steer=null;if(active) cancel();});
  el("direction-reset").onclick=()=>{sim.direct(0,0);showDirection();sync();};
  canvas.addEventListener("pointerleave",()=>{
    if(!active || drag || steer) return;
    hover=false;
    view.moveTool(mode,showAim());
    redraw();
  });
  for(const b of buttons) b.onclick=()=>choose(b.dataset.action);
  lock.onchange=()=>{
    const h=sim.hammer;
    if(lock.checked) sim.aimHammer(h.lastX??0,h.lastY??0);
    sync();
  };
  el("extract").onclick=()=>{sim.extract();pause(false);};
  el("live-home").onclick=home;
  const thickness=el("thickness");
  function updateDimensions() {
    const mm=Math.round(sim.thickness*1000);
    plane.constant=-sim.thickness/2;
    thickness.value=mm;
    document.querySelector('output[for="thickness"]').textContent=mm+" mm · "+number(N*2*sim.partMass,2)+" kg";
    set("specimen","En direct · 660 × 396 × "+mm+" mm");
  }
  function renew(depth) {
    cancel();
    sim.reset(depth);
    updateDimensions();
    trace.length=0; carry=steps=0;
    record();
    pause(false);
  }
  el("renew").onclick=()=>renew(sim.thickness);
  thickness.oninput=()=>{
    const depth=thickness.valueAsNumber/1000;
    if(depth!==sim.thickness) renew(depth);
  };
  el("freeze").onclick=()=>pause(!paused);
  el("single").onclick=()=>{pause(true);advance(4);};
  for(const [id,key,scale,unit,places] of [
    ["diameter","radius",.0005,"mm",0],["mass","mass",1,"kg",2],
    ["velocity","speed",1,"m/s",1],["depth","depth",.001,"mm",0],["gap","gap",.001,"mm",0],
    ["stiffness","stiffness",.01,"%",0],["strength","strength",.01,"%",0],
    ["hammer-base","hammerBase",1,"m/s",2],["hammer-mass","hammerMass",1,"kg",2]
  ]) {
    const input=el(id);
    const output=document.querySelector('output[for="'+id+'"]');
    input.oninput=()=>{
      sim.settings[key]=input.valueAsNumber*scale;
      output.textContent=number(input.valueAsNumber,places)+" "+unit;
      if(key==="stiffness") sim.retune();
      if(key==="radius" && sim.ball.state==="idle") sim.ball.z=sim.home();
      sync();
    };
    input.oninput();
  }
  el("fracture").onchange=()=>{
    sim.settings.fracture=el("fracture").checked;
    el("strength").disabled=!sim.settings.fracture;
  };
  el("grain").onchange=()=>{
    sim.settings.grain=Number(el("grain").value);
    sim.retune();
    sync();
  };
  el("live-grid").onchange=el("wear").onchange=sync;
  record();
  return {show,hide,tick,csv,resize(){if(active && fitted) home();},
          get active(){return active;}};
}
