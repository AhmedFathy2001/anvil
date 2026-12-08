/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export enum EntityType {
    PLAYER = 0,
    NPC = 1,
    LOC = 2,
    OBJ = 3,
}

export type EntityTag = bigint;

export function calculateEntityTag(
    tileX: number,
    tileY: number,
    entityType: EntityType,
    notInteractive: boolean,
    id: number,
): EntityTag {
    let tag =
        BigInt(tileX & 0x7f) |
        (BigInt(tileY & 0x7f) << BigInt(7)) |
        (BigInt(entityType & 0x3) << BigInt(14)) |
        (BigInt(id) << BigInt(17));
    if (notInteractive) {
        tag |= BigInt(0x10000);
    }
    return tag;
}

export function isEntityInteractive(tag: EntityTag): boolean {
    let interactive = tag !== BigInt(0);
    if (interactive) {
        interactive = (Number(tag >> BigInt(16)) & 0x1) === 0;
    }
    return interactive;
}

export function getIdFromTag(tag: EntityTag): number {
    return Number(tag >> BigInt(17));
}

export function getEntityTypeFromTag(tag: EntityTag): EntityType {
    return Number(tag >> BigInt(14)) & 0x3;
}
