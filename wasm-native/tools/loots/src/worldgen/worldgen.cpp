#include "loots/worldgen.h"

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <memory>
#include <utility>
#include <vector>

#include "terrain.hpp"
#include "carver.hpp"
#include "structure_layout/layout.hpp"
#include "pieces_c.h"

namespace loots {
namespace {

// Per-thread Terrain cache: map workers render tiles in parallel, and a global
// mutex around one shared Terrain would serialize the whole cave layer.
thread_local std::unique_ptr<loots_wg::Terrain> tls_terrain;
thread_local uint64_t tls_terrainSeed = 0;
thread_local int tls_terrainGeneration = -1000;
thread_local int tls_terrainMc = -1000;

WorldgenCaveStats g_caveStats{};
bool g_caveStatsEnabled = false;

inline void noteSolid()
{
    if (g_caveStatsEnabled) ++g_caveStats.solidCalls;
}
inline void noteFluid()
{
    if (g_caveStatsEnabled) ++g_caveStats.fluidCalls;
}
inline void noteMaskProbe()
{
    if (g_caveStatsEnabled) ++g_caveStats.maskProbes;
}

/**
 * Cubiomes MC_* id -> geode/loots terrain generation profile.
 *
 * Mirrors tools/geode/src/search.cpp set_version():
 *   1.19.2                 -> -3
 *   1.19.4                 -> 0
 *   1.20.x                 -> 0
 *   1.21.0/1.21.1          -> 1
 *   1.21.2 .. 1.21.8       -> 2
 *   1.21.9+ / 26.1 / 26.2  -> 4
 *   26.3                    -> 5
 * The pre-generated terrain_data.hpp covers <= 26.2 and terrain_modern_data.hpp
 * covers 26.3; the remaining values select version-specific aquifer branches.
 */
int terrainGenerationForMc(int mc)
{
    if (mc >= 35) return 5; // 26.3
    if (mc >= 31) return 4; // 1.21.9+ / 26.1 / 26.2
    if (mc >= 27) return 2; // 1.21.2 .. 1.21.8
    if (mc >= 26) return 1; // 1.21.0 / 1.21.1
    if (mc >= 25) return 0; // 1.20.x
    if (mc == 23) return -3; // 1.19.2
    if (mc == 24) return 0;  // 1.19.4
    return 5;                // legacy callers keep the previous 26.3 profile
}

loots_wg::Terrain &terrainFor(int mc, uint64_t seed)
{
    const int generation = terrainGenerationForMc(mc);
    // The version id is part of the key: several MC ids share one generation
    // profile but differ in aquifer/biome branches, and the CLI/tests switch
    // versions inside one process.
    if (!tls_terrain || tls_terrainSeed != seed || tls_terrainGeneration != generation ||
        tls_terrainMc != mc) {
        tls_terrain = std::make_unique<loots_wg::Terrain>(seed, generation, mc);
        tls_terrainSeed = seed;
        tls_terrainGeneration = generation;
        tls_terrainMc = mc;
    }
    return *tls_terrain;
}

bool solidBeard(loots_wg::Terrain &terrain, int x, int y, int z)
{
    noteSolid();
    return terrain.solid(x, y, z);
}

bool solidMap(loots_wg::Terrain &terrain, int x, int y, int z)
{
    noteSolid();
    return terrain.solid_map(x, y, z);
}

int fluidBeard(loots_wg::Terrain &terrain, int x, int y, int z)
{
    noteFluid();
    return terrain.fluid_type(x, y, z);
}

int fluidMap(loots_wg::Terrain &terrain, int x, int y, int z)
{
    noteFluid();
    return terrain.fluid_type_map(x, y, z);
}

using SolidFn = bool (*)(loots_wg::Terrain &, int, int, int);
using FluidFn = int (*)(loots_wg::Terrain &, int, int, int);

bool blockingMap(loots_wg::Terrain &terrain, int x, int y, int z)
{
    noteSolid();
    return terrain.blocking_map(x, y, z);
}

int columnTopBlockingFn(loots_wg::Terrain &terrain, bool useBlocking, SolidFn solid, int x, int z,
                        int fromY)
{
    int y = fromY;
    if (y > 319) y = 319;
    if (y < -64) return -64;
    for (; y >= -64; --y) {
        if (useBlocking) {
            if (blockingMap(terrain, x, y, z)) return y;
        } else if (solid(terrain, x, y, z)) {
            return y;
        }
    }
    return -64;
}

int sliceDisplayHeightFn(loots_wg::Terrain &terrain, bool useBlocking, SolidFn solid, int x, int z,
                         int sampleY)
{
    if (sampleY >= 256)
        return columnTopBlockingFn(terrain, useBlocking, solid, x, z, 319);
    int y = sampleY;
    if (y > 319) y = 319;
    if (y < -64) y = -64;
    if (useBlocking) {
        if (blockingMap(terrain, x, y, z)) return y;
    } else if (solid(terrain, x, y, z)) {
        return y;
    }
    return columnTopBlockingFn(terrain, useBlocking, solid, x, z, y - 1);
}

constexpr int kLavaLevel = -54;
constexpr int kLavaTopBlock = kLavaLevel - 1; // -55: top lava-sea block
constexpr int kNoFluidY = -32512;

void classifyOpening(loots_wg::Terrain &terrain, bool useBlocking, SolidFn solid, FluidFn fluid,
                     int wx, int wz, int displayH, int sampleY, bool sliceMode, bool solidAtCut,
                     const int16_t *heights, int sx, int sz, int x0, int z0, int cellSize,
                     uint8_t &caveOut, int16_t &floodOut)
{
    caveOut = 0;
    floodOut = static_cast<int16_t>(kNoFluidY);

    const int cutY = sliceMode ? sampleY : 319;
    bool isCavity = false;
    if (sliceMode) {
        isCavity = !solidAtCut && displayH < cutY;
    } else {
        const int probeY = displayH + 1;
        if (probeY <= 319 && probeY >= -64 && !solid(terrain, wx, probeY, wz) && displayH < 256) {
            static const int kOrtho[4][2] = {{4, 0}, {-4, 0}, {0, 4}, {0, -4}};
            for (const auto &d : kOrtho) {
                int nh;
                const int nx = wx + d[0];
                const int nz = wz + d[1];
                const int lix = nx - x0;
                const int liz = nz - z0;
                if (heights && lix >= 0 && lix < sx && liz >= 0 && liz < sz) {
                    nh = heights[static_cast<size_t>(liz) * static_cast<size_t>(sx) +
                                 static_cast<size_t>(lix)];
                } else {
                    noteMaskProbe();
                    nh = sliceDisplayHeightFn(terrain, useBlocking, solid, nx, nz, sampleY);
                }
                if (nh >= displayH + 3) {
                    isCavity = true;
                    break;
                }
            }
        }
    }
    if (!isCavity) return;

    int fluidType = 0;
    int fluidY = kNoFluidY;
    const int yHi = sliceMode ? std::min(cutY, displayH + 16) : displayH + 16;
    for (int y = std::max(displayH + 1, -64); y <= yHi && y <= 319; ++y) {
        noteMaskProbe();
        if (solid(terrain, wx, y, wz)) continue;
        const int ft = fluid(terrain, wx, y, wz);
        if (ft != 0) {
            fluidType = ft;
            fluidY = y;
            break;
        }
    }
    if (fluidType == 2) {
        caveOut = 3;
        floodOut = static_cast<int16_t>(fluidY);
    } else if (fluidType == 1) {
        caveOut = 2;
        floodOut = static_cast<int16_t>(fluidY);
    } else {
        caveOut = 1;
    }
    (void)cellSize;
}

/**
 * stage:
 *  0 legacy double scan + point mask, beard solids
 *  1 merged display + lava-by-displayH, separate mask, beard
 *  2 + mask reuse (neighbor heights from buffer; cut solidity from scan)
 *  3 + solid_map / fluid_map
 *  4 same as 3 (carver Y-index lives in Carver itself)
 *
 * useHeightCache: production path only — Terrain::slice_display_height so
 * adjacent map tiles reuse border columns on the TLS Terrain instance.
 */
void buildCaveTile(int stage, bool useHeightCache, loots_wg::Terrain &terrain, int x0, int z0,
                   int sx, int sz, int sampleY, int cellSize, int16_t *heights, uint8_t *lavaSea,
                   uint8_t *cave, int16_t *floodY)
{
    if (!heights || sx <= 0 || sz <= 0 || cellSize <= 0) return;
    if (sx % cellSize != 0 || sz % cellSize != 0) return;

    const bool useMapSolid = stage >= 3;
    SolidFn solid = useMapSolid ? solidMap : solidBeard;
    FluidFn fluid = useMapSolid ? fluidMap : fluidBeard;
    const bool sliceMode = sampleY < 256;
    const bool smartLava = stage >= 1;
    const bool maskReuse = stage >= 2;
    const int cellW = sx / cellSize;
    const int cellH = sz / cellSize;
    const size_t cells = static_cast<size_t>(cellW) * static_cast<size_t>(cellH);

    if (cave) std::memset(cave, 0, cells);
    if (floodY) {
        for (size_t i = 0; i < cells; ++i)
            floodY[i] = static_cast<int16_t>(kNoFluidY);
    }
    if (lavaSea) std::memset(lavaSea, 0, static_cast<size_t>(sx) * static_cast<size_t>(sz));

    if (g_caveStatsEnabled) g_caveStats.columns += static_cast<uint64_t>(sx) * static_cast<uint64_t>(sz);

    // --- heights (+ optional lava) ---------------------------------------
    if (stage == 0) {
        for (int iz = 0; iz < sz; ++iz) {
            const int z = z0 + iz;
            for (int ix = 0; ix < sx; ++ix) {
                const int x = x0 + ix;
                const size_t idx =
                    static_cast<size_t>(iz) * static_cast<size_t>(sx) + static_cast<size_t>(ix);
                heights[idx] = static_cast<int16_t>(
                    sliceDisplayHeightFn(terrain, useMapSolid, solid, x, z, sampleY));
            }
        }
        if (sliceMode && lavaSea) {
            for (int iz = 0; iz < sz; ++iz) {
                const int z = z0 + iz;
                for (int ix = 0; ix < sx; ++ix) {
                    const int x = x0 + ix;
                    const size_t idx =
                        static_cast<size_t>(iz) * static_cast<size_t>(sx) + static_cast<size_t>(ix);
                    const int realTop =
                        columnTopBlockingFn(terrain, useMapSolid, solid, x, z, 319);
                    lavaSea[idx] = realTop <= kLavaTopBlock ? 1 : 0;
                }
            }
        }
    } else {
        for (int iz = 0; iz < sz; ++iz) {
            const int z = z0 + iz;
            for (int ix = 0; ix < sx; ++ix) {
                const int x = x0 + ix;
                const size_t idx =
                    static_cast<size_t>(iz) * static_cast<size_t>(sx) + static_cast<size_t>(ix);
                const int displayH =
                    useHeightCache ? terrain.slice_display_height(x, z, sampleY)
                                   : sliceDisplayHeightFn(terrain, useMapSolid, solid, x, z, sampleY);
                heights[idx] = static_cast<int16_t>(displayH);
                if (sliceMode && lavaSea && smartLava) {
                    // Lava-sea paint:
                    // - Cut at/below -55: vanilla has no air in this band —
                    //   non-solid at the cut is lava; solid rock keeps biome.
                    //   Only the *current* cut matters (never paint from
                    //   heights above sampleY, or every underground tile goes
                    //   orange via clamped height ≤ -55).
                    // - Cut above -55: mark when looking onto the lava floor /
                    //   -54 interface, not solid terrain above the band.
                    if (sampleY <= kLavaTopBlock) {
                        lavaSea[idx] = solid(terrain, x, sampleY, z) ? 0 : 1;
                    } else if (displayH > kLavaLevel) {
                        lavaSea[idx] = 0;
                    } else if (fluid(terrain, x, displayH, z) == 2) {
                        lavaSea[idx] = 1;
                    } else if (displayH == kLavaLevel &&
                               fluid(terrain, x, kLavaTopBlock, z) == 2) {
                        lavaSea[idx] = 1;
                    } else if (displayH <= kLavaTopBlock) {
                        // Looking down onto the lava band from above.
                        lavaSea[idx] = solid(terrain, x, displayH, z) ? 0 : 1;
                    } else {
                        lavaSea[idx] = 0;
                    }
                }
            }
        }
    }

    if (!cave || !floodY) return;

    // --- cave mask -------------------------------------------------------
    const int cutY = sliceMode ? sampleY : 319;
    for (int cj = 0; cj < cellH; ++cj) {
        for (int ci = 0; ci < cellW; ++ci) {
            const int wx = x0 + ci * cellSize + cellSize / 2;
            const int wz = z0 + cj * cellSize + cellSize / 2;
            const int ix = std::min(sx - 1, ci * cellSize + cellSize / 2);
            const int iz = std::min(sz - 1, cj * cellSize + cellSize / 2);
            const int displayH =
                heights[static_cast<size_t>(iz) * static_cast<size_t>(sx) + static_cast<size_t>(ix)];
            const size_t cellIndex = static_cast<size_t>(cj) * static_cast<size_t>(cellW) +
                                     static_cast<size_t>(ci);
            const int probeY = displayH + 1;
            if (probeY > 319 || probeY < -64) continue;

            bool solidAtCut = false;
            if (sliceMode) {
                if (maskReuse) {
                    // displayH == cutY means the cut plane itself is solid.
                    solidAtCut = displayH >= cutY;
                } else {
                    noteMaskProbe();
                    solidAtCut = solid(terrain, wx, cutY, wz);
                }
            }

            if (!maskReuse) {
                // Legacy / stage1: full point-query classification.
                bool isCavity = false;
                if (sliceMode) {
                    isCavity = !solidAtCut && displayH < cutY;
                } else {
                    noteMaskProbe();
                    if (!solid(terrain, wx, probeY, wz) && displayH < 256) {
                        static const int kOrtho[4][2] = {{4, 0}, {-4, 0}, {0, 4}, {0, -4}};
                        for (const auto &d : kOrtho) {
                            noteMaskProbe();
                            const int nh = sliceDisplayHeightFn(terrain, useMapSolid, solid,
                                                                wx + d[0], wz + d[1], sampleY);
                            if (nh >= displayH + 3) {
                                isCavity = true;
                                break;
                            }
                        }
                    }
                }
                if (!isCavity) continue;

                int fluidType = 0;
                int fluidY = kNoFluidY;
                const int yHi = sliceMode ? std::min(cutY, displayH + 16) : displayH + 16;
                for (int y = std::max(displayH + 1, -64); y <= yHi && y <= 319; ++y) {
                    noteMaskProbe();
                    if (solid(terrain, wx, y, wz)) continue;
                    const int ft = fluid(terrain, wx, y, wz);
                    if (ft != 0) {
                        fluidType = ft;
                        fluidY = y;
                        break;
                    }
                }
                if (fluidType == 2) {
                    cave[cellIndex] = 3;
                    floodY[cellIndex] = static_cast<int16_t>(fluidY);
                } else if (fluidType == 1) {
                    cave[cellIndex] = 2;
                    floodY[cellIndex] = static_cast<int16_t>(fluidY);
                } else {
                    cave[cellIndex] = 1;
                }
                continue;
            }

            uint8_t caveOut = 0;
            int16_t floodOut = static_cast<int16_t>(kNoFluidY);
            classifyOpening(terrain, useMapSolid, solid, fluid, wx, wz, displayH, sampleY, sliceMode,
                            solidAtCut, heights, sx, sz, x0, z0, cellSize, caveOut, floodOut);
            cave[cellIndex] = caveOut;
            floodY[cellIndex] = floodOut;
        }
    }
}

} // namespace

int worldSurfaceHeight(int mc, uint64_t seed, int x, int z)
{
    return terrainFor(mc, seed).height_world_surface(x, z);
}

int worldOceanFloorHeight(int mc, uint64_t seed, int x, int z)
{
    auto &terrain = terrainFor(mc, seed);
    for (int y = 63; y >= -64; y--) {
        if (terrain.beard(x, y, z) != 0.0) continue;
        if (terrain.solid(x, y, z)) return y + 1;
    }
    return -64;
}

bool worldSolid(int mc, uint64_t seed, int x, int y, int z)
{
    return terrainFor(mc, seed).solid_map(x, y, z);
}

int worldFluidType(int mc, uint64_t seed, int x, int y, int z)
{
    return terrainFor(mc, seed).fluid_type_map(x, y, z);
}

bool worldMineshaftBlockingBiome(int mc, uint64_t seed, int x, int y, int z)
{
    return loots_biome_is_deep_dark(mc, seed, x, y, z) != 0;
}

bool worldBaseSolid(int mc, uint64_t seed, int x, int y, int z)
{
    return terrainFor(mc, seed).base_solid(x, y, z);
}

double worldBeard(int mc, uint64_t seed, int x, int y, int z)
{
    return terrainFor(mc, seed).beard(x, y, z);
}

int worldColumnTopSolid(int mc, uint64_t seed, int x, int z, int fromY)
{
    // Solid only (not fluid). Blocking would stop on aquifer water and hide
    // flooded caves from callers that treat the result as a solid floor.
    return columnTopBlockingFn(terrainFor(mc, seed), false, solidMap, x, z, fromY);
}

int worldSliceDisplayHeight(int mc, uint64_t seed, int x, int z, int sampleY)
{
    return terrainFor(mc, seed).slice_display_height(x, z, sampleY);
}

void worldSliceDisplayHeights(int mc, uint64_t seed, int x0, int z0, int sx, int sz,
                              int sampleY, int16_t *heights)
{
    if (!heights || sx <= 0 || sz <= 0) return;
    auto &terrain = terrainFor(mc, seed);
    for (int iz = 0; iz < sz; ++iz) {
        const int z = z0 + iz;
        for (int ix = 0; ix < sx; ++ix) {
            const int x = x0 + ix;
            heights[static_cast<size_t>(iz) * static_cast<size_t>(sx) + static_cast<size_t>(ix)] =
                static_cast<int16_t>(terrain.slice_display_height(x, z, sampleY));
        }
    }
}

void worldBuildTerrainCaveTile(int mc, uint64_t seed, int x0, int z0, int sx, int sz,
                               int sampleY, int cellSize, int16_t *heights, uint8_t *lavaSea,
                               uint8_t *cave, int16_t *floodY)
{
    buildCaveTile(4, true, terrainFor(mc, seed), x0, z0, sx, sz, sampleY, cellSize, heights,
                  lavaSea, cave, floodY);
}

void worldgenResetCaveStats()
{
    g_caveStats = {};
}

WorldgenCaveStats worldgenCaveStats()
{
    return g_caveStats;
}

uint64_t worldCarverShapeTests()
{
    return loots_wg::carverShapeTests();
}

void worldCarverResetShapeTests()
{
    loots_wg::carverResetShapeTests();
}

void worldCarverSetYIndexEnabled(bool enabled)
{
    loots_wg::carverSetYIndexEnabled(enabled);
}

void worldBuildTerrainCaveTileStage(int stage, int mc, uint64_t seed, int x0, int z0, int sx,
                                    int sz, int sampleY, int cellSize, int16_t *heights,
                                    uint8_t *lavaSea, uint8_t *cave, int16_t *floodY)
{
    // Fresh Terrain so beard lazy-init / caches do not leak across stages.
    tls_terrain.reset();
    tls_terrainSeed = 0;
    tls_terrainGeneration = -1000;
    tls_terrainMc = -1000;

    g_caveStatsEnabled = true;
    worldgenResetCaveStats();
    loots_wg::carverResetShapeTests();
    const auto t0 = std::chrono::steady_clock::now();
    buildCaveTile(stage, false, terrainFor(mc, seed), x0, z0, sx, sz, sampleY, cellSize, heights,
                  lavaSea, cave, floodY);
    const auto t1 = std::chrono::steady_clock::now();
    g_caveStats.millis =
        std::chrono::duration<double, std::milli>(t1 - t0).count();
    g_caveStats.carvedTests = loots_wg::carverShapeTests();
    g_caveStatsEnabled = false;
}

bool ancientCityLayout(int mc, uint64_t seed, int x, int z,
                       std::vector<AncientCityPiece> &out)
{
    if (mc < 23) return false;

    loots_wg_layout::LayoutEngine engine(6, seed);
    auto chamber = engine.generate(x >> 4, z >> 4);
    if (!chamber.exists) return false;

    static const struct {
        int id;
        const char *name;
    } kPieces[] = {
        {20, "ancient_city/structures/barracks"},
        {21, "ancient_city/structures/chamber_1"},
        {22, "ancient_city/structures/chamber_2"},
        {23, "ancient_city/structures/chamber_3"},
        {24, "ancient_city/structures/sauna_1"},
        {27, "ancient_city/structures/tall_ruin_1"},
        {28, "ancient_city/structures/tall_ruin_2"},
        {29, "ancient_city/structures/tall_ruin_3"},
        {30, "ancient_city/structures/tall_ruin_4"},
        {42, "ancient_city/structures/ice_box_1"},
    };

    out.clear();
    for (const auto &p : chamber.placed) {
        const char *name = nullptr;
        for (const auto &m : kPieces) {
            if (m.id == p.id) {
                name = m.name;
                break;
            }
        }
        if (!name) continue;
        AncientCityPiece piece;
        piece.name = name;
        piece.x = p.pos.x;
        piece.y = p.pos.y;
        piece.z = p.pos.z;
        piece.rotation = p.rotation;
        out.push_back(std::move(piece));
    }
    return !out.empty();
}

} // namespace loots
