/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
export class FloatUtil {
    static MAX_VALUE = 3.4028234663852886e38;

    static float: Float32Array = new Float32Array(1);
    static integer: Int32Array = new Int32Array(FloatUtil.float.buffer);

    static floatBitsToInt(n: number): number {
        FloatUtil.float[0] = n;
        return FloatUtil.integer[0];
    }

    static intBitsToFloat(n: number): number {
        FloatUtil.integer[0] = n;
        return FloatUtil.float[0];
    }

    static packFloat11(v: number): number {
        return 1024 - Math.round(v / (1 / 64));
    }

    static unpackFloat11(v: number): number {
        return 16 - v / 64;
    }

    // 0-1, 1/63 decimal precision
    static packFloat6(v: number): number {
        return Math.round(v / (1 / 63));
    }

    static unpackFloat6(v: number): number {
        return v / 63;
    }
}
