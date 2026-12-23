/* Generated from 26.3 end_city templates. */
#ifndef LOOTS_END_CITY_LAYOUTS_H
#define LOOTS_END_CITY_LAYOUTS_H

typedef struct loots_end_city_marker { short x, y, z; } loots_end_city_marker;
typedef struct loots_end_city_template { const char *name; short sx, sy, sz; unsigned short first; unsigned char count; } loots_end_city_template;

static const loots_end_city_marker loots_end_city_markers[] = {
    {3, 2, 11},
    {5, 2, 13},
    {5, 5, 7},
    {7, 5, 7},
    {6, 6, 2},
};

static const loots_end_city_template loots_end_city_templates[] = {
    {"base_floor", 10, 4, 10, 0, 0},
    {"base_roof", 12, 2, 12, 0, 0},
    {"bridge_end", 5, 6, 2, 0, 0},
    {"bridge_gentle_stairs", 5, 7, 8, 0, 0},
    {"bridge_piece", 5, 6, 4, 0, 0},
    {"bridge_steep_stairs", 5, 7, 4, 0, 0},
    {"fat_tower_base", 13, 4, 13, 0, 0},
    {"fat_tower_middle", 13, 8, 13, 0, 0},
    {"fat_tower_top", 17, 6, 17, 0, 2},
    {"second_floor_1", 12, 8, 12, 2, 0},
    {"second_floor_2", 12, 8, 12, 2, 0},
    {"second_roof", 14, 2, 14, 2, 0},
    {"ship", 13, 24, 29, 2, 2},
    {"third_floor_1", 14, 8, 14, 4, 0},
    {"third_floor_2", 14, 8, 14, 4, 1},
    {"third_roof", 16, 2, 16, 5, 0},
    {"tower_base", 7, 7, 7, 5, 0},
    {"tower_floor", 7, 4, 7, 5, 0},
    {"tower_piece", 7, 4, 7, 5, 0},
    {"tower_top", 9, 5, 9, 5, 0},
};

#endif
