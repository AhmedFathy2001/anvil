/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { ByteBuffer } from "../../../io/ByteBuffer";
import { Type } from "../../Type";

export class VarBitType extends Type {
    baseVar!: number;

    startBit!: number;
    endBit!: number;

    override decodeOpcode(opcode: number, buffer: ByteBuffer): void {
        if (opcode === 1) {
            this.baseVar = buffer.readUnsignedShort();
            this.startBit = buffer.readUnsignedByte();
            this.endBit = buffer.readUnsignedByte();
        } else {
            throw new Error("VarBitType: Opcode " + opcode + " not implemented. id: " + this.id);
        }
    }
}
