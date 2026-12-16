#include "sylva/io.hpp"
#include <chrono>
#include <iostream>
#include <stdexcept>
using namespace sylva;
namespace {
void usage() {
    std::cout << R"(Sylva · dynamique du bois (SI)
  wood [slam|pad|dent|punch|wedge|panel] [options]
  wood calibration [--out dossier]

  --out dossier       répertoire de résultats (runs/<scène>)
  --level 0..3        résolution, 1 par défaut
  --ms durée          durée positive en millisecondes
  --frames N          2 à 100000 images (81 par défaut), 0 pour désactiver
  --threads N         parallélisme OpenMP (1 par défaut)
  --cfl fraction      fraction du pas acoustique (0 < cfl <= 0.6)
  --slope degrés      inclinaison des fibres dans le plan
  --rings degrés      variation de la direction radiale sur la largeur
  --thickness mm      de 5 à 100 mm (panel : 12, autres : 36)
  --speed-scale N     multiplicateur de la vitesse initiale
  --no-fracture       conserver la continuité entre éléments
  --no-rate           désactiver la branche visqueuse et la surcontrainte
  --no-vtk            désactiver l'export final VTU
)";
}
Real number(std::string s) {
    size_t i=0;
    Real v=std::stod(s,&i);
    if(i!=s.size() || !std::isfinite(v)) throw std::invalid_argument("Invalid number: "+s);
    return v;
}
int integer(std::string s) {
    Real v=number(s);
    if(v<0 || v>100000 || v!=int(v)) throw std::invalid_argument("Invalid integer: "+s);
    return int(v);
}
}
int main(int argc,char** argv) try {
    Setup cfg;
    fs::path out;
    for(int i=1;i<argc;i++) {
        std::string a=argv[i];
        auto arg=[&](){ if(++i==argc) throw std::invalid_argument("Missing value after "+a); return std::string(argv[i]); };
        if(a=="--help" || a=="-h") { usage(); return 0; }
        else if(a=="--out") out=arg();
        else if(a=="--level") cfg.level=integer(arg());
        else if(a=="--threads") cfg.threads=integer(arg());
        else if(a=="--frames") cfg.frames=integer(arg());
        else if(a=="--ms") {
            cfg.duration=.001*number(arg());
            if(!(cfg.duration>0)) throw std::invalid_argument("Duration must be positive");
        }
        else if(a=="--slope") cfg.grainAngle=pi/180*number(arg());
        else if(a=="--rings") cfg.twist=pi/180*number(arg());
        else if(a=="--cfl") cfg.cfl=number(arg());
        else if(a=="--thickness") {
            cfg.thickness=.001*number(arg());
            if(cfg.thickness<.005 || cfg.thickness>.1) throw std::invalid_argument("Thickness must be 5 to 100 mm");
        }
        else if(a=="--speed-scale") cfg.speedFactor=number(arg());
        else if(a=="--no-fracture") cfg.fracture=false;
        else if(a=="--no-rate") cfg.dynamics=false;
        else if(a=="--no-vtk") cfg.vtk=false;
        else if(i==1 && a[0]!='-') cfg.name=a;
        else throw std::invalid_argument("Unknown argument: "+a);
    }
    if(cfg.threads==0 || cfg.threads>256 || cfg.frames==1 ||
       cfg.cfl<=0 || cfg.cfl>.6 || cfg.speedFactor<0)
        throw std::invalid_argument("Invalid parameter. See --help.");
    if(out.empty()) out=fs::path("runs")/cfg.name;
    if(cfg.name=="calibration") {exportCalibration(out); return 0;}
    auto start=std::chrono::steady_clock::now();
    Model m=door(cfg);
    Real estimate=std::ceil(cfg.duration/(cfg.cfl*m.stableStep()));
    if(!(estimate>=1 && estimate<=1e8)) throw std::invalid_argument("Invalid iteration count");
    int steps=std::max({1,int(estimate),cfg.frames-1});
    Real dt=cfg.duration/steps;
    Recorder writer(m,cfg,out);
    std::cout<<m.grid.nx()<<" x "<<m.grid.ny()<<" x "<<m.grid.nz()<<" | "<<m.mass()<<" kg | "
             <<steps<<" pas de "<<dt*1.e6<<" µs | "<<m.referenceEnergy<<" J"<<std::endl;
    int stride=std::max(1,steps/1200);
    int index=0;
    for(int k=0;k<=steps;k++) {
        if(k) m.step(dt);
        bool frame=index<cfg.frames && k==int(std::round(Real(index)*steps/std::max(1,cfg.frames-1)));
        writer.sample(m,frame,k%stride==0 || k==steps);
        if(frame) index++;
        if(k%std::max(1,steps/8)==0 || k==steps) {
            std::cout<<m.time*1000<<" ms | dE="<<m.energy.total()-m.referenceEnergy
                     <<" J | compaction="<<100*m.stats.maxPlastic<<" % | interfaces="
                     <<m.cracks.size()<<" ("<<m.stats.separated<<" séparées) | Jmin="<<m.stats.minJ<<std::endl;
        }
    }
    writer.finish(m,cfg,dt,steps);
    std::cout<<"Durée de calcul "<<std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count()
             <<" s | "<<out<<std::endl;
} catch(const std::exception& e) {
    std::cerr<<"Erreur : "<<e.what()<<'\n';
    return 1;
}
