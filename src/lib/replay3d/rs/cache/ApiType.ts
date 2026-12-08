/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export enum ApiType {
    SYNC,
    ASYNC,
}

export type ApiReturnType<A extends ApiType, T> = A extends ApiType.SYNC ? T : Promise<T>;
