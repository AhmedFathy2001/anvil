/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { CacheInfo } from "./CacheInfo";

export type CacheType = "classic" | "legacy" | "dat" | "dat2";

export function detectCacheType(cacheInfo: CacheInfo): CacheType {
    switch (cacheInfo.game) {
        case "classic":
            return "classic";
        case "runescape":
            if (cacheInfo.revision < 234) {
                return "legacy";
            } else if (cacheInfo.revision < 410) {
                return "dat";
            } else {
                return "dat2";
            }
        case "oldschool":
            return "dat2";
        default:
            throw new Error("Unknown game type: " + cacheInfo.game);
    }
}
