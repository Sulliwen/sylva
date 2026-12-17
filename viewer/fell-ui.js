// Felling mode: chopping a standing trunk. Each blow is computed by
// split/fell-worker.js (same continuum, cohesive cut and axe contact as the
// splitting mode, here across the grain of green wood); the axe is pulled
// out with the force the clamped cheeks require; chips fall; the tree
// goes over when its weakest section gives way.
import {strikeCursor} from "./strike-cursor.js";
import * as T from "three";
import workerCode from "./dist/fell-worker.txt";
import {t,num,languages} from "./i18n.js";
import {words} from "./fell-words.js";
import {woodMaterial,axeModel} from "./axe.js";

for(const code in words) Object.assign(languages[code].text,words[code]);

const el=id=>document.getElementById(id);
const set=(id,text)=>{el(id).textContent=text;};
const GRAVITY=9.81;
const RING=.0035;

// Axe frame for a horizontal blow from side s (-1: from -x): columns u
// (normal to the blade, up), a (along the edge), b (back from the edge).
function frame(side) {
  return new T.Matrix4().makeBasis(new T.Vector3(0,0,1),new T.Vector3(0,-side,0),new T.Vector3(side,0,0));
}

// The rest of the tree above the computed length: tapered trunk and crown.
function upperTree(R,base,height) {
  const g=new T.Group();
  const top=Math.max(.02,R*.12), length=height-base;
  const geo=new T.CylinderGeometry(top,R,length,40,24,true);
  geo.rotateX(Math.PI/2); geo.translate(0,0,base+length/2);
  const n=geo.attributes.position.count;
  geo.setAttribute("ref",geo.attributes.position.clone());
  geo.setAttribute("kind",new T.BufferAttribute(new Float32Array(n),1));
  g.add(new T.Mesh(geo,woodMaterial(RING)));
  const green=new T.MeshStandardMaterial({color:0x2c4a32,roughness:.95,flatShading:true});
  const crown=height*.62;
  for(let i=0;i<7;i++) {
    const z=height-crown+i*crown/7, r=(1-i/7)*height*.17+.3;
    const cone=new T.Mesh(new T.ConeGeometry(r,crown/3.2,14,1),green);
    cone.rotation.x=Math.PI/2; cone.position.z=z+crown/6.4;
    g.add(cone);
  }
  return g;
}

