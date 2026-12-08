/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export class StringUtil {
    // An implementation of Dan Bernstein's {@code djb2} hash function which is
    // slightly modified. Instead of the initial hash being 5381, it is zero.
    static hashDjb2(str: string) {
        let hash = 0;
        if (str.length === 0) {
            return hash;
        }
        let char: number;
        for (let i = 0; i < str.length; i++) {
            char = str.charCodeAt(i);
            hash = (hash << 5) - hash + char;
            hash = hash & hash; // Convert to 32bit integer
        }
        return hash;
    }

    static hashOld(name: string) {
        name = name.toUpperCase();
        let hash = 0;
        for (let i = 0; i < name.length; i++) {
            hash = (hash * 61 + name.charCodeAt(i) - 32) | 0;
        }
        return hash;
    }
}
