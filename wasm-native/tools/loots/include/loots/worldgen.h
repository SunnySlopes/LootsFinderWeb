#pragma once

#include <cstdint>
#include <vector>

#include "loots/loots.h"

namespace loots {

/**
 * Exact 26.3 ancient-city piece graph, evaluated inside loots.
 *
 * The host no longer has to inject geode's layout engine: this is the same
 * piece-id mapping the map used before, backed by loots' own copy of the
 * layout/climate data.
 */
bool ancientCityLayout(int mc, uint64_t seed, int x, int z,
                       std::vector<AncientCityPiece> &out);

/** Version-aware WORLD_SURFACE_WG height (y + 1 of the first non-air block). */
int worldSurfaceHeight(int mc, uint64_t seed, int x, int z);

/** Version-aware OCEAN_FLOOR_WG height (y + 1 of the first blocking block). */
int worldOceanFloorHeight(int mc, uint64_t seed, int x, int z);

/** Version-aware terrain solidity, including carvers but without structure beards. */
bool worldSolid(int mc, uint64_t seed, int x, int y, int z);

/** Fluid at a non-solid block: 0 air, 1 water, 2 lava. */
int worldFluidType(int mc, uint64_t seed, int x, int y, int z);

/** True when the biome at (x, y, z) is in the 26.x `mineshaft_blocking` tag. */
bool worldMineshaftBlockingBiome(int mc, uint64_t seed, int x, int y, int z);

/** Density-only solidity before carvers. */
bool worldBaseSolid(int mc, uint64_t seed, int x, int y, int z);

/** Structure beard contribution at a block (0 when no structure). */
double worldBeard(int mc, uint64_t seed, int x, int y, int z);

/**
 * Topmost solid block Y at or below `fromY` (inclusive), using `worldSolid`
 * (density + aquifer + carvers). Returns -64 when no solid exists in range.
 */
int worldColumnTopSolid(int mc, uint64_t seed, int x, int z, int fromY);

/**
 * Map-slice display height for one column (matches the terrain-tab semantics):
 * - sampleY >= 256: real top solid from world top (includes noise caves + carvers)
 * - sampleY < 256: if solid at sampleY → sampleY; else first solid below (cavity floor
 *   or real surface when the cut plane is in open air above ground)
 */
int worldSliceDisplayHeight(int mc, uint64_t seed, int x, int z, int sampleY);

/**
 * Batch form of `worldSliceDisplayHeight` for a [x0, x0+sx) × [z0, z0+sz) rectangle.
 * Writes row-major `heights[iz * sx + ix]` (int16). Faster than per-column calls
 * because the Terrain instance is reused without repeated cache lookups.
 */
void worldSliceDisplayHeights(int mc, uint64_t seed, int x0, int z0, int sx, int sz,
                              int sampleY, int16_t *heights);

/**
 * One-pass map terrain tile for the cave layer.
 *
 * For every column in [x0,x0+sx)×[z0,z0+sz):
 *   - writes display height (same semantics as worldSliceDisplayHeight)
 *   - when sampleY < 256 and lavaSea != nullptr, writes 1 for lava-sea columns:
 *     sampleY ≤ -55 → non-solid at the cut is lava (no air in that band);
 *     solid rock at the cut stays unmarked. sampleY > -55 → visible floor in
 *     the lava band / -54 interface. Never paints from clamped heights alone.
 *   - classifies 4×4 cell openings into cave[] / floodY[] without re-querying
 *     solids already observed during the height scan
 *
 * cellSize must divide sx and sz (map uses 4). cave/floodY are
 * (sx/cellSize)*(sz/cellSize) entries; floodY uses -32512 for "no fluid".
 */
void worldBuildTerrainCaveTile(int mc, uint64_t seed, int x0, int z0, int sx, int sz,
                               int sampleY, int cellSize, int16_t *heights, uint8_t *lavaSea,
                               uint8_t *cave, int16_t *floodY);

/** Counters for cave-tile cost attribution (process-wide, not thread-safe). */
struct WorldgenCaveStats {
    uint64_t solidCalls = 0;
    uint64_t fluidCalls = 0;
    uint64_t carvedTests = 0;
    uint64_t columns = 0;
    uint64_t lavaScans = 0;
    uint64_t maskProbes = 0;
    double millis = 0;
};

void worldgenResetCaveStats();
WorldgenCaveStats worldgenCaveStats();

/** Carver shape-test counter (for A/B of Y-bucketing). */
uint64_t worldCarverShapeTests();
void worldCarverResetShapeTests();
void worldCarverSetYIndexEnabled(bool enabled);

/**
 * Build one cave tile with a selectable algorithm stage (for A/B measurement).
 *   0 = legacy (double height scan + point mask queries, with beard)
 *   1 = merged height + lava-by-displayH (still beard, separate mask)
 *   2 = + mask reuse from column scan
 *   3 = + solid_map (no beard)
 *   4 = full optimized path (same as worldBuildTerrainCaveTile)
 */
void worldBuildTerrainCaveTileStage(int stage, int mc, uint64_t seed, int x0, int z0, int sx,
                                    int sz, int sampleY, int cellSize, int16_t *heights,
                                    uint8_t *lavaSea, uint8_t *cave, int16_t *floodY);

} // namespace loots
