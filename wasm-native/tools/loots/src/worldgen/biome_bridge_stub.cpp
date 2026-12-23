// Real cubiomes biome bridge for the trial-chamber / ancient-city layout
// engines. Trial chambers need the deep-dark exclusion on 1.21–26.2; 26.3+
// uses ClimateModern instead and never calls this path.
//
// The translation unit keeps the geode_* names; CMake remaps them to
// loots_biomes_* so they cannot collide with the host's geode/trial bridges.

extern "C" {
#include "generator.h"
}

#include <cstdlib>

extern "C" {

Generator *geode_biomes_create(uint64_t seed)
{
    Generator *generator = static_cast<Generator *>(std::malloc(sizeof(Generator)));
    setupGenerator(generator, MC_1_21_1, 0);
    applySeed(generator, DIM_OVERWORLD, seed);
    return generator;
}

void geode_biomes_free(Generator *generator)
{
    std::free(generator);
}

int geode_biomes_allowed(Generator *generator, int x, int y, int z)
{
    // The generator is fixed to modern overworld noise; inputs are already
    // quarter-block coordinates.
    return sampleBiomeNoise(&generator->bn, nullptr, x, y, z, nullptr, 0) != deep_dark;
}

}
