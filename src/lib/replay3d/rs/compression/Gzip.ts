/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 * Changed: fflate's synchronous gunzip in place of pako.
 */
import { gunzipSync } from "fflate";

export class Gzip {
    static decompress(compressed: Uint8Array): Int8Array {
        const out = gunzipSync(compressed);
        return new Int8Array(out.buffer, out.byteOffset, out.byteLength);
    }
}
