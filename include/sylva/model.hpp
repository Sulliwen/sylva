#pragma once
#include "hex.hpp"
#include <vector>
#include <string>
#include <functional>
#include <cstdint>
#include <map>

namespace sylva {
struct Node {
    Vec X, x, v, f;
    Real mass=0, area=0, support=0;
    bool fixed=false;
};
struct Cell {
    Indices n;
    int face[3]={-1,-1,-1};          // positive neighbour or exterior
    Geometry geo;
    State state;
    Cell(Indices ids, const Geometry& grid):n(ids),geo(grid) {}
};
struct Face {
    int a, b, axis;
    Real area;
    Interface law;
    int crack=-1;                      // tied until activation
};
struct Crack {
    int face;
    std::array<Bond,4> sample{};
    Real damage() const;
};
struct Boundary {
    int cell, axis, side;
};
inline int corner(int axis,int side,int p) {
    return (side<<axis) | ((p&1)<<((axis+1)%3)) | ((p>>1)<<((axis+2)%3));
}
struct Grid {
    std::vector<Real> x,y,z;
    int nx() const { return int(x.size())-1; }
    int ny() const { return int(y.size())-1; }
    int nz() const { return int(z.size())-1; }
    int count() const { return nx()*ny()*nz(); }
    int id(int i,int j,int k) const { return (k*ny()+j)*nx()+i; }
    static Grid uniform(Vec extent, int nx, int ny, int nz);
};
enum class Shape { none, pad, flat, taper, sphere };
struct Indenter {
    Shape shape=Shape::none;
    Vec nose, half;                    // nose at lowest z, half sizes of rounded box
    Real radius=.01, taper=.18, mass=1;
    Real speed=0, force=0;            // guided, single translational degree of freedom
    Real stiffness=40e9, damping=.20, friction=.35;
    Real distance(Vec point, Vec& outward) const;
};
struct Stop {
    Real plane=0, stiffness=2.e9, impedance=90e3;
};
struct Energy {
    Real kinetic=0, body=0, bulk=0, stabilization=0, crushing=0, relaxation=0;
    Real interface=0, cracking=0, contact=0, friction=0, dashpot=0;
    Real total() const {
        return kinetic+body+bulk+stabilization+crushing+relaxation
            +interface+cracking+contact+friction+dashpot;
    }
};
struct Stats {
    Real stopForce=0, toolForce=0, minJ=1, maxPressure=0, maxPlastic=0, lostArea=0;
    int separated=0, collisions=0;
};
class Model {
public:
    using FrameField=std::function<Mat(Vec)>;
    Grid grid;
    Law law;
    std::vector<Node> nodes;
    std::vector<Cell> cells;
    std::vector<Boundary> outside;
    std::vector<Face> faces;
    std::vector<Crack> cracks;
    std::vector<ElementResult> fields;
    Indenter tool;
    Stop stop;
    bool fracture=true;
    Real time=0, referenceEnergy=0;
    Energy energy;
    Stats stats;
    int threads=1;
    Model(Grid grid, Wood material, const FrameField& axes={});
    Real stableStep() const;
    Corners positions(int cell) const;
    Real mass() const;
    Vec momentum() const;
    Vec angularMomentum() const;
    Real detachedMass() const;
    void activate(const std::vector<int>& ids);
    void initialize();
    void step(Real dt);
    void evaluate(Real dt);
    void updateKinetic();
private:
    struct Star {
        Indices cell{{-1,-1,-1,-1,-1,-1,-1,-1}};
    };
    std::vector<Star> stars;
    std::vector<int> original;
    std::vector<int> candidate;
    std::vector<Corners> localForce;
    std::vector<unsigned char> failed;
    void split(int vertex);
    struct Impulse {
        Vec normal;
        int ids[12];
        Real weight[12];
        int count;
        Real normalForce, damping, friction;
        bool body;
    };
    std::vector<Impulse> contacts;
    void dissipate(Real dt);
    int lastSeparated=0;
    std::vector<int> part, previousPart, debris;
    struct Overlap { Real depth; bool seen; };
    std::map<std::array<int,3>,Overlap> initialOverlap;
    void components();
    void collideFragments();
    void pointContact(Vec x, int source,int sample,int target);
    struct Bounds { Vec lo,hi; };
    std::vector<Bounds> boxes;
    int leaves=0;
    void visit(int source,int treeNode);
    void cohesive(Crack&);
    void external();
};
} // namespace sylva
