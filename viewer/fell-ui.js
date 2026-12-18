// Felling mode: chopping a standing trunk. Each blow is computed by
// split/fell-worker.js (same continuum, cohesive cut and axe contact as the
// splitting mode, here across the grain of green wood); the axe is pulled
// out with the force the clamped cheeks require; chips fall. The tree
// above the cut is a beam on the hinge the blows leave (split/stem.js),
// advanced every frame: it sways, leans further as the hinge weakens, and
// goes over when the hinge gives way.
import {strikeCursor} from "./strike-cursor.js";
import * as T from "three";
import workerCode from "./dist/fell-worker.txt";
import {t,num,languages} from "./i18n.js";
import {words} from "./fell-words.js";
import {woodMaterial,axeModel} from "./axe.js";
import {Stem} from "./split/stem.js";

for(const code in words) Object.assign(languages[code].text,words[code]);

const el=id=>document.getElementById(id);
const set=(id,text)=>{el(id).textContent=text;};
const GRAVITY=9.81;
const RING=.0035;
const REAL_TIME=2;             // index of the level in trunkLevels (fell.js)
// Tilt of the trunk above the cut (rad, 3°) past which the hinge is taken
// as broken: the fibres left have been stretched by several percent. From
// there the tree is a rigid body turning about the edge of the stump.
const GO=.05;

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
  const trunk=new T.Mesh(geo,woodMaterial(RING)), cones=[];
  g.add(trunk);
  const green=new T.MeshStandardMaterial({color:0x2c4a32,roughness:.95,flatShading:true});
  // The crown starts above the computed length, also on a very small tree.
  const crown=Math.min(height*.62,length-.1), wide=.3*Math.min(1,height/6);
  for(let i=0;i<7;i++) {
    const z=height-crown+i*crown/7, r=(1-i/7)*height*.17+wide;
    const cone=new T.Mesh(new T.ConeGeometry(r,crown/3.2,14,1),green);
    cone.rotation.x=Math.PI/2; cone.position.z=z+crown/6.4;
    g.add(cone); cones.push({mesh:cone,z});
  }
  g.matrixAutoUpdate=false;
  g.userData={trunk,cones};
  return g;
}
// Under the leaning trunk: the collar that goes into the ground.
function collar(R) {
  const geo=new T.CylinderGeometry(R,R*1.08,.08,40,1,true);
  geo.rotateX(Math.PI/2); geo.translate(0,0,-.04);
  geo.setAttribute("ref",geo.attributes.position.clone());
  geo.setAttribute("kind",new T.BufferAttribute(new Float32Array(geo.attributes.position.count),1));
  return new T.Mesh(geo,woodMaterial(RING));
}

