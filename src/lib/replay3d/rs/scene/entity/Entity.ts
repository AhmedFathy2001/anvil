/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export abstract class Entity {
    height: number = 1000;

    canMergeNormals(): boolean {
        return false;
    }

    mergeNormals(
        entity: Entity,
        offsetX: number,
        offsetY: number,
        offsetZ: number,
        hideOccluded: boolean,
    ): void {}

    // light(textureLoader: TextureLoader, lightX: number, lightY: number, lightZ: number): Entity {
    //     return this;
    // }
}
