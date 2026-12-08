/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { SeqFrame } from "./SeqFrame";

export class SeqFrameMap {
    constructor(readonly frames: SeqFrame[]) {}

    hasAlphaTransform(frame: number) {
        return this.frames[frame].hasAlphaTransform;
    }
}
