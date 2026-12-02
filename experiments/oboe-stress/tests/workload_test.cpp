#include "../app/src/main/cpp/workload.h"
#include <cassert>
#include <array>
#include <memory>
#include <cmath>
int main() {
    auto a=std::make_unique<Workload>();
    auto b=std::make_unique<Workload>();
    for(int count : {1,64,256}) {
        for(int rate : {44100,48000}) {
            a->reset(count,rate); b->reset(count,rate);
            std::array<float,4096> x{}, y{};
            a->render(x.data(),4096);
            for(int offset=0;offset<4096;offset+=128) b->render(y.data()+offset,128);
            bool nonzero=false;
            for(size_t i=0;i<x.size();++i) {
                assert(std::isfinite(x[i]));
                assert(std::abs(x[i])<=0.12f);
                assert(x[i]==y[i]);
                nonzero|=std::abs(x[i])>1e-6f;
            }
            assert(nonzero);
        }
    }
}
