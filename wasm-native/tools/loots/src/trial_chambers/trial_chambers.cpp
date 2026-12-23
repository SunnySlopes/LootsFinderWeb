#include "loots/trial_chambers.h"

#include <algorithm>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <utility>
#include <vector>

#include "layout.hpp"
#include "loots/rng.h"
#include "loots/transform.h"
#include "pieces_c.h"
#include "trial_pots.hpp"

namespace loots {
namespace {

constexpr const char *kPotTable = "pots/trial_chambers/corridor";
/* 1.21+ trial chambers are decorated in generation step 3 with index 4. This
 * was verified against the 26.3 server for seed 0, chunk (-50,-63): all 17
 * pot seeds appear in the stream and match the in-game block entities. */
constexpr int kLootStep = 3;
constexpr int kLootIndex = 4;
/** Horizontal pad so wall-mounted cages stay inside the highlighted box. */
constexpr int kFramePad = 1;

std::mutex gEngineMu;
std::unique_ptr<geode_layout::LayoutEngine> gEngine;
int gEngineGeneration = -1;
uint64_t gEngineSeed = 0;

const data::TrialTemplateContainers *containerTable(int mc, int &count)
{
    if (mc >= 27) {
        count = static_cast<int>(sizeof(data::kTrialModernContainers) /
                                 sizeof(data::kTrialModernContainers[0]));
        return data::kTrialModernContainers;
    }
    count = static_cast<int>(sizeof(data::kTrialLegacyContainers) /
                             sizeof(data::kTrialLegacyContainers[0]));
    return data::kTrialLegacyContainers;
}

const data::TrialContainerOffset *containerOffsets(int mc, int &count)
{
    if (mc >= 27) {
        count = static_cast<int>(sizeof(data::kTrialModernContainerOffsets) /
                                 sizeof(data::kTrialModernContainerOffsets[0]));
        return data::kTrialModernContainerOffsets;
    }
    count = static_cast<int>(sizeof(data::kTrialLegacyContainerOffsets) /
                             sizeof(data::kTrialLegacyContainerOffsets[0]));
    return data::kTrialLegacyContainerOffsets;
}

Box3i toBox3i(const geode_layout::Box &box)
{
    return {box.lo.x, box.lo.y, box.lo.z, box.hi.x, box.hi.y, box.hi.z};
}

void collectPots(int mc, uint64_t seed, const geode_layout::Chamber &chamber,
                 std::vector<TrialPot> &out)
{
    out.clear();
    int containerTemplateCount = 0;
    const data::TrialTemplateContainers *containers =
        containerTable(mc, containerTemplateCount);
    int containerOffsetCount = 0;
    const data::TrialContainerOffset *containerList =
        containerOffsets(mc, containerOffsetCount);
    if (!containers || !containerList) return;

    // The per-chunk post-process RNG assigns one nextLong() to every loot
    // container in the chunk, in piece order and then in template block order.
    // Replaying it gives the exact LootTableSeed of every decorated pot.
    std::map<std::pair<int, int>, PostProcessRandom> rngs;
    auto rngFor = [&](int wx, int wz) -> PostProcessRandom & {
        const auto key = std::make_pair(wx >> 4, wz >> 4);
        auto it = rngs.find(key);
        if (it == rngs.end()) {
            it = rngs
                     .emplace(key, PostProcessRandom(
                                       mc, loots_structure_loot_seed_index(
                                               mc, seed, key.first * 16, key.second * 16,
                                               kLootStep, kLootIndex)))
                     .first;
        }
        return it->second;
    };

    for (const geode_layout::Placed &piece : chamber.placed) {
        if (piece.id < 0 || piece.id >= containerTemplateCount) continue;
        const data::TrialTemplateContainers &tmpl = containers[piece.id];
        for (int i = 0; i < tmpl.count; i++) {
            const int index = tmpl.first + i;
            if (index < 0 || index >= containerOffsetCount) continue;
            const data::TrialContainerOffset &local = containerList[index];

            int dx = 0;
            int dz = 0;
            templateTransform(local.x, local.z, Mirror::none, rotationByIndex(piece.rotation),
                              0, 0, dx, dz);
            const int wx = piece.pos.x + dx;
            const int wy = piece.pos.y + local.y;
            const int wz = piece.pos.z + dz;
            const uint64_t lootSeed = static_cast<uint64_t>(rngFor(wx, wz).nextLong());
            // NBT stores the namespaced id; the public table name is the path.
            if (!std::strstr(local.table, kPotTable)) continue;

            TrialPot pot;
            pot.x = wx;
            pot.y = wy;
            pot.z = wz;
            pot.templateName = tmpl.name;
            pot.lootTable = kPotTable;
            pot.lootSeed = lootSeed;
            out.push_back(std::move(pot));
        }
    }

    // Stable presentation order: by Y, then X, then Z. The RNG assignment above
    // already happened in vanilla order.
    std::sort(out.begin(), out.end(), [](const TrialPot &a, const TrialPot &b) {
        if (a.y != b.y) return a.y < b.y;
        if (a.x != b.x) return a.x < b.x;
        return a.z < b.z;
    });
}

geode_layout::Chamber generateChamber(int generation, uint64_t seed, int chunkX, int chunkZ,
                                      std::vector<geode_layout::PieceBox> *boxes)
{
    std::lock_guard<std::mutex> lock(gEngineMu);
    if (!gEngine || gEngineGeneration != generation || gEngineSeed != seed) {
        gEngine = std::make_unique<geode_layout::LayoutEngine>(generation, seed);
        gEngineGeneration = generation;
        gEngineSeed = seed;
    }
    return gEngine->generate(chunkX, chunkZ, boxes);
}

} // namespace

int trialChamberGeneration(int mc)
{
    // 1.21/1.21.1 share the legacy layout table; 1.21.2+ share the modern table;
    // 26.3+ uses ClimateModern (layout generation 5). Older versions have no
    // trial chambers.
    if (mc < 26) return 0;
    if (mc == 26) return 1;
    if (mc >= 35) return 5;
    return 2;
}

bool trialChamberPots(int mc, uint64_t seed, int chunkX, int chunkZ,
                      std::vector<TrialPot> &out)
{
    out.clear();
    const int generation = trialChamberGeneration(mc);
    if (generation == 0) return false;

    const geode_layout::Chamber chamber = generateChamber(generation, seed, chunkX, chunkZ, nullptr);
    if (!chamber.exists) return false;
    collectPots(mc, seed, chamber, out);
    return !out.empty();
}

bool trialChamberOverlay(int mc, uint64_t seed, int chunkX, int chunkZ,
                         TrialChamberOverlay &out)
{
    out = {};
    out.chunkX = chunkX;
    out.chunkZ = chunkZ;
    const int generation = trialChamberGeneration(mc);
    if (generation == 0) return false;

    std::vector<geode_layout::PieceBox> boxes;
    const geode_layout::Chamber chamber =
        generateChamber(generation, seed, chunkX, chunkZ, &boxes);
    out.exists = chamber.exists;
    out.pieces = chamber.pieces;
    if (!chamber.exists) return true;

    if (!boxes.empty()) {
        Box3i bounds = toBox3i(boxes[0].box);
        for (const geode_layout::PieceBox &piece : boxes) {
            bounds.minX = std::min(bounds.minX, piece.box.lo.x);
            bounds.minY = std::min(bounds.minY, piece.box.lo.y);
            bounds.minZ = std::min(bounds.minZ, piece.box.lo.z);
            bounds.maxX = std::max(bounds.maxX, piece.box.hi.x);
            bounds.maxY = std::max(bounds.maxY, piece.box.hi.y);
            bounds.maxZ = std::max(bounds.maxZ, piece.box.hi.z);
        }
        bounds.minX -= kFramePad;
        bounds.minZ -= kFramePad;
        bounds.maxX += kFramePad;
        bounds.maxZ += kFramePad;
        out.bounds = bounds;
    }

    out.frames.reserve(boxes.size());
    for (const geode_layout::PieceBox &piece : boxes) {
        if (piece.spawners <= 0) continue;
        TrialHostRoom frame;
        frame.box = {piece.box.lo.x - kFramePad, piece.box.lo.y, piece.box.lo.z - kFramePad,
                     piece.box.hi.x + kFramePad, piece.box.hi.y, piece.box.hi.z + kFramePad};
        frame.spawners = piece.spawners;
        frame.slowSpawners = piece.slow_spawners;
        out.frames.push_back(frame);
    }

    out.spawners.reserve(chamber.spawners.size());
    for (const geode_layout::Vec3 &p : chamber.spawners) {
        const bool slow = std::binary_search(chamber.slow_spawners.begin(),
                                             chamber.slow_spawners.end(), p);
        out.spawners.push_back({p.x, p.y, p.z, slow});
    }

    collectPots(mc, seed, chamber, out.pots);
    return true;
}

} // namespace loots
