/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { FloorDecoration } from "./FloorDecoration";
import { Loc } from "./Loc";
import { SceneTileModel } from "./SceneTileModel";
import { Wall } from "./Wall";
import { WallDecoration } from "./WallDecoration";

export class SceneTile {
    initLevel: number;
    level: number;
    x: number;
    y: number;
    minLevel: number;

    tileModel?: SceneTileModel;
    floorDecoration?: FloorDecoration;
    wall?: Wall;
    wallDecoration?: WallDecoration;
    locs: Loc[];

    linkedBelowTile?: SceneTile;

    constructor(level: number, x: number, y: number) {
        this.level = this.initLevel = level;
        this.x = x;
        this.y = y;
        this.minLevel = 0;
        this.locs = [];
    }
}