export function fellMode(scene,camera,controls,canvas,redraw) {
  const root=new T.Group();
  root.rotation.x=-Math.PI/2;       // engine z up, three y up
  root.visible=false;
  scene.add(root);
  const ground=new T.Mesh(new T.CircleGeometry(40,64),new T.MeshStandardMaterial({color:0x5f6f4c,roughness:1}));
  ground.position.z=-.001;
  root.add(ground);
  // The tree leans toward -x: everything that belongs to it is drawn in its
  // own frame, turned about the foot.
  const tree=new T.Group();
  root.add(tree);
  const trunkMaterial=woodMaterial(RING);
  let trunkMesh=null, upper=null, foot=null, axe=null, mark=null, worker=null, mesh=null, x=null, offset=null;
  // stem: the tree above the cut (split/stem.js); hinge: what the last blow
  // left of the section; pose: rotation of the tree above the hinge.
  let stem=null, hinge=null, lively=false, struck=null, told=0;
  const pose={matrix:new T.Matrix4(),z:0,tilt:[0,0],drawn:[0,0],on:false};
  // Working the handle while pulling: level 0 to 1, pull: share of the
  // force needed.
  const rock={time:0,level:0,pull:0};
  let built=null, state="idle", aim=null, active=false, chips=[], fallen=null, pulling=null, need=0, last=null;
  let deepest=0, blows=0, engine=null;
  // stroke: axe being swung; rebound: axe leaving the wood; record: last
  // blow, for the slow motion; replay: slow motion under way.
  let stroke=null, rebound=null, record=null, replay=null, waiting=0, rest=null, share=0;
  // Real time mode: the impact follows the click by the time of the swing,
  // whatever is left to compute. asked: click given while the wood settles.
  // hold: the axe has landed at its deepest, the end of the blow (pushed
  // back out, or held) is still being computed; index of what is to show.
  let asked=null, hold=null, card="";
  const quick=()=>Number(el("fell-level").value)===REAL_TIME;
  const ahead=()=>engine==="fellGpu" || quick();
  const quiet=()=>engine==="fellGpu" && quick();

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
    // While the axe is swung, what the blow does waits for the impact.
    if(m.type==="progress") return load(m.value,m.live);
    if(fallen && ["frame","chips","done","held","after"].includes(m.type)) return;
    if(stroke && ["mesh","frame","chips","done","after"].includes(m.type)) {
      stroke.items.push(m);
      stroke.over||=m.type==="done";
      // The head has all but stopped: its deepest point is known.
      if(!stroke.deep && quiet() && m.type==="frame" && m.vz>-.05*stroke.speed) stroke.deep=stroke.items.length;
      return;
    }
    if(hold!==null && ["mesh","frame","chips","done"].includes(m.type)) {
      record.items.push(m);
      if(m.type==="done") {const from=hold; hold=null; play(record.items.slice(from));}
      return;
    }
    if(m.type==="after" && record && state==="settling") record.items.push(m);
    if(m.type==="mesh") setMesh(m);
    else if(m.type==="ready") ready(m);
    else if(m.type==="frame") {if(state==="running") {x=m.x; last=m; draw(m.x,m); readings(m);}}
    else if(m.type==="chips") {for(const c of m.chips) keepChip(c);}
    else if(m.type==="engine") {engine=m.gpu?"fellGpu":"fellCpu"; card=m.card||""; labels();}
    else if(m.type==="lost") newTree();
    else if(m.type==="done") done(m);
    else if(m.type==="held") {need=m.need; status("held");}
    else if(m.type==="after") after(m);
  }

  function ready(m) {
    built={...treeSettings(),zone:m.zone,height:m.height,planes:m.planes,offsets:m.offsets};
    tree.rotation.set(0,-built.tree.lean*Math.PI/180,0); tree.updateMatrix();
    if(upper) tree.remove(upper,foot);
    upper=upperTree(built.radius,built.height,built.tree.height);
    foot=collar(built.radius);
    tree.add(upper,foot);
    stem=new Stem({radius:built.radius,height:built.tree.height,base:m.height,cut:(m.zone[0]+m.zone[1])/2,
      lean:built.tree.lean,...m.stem});
    hinge=m.hinge; stem.setHinge(hinge);
    setPose(0,0); bendUpper(); lively=true;
    state="ready"; deepest=0; blows=0;
    showSway(true);
    set("fell-blows","0"); set("fell-notch","0 mm"); set("fell-lost","0 g");
    set("fell-result-text",t(stem.slender?"fellSlender":"fellResultNone")); el("fell-result").dataset.state="";
    status("ready");
    placeAim();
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
    if(!trunkMesh) {trunkMesh=new T.Mesh(mesh.geometry,trunkMaterial); tree.add(trunkMesh);}
    if(trunkMesh.geometry!==mesh.geometry) trunkMesh.geometry=mesh.geometry;
    const pos=mesh.geometry.attributes.position.array, q=mesh.quads, off=mesh.offset;
    // Above the hinge the wood turns with the tree.
    const e=pose.on?pose.matrix.elements:null;
    for(let i=0;i<q.length;i++) {
      const n=q[i];
      let a=positions[3*n]+off[3*n], b=positions[3*n+1]+off[3*n+1], c=positions[3*n+2]+off[3*n+2];
      if(e && mesh.X[3*n+2]>pose.z) {
        const u=a, v=b, w=c;
        a=e[0]*u+e[4]*v+e[8]*w+e[12]; b=e[1]*u+e[5]*v+e[9]*w+e[13]; c=e[2]*u+e[6]*v+e[10]*w+e[14];
      }
      pos[3*i]=a; pos[3*i+1]=b; pos[3*i+2]=c;
    }
    mesh.geometry.attributes.position.needsUpdate=true;
    mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingSphere();
    if(axe && !stroke && !rebound) {
      const nose=frameData?.nose;
      if(nose && (replay || ["running","planted"].includes(state))) {axe.visible=true; poseAxe(nose,frameData.side,0);}
      else if(!["ready","settling"].includes(state)) axe.visible=false;
    }
    redraw();
  }
  function makeAxe() {
    if(axe) tree.remove(axe);
    axe=axeModel(axeSettings()); axe.matrixAutoUpdate=false; axe.visible=false; tree.add(axe);
    placeAim();
  }
  // Line on the bark where the blade will land, and the axe held ready.
  function placeAim() {
    const R=built?built.radius:value("fell-diameter")/200, y=aim?.y||0;
    if(!mark || mark.userData.R!==R || mark.userData.y!==y) {
      if(mark) tree.remove(mark);
      const end=v=>Math.asin(Math.max(-1,Math.min(1,v/R))), from=end(y-.045), to=end(y+.045);
      mark=new T.Mesh(new T.TorusGeometry(R+.001,.0011,6,32,to-from),new T.MeshBasicMaterial({color:0x2fd1a8}));
      mark.userData={R,y,from,to}; tree.add(mark);
    }
    mark.visible=active && state==="ready" && !replay && !!aim && !cursor.away();
    if(aim) {mark.position.z=aim.z; mark.rotation.z=aim.side<0?Math.PI-mark.userData.to:mark.userData.from;}
    restAxe();
    redraw();
    prepare();
  }
  // Point of the bark where the middle of the edge lands.
  const bark=p=>[p.side*Math.sqrt(Math.max(0,built.radius**2-p.y**2)),p.y,p.z];
  // One axe, always in sight: between blows it is held back from the bark
  // and follows the aim.
  function restAxe(dt=0) {
    if(!axe || stroke || rebound || replay || !["ready","settling"].includes(state)) return;
    axe.visible=!!aim && !!built;
    if(!axe.visible) return;
    if(!rest || rest.side!==aim.side) rest={side:aim.side,z:aim.z,y:aim.y};
    const gap=Math.hypot(aim.z-rest.z,aim.y-rest.y), q=gap<1e-4?1:1-Math.exp(-14*dt);
    for(const k of ["y","z"]) rest[k]+=(aim[k]-rest[k])*q;
    poseAxe(bark(rest),aim.side,REST);
    if(gap) redraw();
  }
  // Have the blow aimed at computed before it is asked for.
  function prepare() {
    clearTimeout(waiting);
    if(state!=="ready" || !aim || !ahead()) return;
    waiting=setTimeout(()=>{
      if(active && state==="ready") worker.postMessage({type:"prepare",axe:axeSettings(),...aim});
    },quick()?30:150);
  }

  // Loading bar at the bottom of the window.
  let loadTimer=0;
  function load(v,live) {
    const bar=el("fell-load");
    clearTimeout(loadTimer);
    share=v??0;
    if(v===null || !active || quiet()) {bar.hidden=true; return;}
    const over=v>=1, pct=Math.round(v*100);
    // After a blow the wood settles, then the next one is prepared.
    if(over && live) {loadTimer=setTimeout(()=>{bar.hidden=true;},400); return;}
    bar.hidden=false; bar.dataset.over=over?"1":"";
    bar.setAttribute("aria-valuenow",pct);
    bar.firstElementChild.style.width=pct+"%";
    bar.lastElementChild.textContent=over?t("fellLoadReady"):t(live?"fellLoadNow":"fellLoadNext")+" · "+pct+" %";
    if(over) loadTimer=setTimeout(()=>{bar.hidden=true;},1500);
  }

  // The swing: the head turns about the shoulders, 1.4 m away (arms and
  // handle), from "back" radians at constant acceleration, and meets the
  // bark at the speed set.
  const ARM=1.4, GRIP=.13, REST=.16, BACK=.45, LIFT=.45;
  function poseAxe(nose,side,back) {
    axe.matrix.copy(frame(side)).setPosition(...nose);
    if(back) axe.matrix.multiply(new T.Matrix4().makeTranslation(0,ARM,GRIP))
      .multiply(new T.Matrix4().makeRotationX(-back)).multiply(new T.Matrix4().makeTranslation(0,-ARM,-GRIP));
    else if(state==="planted") {
      if(rock.level>0) {
        // The handle is worked to and fro in the plane of the blade (about
        // the middle of the bit in the wood), a little up and down, while
        // the head starts to give.
        const a=rock.level*(.02+.055*rock.pull), mid=Math.max(.005,Math.min(.05,last?.depth||0))/2;
        const to=a*Math.sin(2*Math.PI*2.7*rock.time), up=.35*a*Math.sin(2*Math.PI*4.3*rock.time+1);
        axe.matrix.multiply(new T.Matrix4().makeTranslation(0,0,mid+.002*rock.level*rock.pull**2))
          .multiply(new T.Matrix4().makeRotationX(to)).multiply(new T.Matrix4().makeRotationZ(up))
          .multiply(new T.Matrix4().makeTranslation(0,0,-mid));
      }
      // Planted above the hinge, the axe goes with the tree.
      if(pose.on && nose[2]>pose.z) axe.matrix.premultiply(pose.matrix);
    }
    axe.matrixWorldNeedsUpdate=true;
  }
  // The handle is worked as long as the pull lasts, and comes back to rest.
  function rockTick(dt) {
    if(!pulling && !rock.level) return;
    rock.level+=((pulling?1:0)-rock.level)*(1-Math.exp(-dt/.1));
    if(!pulling && rock.level<.01) rock.level=0;
    rock.time+=dt;
    if(pulling) rock.pull=Math.min(1,pulling.force/Math.max(1,need));
    if(state==="planted" && last?.nose && axe && !replay) {poseAxe(last.nose,last.side,0); redraw();}
  }
  function strokeTick(dt) {
    if(rebound) {
      const r=rebound; r.time+=dt;
      const q=Math.min(1,r.time/r.span), e=1-(1-q)**2, to=bark({side:r.side,y:r.nose[1],z:r.nose[2]});
      poseAxe(r.nose.map((v,k)=>v+(to[k]-v)*e),r.side,REST*e);
      if(q===1) {rebound=null; rest={side:r.side,y:r.nose[1],z:r.nose[2]}; restAxe();}
      redraw();
    }
    if(!stroke) {restAxe(dt); return;}
    // One movement: the axe is drawn back as the computation advances, and
    // comes down once the blow is computed to its end. In real time mode it
    // is drawn back at once and comes down as soon as the way in is
    // computed. Nothing is shown as it is computed: the head would creep
    // into the wood in a second, when the blow lasts a hundredth of that.
    const s=stroke, go=s.over || s.deep>0;
    s.time+=dt;
    let back;
    if(s.drop===null) {
      const want=go || quiet()?BACK:BACK*(.65+.3*share);
      s.top+=(want-s.top)*(1-Math.exp(-6*dt));
      const q=Math.min(1,s.time/LIFT);
      back=s.from=REST+(s.top-REST)*q*q*(3-2*q);
      if(q===1) {
        if(go && s.top>.97*BACK) {s.drop=0; status("swing");}
        else if(!go && !s.told) {s.told=true; if(!quiet()) status("waiting");}
      }
    } else {
      s.drop+=dt;
      const fall=2*s.from*ARM/s.speed;
      if(s.drop>=fall) return land();
      back=s.from*(1-(s.drop/fall)**2);
    }
    axe.visible=true;
    poseAxe(s.nose,s.side,back);
    redraw();
  }
  // Impact. The blow lasts 4 to 10 ms, less than a frame of the screen: its
  // whole effect shows at once.
  function land() {
    const s=stroke, {items}=s;
    stroke=null;
    record={items,own:[]};
    if(s.over) return play(items);
    // The end of the blow is not computed yet: the head stays at its
    // deepest, where the tree has taken all the momentum it had.
    play(items.slice(0,s.deep));
    hold=s.deep;
    if(stem && last?.nose && struck) {
      struck.given=struck.mass*(struck.speed+last.vz);
      stem.push(last.nose[2],[-last.side*struck.given,0]); lively=true;
    }
  }
  // What a blow, or a part of it, has done, shown at once.
  function play(items) {
    const meshes=items.filter(m=>m.type==="mesh"), frames=items.filter(m=>m.type==="frame"), end=frames[frames.length-1];
    if(meshes.length) setMesh(meshes[meshes.length-1]);
    if(end) {x=end.x; last=end; draw(x,end); readings(end);}
    for(const m of items) {
      if(m.type==="chips") for(const c of m.chips) keepChip(c);
      else if(m.type==="done") done(m);
      else if(m.type==="after") after(m);
    }
  }
  // Back to the held position, starting at the speed the axe leaves with.
  function leave(nose,side,v) {
    rebound={nose,side,time:0,span:Math.max(.15,Math.min(.5,2*REST*ARM/v))};
    axe.visible=true;
  }
  function keepChip(c) {const b=chipBody(c); chips.push(b); record?.own.push(b); return b;}

  // The last blow again, slowed down to four seconds.
  function startReplay() {
    if(!record || replay || !["ready","planted"].includes(state)) return;
    rebound=null;
    chips=chips.filter(c=>{if(!record.own.includes(c)) return true; root.remove(c.mesh); return false;});
    record.own=[];
    const frames=record.items.filter(m=>m.type==="frame"), total=Math.max(1e-4,frames[frames.length-1].time);
    replay={i:0,time:0,rate:total/4,mesh,x,kept:[el("fell-depth").textContent]};
    el("fell-replay").disabled=true;
    status(...lastStatus);
    mark.visible=false;
  }
  function replayTick(dt) {
    if(!replay) return;
    const r=replay, items=record.items; let shown=null;
    r.time+=Math.min(dt,.05)*r.rate;
    while(r.i<items.length) {
      const m=items[r.i];
      if(m.type==="frame" && m.time>r.time) break;
      if(m.type==="mesh") setMesh(m);
      else if(m.type==="frame") shown=m;
      else if(m.type==="chips") for(const c of m.chips) keepChip(c);
      r.i++;
    }
    if(shown) {draw(shown.x,shown); set("clock",t("axeClock",{ms:num(shown.time*1e3,2)})); set("fell-depth",num(Math.max(0,shown.depth)*1e3,1)+" mm");}
    if(r.i>=items.length) endReplay();
  }
  function endReplay() {
    const r=replay; replay=null;
    setMesh(r.mesh); x=r.x; draw(x,state==="planted"?last:null);
    set("fell-depth",r.kept[0]);
    el("fell-replay").disabled=false;
    status(...lastStatus);
    placeAim();
  }

  function newTree() {
    worker.postMessage({type:"stop"});
    state="building"; fallen=null; pulling=null; stroke=rebound=record=replay=rest=asked=hold=null; el("fell-replay").disabled=true; load(null); chips.forEach(c=>root.remove(c.mesh)); chips=[];
    stem=null; rock.level=0; setPose(0,0);
    if(trunkMesh) {tree.remove(trunkMesh); trunkMesh=null;}
    x=null; mesh=null; last=null;
    worker.postMessage({type:"build",...treeSettings()});
    status("building");
    energyRows(null);
    for(const id of ["fell-depth","fell-peak","fell-need","fell-cost"]) set(id,"–");
    home();
    placeAim();
  }
  function chop() {
    if(state!=="ready" || !aim || replay) return;
    state="running"; rebound=null;
    struck={mass:value("fell-mass"),speed:value("fell-speed"),given:0};
    makeAxe();
    if(ahead()) {
      stroke={items:[],over:false,deep:0,told:false,time:0,drop:null,top:.65*BACK,from:REST,speed:value("fell-speed"),side:aim.side,nose:bark(aim)};
      status("swing");
    } else status("running",0);
    worker.postMessage({type:"chop",axe:axeSettings(),...aim});
    placeAim();
  }
  function done(m) {
    blows++;
    // The tree receives what the head has lost of its momentum, at the
    // height of the blow, and stands on what the blow leaves.
    if(stem && m.hinge) {
      hinge=m.hinge; stem.setHinge(hinge);
      if(m.state!=="missed" && m.nose && struck) stem.push(m.nose[2],[-m.side*(struck.mass*(struck.speed+m.vz)-struck.given),0]);
      lively=true;
    }
    el("fell-replay").disabled=!record;
    set("fell-blows",String(blows));
    set("fell-peak",num(m.peak/1000,1)+" kN");
    if(m.cost) set("fell-cost",m.cost.map(v=>num(v/1000,2)+" s").join(" · ")+(m.steps?" · "+num(m.steps,0):""));
    energyRows(m);
    set("fell-depth",num(m.deepest*1e3,1)+" mm");
    if(m.state==="stuck") {
      state="planted"; need=m.need;
      // Never out of reach: the scale follows the hardest wedging.
      const pull=el("fell-pull"); if(need>Number(pull.max)) pull.max=Math.ceil(need/500)*500+500;
      set("fell-need",num(need,0)+" N");
      el("fell-result").dataset.state="stuck";
      set("fell-result-text",t("fellResultPlanted",{mm:num(m.depth*1e3,0),n:num(need,0)}));
      status("planted");
    } else {
      state="settling";
      set("fell-need","0 N");
      el("fell-result").dataset.state="";
      set("fell-result-text",m.state==="missed"?t("fellResultMissed"):t("fellResultOut",{mm:num(m.deepest*1e3,0),v:num(Math.max(0,m.vz),1)}));
      status("settling");
      leave(m.nose||bark(aim),m.side||aim.side,Math.max(.5,m.vz));
    }
  }
  function after(m) {
    x=m.x;
    set("fell-lost",num(m.lost.mass*1e3,0)+" g");
    if(m.fallen.length) set("fell-result-text",el("fell-result-text").textContent+" · "+t("fellResultChips",{n:m.fallen.length,g:num(m.fallen.reduce((a,w)=>a+w,0)*1e3,0)}));
    deepest=m.notch;
    set("fell-notch",num(deepest*1e3,0)+" mm");
    if(stem) {hinge=m.hinge; stem.setHinge(hinge); lively=true;}
    draw(x,null);
    state="ready"; status("ready");
    const next=asked; asked=null;
    if(next && state==="ready") {aim=next; labels(); chop(); return;}
    placeAim();
  }
  // Where the tree stands: rotation of everything above the hinge, by the
  // slope (tx, ty) of the trunk there, about "about" (the middle of the
  // wood left, while it holds).
  function setPose(tx,ty,about=hinge?.pivot||[0,0,0]) {
    const angle=Math.hypot(tx,ty), [px,py,pz]=about;
    pose.tilt=[tx,ty]; pose.z=pz; pose.on=angle>1e-9;
    if(!pose.on) pose.matrix.identity();
    else pose.matrix.makeTranslation(px,py,pz)
      .multiply(new T.Matrix4().makeRotationAxis(new T.Vector3(-ty/angle,tx/angle,0),angle))
      .multiply(new T.Matrix4().makeTranslation(-px,-py,-pz));
    if(upper) {upper.matrix.copy(pose.matrix); upper.matrixWorldNeedsUpdate=true;}
  }
  // Bending of the stem above the computed length, on top of that rotation
  // (keep: share of it left, once the tree has gone).
  function bendUpper(keep=1) {
    const {trunk,cones}=upper.userData, base=built.height, b=stem.at(base);
    const bend=z=>{
      const w=stem.at(z), d=z-base;
      return [(w[0]-b[0]-b[2]*d)*keep,(w[1]-b[1]-b[3]*d)*keep,(w[2]-b[2])*keep,(w[3]-b[3])*keep];
    };
    const ref=trunk.geometry.attributes.ref.array, pos=trunk.geometry.attributes.position.array;
    let z=NaN, e=null;
    for(let i=0;i<ref.length;i+=3) {
      if(ref[i+2]!==z) {z=ref[i+2]; e=bend(z);}
      // Sections stay square to the stem.
      pos[i]=ref[i]+e[0]; pos[i+1]=ref[i+1]+e[1]; pos[i+2]=z-e[2]*ref[i]-e[3]*ref[i+1];
    }
    trunk.geometry.attributes.position.needsUpdate=true;
    for(const c of cones) {const e=bend(c.z); c.mesh.position.x=e[0]; c.mesh.position.y=e[1];}
  }
  // The tree, every frame: it answers each blow and what each blow leaves
  // of the hinge, and goes over once the hinge has given way.
  function swayTick(dt) {
    if(!stem || fallen || !upper) return;
    const moving=stem.step(Math.min(dt,.05));
    if(!moving && !lively) return;
    lively=moving;
    const b=stem.at(built.height);
    bendUpper();
    setPose(b[2],b[3]);
    // The computed trunk is drawn again when its tilt has changed by more
    // than a thousandth of a degree.
    if((Math.hypot(b[2]-pose.drawn[0],b[3]-pose.drawn[1])>2e-5 || !moving) && x && !replay) {
      pose.drawn=[b[2],b[3]];
      draw(x,["running","planted"].includes(state)?last:null);
    }
    showSway(!moving);
    redraw();
    if(Math.hypot(b[2],b[3])>=GO) startFall();
  }
  function showSway(now=false) {
    const time=performance.now();
    if(!now && time-told<100) return;
    told=time;
    const w=stem.at(built.tree.height), d=Math.hypot(w[0],w[1]), load=stem.load();
    set("fell-sway",d<.0995?num(d*1e3,d<.00995?2:1)+" mm":num(d,2)+" m");
    set("fell-hold",num(Math.min(999,load*100),load<.1?1:0)+" %");
    el("fell-hold").dataset.warn=load>.6?"1":"";
  }

  // Pull: the force grows while the button is held.
  function startPull() {
    if(state!=="planted" || replay) return;
    pulling={force:0};
    status("pulling");
  }
  function stopPull() {
    if(!pulling) return;
    const f=pulling.force; pulling=null;
    if(state==="planted") {worker.postMessage({type:"pull",force:f}); if(f>=need) {state="settling"; status("settling"); if(last?.nose) leave(last.nose,last.side,1.2);}}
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
    // From the frame of the leaning tree to the ground's.
    m.position.set(...c.center).applyMatrix4(tree.matrix);
    m.quaternion.copy(tree.quaternion);
    const v=new T.Vector3(...c.velocity).applyQuaternion(tree.quaternion);
    root.add(m);
    const spin=[(Math.random()-.5)*20,(Math.random()-.5)*20,(Math.random()-.5)*20];
    // Drag of the air on a tumbling block (drag coefficient 1).
    return {mesh:m,v:[v.x,v.y,v.z],drag:.6*c.volume**(2/3)/c.mass,spin,low:Math.min(...Array.from({length:n},(_,i)=>local[3*i+2])),rest:false};
  }
  function chipTick(dt) {
    for(const c of chips) {
      if(c.rest) continue;
      const slow=1/(1+c.drag*Math.hypot(...c.v)*dt);
      for(let k=0;k<3;k++) c.v[k]*=slow;
      c.v[2]-=GRAVITY*dt;
      c.mesh.position.x+=c.v[0]*dt; c.mesh.position.y+=c.v[1]*dt; c.mesh.position.z+=c.v[2]*dt;
      c.mesh.rotation.x+=c.spin[0]*dt; c.mesh.rotation.y+=c.spin[1]*dt; c.mesh.rotation.z+=c.spin[2]*dt;
      if(c.mesh.position.z<.006) {c.mesh.position.z=.006; c.rest=true;}
    }
    if(chips.some(c=>!c.rest)) redraw();
  }

  // The tree goes over: rigid rotation about the edge of the wood left on
  // the side it goes, driven by its weight (centre of mass at 0.35 of the
  // height, moment of inertia of a tapered pole about its foot, about
  // 0.2 m H²). It starts from the tilt and the speed the hinge gave way at.
  function edge(d) {
    let far=hinge.pivot[0]*d[0]+hinge.pivot[1]*d[1];
    for(const [fx,fy] of hinge.faces) far=Math.max(far,fx*d[0]+fy*d[1]);
    return far;
  }
  function startFall() {
    const b=stem.at(built.height), v=stem.rate(built.height), angle=Math.hypot(b[2],b[3]), d=[b[2]/angle,b[3]/angle];
    fallen={z:hinge.pivot[2],d,edge:edge(d),angle,rate:Math.max(0,v[2]*d[0]+v[3]*d[1]),
      lean:built.tree.lean*Math.PI/180,H:built.tree.height,time:0,over:false};
    worker.postMessage({type:"stop"});
    state="fallen"; stroke=rebound=pulling=asked=hold=null; load(null);
    el("fell-result").dataset.state="split";
    set("fell-result-text",t("fellResultFall",{n:blows,g:num(0,0)}));
    set("fell-hold","–"); el("fell-hold").dataset.warn=""; set("fell-sway","–");
    status("fallen");
  }
  function fallTick(dt) {
    if(!fallen || fallen.over) return;
    const f=fallen, h=.35*f.H, I=.2*f.H*f.H, cl=Math.cos(f.lean), sl=Math.sin(f.lean);
    let left=Math.min(dt,.05);
    while(left>0 && !f.over) {
      const s=Math.min(left,1/240), c=Math.cos(f.angle), sn=Math.sin(f.angle);
      // Lever of the weight about the edge: the centre of mass, off the
      // vertical by the lean (toward -x) and the angle, less the way from
      // the axis to the edge.
      f.rate+=GRAVITY/I*(h*(sn*cl-f.d[0]*c*sl)-f.edge*c)*s;
      f.angle+=f.rate*s;
      left-=s; f.time+=s;
      // Pushed back upright: it goes the other way, about the other edge.
      if(f.angle<0) {f.angle=0; f.rate=0; f.d=[-f.d[0],-f.d[1]]; f.edge=edge(f.d);}
      // Down: the trunk lies on the ground.
      f.over=c*cl+f.d[0]*sn*sl<.02;
    }
    setPose(f.d[0]*f.angle,f.d[1]*f.angle,[f.d[0]*f.edge,f.d[1]*f.edge,f.z]);
    // What the stem was bent by dies out.
    bendUpper(Math.exp(-3*f.time));
    draw(x,null);
    // Back the camera off to keep the tree in view.
    const want=Math.min(f.H*1.1,2+f.angle*f.H*.9);
    const off=camera.position.clone().sub(controls.target), now=off.length();
    if(want>now) {off.setLength(now+(want-now)*.06); camera.position.copy(controls.target).add(off); controls.update();}
  }

  function readings(m) {
    set("fell-depth",num(Math.max(0,m.depth)*1e3,1)+" mm");
    energyRows(m);
    if(!quiet()) status("running",m.time);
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
      planted:t("fellPlanted"),swing:t("fellSwing"),waiting:t("fellWaiting"),held:t("fellHeld",{n:num(need,0)}),pulling:t("fellPulling",{f:"0",n:num(need,0)}),
      settling:t("fellSettling"),fallen:t("fellFallen"),error:t("axeError")+(v??"")}[s];
    set("fell-status",text);
    set("clock",s==="running"?t("axeClock",{ms:num((v??0)*1e3,2)}):"");
    el("fell-pull-button").disabled=!!replay || s!=="planted" && s!=="held" && s!=="pulling";
    el("fell-chop").disabled=!!replay || s!=="ready";
    if(s==="held") state="planted";
  }

  // Aim: point at the bark in the cut zone.
  const ray=new T.Raycaster(), ndc=new T.Vector2();
  function barkPoint(e) {
    if(!built) return null;
    const rect=canvas.getBoundingClientRect();
    ndc.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    ray.setFromCamera(ndc,camera);
    const o=ray.ray.origin, d=ray.ray.direction, lean=built.tree.lean*Math.PI/180, cl=Math.cos(lean), sl=Math.sin(lean);
    // three (X,Y,Z) to engine (X,-Z,Y), then to the frame of the tree,
    // which leans toward -x.
    const ox=o.x*cl+o.y*sl, oy=-o.z, oz=o.y*cl-o.x*sl, dx=d.x*cl+d.y*sl, dy=-d.z, dz=d.y*cl-d.x*sl, R=built.radius;
    const A=dx*dx+dy*dy, B=2*(ox*dx+oy*dy), C=ox*ox+oy*oy-R*R, D=B*B-4*A*C;
    if(A<1e-12 || D<0) return null;
    const s=(-B-Math.sqrt(D))/(2*A);
    if(s<0) return null;
    const px=ox+s*dx, py=oy+s*dy, pz=oz+s*dz;
    const [lo,hi]=built.zone;
    if(pz<lo-.01 || pz>hi+.01) return null;
    const near=(list,v)=>list.reduce((b,p)=>Math.abs(p-v)<Math.abs(b-v)?p:b);
    return {z:near(built.planes,pz),side:px<0?-1:1,y:near(built.offsets,py)};
  }
  const cursor=strikeCursor(canvas,e=>{
    if(!active || state==="fallen") return "";
    if(pulling) return "pull";
    const p=barkPoint(e);
    if(state==="planted" && !replay) return p || onAxe(e)?"pull":"";
    return !p?"":replay || state!=="ready" && !(quiet() && ["running","settling"].includes(state))?"busy":p.side<0?"axe-right":"axe-left";
  },()=>controls.enabled);
  function onAxe(e) {
    if(!axe?.visible) return false;
    const rect=canvas.getBoundingClientRect();
    ndc.set((e.clientX-rect.left)/rect.width*2-1,-(e.clientY-rect.top)/rect.height*2+1);
    ray.setFromCamera(ndc,camera);
    return ray.intersectObject(axe,true).length>0;
  }
  let down=false, menu=false;
  // Planted axe: holding the right button anywhere on the view, or pressing
  // on the axe, pulls instead of moving the view. The force grows with the
  // time the button is held (pullTick).
  canvas.addEventListener("pointerdown",e=>{
    if(!active) return;
    const grab=e.button===2 || e.button===0 && (barkPoint(e) || onAxe(e));
    if(state==="planted" && !replay && grab) {
      controls.enabled=false; down=false; menu=e.button===2;
      canvas.setPointerCapture(e.pointerId);     // released outside the view: the pull still ends
      startPull(); return;
    }
    if(e.button===0) down=true;
  },{capture:true});
  for(const n of ["pointerup","pointercancel"]) addEventListener(n,()=>{
    if(!active || controls.enabled) return;
    controls.enabled=true; stopPull();
  });
  // No browser menu on the view, nor where a right press that pulled ends
  // (the menu opens on press or on release, depending on the system).
  addEventListener("pointerdown",()=>{menu=false;},{capture:true});
  addEventListener("contextmenu",e=>{
    if(active && (menu || e.target===canvas)) e.preventDefault();
    menu=false;
  });
  canvas.addEventListener("pointerup",e=>{
    if(!active || e.button!==0 || !down) return;
    down=false;
    if(cursor.moved()) return;
    const p=barkPoint(e);
    if(p && state==="settling" && quiet()) asked=p;
    if(p && state==="ready") {aim=p; chop();}
  });
  canvas.addEventListener("pointermove",e=>{
    if(!active || state!=="ready") return;
    const p=barkPoint(e);
    if(p && (!aim || p.z!==aim.z || p.side!==aim.side || p.y!==aim.y)) {aim=p; labels(); placeAim();}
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
    set("fell-engine",engine?t(quick()?engine+"Quick":engine)+(card && engine==="fellGpu"?" ("+card+")":""):"");
    set("fell-aim",aim?t("fellAim",{cm:num(aim.z*100,0),side:t(aim.side<0?"fellLeft":"fellRight")}):t("fellAimNone"));
  }
  function wire() {
    for(const id of ["fell-mass","fell-speed","fell-angle","fell-friction","fell-pull"]) el(id).oninput=()=>{labels(); if(state==="ready") makeAxe();};
    for(const id of ["fell-diameter","fell-height","fell-lean"]) {el(id).oninput=labels; el(id).onchange=newTree;}
    el("fell-level").onchange=newTree;
    el("fell-chop").onclick=chop;
    el("fell-new").onclick=newTree;
    el("fell-home").onclick=home;
    el("fell-replay").onclick=startReplay;
    const b=el("fell-pull-button");
    b.addEventListener("pointerdown",e=>{e.preventDefault(); startPull();});
    for(const ev of ["pointerup","pointerleave","pointercancel"]) b.addEventListener(ev,stopPull);
    b.addEventListener("keydown",e=>{if((e.key===" "||e.key==="Enter") && !e.repeat) startPull();});
    b.addEventListener("keyup",e=>{if(e.key===" "||e.key==="Enter") stopPull();});
  }
  function home() {
    controls.target.set(0,.32,0);
    // Room for the raised axe, also in a narrow window.
    const k=Math.max(1,Math.min(2,1.35/(canvas.clientWidth/Math.max(1,canvas.clientHeight)||1.35)));
    camera.position.set(-1.45*k,.32+.63*k,1.25*k);
    controls.update(); redraw();
  }

  function show() {
    active=root.visible=true;
    controls.maxDistance=40;
    if(!worker) {startWorker(); wire(); labels(); makeAxe(); newTree();}
    set("help",t("fellHelp"));
    home();
    placeAim();
  }
  function hide() {
    if(active) {controls.maxDistance=13; cursor.clear();}
    active=root.visible=false; pulling=null; load(null); set("clock","");
  }
  function tick(dt) {
    if(!active) return;
    if(cursor.update()) placeAim();
    pullTick(dt); rockTick(dt); strokeTick(dt); replayTick(dt); chipTick(replay?Math.min(dt,.05)*replay.rate:dt);
    swayTick(dt); fallTick(dt);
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
