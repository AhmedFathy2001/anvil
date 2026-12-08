/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { ByteBuffer } from "../io/ByteBuffer";

export class ArchiveFile {
    constructor(
        readonly id: number,
        readonly archiveId: number,
        readonly data: Int8Array,
    ) {}

    getDataAsBuffer(): ByteBuffer {
        return new ByteBuffer(this.data);
    }
}