export function fellMode(scene,camera,controls,canvas,redraw) {
  const root=new T.Group();
  root.rotation.x=-Math.PI/2;       // engine z up, three y up
  root.visible=false;
  scene.add(root);
  const ground=new T.Mesh(new T.CircleGeometry(40,64),new T.MeshStandardMaterial({color:0x5f6f4c,roughness:1}));
  ground.position.z=-.001;
  root.add(ground);
  const trunkMaterial=woodMaterial(RING);
  let trunkMesh=null, upper=null, axe=null, ghost=null, worker=null, mesh=null, x=null, offset=null;
  let built=null, state="idle", aim=null, active=false, chips=[], fallen=null, pulling=null, need=0, last=null;
  let deepest=0, blows=0, engine=null;

  const value=id=>Number(el(id).value);
  const axeSettings=()=>({mass:value("fell-mass"),speed:value("fell-speed"),angle:value("fell-angle"),
    width:.03,edge:.09,length:.13,radius:.0003,friction:value("fell-friction")});
  const treeSettings=()=>({radius:value("fell-diameter")/200,level:Number(el("fell-level").value),
    tree:{height:value("fell-height"),lean:value("fell-lean")}});

  function startWorker() {
    worker=new Worker(URL.createObjectURL(new Blob([workerCode],{type:"text/javascript"})));
    worker.onmessage=e=>receive(e.data);
    worker.onerror=e=>{state="idle"; status("error",e.message);};
  }
  function receive(m) {
    if(m.type==="mesh") setMesh(m);
    else if(m.type==="ready") ready(m);
    else if(m.type==="frame") {if(state==="running") {x=m.x; last=m; draw(m.x,m); readings(m);}}
    else if(m.type==="chips") {for(const c of m.chips) chips.push(chipBody(c));}
    else if(m.type==="engine") {engine=m.gpu?"fellGpu":"fellCpu"; labels();}
    else if(m.type==="lost") newTree();
    else if(m.type==="done") done(m);
    else if(m.type==="held") {need=m.need; status("held");}
    else if(m.type==="after") after(m);
  }

  function ready(m) {
    built={...treeSettings(),zone:m.zone,height:m.height,planes:m.planes};
    if(upper) root.remove(upper);
    upper=upperTree(built.radius,built.height,built.tree.height);
    root.add(upper);
    state="ready"; deepest=0; blows=0;
    showSection(m.section);
    set("fell-blows","0"); set("fell-notch","0 mm"); set("fell-lost","0 g");
    set("fell-result-text",t("fellResultNone")); el("fell-result").dataset.state="";
    status("ready");
    placeGhost();
  }
  function setMesh(m) {
    mesh=m;
    const R=m.radius, n=m.X.length/3;
    offset=new Float32Array(3*n);
    for(let i=0;i<n;i++) if(m.lateral[i]) {
      const X=m.X[3*i], Y=m.X[3*i+1], r=Math.hypot(X,Y);
      if(r>1e-6) {offset[3*i]=X*(R/r-1); offset[3*i+1]=Y*(R/r-1);}
    }
    m.offset=offset;
    const quads=m.quads.length/4, geo=new T.BufferGeometry();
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
    if(!x || x.length<m.X.length) x=m.X.slice();
    draw(x,null);
  }
  function draw(positions,frameData) {
    if(!mesh) return;
    if(!trunkMesh) {trunkMesh=new T.Mesh(mesh.geometry,trunkMaterial); root.add(trunkMesh);}
    if(trunkMesh.geometry!==mesh.geometry) trunkMesh.geometry=mesh.geometry;
    const pos=mesh.geometry.attributes.position.array, q=mesh.quads, off=mesh.offset;
    const tilt=fallen?fallen.transform:null;
    for(let i=0;i<q.length;i++) {
      const n=q[i];
      let a=positions[3*n]+off[3*n], b=positions[3*n+1]+off[3*n+1], c=positions[3*n+2]+off[3*n+2];
      if(tilt && mesh.X[3*n+2]>fallen.z) [a,b,c]=tilt(a,b,c);
      pos[3*i]=a; pos[3*i+1]=b; pos[3*i+2]=c;
    }
    mesh.geometry.attributes.position.needsUpdate=true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
    if(axe) {
      const nose=frameData?.nose;
      axe.visible=!!nose && state!=="ready" && state!=="fallen";
      if(nose) {axe.matrix.copy(frame(frameData.side)).setPosition(...nose); axe.matrixWorldNeedsUpdate=true;}
    }
    redraw();
  }
  function makeAxe() {
    for(const o of [axe,ghost]) if(o) root.remove(o);
    axe=axeModel(axeSettings()); axe.matrixAutoUpdate=false; axe.visible=false; root.add(axe);
    ghost=axeModel(axeSettings()); ghost.matrixAutoUpdate=false;
    ghost.traverse(o=>{if(o.material){o.material=o.material.clone();o.material.transparent=true;o.material.opacity=.35;}});
    root.add(ghost);
    placeGhost();
  }
  function placeGhost() {
    if(!ghost) return;
    ghost.visible=active && state==="ready" && !!aim && !cursor.away();
    if(aim) {
      const R=built?built.radius:value("fell-diameter")/200;
      ghost.matrix.copy(frame(aim.side)).setPosition(aim.side*(R+.05),0,aim.z);
      ghost.matrixWorldNeedsUpdate=true;
    }
    redraw();
  }

  function newTree() {
    worker.postMessage({type:"stop"});
    state="building"; fallen=null; pulling=null; chips.forEach(c=>root.remove(c.mesh)); chips=[];
    if(trunkMesh) {root.remove(trunkMesh); trunkMesh=null;}
    x=null; mesh=null; last=null;
    worker.postMessage({type:"build",...treeSettings()});
    status("building");
    energyRows(null);
    for(const id of ["fell-depth","fell-peak","fell-need"]) set(id,"–");
    home();
    placeGhost();
  }
  function chop() {
    if(state!=="ready" || !aim) return;
    state="running";
    makeAxe();
    worker.postMessage({type:"chop",axe:axeSettings(),z:aim.z,side:aim.side});
    status("running",0);
    placeGhost();
  }
  function done(m) {
    blows++;
    set("fell-blows",String(blows));
    set("fell-peak",num(m.peak/1000,1)+" kN");
    energyRows(m);
    set("fell-depth",num(m.deepest*1e3,1)+" mm");
    if(m.state==="stuck") {
      state="planted"; need=m.need;
      set("fell-need",num(need,0)+" N");
      el("fell-result").dataset.state="stuck";
      set("fell-result-text",t("fellResultPlanted",{mm:num(m.depth*1e3,0),n:num(need,0)}));
      status("planted");
    } else {
      state="settling";
      set("fell-need","0 N");
      el("fell-result").dataset.state="";
      set("fell-result-text",t("fellResultOut",{mm:num(m.deepest*1e3,0),v:num(Math.max(0,m.vz),1)}));
      status("settling");
    }
  }
  function after(m) {
    x=m.x;
    for(const c of m.chips) chips.push(chipBody(c));
    set("fell-lost",num(m.lost.mass*1e3,0)+" g");
    if(m.fallen.length) set("fell-result-text",el("fell-result-text").textContent+" · "+t("fellResultChips",{n:m.fallen.length,g:num(m.fallen.reduce((a,w)=>a+w,0)*1e3,0)}));
    deepest=m.notch;
    set("fell-notch",num(deepest*1e3,0)+" mm");
    if(axe) axe.visible=false;
    draw(x,null);
    showSection(m.section);
    if(m.section.falls) startFall(m.section);
    else {state="ready"; status("ready");}
    placeGhost();
  }
  function showSection(s) {
    set("fell-hold",num(Math.min(999,s.ratio*100),s.ratio<.1?1:0)+" %");
    el("fell-hold").dataset.warn=s.ratio>.6?"1":"";
  }

  // Pull: the force grows while the button is held.
  function startPull() {
    if(state!=="planted") return;
    pulling={force:0};
    status("pulling");
  }
  function stopPull() {
    if(!pulling) return;
    const f=pulling.force; pulling=null;
    if(state==="planted") {worker.postMessage({type:"pull",force:f}); if(f>=need) {state="settling"; status("settling");}}
  }
  function pullTick(dt) {
    if(!pulling) return;
    const max=value("fell-pull");
    pulling.force=Math.min(max,pulling.force+dt*max/1.2);
    set("fell-status",t("fellPulling",{f:num(pulling.force,0),n:num(need,0)}));
    if(pulling.force>=need) stopPull();
  }

  // Chips: rigid fall to the ground.
  function chipBody(c) {
    const geo=new T.BufferGeometry(), n=c.positions.length/3;
    const local=new Float32Array(c.positions.length), index=[];
    for(let i=0;i<n;i++) for(let k=0;k<3;k++) local[3*i+k]=c.positions[3*i+k]-c.center[k];
    for(let q=0;q<n/4;q++) index.push(4*q,4*q+1,4*q+2,4*q,4*q+2,4*q+3);
    geo.setAttribute("position",new T.BufferAttribute(local,3));
    geo.setAttribute("ref",new T.BufferAttribute(c.positions.slice(),3));
    geo.setAttribute("kind",new T.BufferAttribute(new Float32Array(n).fill(3),1));
    geo.setIndex(index); geo.computeVertexNormals();
    const m=new T.Mesh(geo,trunkMaterial);
    m.position.set(...c.center);
    root.add(m);
    const spin=[(Math.random()-.5)*20,(Math.random()-.5)*20,(Math.random()-.5)*20];
    // Single cells can leave at tens of m/s: shown slower to stay visible.
    const fast=Math.max(1,Math.hypot(...c.velocity)/4);
    return {mesh:m,v:c.velocity.map(v=>v/fast),spin,low:Math.min(...Array.from({length:n},(_,i)=>local[3*i+2])),rest:false};
  }
  function chipTick(dt) {
    for(const c of chips) {
      if(c.rest) continue;
      c.v[2]-=GRAVITY*dt;
      c.mesh.position.x+=c.v[0]*dt; c.mesh.position.y+=c.v[1]*dt; c.mesh.position.z+=c.v[2]*dt;
      c.mesh.rotation.x+=c.spin[0]*dt; c.mesh.rotation.y+=c.spin[1]*dt; c.mesh.rotation.z+=c.spin[2]*dt;
      if(c.mesh.position.z<.006) {c.mesh.position.z=.006; c.rest=true;}
    }
    if(chips.some(c=>!c.rest)) redraw();
  }

  // The tree goes over: rigid rotation about the hinge, driven by its
  // weight (centre of mass at 0.35 of the height, moment of inertia of a
  // tapered pole about its foot, about 0.2 m H²).
  function startFall(s) {
    const H=built.tree.height, lean=built.tree.lean*Math.PI/180;
    fallen={z:s.z,hinge:s.hinge,side:s.fall,angle:0,rate:0,lean,H,transform:null,time:0};
    state="fallen";
    el("fell-result").dataset.state="split";
    set("fell-result-text",t("fellResultFall",{n:blows,g:num(0,0)}));
    status("fallen");
  }
  function fallTick(dt) {
    if(!fallen || fallen.angle>=Math.PI/2-.02) return;
    const f=fallen, h=.35*f.H, I=.2*f.H*f.H;
    let left=Math.min(dt,.05);
    while(left>0) {
      const s=Math.min(left,1/240);
      f.rate+=GRAVITY*h/I*Math.sin(f.angle+f.lean)*s;
      f.angle=Math.min(Math.PI/2-.02,f.angle+f.rate*s);
      left-=s; f.time+=s;
    }
    const c=Math.cos(f.angle), sn=Math.sin(f.angle), x0=f.hinge, z0=f.z, d=f.side;
    f.transform=(a,b,z)=>{const rx=a-x0, rz=z-z0; return [x0+rx*c+d*rz*sn,b,z0-d*rx*sn+rz*c];};
    if(upper) {
      upper.position.set(0,0,0); upper.rotation.set(0,0,0);
      const m=new T.Matrix4().makeTranslation(x0,0,z0).multiply(new T.Matrix4().makeRotationY(d*f.angle)).multiply(new T.Matrix4().makeTranslation(-x0,0,-z0));
      upper.matrixAutoUpdate=false; upper.matrix.copy(m); upper.matrixWorldNeedsUpdate=true;
    }
    draw(x,null);
    // Back the camera off to keep the tree in view.
    const want=Math.min(f.H*1.1,2+f.angle*f.H*.9);
    const off=camera.position.clone().sub(controls.target), now=off.length();
    if(want>now) {off.setLength(now+(want-now)*.06); camera.position.copy(controls.target).add(off); controls.update();}
  }

  function readings(m) {
    set("fell-depth",num(Math.max(0,m.depth)*1e3,1)+" mm");
    energyRows(m);
    status("running",m.time);
  }
  const ENERGY=[["axeEnCrack","#c75840",e=>e.cracking],["axeEnCrush","#d69032",e=>e.crushing],
    ["axeEnFriction","#9578a6",e=>e.friction],["axeEnPieces","#1a7f74",e=>e.kinetic],
    ["axeEnElastic","#5181b9",e=>e.elastic],["axeEnAxe","#56646a",e=>e.body],["fellEnOther","#a7a29a",e=>e.viscous+e.settle]];
  function energyRows(m) {
    const box=el("fell-energy");
    if(!box.children.length) for(const [key,color] of ENERGY) {
      const row=document.createElement("div"); row.className="row";
      row.innerHTML='<span><i class="dot" style="background:'+color+'"></i><span data-i18n="'+key+'">'+t(key)+'</span></span><strong></strong>';
      box.appendChild(row);
    }
    ENERGY.forEach(([,,get],i)=>{box.children[i].querySelector("strong").textContent=m?num(get(m.energy),1)+" J":"–";});
    set("fell-residual",m?num(m.error,2)+" J":"–");
  }
  let lastStatus=["idle"];
  function status(s,v) {
    lastStatus=[s,v];
    const text={ready:t("fellReady"),building:t("fellBuilding"),running:t("axeRunning",{ms:num((v??0)*1e3,2)}),
      planted:t("fellPlanted"),held:t("fellHeld",{n:num(need,0)}),pulling:t("fellPulling",{f:"0",n:num(need,0)}),
      settling:t("fellSettling"),fallen:t("fellFallen"),error:t("axeError")+(v??"")}[s];
    set("fell-status",text);
    set("clock",s==="running"?t("axeClock",{ms:num((v??0)*1e3,2)}):"");
    el("fell-pull-button").disabled=s!=="planted" && s!=="held" && s!=="pulling";
    el("fell-chop").disabled=s!=="ready";
    if(s==="held") state="planted";
  }

  // Aim: point at the bark in the cut zone.
  const ray=new T.Raycaster(), ndc=new T.Vector2();
  function barkPoint(e) {
    if(!built) return null;
    const rect=canvas.getBoundingClientRect();
    ndc.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    ray.setFromCamera(ndc,camera);
    const o=ray.ray.origin, d=ray.ray.direction;
    // three (X,Y,Z) to engine (X,-Z,Y).
    const ox=o.x, oy=-o.z, oz=o.y, dx=d.x, dy=-d.z, dz=d.y, R=built.radius;
    const A=dx*dx+dy*dy, B=2*(ox*dx+oy*dy), C=ox*ox+oy*oy-R*R, D=B*B-4*A*C;
    if(A<1e-12 || D<0) return null;
    const s=(-B-Math.sqrt(D))/(2*A);
    if(s<0) return null;
    const px=ox+s*dx, pz=oz+s*dz;
    const [lo,hi]=built.zone;
    if(pz<lo-.01 || pz>hi+.01) return null;
    let z=built.planes[0];
    for(const p of built.planes) if(Math.abs(p-pz)<Math.abs(z-pz)) z=p;
    return {z,side:px<0?-1:1};
  }
  const cursor=strikeCursor(canvas,e=>{
    if(!active || state==="fallen") return "";
    const p=barkPoint(e);
    return !p?"":state!=="ready"?"busy":p.side<0?"axe-right":"axe-left";
  });
  let down=false;
  canvas.addEventListener("pointerdown",e=>{if(active && e.button===0) down=true;});
  canvas.addEventListener("pointerup",e=>{
    if(!active || e.button!==0 || !down) return;
    down=false;
    if(cursor.moved() || state!=="ready") return;
    const p=barkPoint(e);
    if(p) {aim=p; chop();}
  });
  canvas.addEventListener("pointermove",e=>{
    if(!active || state!=="ready") return;
    const p=barkPoint(e);
    if(p && (!aim || p.z!==aim.z || p.side!==aim.side)) {aim=p; labels(); placeGhost();}
  });

  function labels() {
    const out=(id,text)=>{el(id).parentElement.querySelector("output").textContent=text;};
    out("fell-mass",num(value("fell-mass"),2)+" kg");
    out("fell-speed",num(value("fell-speed"),1)+" m/s");
    out("fell-angle",num(value("fell-angle"),0)+"°");
    out("fell-friction",num(value("fell-friction"),2));
    out("fell-diameter",num(value("fell-diameter"),0)+" cm");
    out("fell-height",num(value("fell-height"),0)+" m");
    out("fell-lean",num(value("fell-lean"),1)+"°");
    out("fell-pull",num(value("fell-pull"),0)+" N");
    const m=value("fell-mass"), v=value("fell-speed");
    set("fell-kinetic",t("axeKinetic",{j:num(.5*m*v*v,0)}));
    set("fell-engine",engine?t(engine):"");
    set("fell-aim",aim?t("fellAim",{cm:num(aim.z*100,0),side:t(aim.side<0?"fellLeft":"fellRight")}):t("fellAimNone"));
  }
  function wire() {
    for(const id of ["fell-mass","fell-speed","fell-angle","fell-friction","fell-pull"]) el(id).oninput=()=>{labels(); if(state==="ready") makeAxe();};
    for(const id of ["fell-diameter","fell-height","fell-lean"]) {el(id).oninput=labels; el(id).onchange=newTree;}
    el("fell-level").onchange=newTree;
    el("fell-chop").onclick=chop;
    el("fell-new").onclick=newTree;
    el("fell-home").onclick=home;
    const b=el("fell-pull-button");
    b.addEventListener("pointerdown",e=>{e.preventDefault(); startPull();});
    for(const ev of ["pointerup","pointerleave","pointercancel"]) b.addEventListener(ev,stopPull);
    b.addEventListener("keydown",e=>{if((e.key===" "||e.key==="Enter") && !e.repeat) startPull();});
    b.addEventListener("keyup",e=>{if(e.key===" "||e.key==="Enter") stopPull();});
  }
  function home() {
    controls.target.set(0,.32,0);
    camera.position.set(-1.45,.95,1.25);
    controls.update(); redraw();
  }

  function show() {
    active=root.visible=true;
    controls.maxDistance=40;
    if(!worker) {startWorker(); wire(); labels(); makeAxe(); newTree();}
    set("help",t("fellHelp"));
    home();
    placeGhost();
  }
  function hide() {
    if(active) {controls.maxDistance=13; cursor.clear();}
    active=root.visible=false; pulling=null; set("clock","");
  }
  function tick(dt) {
    if(!active) return;
    if(cursor.update()) placeGhost();
    pullTick(dt); chipTick(dt); fallTick(dt);
  }
  function relabel() {
    labels();
    if(!active) return;
    set("help",t("fellHelp"));
    for(const node of el("fell-energy").querySelectorAll("[data-i18n]")) node.textContent=t(node.dataset.i18n);
    status(...lastStatus);
  }
  function csv() {
    const m=last;
    if(!m) return "";
    return "blows,notch_mm,last_depth_mm,pull_needed_N\n"+[blows,deepest*1e3,m.depth*1e3,need].join(",")+"\n";
  }
  return {show,hide,tick,relabel,csv,get active(){return active;}};
}
