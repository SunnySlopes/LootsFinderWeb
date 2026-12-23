#include "climate_modern.hpp"

#include <cmath>
// Rename the C helper before cubiomes headers pull in C++ math.h / std::lerp.
#define lerp cubiomes_lerp
extern "C" {
#include "rng.h"
}
#undef lerp
extern "C" {
#include "generator.h"
#include "cubiomes263_compat.h"
}

namespace geode_layout {

struct ClimateModern::Impl {
    Generator generator{};
    bool modernClimate = false;
};

ClimateModern::ClimateModern(uint64_t seed, bool modernClimate) : impl_(std::make_unique<Impl>())
{
    impl_->modernClimate = modernClimate;
    if (!modernClimate) return;
    setupGenerator(&impl_->generator, MC_26_3, 0);
    applySeed(&impl_->generator, DIM_OVERWORLD, seed);
}

ClimateModern::~ClimateModern() = default;

std::pair<float, float> ClimateModern::sample(int x, int y, int z)
{
    if (!impl_->modernClimate) return {0.0f, 0.0f};
    float values[NP_MAX];
    sampleBiomeClimate(&impl_->generator.bn, values, x, y, z,
                       SAMPLE_NO_TEMPERATURE | SAMPLE_NO_HUMIDITY);
    return {values[NP_EROSION], values[NP_DEPTH]};
}

bool ClimateModern::allowed(int x, int y, int z)
{
    // Ancient-city generation 6 keeps the previous permissive stub: the
    // layout engine treats allowed()==false as "inside deep dark".
    if (!impl_->modernClimate) return false;
    const auto sampleValues = sample(x, y, z);
    return sampleValues.first >= -0.225f || sampleValues.second <= 0.9f;
}

} // namespace geode_layout
