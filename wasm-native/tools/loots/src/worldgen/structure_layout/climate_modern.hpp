#pragma once
#include <cstdint>
#include <memory>
#include <utility>

namespace geode_layout {
class ClimateModern {
    struct Impl;
    std::unique_ptr<Impl> impl_;

  public:
    /**
     * `modernClimate` true: 26.3 trial-chamber deep-dark gate.
     * false: ancient-city permissive stub (allowed() always false).
     */
    explicit ClimateModern(uint64_t seed, bool modernClimate = true);
    ~ClimateModern();
    std::pair<float, float> sample(int x, int y, int z);
    bool allowed(int x, int y, int z);
};
}
