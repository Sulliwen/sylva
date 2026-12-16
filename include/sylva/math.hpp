#pragma once
#include <algorithm>
#include <array>
#include <cmath>

namespace sylva {
using Real = double;
constexpr Real pi = 3.14159265358979323846;
inline Real sq(Real x) { return x*x; }
inline Real positive(Real x) { return std::max(0.,x); }
inline Real clip(Real x, Real lo, Real hi) { return std::clamp(x,lo,hi); }
struct Vec {
    Real x=0, y=0, z=0;
    Real& operator[](int i) { return i==0 ? x : (i==1 ? y : z); }
    Real operator[](int i) const { return i==0 ? x : (i==1 ? y : z); }
    Vec operator-() const { return {-x,-y,-z}; }
    Vec operator+(Vec u) const { return {x+u.x,y+u.y,z+u.z}; }
    Vec operator-(Vec u) const { return {x-u.x,y-u.y,z-u.z}; }
    Vec operator*(Real a) const { return {x*a,y*a,z*a}; }
    Vec operator/(Real a) const { return *this*(1/a); }
    Vec& operator+=(Vec u) { return *this=*this+u; }
    Vec& operator-=(Vec u) { return *this=*this-u; }
    Vec& operator*=(Real a) { return *this=*this*a; }
};
inline Vec basis(int i) { Vec a; a[i]=1; return a; }
inline Vec operator*(Real a, Vec v) { return v*a; }
inline Vec product(Vec a, Vec b) { return {a.x*b.x,a.y*b.y,a.z*b.z}; }
inline Vec reciprocal(Vec v) { return {1/v.x,1/v.y,1/v.z}; }
inline Real dot(Vec a, Vec b) { return a.x*b.x+a.y*b.y+a.z*b.z; }
inline Vec cross(Vec a, Vec b) { return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x}; }
inline Real norm2(Vec v) { return dot(v,v); }
inline Real norm(Vec v) { return std::sqrt(norm2(v)); }
inline Vec unit(Vec v) { return v/std::max(1e-14,norm(v)); }
inline Real maxAbs(Vec v) { return std::max({std::abs(v.x),std::abs(v.y),std::abs(v.z)}); }
struct Mat {
    // Columns. For deformation gradients: world image of each material direction.
    Vec x, y, z;
    Vec& operator[](int i) { return i==0 ? x : (i==1 ? y : z); }
    Vec operator[](int i) const { return i==0 ? x : (i==1 ? y : z); }
    Vec operator*(Vec v) const { return x*v.x+y*v.y+z*v.z; }
    Mat operator*(Mat m) const { return {*this*m.x,*this*m.y,*this*m.z}; }
    Mat operator*(Real a) const { return {x*a,y*a,z*a}; }
    Mat operator+(Mat a) const { return {x+a.x,y+a.y,z+a.z}; }
    Mat operator-(Mat a) const { return {x-a.x,y-a.y,z-a.z}; }
    Mat transposed() const { return {{x.x,y.x,z.x},{x.y,y.y,z.y},{x.z,y.z,z.z}}; }
    Real det() const { return dot(x,cross(y,z)); }
    Mat cofactor() const { return {cross(y,z),cross(z,x),cross(x,y)}; }
    Mat inverse() const { return cofactor().transposed()*(1/det()); }
};
constexpr Mat identity{{1,0,0},{0,1,0},{0,0,1}};
inline Mat rotY(Real a) { Real c=std::cos(a), s=std::sin(a); return {{c,0,-s},{0,1,0},{s,0,c}}; }
inline Mat rotZ(Real a) { Real c=std::cos(a), s=std::sin(a); return {{c,s,0},{-s,c,0},{0,0,1}}; }
inline Real traceProduct(Mat a, Mat b) { return dot(a.x,b.x)+dot(a.y,b.y)+dot(a.z,b.z); }
} // namespace sylva
