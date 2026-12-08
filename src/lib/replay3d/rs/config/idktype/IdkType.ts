/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 */
import { CacheInfo } from "../../cache/CacheInfo";
import { ByteBuffer } from "../../io/ByteBuffer";
import { Type } from "../Type";

// Identity Kit
export class IdkType extends Type {
    bodyPartyId: number;

    modelIds!: number[];

    recolorFrom!: number[];
    recolorTo!: number[];

    retextureFrom!: number[];
    retextureTo!: number[];

    ifModelIds: number[];

    nonSelectable: boolean;

    constructor(id: number, cacheInfo: CacheInfo) {
        super(id, cacheInfo);
        this.bodyPartyId = -1;
        this.ifModelIds = [-1, -1, -1, -1, -1];
        this.nonSelectable = false;
    }

    override decodeOpcode(opcode: number, buffer: ByteBuffer): void {
        if (opcode === 1) {
            this.bodyPartyId = buffer.readUnsignedByte();
        } else if (opcode === 2) {
            const modelCount = buffer.readUnsignedByte();
            this.modelIds = new Array<number>(modelCount);
            for (let i = 0; i < modelCount; i++) {
                this.modelIds[i] = buffer.readUnsignedShort();
            }
        } else if (opcode === 5) {
            // Newer caches (build 243 here): opcode 2 with int model ids.
            const modelCount = buffer.readUnsignedByte();
            this.modelIds = new Array<number>(modelCount);
            for (let i = 0; i < modelCount; i++) {
                this.modelIds[i] = buffer.readInt();
            }
        } else if (opcode === 3) {
            this.nonSelectable = true;
        } else if (opcode === 40) {
            const count = buffer.readUnsignedByte();
            this.recolorFrom = new Array<number>(count);
            this.recolorTo = new Array<number>(count);
            for (let i = 0; i < count; i++) {
                this.recolorFrom[i] = buffer.readUnsignedShort();
                this.recolorTo[i] = buffer.readUnsignedShort();
            }
        } else if (opcode === 41) {
            const count = buffer.readUnsignedByte();
            this.retextureFrom = new Array<number>(count);
            this.retextureTo = new Array<number>(count);
            for (let i = 0; i < count; i++) {
                this.retextureFrom[i] = buffer.readUnsignedShort();
                this.retextureTo[i] = buffer.readUnsignedShort();
            }
        } else if (opcode >= 60 && opcode < 70) {
            this.ifModelIds[opcode - 60] = buffer.readUnsignedShort();
        } else if (opcode >= 70 && opcode < 80) {
            // Newer caches: opcodes 60-69 with int model ids.
            this.ifModelIds[opcode - 70] = buffer.readInt();
        }
    }
}
