#include "sylva/model.hpp"
#include <limits>

namespace sylva {
namespace {
Vec low(Vec a, Vec b) { return {std::min(a.x,b.x),std::min(a.y,b.y),std::min(a.z,b.z)}; }
Vec high(Vec a, Vec b) { return {std::max(a.x,b.x),std::max(a.y,b.y),std::max(a.z,b.z)}; }
bool inside(Vec x, Vec a, Vec b) {
    return x.x>a.x && x.y>a.y && x.z>a.z && x.x<b.x && x.y<b.y && x.z<b.z;
}
} // namespace

// Refitted binary bounding volume tree. Each fragment cell is queried once,
// even when it has moved very far from its original neighbours.
void Model::collideFragments() {
    if(!leaves) {
        leaves=1;
        while(leaves<int(cells.size())) leaves*=2;
        Real inf=std::numeric_limits<Real>::infinity();
        boxes.resize(2*leaves,{{inf,inf,inf},{-inf,-inf,-inf}});
    }
    for(int e=0;e<int(cells.size());e++) {
        auto& box=boxes[leaves+e];
        box.lo=box.hi=nodes[cells[e].n[0]].x;
        for(int p:cells[e].n) {
            box.lo=low(box.lo,nodes[p].x);
            box.hi=high(box.hi,nodes[p].x);
        }
    }
    for(int i=leaves-1;i>=1;i--) {
        boxes[i].lo=low(boxes[2*i].lo,boxes[2*i+1].lo);
        boxes[i].hi=high(boxes[2*i].hi,boxes[2*i+1].hi);
    }
    for(int i:debris) visit(i,1);
    for(auto it=initialOverlap.begin();it!=initialOverlap.end();) {
        if(!it->second.seen) it=initialOverlap.erase(it);
        else {it->second.seen=false; ++it;}
    }
}

void Model::visit(int e,int tree) {
    auto& a=boxes[leaves+e];
    auto& b=boxes[tree];
    if(a.hi.x<=b.lo.x || a.lo.x>=b.hi.x || a.hi.y<=b.lo.y || a.lo.y>=b.hi.y ||
       a.hi.z<=b.lo.z || a.lo.z>=b.hi.z) return;
    if(tree<leaves) {
        visit(e,2*tree);
        visit(e,2*tree+1);
        return;
    }
    int other=tree-leaves;
    if(part[e]==part[other]) return;
    if(other<e && std::binary_search(debris.begin(),debris.end(),other)) return;
    // Corner samples catch grazing contact, face centres also cover aligned
    // faces whose corners all lie on the target's boundary.
    auto sample=[&](int source,int target,const Bounds& bound) {
        const auto& ids=cells[source].n;
        for(int p=0;p<8;p++) {
            Vec x=nodes[ids[p]].x;
            if(inside(x,bound.lo,bound.hi)) pointContact(x,source,p,target);
        }
        for(int s=0;s<6;s++) {
            Vec x;
            for(int p=0;p<4;p++) x+=nodes[ids[corner(s/2,s%2,p)]].x*.25;
            if(inside(x,bound.lo,bound.hi)) pointContact(x,source,s+8,target);
        }
    };
    sample(e,other,b);
    sample(other,e,a);
}

void Model::pointContact(Vec x,int source,int sample,int target) {
    // Invert the deformed trilinear map. The minimum (reference) distance
    // to a cell face defines the penalty potential. Its exact gradient uses
    // the inverse transpose and acts at the same point on the two bodies.
    auto& cell=cells[target];
    const Vec one{1,1,1};
    Vec q=one*.5;
    Mat inv;
    Real weights[8];
    bool converged=false;
    for(int it=0;it<9;it++) {
        Mat J;
        Vec value;
        for(int p=0;p<8;p++) {
            Vec u=nodes[cell.n[p]].x;
            Real a=(p&1)?q.x:1-q.x,b=(p&2)?q.y:1-q.y,c=(p&4)?q.z:1-q.z;
            weights[p]=a*b*c;
            value+=u*weights[p];
            J.x+=u*((p&1?1:-1)*b*c);
            J.y+=u*((p&2?1:-1)*a*c);
            J.z+=u*((p&4?1:-1)*a*b);
        }
        if(!(J.det()>.01*cell.geo.volume)) return;
        inv=J.inverse();
        if(norm2(x-value)<1.e-22) {converged=true;break;}
        q+=inv*(x-value);
        if(maxAbs(q-one*.5)>1) return;
    }
    if(!converged || !inside(q,{},one)) return;
    Vec depth=product(low(q,one-q),cell.geo.h);
    int k=depth.y<depth.x ? 1:0;
    if(depth.z<depth[k]) k=2;
    Vec grad=inv.transposed()[k]*(cell.geo.h[k]*(q[k]>.5 ? 1:-1));
    Vec normal=unit(grad);
    Real stiffness=50.e9*cell.geo.volume/(cell.geo.h[k]*(sample<8 ? 16 : 4));
    // At detachment a sample can already be inside another cell. Starting
    // a spring at full depth would create energy without any motion.
    // Take up this clearance only as the surfaces unload, and forget it
    // entirely on exit. Later impacts start from the physical boundary.
    Real compression=depth[k];
    std::array<int,3> key{source,sample,target};
    if(!previousPart.empty() && previousPart[source]==previousPart[target])
        initialOverlap.emplace(key,Overlap{compression,true});
    auto it=initialOverlap.find(key);
    if(it!=initialOverlap.end()) {
        Overlap& offset=it->second;
        offset.seen=true;
        offset.depth=std::min(offset.depth,compression);
        compression-=offset.depth;
    }
    Real pressure=compression*stiffness;
    energy.contact+=.5*pressure*compression;
    Vec f=grad*pressure;
    Real im=0;
    Impulse impulse{normal,{},{},8,norm(f),0,.32,false};
    const int count=sample<8?1:4;
    for(int p=0;p<count;p++) {
        int id=cells[source].n[sample<8?sample:corner((sample-8)/2,sample%2,p)];
        Node& n=nodes[id];
        Real w=1./count;
        n.f+=f*w;
        if(!n.fixed) im+=sq(w)/n.mass;
        impulse.ids[impulse.count]=id;
        impulse.weight[impulse.count++]=w;
    }
    for(int p=0;p<8;p++) {
        Node& n=nodes[cell.n[p]];
        n.f-=f*weights[p];
        if(!n.fixed) im+=sq(weights[p])/n.mass;
        impulse.ids[p]=cell.n[p];
        impulse.weight[p]=-weights[p];
    }
    if(im>0) impulse.damping=.45*norm(grad)*std::sqrt(stiffness/im);
    contacts.push_back(impulse);
    ++stats.collisions;
}
} // namespace sylva
