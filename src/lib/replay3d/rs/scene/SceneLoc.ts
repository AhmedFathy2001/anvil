/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { EntityTag } from "./entity/EntityTag";

export interface SceneLoc {
    tag: EntityTag;
    flags: number;
    x: number;
    y: number;
    height: number;
}
