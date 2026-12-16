async function unpack(data) {
  const block = atob(data);
  const bytes = new Uint8Array(block.length);
  for (let i=0; i<block.length; i++) bytes[i] = block.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export async function decode(source) {
  const [buffer, trace] = await Promise.all([unpack(source.data), unpack(source.trace)]);
  let offset = 0;
  function read(Type, n) {
    const data = new Type(buffer,offset,n);
    offset+=n*Type.BYTES_PER_ELEMENT;
    return data;
  }
  const {nodes:n, cells:c, frames:f, cracks} = source;
  const count = cracks[f-1];
  const ref = read(Float32Array,3*n);
  const connectivity = read(Uint32Array,8*c);
  const cuts = read(Uint32Array,count);
  const diff = read(Uint8Array,f*6*n);
  const position = new Int16Array(f*3*n);
  for (let j=0;j<f*3;j++) {
    for(let i=0;i<n;i++) {
      const o=j*2*n+i;
      const previous=j<3 ? 0 : position[(j-3)*n+i];
      position[j*n+i] = previous + (diff[o] | diff[o+n]<<8);
    }
  }
  const values = read(Uint8Array,f*c*2);
  const damage = read(Uint8Array,f*count);
  if(offset!==buffer.byteLength) throw Error("Taille de la relecture incorrecte");
  const csv = new TextDecoder().decode(trace);
  const [labels,...rows] = csv.trim().split(/\r?\n/);
  const names = labels.split(",");
  const hist = rows.map(row=>Object.fromEntries(row.split(",").map((v,i)=>[names[i],Number(v)])));
  const load=source.scene==="slam"?"stop_N":"tool_N";
  for (const row of hist) row.load=row[load]*.001;
  const maxPlastic = hist.reduce((v,p)=>Math.max(v,p.max_plastic),0);
  return {...source, ref, connectivity, cuts, position, values, damage, hist, csv, maxPlastic};
}

// Output times are rounded to solver steps. They need not be equidistant.
export function frameAt(times, time) {
  let lo=0, hi=times.length-1;
  while(hi-lo>1) {
    const mid=(hi+lo)>>1;
    if(times[mid]<=time) lo=mid; else hi=mid;
  }
  return lo+Math.max(0,Math.min(1,(time-times[lo])/(times[hi]-times[lo])));
}

export function interpolate(hist, time) {
  let lo=0, hi=hist.length-1;
  while(hi-lo>1) {
    const mid=(hi+lo)>>1;
    if(hist[mid].t_s<=time) lo=mid; else hi=mid;
  }
  const a=hist[lo], b=hist[hi];
  const r=Math.max(0,Math.min(1,(time-a.t_s)/(b.t_s-a.t_s)));
  const row={};
  for(const key of Object.keys(a)) row[key]=a[key]+r*(b[key]-a[key]);
  return row;
}
