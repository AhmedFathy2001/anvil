/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export enum CurveInterpType {
    TYPE_0 = 0,
    TYPE_1 = 1,
    TYPE_2 = 2,
    TYPE_3 = 3,
    TYPE_4 = 4,
}

export function getInterpTypeForId(id: number): CurveInterpType {
    if (id < 0 || id > CurveInterpType.TYPE_4) {
        return CurveInterpType.TYPE_0;
    }
    return id;
}
