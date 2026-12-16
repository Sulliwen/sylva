#include "sylva/model.hpp"
#include <numeric>
#include <stdexcept>
#include <utility>
#include <limits>
#include <sstream>

namespace sylva {
namespace {
std::vector<Real> axis(Real length, int n) {
    if(!(length>0 && n>0)) throw std::invalid_argument("Invalid grid");
    std::vector<Real> v(n+1);
    for(int i=0;i<=n;i++) v[i]=length*i/n;
    return v;
}
Interface faceLaw(const Wood& wood, Mat grain, int k) {
    // Smooth orthotropic interpolation of plane strengths and energies.
    Vec n=grain.transposed()[k];
    Vec t1=grain.transposed()[(k+1)%3], t2=grain.transposed()[(k+2)%3];
    auto effective=[](Vec d,Vec limit) {return 1/norm(product(d,reciprocal(limit)));};
    return {{effective(n,wood.tensile),effective(t2,wood.sliding),effective(t1,wood.sliding)},
            {effective(n,wood.modeI),effective(t2,wood.modeII),effective(t1,wood.modeII)}};
}
struct Groups {
    std::vector<int> parent;
    explicit Groups(int n):parent(n) { std::iota(parent.begin(),parent.end(),0); }
    int find(int a) {
        while(a!=parent[a]) { parent[a]=parent[parent[a]]; a=parent[a]; }
        return a;
    }
    void join(int a,int b) { parent[find(a)]=find(b); }
};
} // namespace

Grid Grid::uniform(Vec h, int nx, int ny, int nz) {
    return {axis(h.x,nx),axis(h.y,ny),axis(h.z,nz)};
}

Model::Model(Grid mesh, Wood w, const FrameField& axes):grid(std::move(mesh)),law(w) {
    int a=grid.nx(), b=grid.ny(), c=grid.nz();
    if(a<1 || b<1 || c<1) throw std::invalid_argument("Empty grid");
    auto vertex=[=](int i,int j,int k){ return (k*(b+1)+j)*(a+1)+i; };
    for(int k=0;k<=c;k++) for(int j=0;j<=b;j++) for(int i=0;i<=a;i++) {
        Vec X{grid.x[i],grid.y[j],grid.z[k]};
        original.push_back(int(nodes.size()));
        nodes.push_back({X,X,{},{}});
    }
    stars.resize(nodes.size());
    cells.reserve(grid.count());
    faces.reserve(grid.count()*3);
    int stride[]={1,a,a*b};
    for(int k=0;k<c;k++) for(int j=0;j<b;j++) for(int i=0;i<a;i++) {
        int e=grid.id(i,j,k);
        Indices ids;
        for(int p=0;p<8;p++) {
            ids[p]=vertex(i+(p&1),j+((p>>1)&1),k+(p>>2));
            stars[ids[p]].cell[p]=e;
        }
        Vec X=nodes[ids[0]].X, h=nodes[ids[7]].X-X;
        Mat B=axes ? axes(X+h*.5) : identity;
        cells.emplace_back(ids,Geometry(law,h,B));
        auto& el=cells.back();
        for(int id:ids) {
            nodes[id].mass+=w.density*el.geo.volume/8;
            nodes[id].area+=.25*h.x*h.y;
        }
        int pos[]={i,j,k}, end[]={a,b,c};
        for(int d=0;d<3;d++) {
            if(pos[d]==0) outside.push_back({e,d,0});
            if(pos[d]==end[d]-1) outside.push_back({e,d,1});
            else {
                el.face[d]=int(faces.size());
                faces.push_back({e,e+stride[d],d,el.geo.volume/h[d],faceLaw(w,B,d)});
            }
        }
    }
    fields.resize(cells.size());
    localForce.resize(cells.size());
    failed.resize(faces.size());
}
// Split the 1-ring of a vertex into connected components of uncut elements.
// It is possible for several faces to activate before a node is released.
void Model::split(int vertex) {
    const auto& incident=stars[vertex].cell;
    int group[8]={};
    for(int i=0;i<8;i++) group[i]=i;
    for(int i=0;i<8;i++) if(incident[i]>=0)
        for(int d=0;d<3;d++) if(i&(1<<d)) {
            int j=i^(1<<d);
            if(incident[j]<0 || faces[cells[incident[i]].face[d]].crack>=0) continue;
            int a=group[i], b=group[j];
            for(int& v:group) if(v==b) v=a;
        }
    Real weight[8]={};
    for(int p=0;p<8;p++) if(incident[p]>=0) {
        auto& n=nodes[cells[incident[p]].n[p]];
        weight[p]=n.support/n.mass;
    }
    int assigned[8], used[8], count=0;
    std::fill_n(assigned,8,-1);
    for(int i=0;i<8;i++) if(incident[i]>=0) {
        Cell& cell=cells[incident[i]];
        int& id=assigned[group[i]];
        if(id==-1) {
            int old=cell.n[i];
            id=old;
            if(std::find(used,used+count,old)!=used+count) {
                id=int(nodes.size());
                Node clone=nodes[old];
                nodes.push_back(clone);
                original.push_back(vertex);
            } else used[count++]=old;
            nodes[id].mass=nodes[id].area=0;
        }
        cell.n[i]=id;
        nodes[id].mass+=law.wood.density*cell.geo.volume/8;
        nodes[id].area+=.25*cell.geo.h.x*cell.geo.h.y;
        nodes[id].support=weight[i]*nodes[id].mass;
    }
}
void Model::activate(const std::vector<int>& ids) {
    std::vector<int> touched;
    for(int id:ids) {
        auto& f=faces.at(id);
        if(f.crack!=-1) continue;
        f.crack=int(cracks.size());
        cracks.push_back({id});
        for(int i=0;i<4;i++) touched.push_back(original[cells[f.a].n[corner(f.axis,1,i)]]);
    }
    if(touched.empty()) return;
    std::sort(touched.begin(),touched.end());
    touched.erase(std::unique(touched.begin(),touched.end()),touched.end());
    for(int id:touched) split(id);

}
Real Crack::damage() const {
    return .25*(sample[0].damage+sample[1].damage+sample[2].damage+sample[3].damage);
}
void Model::components() {
    // Update labels only when a new interface has lost its last traction.
    lastSeparated=stats.separated;
    Groups g(int(cells.size()));
    for(const auto& f:faces)
        if(f.crack<0 || cracks[f.crack].damage()<1-1.e-10) g.join(f.a,f.b);
    std::vector<Real> volumes(cells.size());
    part.resize(cells.size());
    for(size_t i=0;i<cells.size();i++) {
        part[i]=g.find(int(i));
        volumes[part[i]]+=cells[i].geo.volume;
    }
    int biggest=int(std::max_element(volumes.begin(),volumes.end())-volumes.begin());
    debris.clear();
    for(int i=0;i<int(cells.size());i++) if(part[i]!=biggest) debris.push_back(i);
}
Real Model::detachedMass() const {
    Groups g(int(cells.size()));
    for(const auto& f:faces)
        if(f.crack<0 || cracks[f.crack].damage()<1-1.e-10) g.join(f.a,f.b);
    std::vector<Real> masses(cells.size());
    for(size_t i=0;i<cells.size();i++) masses[g.find(int(i))]+=cells[i].geo.volume*law.wood.density;
    return std::accumulate(masses.begin(),masses.end(),0.)-*std::max_element(masses.begin(),masses.end());
}
Corners Model::positions(int i) const {
    Corners x;
    for(int p=0;p<8;p++) x[p]=nodes[cells[i].n[p]].x;
    return x;
}
Real Model::mass() const {
    Real m=0;
    for(auto& n:nodes) m+=n.mass;
    return m;
}
Vec Model::momentum() const {
    Vec p;
    for(auto& n:nodes) p+=n.v*n.mass;
    return p;
}
Vec Model::angularMomentum() const {
    Vec p;
    for(auto& n:nodes) p+=cross(n.x,n.v)*n.mass;
    return p;
}

Real Model::stableStep() const {
    // Acoustic transit estimate plus bounds for the cohesive/contact springs.
    // A user-selectable safety factor and a refinement study are still needed.
    const auto& w=law.wood;
    Real largest=0, minEdge=std::numeric_limits<Real>::infinity();
    for(const auto& c:cells) {
        Mat B=c.geo.grain;
        Real scale=0;
        for(int i=0;i<3;i++) {
            Vec u=B.transposed()[i];
            Real stiffness=dot(product(u,u),Vec{law.C.x.x,law.C.y.y,law.C.z.z});
            scale+=std::max(stiffness,maxAbs(w.shear))/sq(c.geo.h[i]);
            minEdge=std::min(minEdge,c.geo.h[i]);
        }
        largest=std::max(largest,scale*(1+w.relaxation.x+w.relaxation.y+w.relaxation.z));
    }
    if(fracture) for(const auto& f:faces) {
        Real h=std::min(cells[f.a].geo.h[f.axis],cells[f.b].geo.h[f.axis]);
        largest=std::max(largest,maxAbs(f.law.stiffness())/h);
    }
    if(tool.shape!=Shape::none) largest=std::max(largest,tool.stiffness/minEdge);
    return std::sqrt(w.density/largest);
}
void Model::updateKinetic() {
    energy.kinetic=0;
    for(const auto& n:nodes) energy.kinetic+=.5*n.mass*norm2(n.v);
    energy.body=.5*tool.mass*sq(tool.speed);
    if(!std::isfinite(energy.total()))
        throw std::runtime_error("Non-finite energy. Check parameters or reduce the time step.");
}

static bool triggered(const Face& f,const ElementResult& a,const ElementResult& b) {
    int k=f.axis;
    Vec P=(a.P[k]+b.P[k])*.5;
    Real threshold=std::min({f.law.strength.x,f.law.strength.y,f.law.strength.z});
    if(norm2(P)<sq(threshold)) return false;
    int i=(k+1)%3, j=(k+2)%3;
    Vec t=unit(a.F[i]+b.F[i]), n=unit(cross(t,a.F[j]+b.F[j]));
    return f.law.index({dot(P,n),dot(P,t),dot(P,cross(n,t))})>=1;
}

void Model::evaluate(Real dt) {
    stats={};
    Real friction=energy.friction, dashpot=energy.dashpot;
    energy={};
    energy.friction=friction;
    energy.dashpot=dashpot;
    #ifdef _OPENMP
    #pragma omp parallel for schedule(static) num_threads(threads) if(threads>1)
    #endif
    for(int i=0;i<int(cells.size());i++) {
        auto& c=cells[i];
        fields[i]=integrate(law,c.geo,c.state,positions(i),localForce[i],dt);
    }
    if(fracture) {
        #ifdef _OPENMP
        #pragma omp parallel for schedule(static) num_threads(threads) if(threads>1)
        #endif
        for(int i=0;i<int(faces.size());i++) {
            const auto& f=faces[i];
            failed[i]=f.crack<0 && triggered(f,fields[f.a],fields[f.b]);
        }
        candidate.clear();
        for(int i=0;i<int(failed.size());i++) if(failed[i]) candidate.push_back(i);
        if(!candidate.empty()) activate(candidate);
    }
    for(size_t i=0;i<cells.size();i++) {
        auto& c=cells[i];
        const auto& r=fields[i];
        Real J=r.F.det();
        if(!(J>0 && std::isfinite(r.bulk))) {
            std::ostringstream s;
            s<<"Invalid cell "<<i<<" at "<<time<<" s, J="<<J<<". Refine the mesh or reduce the time step.";
            throw std::runtime_error(s.str());
        }
        stats.minJ=std::min(stats.minJ,J);
        stats.maxPlastic=std::max(stats.maxPlastic,maxAbs(c.state.plastic));
        energy.crushing+=c.state.crushedWork*c.geo.volume;
        energy.relaxation+=c.state.heat*c.geo.volume;
        energy.bulk+=r.bulk;
        energy.stabilization+=r.stabilization;
    }
    auto assemble=[&]() {
        for(auto& n:nodes) n.f={};
        for(size_t i=0;i<cells.size();i++)
            for(int j=0;j<8;j++) nodes[cells[i].n[j]].f+=localForce[i][j];
        contacts.clear();
        for(auto& crack:cracks) cohesive(crack);
    };
    assemble();
    if(stats.separated!=lastSeparated) {
        // A newly detached pair must not receive BOTH the paired closure
        // penalty and the fragment penalty in the step it separates.
        if(part.empty()) part.resize(cells.size());
        previousPart.swap(part);
        components();
        if(!debris.empty() && previousPart!=part) {
            stats.separated=0;
            stats.lostArea=0;
            energy.interface=energy.cracking=energy.contact=0;
            // Same gaps, hence no further damage. Bulk history is untouched.
            assemble();
        }
    }
    if(!debris.empty()) collideFragments();
    previousPart.clear();
    external();
    stats.toolForce=tool.force;
}
void Model::initialize() {
    for(auto& n:nodes) if(n.fixed) n.v={};
    evaluate(0);
    updateKinetic();
    referenceEnergy=energy.total();
}
void Model::step(Real dt) {
    if(!(dt>0 && std::isfinite(dt))) throw std::invalid_argument("Invalid time step");
    for(auto& n:nodes) if(!n.fixed) {
        n.v+=n.f*(.5*dt/n.mass);
    }
    tool.speed+=tool.force*(.5*dt/tool.mass);
    for(auto& n:nodes) if(!n.fixed) n.x+=n.v*dt;
    tool.nose.z+=tool.speed*dt;
    time+=dt;
    evaluate(dt);
    for(auto& n:nodes) if(!n.fixed) n.v+=n.f*(.5*dt/n.mass);
    tool.speed+=tool.force*(.5*dt/tool.mass);
    dissipate(dt);
    updateKinetic();
}
} // namespace sylva
