// Axe mode: splitting a log on a chopping block. The blow is computed by
// split/worker.js (orthotropic continuum, cohesive cracks, VCCT front, axe
// contact with friction); the pieces then fall as rigid bodies.
import {strikeCursor} from "./strike-cursor.js";
import * as T from "three";
import workerCode from "./dist/split-worker.txt";
import {t,num,languages} from "./i18n.js";
import {words} from "./axe-words.js";
import {Piece} from "./split/rigid.js";

for(const code in words) Object.assign(languages[code].text,words[code]);

const el=id=>document.getElementById(id);
const set=(id,text)=>{el(id).textContent=text;};
import {BLOCK} from "./split/rigid.js";
const RING=.003;     // ring width of the log (m), display only
const GRAVITY=9.81;

// Wood shading from the reference position: growth rings on the ends and
// on split faces, fibres along the grain, bark on the sides.
export function woodMaterial(ring) {
  const m=new T.MeshStandardMaterial({roughness:.82,metalness:0,side:T.DoubleSide});
  m.onBeforeCompile=s=>{
    s.uniforms.ring={value:ring};
    s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nattribute vec3 ref;attribute float kind;varying vec3 vRef;varying float vKind;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvRef=ref;vKind=kind;");
    s.fragmentShader=s.fragmentShader.replace("#include <common>",`#include <common>
uniform float ring;varying vec3 vRef;varying float vKind;
vec3 woodTone(vec3 p,float kind){
  float r=length(p.xy), a=atan(p.y,p.x);
  float rr=r+.0011*sin(a*5.+p.z*3.)+.0005*sin(a*13.+1.7);
  float g=fract(rr/ring);
  float late=smoothstep(.6,.9,g)*(1.-smoothstep(.95,1.,g));
  vec3 c=mix(vec3(.93,.81,.6),vec3(.73,.52,.31),late*.85);
  c=mix(vec3(.55,.36,.2),c,smoothstep(.0,.004,r));
  if(kind<.5){
    float n=.5+.5*sin(p.z*170.+3.*sin(a*37.));
    float m=.5+.5*sin(a*61.+p.z*14.);
    c=mix(vec3(.22,.16,.11),vec3(.44,.33,.24),n*m);
  } else if(kind>2.5){
    float f=.5+.5*sin((p.x*.71+p.y*1.29)*2400.+2.*sin(p.z*37.));
    c=c*(1.04+.06*f);
  } else {
    c*=.95+.04*sin(p.x*830.+p.y*270.);
  }
  return c;
}`).replace("#include <color_fragment>","#include <color_fragment>\ndiffuseColor.rgb*=woodTone(vRef,vKind);");
  };
  return m;
}

// Axe head (edge along y, apex at the origin, pointing down) and handle.
export function axeModel(o) {
  const g=new T.Group();
  const H=.17, eye=.09, half=o.width/2, taper=Math.tan(o.angle*Math.PI/360);
  const rise=half/taper;
  const sections=[[0,.0003,o.edge/2],[Math.min(rise,eye*.9),half,o.edge/2-.005],[eye,half,.028],[H,half*.9,.025]];
  if(rise>eye*.9) sections.splice(2,0);
  const pos=[], col=[], idx=[];
  for(const [z,hx,hy] of sections) {
    const shine=z<.02?1:0;
    for(const [sx,sy] of [[-1,-1],[1,-1],[1,1],[-1,1]]) {
      pos.push(sx*hx,sy*hy,z);
      col.push(...(shine?[.78,.8,.82]:[.24,.26,.29]));
    }
  }
  for(let s=0;s<sections.length-1;s++) for(let k=0;k<4;k++) {
    const a=4*s+k, b=4*s+(k+1)%4, c=a+4, d=b+4;
    idx.push(a,b,d,a,d,c);
  }
  const top=4*(sections.length-1);
  idx.push(top,top+1,top+2,top,top+2,top+3,0,2,1,0,3,2);
  const geo=new T.BufferGeometry();
  geo.setAttribute("position",new T.Float32BufferAttribute(pos,3));
  geo.setAttribute("color",new T.Float32BufferAttribute(col,3));
  geo.setIndex(idx);
  const flat=geo.toNonIndexed(); flat.computeVertexNormals();
  g.add(new T.Mesh(flat,new T.MeshStandardMaterial({vertexColors:true,metalness:.75,roughness:.38})));
  const handle=new T.Mesh(new T.CylinderGeometry(.015,.017,.74,18),new T.MeshStandardMaterial({color:0x9c6a3c,roughness:.6}));
  handle.position.set(0,.37,H-.035);
  g.add(handle);
  return g;
}

