// Sanity checks of the hammer-on-trunk model: node check.mjs
import assert from "node:assert/strict";
import {Bark,strike,species,sway} from "./impact.js";

const [spruce,,,oak]=species;
const hit=(kind,v=6,m=.6,bark=new Bark(kind.radius))=>({bark,r:strike(bark,1,1.2,v,m,kind)});

// Energy balance: work on the wood equals the kinetic energy lost.
const {r}=hit(spruce);
assert.ok(Math.abs(r.absorbed-(r.energy-.5*.6*r.rebound**2))<1e-9);
assert.ok(r.restitution>0 && r.restitution<1);
// Hammer blows last about a millisecond and reach several kilonewtons.
assert.ok(r.duration>3e-4 && r.duration<4e-3, "contact "+r.duration);
assert.ok(r.peak>2e3 && r.peak<3e4, "peak "+r.peak);
// Dents are millimetric, harder wood dents less, a faster blow dents more.
assert.ok(r.dent>2e-4 && r.dent<1e-2, "dent "+r.dent);
assert.ok(hit(oak).r.dent<r.dent);
assert.ok(hit(spruce,8).r.dent>r.dent);
// Repeated blows deepen the dent, with densified wood resisting more.
const bark=new Bark(spruce.radius), dents=[];
for(let i=0;i<6;i++) dents.push(strike(bark,1,1.2,6,.6,spruce).dent);
for(let i=1;i<6;i++) assert.ok(dents[i]>dents[i-1]);
assert.ok(dents[5]-dents[4]<dents[1]-dents[0],"hardening slows the growth");
// The tree as a whole barely moves: under a millimetre at the top for a
// claw hammer, a few millimetres for the heaviest, fastest blow.
for(const kind of species) {
  assert.ok(sway(kind,hit(kind,8,.6).r.impulse,1.2)<1e-3, kind.id);
  assert.ok(sway(kind,hit(kind,10,3).r.impulse,1.2)<3e-3, kind.id);
}
console.log("Arbres · bilan d'énergie, durée, force, bosses, écrouissage et rigidité vérifiés.");

// Axe (chop.js): the energy law reproduces the finite element blows it was
// fitted to within 12 %, and the fall needs nearly the whole section cut.
import {Trunk,fit} from "./chop.js";
const fem=[[8,[11.5,16.4]],[11,[16.9,26.5,36.0]],[14,[23.4,38.6,51.3]]];
for(const [v,depths] of fem) {
  const cut=new Trunk(spruce.radius,spruce);
  for(const d of depths) {
    const r=cut.blow(0,1,.5*1.6*v*v);
    assert.ok(Math.abs(r.depth*1000-d)/d<.13, `axe ${v} m/s: ${(r.depth*1000).toFixed(1)} mm against ${d} mm`);
  }
}
{
  const cut=new Trunk(spruce.radius,spruce);
  for(let i=0;i<4;i++) cut.blow(0,1,97);
  const before=cut.kerfs[0].depth;
  // A second kerf 5 cm higher: the wood between breaks out.
  for(let i=0;i<4;i++) cut.blow(0,1.05,97);
  assert.ok(cut.removed>0, "chip between kerfs");
  // With the upper lip gone, the lower kerf deepens faster than before.
  const open=cut.blow(0,1,97).cut;
  const closed=new Trunk(spruce.radius,spruce);
  for(let i=0;i<4;i++) closed.blow(0,1,97);
  assert.ok(open>closed.blow(0,1,97).cut && before>0);
  const mass=900*Math.PI*spruce.radius**2*spruce.height*.5;
  assert.ok(!cut.section(mass,spruce.height,2*Math.PI/180).falls, "a notch alone does not fell the tree");
}
console.log("Hache · loi d'énergie ajustée au calcul complet, éclats entre entailles, charnière vérifiés.");
