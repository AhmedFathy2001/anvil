/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { SceneLoc } from "./SceneLoc";
import { Entity } from "./entity/Entity";
import { EntityTag } from "./entity/EntityTag";

export class FloorDecoration implements SceneLoc {
    constructor(
        public entity: Entity,
        readonly x: number,
        readonly y: number,
        readonly height: number,
        readonly tag: EntityTag,
        readonly flags: number,
    ) {}
}
