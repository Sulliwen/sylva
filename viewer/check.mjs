// Check the data actually shipped in the offline HTML, without a WebGL context.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {Script} from "node:vm";
import {decode,frameAt,interpolate} from "./decode.js";
import {createPanel,indenter,support} from "./geometry.js";

const html=await readFile(process.argv[2]||"../runs/sylva.html","utf8");
const sources=JSON.parse(html.match(/<script id="data" type="application\/json">([^<]+)<\/script>/)[1]);
assert.ok(sources.length);
new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]);
assert.equal(frameAt([0,2,5],3.5),1.5);
for(const source of sources) {
  const run=await decode(source);
  const model=createPanel(run);
  assert.equal(run.times.length,run.frames);
  assert.equal(run.times[0],0);
  assert.equal(run.times.at(-1),run.duration);
  assert.equal(indenter(run).children.length,run.indenter.shape?1:0);
  assert.ok(support(run).children.length);
  assert.ok(run.connectivity.every(id=>id<run.nodes));
  for(let i=0;i<run.frames;i++) {
    const t=run.times[i];
    assert.equal(frameAt(run.times,t),i);
    // Compare the decoded probe displacement with the independent CSV.
    const expected=interpolate(run.hist,t).probe_z_m;
    const measured=run.position[(3*i+2)*run.nodes+run.probe]*run.scale[2];
    assert.ok(Math.abs(expected-measured)<run.scale[2]+1e-6,
              run.scene+" · probe mismatch at "+t+": "+measured+" vs "+expected);
  }
  for(const [sample,field,cut] of [[0,"wood",false],[.5,"stress",true],
                                   [(run.frames-1)*.71,"plastic",true],[run.frames-1,"damage",false]]) {
    model.wire.visible=cut;
    model.update(sample,field,cut);
    const geom=model.surface.geometry;
    const {count}=geom.drawRange;
    assert.ok(count>0 && count<=geom.attributes.position.count);
    if(cut) assert.equal(model.wire.geometry.drawRange.count,count/6*8);
    for(const att of Object.values(geom.attributes)) assert.ok(att.array.every(Number.isFinite));
    const hit=model.inspect(count/3-1);
    assert.ok(hit.cell<run.cells && hit.damage>=0 && hit.damage<=100);
  }
  console.log(run.scene,run.frames,"images ·",run.nodes,"nœuds · géométrie et sonde vérifiées");
}
