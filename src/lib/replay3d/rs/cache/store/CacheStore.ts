/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { ApiReturnType, ApiType } from "../ApiType";

export interface CacheStore<A extends ApiType> {
    read(indexId: number, archiveId: number): ApiReturnType<A, Int8Array>;
}