function blockModel() {
  const geo=new T.CylinderGeometry(BLOCK.radius,BLOCK.radius*1.03,BLOCK.height,64,1);
  geo.rotateX(Math.PI/2);
  geo.translate(0,0,-BLOCK.height/2);
  const n=geo.attributes.position.count, kind=new Float32Array(n);
  for(const grp of geo.groups) for(let i=grp.start;i<grp.start+grp.count;i++) kind[geo.index.array[i]]=grp.materialIndex===0?0:1;
  geo.setAttribute("ref",geo.attributes.position.clone());
  geo.setAttribute("kind",new T.BufferAttribute(kind,1));
  geo.clearGroups();
  const block=new T.Mesh(geo,woodMaterial(.006));
  const ground=new T.Mesh(new T.CircleGeometry(1.6,64),new T.MeshStandardMaterial({color:0x6f7d5c,roughness:1}));
  ground.position.z=-BLOCK.height-.001;
  const g=new T.Group(); g.add(block,ground);
  return g;
}

export function axeMode(scene,camera,controls,canvas,redraw) {
  const root=new T.Group();
  root.rotation.x=-Math.PI/2;       // engine z up, three y up
  root.visible=false;
  scene.add(root);
  root.add(blockModel());
  const logMaterial=woodMaterial(RING);
  let logMesh=null, axe=null, ghost=null, aimLine=null;
  let worker=null, mesh=null, x=null, offset=null, frames=[], trace=[], pieces=[], running=false, falling=false;
  let fresh=true, builtAim=null, aim=0, outcome=null, replay=null, active=false, lastFrame=null, built=null;

  const sliders=["axe-mass","axe-speed","axe-angle","axe-friction","log-diameter","log-length","axe-aim"];
  const value=id=>Number(el(id).value);
  const axeSettings=()=>({mass:value("axe-mass"),speed:value("axe-speed"),angle:value("axe-angle"),
    width:.05,edge:.1,length:.17,radius:.0003,friction:value("axe-friction")});
  const logSettings=()=>({radius:value("log-diameter")/200,length:value("log-length")/100,level:Number(el("axe-level").value)});

  function startWorker() {
    worker=new Worker(URL.createObjectURL(new Blob([workerCode],{type:"text/javascript"})));
    worker.onmessage=e=>receive(e.data);
    worker.onerror=e=>{status("error",e.message);running=false;};
  }
  function receive(m) {
    if(m.type==="mesh") setMesh(m);
    else if(m.type==="ready") {built=logSettings(); if(!running) status("ready");}
    else if(m.type==="frame") {
      if(!running) return;
      x=m.x; lastFrame=m;
      frames.push({mesh,x:m.x,nose:m.nose,time:m.time});
      trace.push(m);
      draw(m.x,m.nose); readings(m);
    }
    else if(m.type==="done") finish(m);
  }

  function setMesh(m) {
    mesh=m;
    const R=m.radius, n=m.X.length/3;
    // Bark: lateral nodes are drawn on the true circle (display only).
    offset=new Float32Array(3*n);
    for(let i=0;i<n;i++) if(m.lateral[i]) {
      const X=m.X[3*i], Y=m.X[3*i+1], r=Math.hypot(X,Y);
      if(r>1e-6) {offset[3*i]=X*(R/r-1); offset[3*i+1]=Y*(R/r-1);}
    }
    m.offset=offset;
    const quads=m.quads.length/4;
    const geo=new T.BufferGeometry();
    const ref=new Float32Array(12*quads), kind=new Float32Array(4*quads), index=new Uint32Array(6*quads);
    for(let q=0;q<quads;q++) {
      for(let p=0;p<4;p++) {
        const node=m.quads[4*q+p];
        for(let c=0;c<3;c++) ref[12*q+3*p+c]=m.X[3*node+c]+offset[3*node+c];
        kind[4*q+p]=m.kind[q];
      }
      index.set([4*q,4*q+1,4*q+2,4*q,4*q+2,4*q+3],6*q);
    }
    geo.setAttribute("position",new T.BufferAttribute(new Float32Array(12*quads),3));
    geo.setAttribute("ref",new T.BufferAttribute(ref,3));
    geo.setAttribute("kind",new T.BufferAttribute(kind,1));
    geo.setIndex(new T.BufferAttribute(index,1));
    m.geometry=geo;
    if(!running) draw(m.X,null);
  }
  function show3(meshData,positions) {
    if(!logMesh) {logMesh=new T.Mesh(meshData.geometry,logMaterial); root.add(logMesh);}
    if(logMesh.geometry!==meshData.geometry) logMesh.geometry=meshData.geometry;
    const pos=meshData.geometry.attributes.position.array, q=meshData.quads, off=meshData.offset;
    for(let i=0;i<q.length;i++) {
      const n=q[i];
      pos[3*i]=positions[3*n]+off[3*n]; pos[3*i+1]=positions[3*n+1]+off[3*n+1]; pos[3*i+2]=positions[3*n+2]+off[3*n+2];
    }
    meshData.geometry.attributes.position.needsUpdate=true;
    meshData.geometry.computeVertexNormals();
    meshData.geometry.computeBoundingSphere();
  }
  function draw(positions,nose,meshData=mesh) {
    if(!meshData) return;
    show3(meshData,positions);
    if(axe) {
      axe.visible=!!nose || !!outcome;
      if(nose) axe.position.set(nose[0],0,nose[1]);
    }
    redraw();
  }
  function placeGhost() {
    if(!ghost) return;
    ghost.visible=active && !running && !falling && !replay && !outcome?.split;
    const L=built?built.length:value("log-length")/100;
    ghost.position.set(aim,0,L+.06);
    aimLine.position.set(aim,0,L+.0008);
    const R=built?built.radius:value("log-diameter")/200, chord=Math.sqrt(Math.max(0,R*R-aim*aim));
    aimLine.scale.set(1,chord*2,1);
    aimLine.visible=ghost.visible;
    redraw();
  }
  function rebuildAxe() {
    if(axe) root.remove(axe);
    if(ghost) root.remove(ghost);
    axe=axeModel(axeSettings()); axe.visible=false; root.add(axe);
    ghost=axeModel(axeSettings());
    ghost.traverse(o=>{if(o.material){o.material=o.material.clone();o.material.transparent=true;o.material.opacity=.35;}});
    root.add(ghost);
    if(!aimLine) {
      aimLine=new T.Mesh(new T.PlaneGeometry(.0025,1),new T.MeshBasicMaterial({color:0x2fd1a8,side:T.DoubleSide}));
      root.add(aimLine);
    }
    placeGhost();
  }

  function newLog() {
    worker.postMessage({type:"stop"});
    running=falling=false; replay=null; outcome=null; frames=[]; trace=[]; pieces=[];
    fresh=true;
    const s=logSettings();
    builtAim=aim;
    worker.postMessage({type:"build",...s,aim});
    el("axe-replay").disabled=true;
    el("axe-result").dataset.state="";
    set("axe-result-text",t("axeResultNone"));
    for(const id of ["axe-depth","axe-peak","axe-time"]) set(id,"–");
    energyRows(null);
    status("building");
    placeGhost();
  }
  function strike() {
    if(running) return;
    if(outcome && outcome.split) newLog();
    replay=null; falling=false;
    if(fresh && builtAim!==aim) {builtAim=aim; worker.postMessage({type:"build",...logSettings(),aim});}
    fresh=false; outcome=null; frames=[]; trace=[];
    rebuildAxe();
    running=true;
    status("running");
    worker.postMessage({type:"strike",axe:axeSettings(),aim});
    placeGhost();
  }
  function finish(m) {
    running=false;
    outcome=m;
    set("axe-peak",num(m.peak/1000,1)+" kN");
    if(m.split) {
      status("split",m.splitTime);
      el("axe-result").dataset.state="split";
      set("axe-result-text",t("axeResultSplit",{ms:num(m.splitTime*1e3,2)}));
      pieces=m.fragments.map(f=>new Piece(f,x));
      falling=true; fallTime=0;
      rigidFrames=[];
    } else {
      const stuck=m.nose && m.nose[1]<(built?.length??.25);
      el("axe-result").dataset.state=stuck?"stuck":"";
      set("axe-result-text",t(stuck?"axeResultStuck":"axeResultBounce",{mm:num(m.depth*1e3,0)}));
      status(stuck?"stuck":"bounce");
      el("axe-replay").disabled=false;
    }
    placeGhost();
  }
  let fallTime=0, rigidFrames=[], axeFall=null;
  function fall(dt) {
    if(!falling) return;
    const h=1/1000;
    let left=Math.min(dt,.05);
    const out=x.slice();
    if(!axeFall) axeFall={nose:outcome.nose.slice(),v:outcome.vz};
    while(left>0) {
      for(const p of pieces) p.step(h);
      // The axe goes on into the block, or falls back on it.
      const a=axeFall;
      if(a.nose[1]>-.004) {a.v-=GRAVITY*h; a.nose[1]+=a.v*h; if(a.nose[1]<=-.004) {a.nose[1]=-.004; a.v=0;}}
      left-=h; fallTime+=h;
    }
    for(const p of pieces) p.place(out);
    follow();
    draw(out,axeFall.nose);
    rigidFrames.push({x:out,nose:axeFall.nose.slice()});
    if(fallTime>2.5 || pieces.every(p=>p.rest>.3)) {
      falling=false; axeFall=null;
      el("axe-replay").disabled=false;
      placeGhost();
    }
  }

  function readings(m) {
    set("axe-depth",num(Math.max(0,m.depth)*1e3,1)+" mm");
    set("axe-time",num(m.time*1e3,2)+" ms");
    set("axe-force",num(m.force/1000,1)+" kN");
    energyRows(m);
    if(running) status("running",m.time);
  }
  const ENERGY=[["axeEnCrack","#c75840",e=>e.cracking],["axeEnCrush","#d69032",e=>e.crushing],
    ["axeEnFriction","#9578a6",e=>e.friction],["axeEnPieces","#1a7f74",e=>e.kinetic],
    ["axeEnElastic","#5181b9",e=>e.elastic],["axeEnAxe","#56646a",e=>e.body],["axeEnOther","#a7a29a",e=>e.viscous+e.block]];
  function energyRows(m) {
    const box=el("axe-energy");
    if(!box.children.length) for(const [key,color] of ENERGY) {
      const row=document.createElement("div"); row.className="row";
      row.innerHTML='<span><i class="dot" style="background:'+color+'"></i><span data-i18n="'+key+'">'+t(key)+'</span></span><strong></strong>';
      box.appendChild(row);
    }
    ENERGY.forEach(([,,get],i)=>{box.children[i].querySelector("strong").textContent=m?num(get(m.energy),1)+" J":"–";});
    set("axe-residual",m?num(m.error,2)+" J":"–");
  }
  function status(state,v) {
    const text={ready:t("axeReady"),building:t("axeBuilding"),running:t("axeRunning",{ms:num((v??0)*1e3,2)}),
      split:t("axeSplit"),stuck:t("axeStuck"),bounce:t("axeBounce"),error:t("axeError")+(v??"")}[state];
    set("axe-status",text);
    set("clock",state==="running"?t("axeClock",{ms:num((v??0)*1e3,2)}):"");
  }

  function startReplay() {
    if(!frames.length) return;
    replay={i:0,acc:0,rigid:0};
    placeGhost();
  }
  function play(dt) {
    if(!replay) return;
    replay.acc+=dt;
    if(replay.i<frames.length) {
      const f=frames[Math.min(frames.length-1,Math.floor(replay.acc*30))];
      replay.i=Math.floor(replay.acc*30);
      draw(f.x,f.nose,f.mesh);
      set("clock",t("axeClock",{ms:num(f.time*1e3,2)}));
      return;
    }
    const k=Math.floor((replay.acc-frames.length/30)*60);
    if(k<rigidFrames.length) {draw(rigidFrames[k].x,rigidFrames[k].nose); set("clock",""); return;}
    replay=null; set("clock",""); placeGhost();
  }

  // Aim by pointing at the top of the log.
  const ray=new T.Raycaster(), ndc=new T.Vector2();
  function topPoint(e) {
    const rect=canvas.getBoundingClientRect();
    ndc.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    ray.setFromCamera(ndc,camera);
    const L=built?built.length:value("log-length")/100;
    const plane=new T.Plane(new T.Vector3(0,1,0),-L);      // three y = engine z
    const p=new T.Vector3();
    if(!ray.ray.intersectPlane(plane,p)) return null;
    const ex=p.x, ey=-p.z, R=built?built.radius:value("log-diameter")/200;
    return Math.hypot(ex,ey)<R?ex:null;
  }
  function setAim(v) {
    const R=built?built.radius:value("log-diameter")/200;
    aim=Math.max(-.8*R,Math.min(.8*R,v));
    el("axe-aim").value=Math.round(Math.abs(aim)/R*100);
    el("axe-aim").oninput(null,true);
  }
  const cursor=strikeCursor(canvas,e=>
    !active || topPoint(e)===null?"":running || falling?"busy":"axe-down");
  let down=false;
  canvas.addEventListener("pointerdown",e=>{if(active && e.button===0) down=true;});
  canvas.addEventListener("pointerup",e=>{
    if(!active || e.button!==0 || !down) return;
    down=false;
    if(cursor.moved() || running || falling) return;
    const p=topPoint(e);
    if(p===null) return;
    if(fresh || outcome?.split) setAim(p);
    strike();
  });
  canvas.addEventListener("pointermove",e=>{
    if(!active || running || falling || replay || !fresh) return;
    const p=topPoint(e);
    if(p!==null) setAim(p);
  });

  function labels() {
    const out=(id,text)=>{el(id).parentElement.querySelector("output").textContent=text;};
    out("axe-mass",num(value("axe-mass"),2)+" kg");
    out("axe-speed",num(value("axe-speed"),1)+" m/s");
    out("axe-angle",num(value("axe-angle"),0)+"°");
    out("axe-friction",num(value("axe-friction"),2));
    out("log-diameter",num(value("log-diameter"),0)+" cm");
    out("log-length",num(value("log-length"),0)+" cm");
    out("axe-aim",num(Math.abs(aim)*1e3,0)+" mm");
    const m=value("axe-mass"), v=value("axe-speed");
    set("axe-kinetic",t("axeKinetic",{j:num(.5*m*v*v,0)}));
  }
  function wire() {
    for(const id of ["axe-mass","axe-speed","axe-angle","axe-friction"]) el(id).oninput=()=>{labels(); if(!running) rebuildAxe();};
    for(const id of ["log-diameter","log-length"]) {
      el(id).oninput=labels;
      el(id).onchange=()=>{setAim(aim); newLog();};
    }
    el("axe-level").onchange=newLog;
    el("axe-aim").oninput=(e,keep)=>{
      const R=built?built.radius:value("log-diameter")/200;
      if(!keep) aim=value("axe-aim")/100*R;
      labels(); placeGhost();
    };
    el("axe-strike").onclick=strike;
    el("axe-new").onclick=newLog;
    el("axe-replay").onclick=startReplay;
    el("axe-home").onclick=home;
  }
  const HOME=[.78,.62,.86];
  function home() {
    controls.target.set(0,.17,0);
    camera.position.set(...HOME);
    controls.update(); redraw();
  }
  // During the fall, back the camera off to keep the pieces in view.
  function follow() {
    let reach=.35;
    for(const p of pieces) reach=Math.max(reach,Math.hypot(p.c[0],p.c[1])+.25);
    const want=reach/.35*Math.hypot(...HOME);
    const d=camera.position.clone().sub(controls.target), now=d.length();
    if(want>now) {d.setLength(now+(want-now)*.08); camera.position.copy(controls.target).add(d); controls.update();}
  }

  function show() {
    active=root.visible=true;
    if(!worker) {startWorker(); wire(); labels(); rebuildAxe(); newLog();}
    set("help",t("axeHelp"));
    home();
    placeGhost();
  }
  function hide() {if(active) cursor.clear(); active=root.visible=false; set("clock","");}
  function tick(dt) {
    if(!active) return;
    cursor.update();
    fall(dt); play(dt);
  }
  function relabel() {
    labels();
    if(!active) return;
    set("help",t("axeHelp"));
    const box=el("axe-energy");
    for(const node of box.querySelectorAll("[data-i18n]")) node.textContent=t(node.dataset.i18n);
    if(outcome) {
      if(outcome.split) set("axe-result-text",t("axeResultSplit",{ms:num(outcome.splitTime*1e3,2)}));
      else set("axe-result-text",t(el("axe-result").dataset.state==="stuck"?"axeResultStuck":"axeResultBounce",{mm:num(outcome.depth*1e3,0)}));
    } else set("axe-result-text",t("axeResultNone"));
    status(running?"running":outcome?(outcome.split?"split":el("axe-result").dataset.state==="stuck"?"stuck":"bounce"):"ready",lastFrame?.time);
  }
  function csv() {
    const head="t_ms,depth_mm,axe_force_kN,axe_side_kN,axe_speed_m_s,open_cm2,pieces,crack_J,crush_J,friction_J,kinetic_J,elastic_J,axe_J,other_J,error_J";
    const rows=trace.map(m=>[m.time*1e3,m.depth*1e3,m.force/1e3,m.side/1e3,m.vz,m.open*1e4,m.pieces,
      m.energy.cracking,m.energy.crushing,m.energy.friction,m.energy.kinetic,m.energy.elastic,m.energy.body,
      m.energy.viscous+m.energy.block,m.error].map(v=>+Number(v).toPrecision(6)).join(","));
    return [head,...rows].join("\n")+"\n";
  }
  return {show,hide,tick,relabel,csv,get active(){return active;}};
}
