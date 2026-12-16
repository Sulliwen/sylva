#pragma once
#include "scenes.hpp"
#include <filesystem>
#include <fstream>
namespace sylva {
namespace fs=std::filesystem;
struct Recorder {
    fs::path path;
    std::ofstream trace, replay;
    int probe=0;
    Real maxError=0, peakForce=0, peakTime=0, minJ=1;
    Recorder(const Model&,const Setup&,fs::path);
    void sample(const Model&,bool record,bool log=true);
    void finish(const Model&,const Setup&,Real dt,int steps);
};
void exportVtu(const Model&,const fs::path&);
void exportCalibration(const fs::path&);
} // namespace sylva
