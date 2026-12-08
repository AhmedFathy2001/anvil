/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { SceneLoc } from "./SceneLoc";
import { Entity } from "./entity/Entity";
import { EntityTag } from "./entity/EntityTag";

export class Loc implements SceneLoc {
    constructor(
        readonly tag: EntityTag,
        readonly flags: number,
        public level: number,
        readonly x: number,
        readonly y: number,
        readonly height: number,
        public entity: Entity,
        readonly rotation: number,
        readonly startX: number,
        readonly startY: number,
        readonly endX: number,
        readonly endY: number,
    ) {}
}
