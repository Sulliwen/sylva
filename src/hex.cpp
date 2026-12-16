#include "sylva/hex.hpp"
#include <stdexcept>

namespace sylva {
namespace {
// Project the compliance onto a coordinate plane, allowing for grain slope.
Mat planeStiffness(const Law& law, Mat B, int k) {
    int i=(k+1)%3, j=(k+2)%3;
    Mat s;
    for(int col=0;col<3;col++) {
        Mat stress;
        if(col==2) stress[i][j]=stress[j][i]=1;
        else stress[(i+col)%3][(i+col)%3]=1;
        Mat m=B.transposed()*stress*B;
        Vec d=law.wood.compliance()*Vec{m.x.x,m.y.y,m.z.z};
        Vec e=product(reciprocal(law.wood.shear),Vec{m.y.z,m.z.x,m.x.y})*.5;
        Mat local{{d.x,e.z,e.y},{e.z,d.y,e.x},{e.y,e.x,d.z}};
        Mat strain=B*local*B.transposed();
        s[col]={strain[i][i],strain[j][j],2*strain[i][j]};
    }
    return s.inverse();
}

// Tensor product change of basis. The unnormalised transform B is used for
// position coefficients, and its transpose for the virtual work.
template<bool transpose>
inline void transform(Corners& x) {
    for(int stride=1;stride<8;stride*=2)
        for(int b=0;b<8;b+=2*stride)
            for(int j=b;j<b+stride;j++) {
                Vec a=x[j], c=x[j+stride];
                if constexpr(transpose) {
                    x[j]=a-c;
                    x[j+stride]=a+c;
                } else {
                    x[j]=a+c;
                    x[j+stride]=c-a;
                }
            }
}
} // namespace

Geometry::Geometry(const Law& law, Vec size, Mat axes):
    h(size),scale(reciprocal(h)*2),volume(h.x*h.y*h.z),grain(axes) {
    Mat test=grain.transposed()*grain-identity;
    if(!(h.x>0 && h.y>0 && h.z>0 && traceProduct(test,test)<1e-14 && grain.det()>0))
        throw std::invalid_argument("Invalid cell dimensions or axes");
    for(int k=0;k<3;k++) plane[k]=planeStiffness(law,grain,k);
    for(int k=0;k<3;k++) cubic[k]=plane[(k+2)%3].inverse().x.x;
    cubic=reciprocal(cubic);
}

Mat gradient(const Corners& x, const Geometry& g) {
    Corners u=x;
    transform<false>(u);
    return {u[1]*(g.scale.x/8),u[2]*(g.scale.y/8),u[4]*(g.scale.z/8)};
}
Real cornerJacobian(const Corners& x, const Geometry& g, int c) {
    Mat f;
    for(int i=0;i<3;i++) {
        int b=1<<i;
        f[i]=(x[c|b]-x[c&~b])/g.h[i];
    }
    return f.det();
}

ElementResult integrate(const Law& law, const Geometry& g, State& history,
                        const Corners& x, Corners& force, Real dt) {
    Corners u=x;
    transform<false>(u);
    for(auto& v:u) v*=.125;
    Vec r=g.scale;
    Mat F{u[1]*r.x,u[2]*r.y,u[4]*r.z};
    Response out=law.update(F*g.grain,history,dt);
    Mat P=out.P*g.grain.transposed();
    ElementResult result{F,P,out.stored*g.volume,0};
    force={};
    // Linear coefficients of Green strain in natural coordinate k.
    // Condense normal and shear stresses involving k to avoid shear locking.
    // d(F_i . u_ik) includes BOTH du_ik and dF_i, preserving angular momentum.
    for(int k=0;k<3;k++) {
        int i=(k+1)%3, j=(k+2)%3;
        int ik=7^(1<<j), jk=7^(1<<i);
        Vec A=u[ik]*r[i], B=u[jk]*r[j];
        Vec strain{dot(F[i],A),dot(F[j],B),dot(F[i],B)+dot(F[j],A)};
        Vec t=(g.plane[k]*strain)*(1./3);
        result.stabilization+=.5*dot(strain,t);
        P[i]+=A*t.x+B*t.z;
        P[j]+=B*t.y+A*t.z;
        force[ik]+=(F[i]*t.x+F[j]*t.z)*r[i];
        force[jk]+=(F[j]*t.y+F[i]*t.z)*r[j];
    }
    // Remaining trilinear mode. <r_i^2 r_j^2> = 1/9.
    for(int i=0;i<3;i++) {
        Real strain=dot(F[i],u[7])*r[i];
        Real t=g.cubic[i]*strain/9;
        result.stabilization+=.5*strain*t;
        P[i]+=u[7]*(t*r[i]);
        force[7]+=F[i]*(t*r[i]);
        force[1<<i]=P[i]*r[i];
    }
    result.stabilization*=g.volume;
    transform<true>(force);
    for(auto& v:force) v*=(-g.volume*.125);
    return result;
}
} // namespace sylva
