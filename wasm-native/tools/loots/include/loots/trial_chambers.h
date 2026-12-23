// Trial chambers: decorated-pot placement, cage positions, and map overlay
// frames from the 1.21+ jigsaw layout.
//
// Only the four decorated pots that carry `pots/trial_chambers/corridor` are
// exposed (flow / guster / scrape / undecorated). `decor/empty_pot` (a flower
// pot) and `decor/dead_bush_pot` (a potted plant) never contain loot and are
// deliberately ignored.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "loots/loots.h"

namespace loots {

/** One decorated pot discovered in a trial chamber. */
struct TrialPot {
    int x = 0;
    int y = 0;
    int z = 0;
    std::string templateName; // e.g. "trial_chambers/decor/flow_pot"
    std::string lootTable;    // always "pots/trial_chambers/corridor"
    /** Post-process loot seed, 0 when it could not be derived. */
    uint64_t lootSeed = 0;
};

/** One trial spawner cage; `slow` marks spawners from the slow-spawner pool. */
struct TrialSpawner {
    int x = 0;
    int y = 0;
    int z = 0;
    bool slow = false;
};

/** Host room that contains at least one trial cage; already padded by one block. */
struct TrialHostRoom {
    Box3i box;
    int spawners = 0;
    int slowSpawners = 0;
};

/**
 * Map overlay for one trial chamber. `bounds` is the union of every generated
 * piece, horizontally padded by one block. `frames` keeps only host rooms that
 * actually contain cages, also padded by one block.
 */
struct TrialChamberOverlay {
    int chunkX = 0;
    int chunkZ = 0;
    bool exists = false;
    int pieces = 0;
    Box3i bounds;
    std::vector<TrialHostRoom> frames;
    std::vector<TrialSpawner> spawners;
    std::vector<TrialPot> pots;
};

/**
 * cubiomes MC version id → loots layout generation (1/2/5), or 0 when trial
 * chambers do not exist. 26.3+ uses generation 5 so ClimateModern is applied.
 */
int trialChamberGeneration(int mc);

/**
 * Enumerate the decorated pots of the trial chamber starting at chunk
 * (`chunkX`, `chunkZ`). Returns false when the structure/layout is not
 * available for `mc` (trial chambers need 1.21+). The pot loot-table seed is
 * filled from the post-process stream when known; otherwise `lootSeed` is 0
 * and callers must not present a guaranteed drop.
 */
bool trialChamberPots(int mc, uint64_t seed, int chunkX, int chunkZ,
                      std::vector<TrialPot> &out);

/**
 * Layout one trial chamber and fill map-overlay data (outer bounds, host-room
 * frames, cage positions, decorated pots). Returns false when `mc` is older
 * than 1.21. A supported version with no generated chamber still returns true
 * and sets `exists = false`.
 */
bool trialChamberOverlay(int mc, uint64_t seed, int chunkX, int chunkZ,
                         TrialChamberOverlay &out);

} // namespace loots
