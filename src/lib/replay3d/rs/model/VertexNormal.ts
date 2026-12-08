/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export class VertexNormal {
    x: number = 0;
    y: number = 0;
    z: number = 0;

    magnitude: number = 0;

    static copy(other: VertexNormal): VertexNormal {
        const normal = new VertexNormal();
        normal.x = other.x;
        normal.y = other.y;
        normal.z = other.z;
        normal.magnitude = other.magnitude;
        return normal;
    }
}
