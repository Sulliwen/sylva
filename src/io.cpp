#include "sylva/io.hpp"
#include <iomanip>
#include <stdexcept>
#include <limits>
#include <sstream>
namespace sylva {
namespace {
template<class T> void write(std::ostream& out,const T& a) {
    out.write(reinterpret_cast<const char*>(&a),sizeof(a));
}
void xyz(std::ostream& out,Vec v) {
    write(out,float(v.x)); write(out,float(v.y)); write(out,float(v.z));
}
std::ostream& operator<<(std::ostream& out,Vec v) { return out<<v.x<<" "<<v.y<<" "<<v.z; }
void verify(const std::ofstream& file) {
    if(!file) throw std::runtime_error("Cannot write simulation output");
}
}
Recorder::Recorder(const Model& m,const Setup& cfg,fs::path location):path(std::move(location)) {
    fs::create_directories(path);
    trace.open(path/"history.csv.part");
    verify(trace);
    trace<<"t_s,probe_z_m,probe_vz_m_s,tool_z_m,tool_vz_m_s,tool_N,stop_N,pressure_Pa,max_plastic,min_J,"
           "kinetic_J,body_J,bulk_J,stabilization_J,crush_J,visco_J,cohesive_J,fracture_J,contact_J,friction_J,"
           "dashpot_J,total_J,error_J,activated,separated,damage_m2,fragment_contacts\n"<<std::setprecision(12);
    Real best=1.e30;
    for(int i=0;i<int(m.nodes.size());i++) {
        Vec X=m.nodes[i].X;
        Real r=norm2(X-Vec{m.grid.x.back()*.5,m.grid.y.back()*.5,.5*cfg.thickness});
        if(r<best) { best=r; probe=i; }
    }
    if(!cfg.frames) return;
    replay.open(path/"frames.syl.part",std::ios::binary);
    verify(replay);
    replay.write("SYL1",4);
    for(const auto* values:{&m.grid.x,&m.grid.y,&m.grid.z}) {
        write(replay,uint32_t(values->size()));
        for(Real v:*values) write(replay,float(v));
    }
}
void Recorder::sample(const Model& m,bool record,bool log) {
    const Energy& e=m.energy;
    auto& p=m.nodes[probe];
    const Stats& s=m.stats;
    Real force=m.tool.shape==Shape::none?s.stopForce:s.toolForce;
    if(force>peakForce) {peakForce=force; peakTime=m.time;}
    minJ=std::min(minJ,s.minJ);
    maxError=std::max(maxError,std::abs(e.total()-m.referenceEnergy));
    if(!log && !record) return;
    trace<<m.time<<','<<p.x.z-p.X.z<<','<<p.v.z<<','<<m.tool.nose.z<<','<<m.tool.speed<<','<<s.toolForce
         <<','<<s.stopForce<<','<<s.maxPressure<<','<<s.maxPlastic<<','<<s.minJ<<','<<e.kinetic<<','
         <<e.body<<','<<e.bulk<<','<<e.stabilization<<','<<e.crushing<<','<<e.relaxation<<','<<e.interface
         <<','<<e.cracking<<','<<e.contact<<','<<e.friction<<','<<e.dashpot<<','<<e.total()<<','
         <<e.total()-m.referenceEnergy<<','<<m.cracks.size()<<','<<s.separated<<','<<s.lostArea<<','<<s.collisions<<'\n';
    if(!record) return;
    write(replay,float(m.time));
    write(replay,float(m.tool.nose.z));
    write(replay,uint32_t(m.nodes.size()));
    write(replay,uint32_t(m.cracks.size()));
    for(auto& n:m.nodes) xyz(replay,n.x);
    for(auto& c:m.cells) for(int id:c.n) write(replay,uint32_t(id));
    for(size_t i=0;i<m.cells.size();i++) {
        xyz(replay,m.cells[i].state.plastic);
        write(replay,float(std::sqrt(traceProduct(m.fields[i].P,m.fields[i].P))));
    }
    for(auto& z:m.cracks) {
        auto& f=m.faces[z.face];
        write(replay,uint32_t(3*f.a+f.axis));
        write(replay,float(z.damage()));
    }
}
void Recorder::finish(const Model& m,const Setup& cfg,Real dt,int steps) {
    trace.close(); verify(trace);
    if(cfg.frames) {replay.close();verify(replay);}
    if(cfg.vtk) exportVtu(m,path/"final.vtu.part");
    auto& b=m.tool;
    std::ofstream out(path/"run.json.part");
    out<<std::setprecision(13)
       <<"{\n \"scene\": \""<<cfg.name<<"\", \"level\": "<<cfg.level
       <<", \"cells\": "<<m.cells.size()<<", \"mass\": "<<m.mass()<<", \"density\": "<<m.law.wood.density
       <<",\n \"dt\": "<<dt<<", \"steps\": "<<steps<<", \"frames\": "<<cfg.frames
       <<", \"duration\": "<<m.time<<", \"initialEnergy\": "<<m.referenceEnergy
       <<",\n \"cfl\": "<<cfg.cfl<<", \"vtk\": "<<(cfg.vtk?"true":"false")
       <<", \"peakForce_N\": "<<peakForce<<", \"peakTime_s\": "<<peakTime
       <<", \"maxError_J\": "<<maxError<<", \"minJ\": "<<minJ
       <<",\n \"fracture\": "<<(cfg.fracture?"true":"false")<<", \"rate\": "<<(cfg.dynamics?"true":"false")
       <<", \"speedScale\": "<<cfg.speedFactor<<", \"grainRad\": "<<cfg.grainAngle<<", \"twistRad\": "<<cfg.twist
       <<",\n \"thickness\": "<<cfg.thickness<<", \"detachedMass\": "<<m.detachedMass()
       <<", \"probe\": "<<probe<<",\n \"indenter\": {\"shape\": "<<int(b.shape)<<", \"radius\": "<<b.radius
       <<", \"mass\": "<<b.mass<<", \"taper\": "<<b.taper<<", \"half\": ["<<b.half.x<<','<<b.half.y<<','<<b.half.z
       <<"], \"x\": "<<b.nose.x<<", \"y\": "<<b.nose.y<<"}\n}\n";
    out.close(); verify(out);
    // Keep the previous run readable during computation. Publish the new
    // manifest last so an interrupted replacement cannot look complete.
    bool replacing=fs::remove(path/"run.json");
    fs::rename(path/"history.csv.part",path/"history.csv");
    if(cfg.frames) fs::rename(path/"frames.syl.part",path/"frames.syl");
    else if(replacing) fs::remove(path/"frames.syl");
    if(cfg.vtk) fs::rename(path/"final.vtu.part",path/"final.vtu");
    else if(replacing) fs::remove(path/"final.vtu");
    fs::rename(path/"run.json.part",path/"run.json");
}
void exportVtu(const Model& m,const fs::path& path) {
    std::ofstream out(path);
    out<<std::setprecision(12)
       <<"<VTKFile type=\"UnstructuredGrid\" version=\"0.1\" byte_order=\"LittleEndian\">\n"
         "<UnstructuredGrid><Piece NumberOfPoints=\""<<m.nodes.size()<<"\" NumberOfCells=\""<<m.cells.size()<<"\">\n";
    auto header=[&](const char* name,int n,const char* type="Float64") {
        out<<"<DataArray Name=\""<<name<<"\" type=\""<<type<<"\" NumberOfComponents=\""<<n<<"\" format=\"ascii\">\n";
    };
    out<<"<Points>"; header("x",3);
    for(auto& n:m.nodes) out<<n.x<<'\n';
    out<<"</DataArray></Points><PointData>"; header("displacement_m",3);
    for(auto& n:m.nodes) out<<n.x-n.X<<'\n';
    out<<"</DataArray>"; header("velocity_m_s",3);
    for(auto& n:m.nodes) out<<n.v<<'\n';
    out<<"</DataArray></PointData><Cells>"; header("connectivity",1,"Int32");
    for(auto& c:m.cells) for(int p:{0,1,3,2,4,5,7,6}) out<<c.n[p]<<' ';
    out<<"</DataArray>"; header("offsets",1,"Int32");
    for(size_t i=0;i<m.cells.size();i++) out<<8*(i+1)<<' ';
    out<<"</DataArray>"; header("types",1,"UInt8");
    for(size_t i=0;i<m.cells.size();i++) out<<"12 ";
    out<<"</DataArray></Cells><CellData>"; header("compaction_RLT",3);
    for(auto& c:m.cells) out<<c.state.plastic<<'\n';
    out<<"</DataArray>"; header("grain",3);
    for(auto& c:m.cells) out<<c.geo.grain.y<<'\n';
    out<<"</DataArray>"; header("Piola_Pa",9);
    for(auto& r:m.fields) {
        Mat p=r.P.transposed();
        out<<p.x<<" "<<p.y<<" "<<p.z<<'\n';
    }
    out<<"</DataArray>"; header("J",1);
    for(auto& r:m.fields) out<<r.F.det()<<'\n';
    out<<"</DataArray>"; header("damage",1);
    std::vector<Real> d(m.cells.size());
    for(auto& z:m.cracks) {
        auto& f=m.faces[z.face];
        for(int i:{f.a,f.b}) d[i]=std::max(d[i],z.damage());
    }
    for(auto v:d) out<<v<<'\n';
    out<<"</DataArray></CellData></Piece></UnstructuredGrid></VTKFile>\n";
    out.flush();verify(out);
}
} // namespace sylva
