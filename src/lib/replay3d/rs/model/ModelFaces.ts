/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * BSD-2-Clause, Copyright (c) 2022-2023, dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 * (getModelFaces / isModelFaceTransparent, from src/mapviewer/webgl/buffer/SceneBuffer.ts)
 */
import { TextureLoader } from "../texture/TextureLoader";
import { Model } from "./Model";

export type ModelFace = {
    index: number;
    alpha: number;
    priority: number;
    textureId: number;
};

export function isModelFaceTransparent(textureLoader: TextureLoader, face: ModelFace): boolean {
    return (
        face.alpha < 0xff || (face.textureId !== -1 && textureLoader.isTransparent(face.textureId))
    );
}

/** The faces of a lit model that are drawn: hidden (-2) and fully transparent faces are left out. */
export function getModelFaces(model: Model): ModelFace[] {
    const faces: ModelFace[] = [];
    const faceTransparencies = model.faceAlphas;
    const priorities = model.faceRenderPriorities;
    for (let index = 0; index < model.faceCount; index++) {
        const hslC = model.faceColors3[index];
        if (hslC === -2) {
            continue;
        }
        let textureId = -1;
        if (model.faceTextures) {
            textureId = model.faceTextures[index];
        }
        let alpha = 0xff;
        if (faceTransparencies && textureId === -1) {
            alpha = 0xff - (faceTransparencies[index] & 0xff);
        }
        if (alpha === 0 || alpha === 0x1) {
            continue;
        }
        let priority = 0;
        if (priorities) {
            priority = priorities[index];
        }
        faces.push({ index, alpha, priority, textureId });
    }
    return faces;
}
