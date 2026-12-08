/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * src/rs/map/MapImageRenderer.ts (renderMinimap, drawTile, drawLoc), BSD-2-Clause,
 * Copyright (c) 2023, dennisdev; Copyright (c) 2022, Abex; Copyright (c) 2022, Mark.
 * Licence text in THIRD_PARTY_NOTICES.md. Changed: draws into a plain pixel array.
 */
import { LocModelType } from "../config/loctype/LocModelType";
import type { LocTypeLoader } from "../config/loctype/LocTypeLoader";
import { Rasterizer2D } from "../graphics/Rasterizer2D";
import type { Scene } from "../scene/Scene";
import { getIdFromTag, isEntityInteractive } from "../scene/entity/EntityTag";
import type { IndexedSprite } from "../sprite/IndexedSprite";

const tileShape2D = [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1, 1],
    [1, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1],
    [1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0],
    [1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0, 0, 1, 1],
    [1, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1],
];

const tileRotation2D = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [12, 8, 4, 0, 13, 9, 5, 1, 14, 10, 6, 2, 15, 11, 7, 3],
    [15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
    [3, 7, 11, 15, 2, 6, 10, 14, 1, 5, 9, 13, 0, 4, 8, 12],
];

/** The client's minimap image of a scene: 4 pixels a tile, north up, row 0 at the north edge. */
export class MinimapRenderer {
    constructor(
        readonly locTypeLoader: LocTypeLoader,
        readonly mapScenes: IndexedSprite[],
    ) {}

    renderMinimap(scene: Scene, level: number): Int32Array {
        const width = scene.sizeX * 4;
        const height = scene.sizeY * 4;
        const pixels = new Int32Array(width * height);

        for (let tileY = 0; tileY < scene.sizeY; tileY++) {
            let offset = (scene.sizeY - 1 - tileY) * width * 4;

            for (let tileX = 0; tileX < scene.sizeX; tileX++) {
                let realLevel = level;
                if ((scene.tileRenderFlags[1][tileX][tileY] & 0x2) === 2) {
                    realLevel++;
                }
                if ((scene.tileRenderFlags[level][tileX][tileY] & 0x18) === 0) {
                    this.drawTile(scene, pixels, offset, width, realLevel, tileX, tileY);
                }

                if (
                    level < 3 &&
                    realLevel < 3 &&
                    (scene.tileRenderFlags[level + 1][tileX][tileY] & 0x8) !== 0
                ) {
                    this.drawTile(scene, pixels, offset, width, realLevel + 1, tileX, tileY);
                }

                offset += 4;
            }
        }

        const wallRgb = 0xeeeeee;
        const wallInteractiveRgb = 0xee0000;

        Rasterizer2D.setRaster(pixels, width, height);

        for (let tileX = 0; tileX < scene.sizeX; tileX++) {
            for (let tileY = 0; tileY < scene.sizeY; tileY++) {
                let realLevel = level;
                if ((scene.tileRenderFlags[1][tileX][tileY] & 0x2) === 2) {
                    realLevel++;
                }
                if ((scene.tileRenderFlags[level][tileX][tileY] & 0x18) === 0) {
                    this.drawLoc(
                        scene,
                        pixels,
                        width,
                        realLevel,
                        tileX,
                        tileY,
                        wallRgb,
                        wallInteractiveRgb,
                    );
                }

                if (
                    level < 3 &&
                    realLevel < 3 &&
                    (scene.tileRenderFlags[level + 1][tileX][tileY] & 0x8) !== 0
                ) {
                    this.drawLoc(
                        scene,
                        pixels,
                        width,
                        realLevel + 1,
                        tileX,
                        tileY,
                        wallRgb,
                        wallInteractiveRgb,
                    );
                }
            }
        }

        return pixels;
    }

    drawTile(
        scene: Scene,
        pixels: Int32Array,
        offset: number,
        width: number,
        level: number,
        tileX: number,
        tileY: number,
    ): void {
        const tile = scene.tiles[level][tileX][tileY];
        if (!tile || !tile.tileModel) {
            return;
        }

        const model = tile.tileModel;
        const underlayRgb = model.underlayRgb;
        const overlayRgb = model.overlayRgb;
        // const overlayRgb = 0;
        const shape2d = tileShape2D[model.shape];
        const rot2d = tileRotation2D[model.rotation];

        let index = 0;
        if (underlayRgb !== 0) {
            for (let i = 0; i < 4; i++) {
                const rgb0 = shape2d[rot2d[index++]] === 0 ? underlayRgb : overlayRgb;
                const rgb1 = shape2d[rot2d[index++]] === 0 ? underlayRgb : overlayRgb;
                const rgb2 = shape2d[rot2d[index++]] === 0 ? underlayRgb : overlayRgb;
                const rgb3 = shape2d[rot2d[index++]] === 0 ? underlayRgb : overlayRgb;
                pixels[offset] = rgb0;
                pixels[offset + 1] = rgb1;
                pixels[offset + 2] = rgb2;
                pixels[offset + 3] = rgb3;
                offset += width;
            }
        } else {
            for (let i = 0; i < 4; i++) {
                if (shape2d[rot2d[index++]] !== 0) {
                    pixels[offset] = overlayRgb;
                }

                if (shape2d[rot2d[index++]] !== 0) {
                    pixels[offset + 1] = overlayRgb;
                }

                if (shape2d[rot2d[index++]] !== 0) {
                    pixels[offset + 2] = overlayRgb;
                }

                if (shape2d[rot2d[index++]] !== 0) {
                    pixels[offset + 3] = overlayRgb;
                }

                offset += width;
            }
        }
    }

    drawLoc(
        scene: Scene,
        pixels: Int32Array,
        width: number,
        level: number,
        tileX: number,
        tileY: number,
        wallRgb: number,
        wallInteractiveRgb: number,
    ): void {
        const wallTag = scene.getWallTag(level, tileX, tileY);
        if (wallTag !== BigInt(0)) {
            const locFlags = scene.getLocFlags(level, tileX, tileY, wallTag);
            const rotation = (locFlags >> 6) & 0x3;
            const type = locFlags & 0x1f;

            const locId = getIdFromTag(wallTag);
            const locType = this.locTypeLoader.load(locId);

            if (locType.mapSceneId !== -1) {
                const mapScene = this.mapScenes[locType.mapSceneId];
                if (mapScene) {
                    const x = ((locType.sizeX * 4 - mapScene.subWidth) / 2) | 0;
                    const y = ((locType.sizeY * 4 - mapScene.subHeight) / 2) | 0;
                    mapScene.drawAt(tileX * 4 + x, y + (scene.sizeY - tileY - locType.sizeY) * 4);
                }
            } else {
                let rgb = wallRgb;
                if (isEntityInteractive(wallTag)) {
                    rgb = wallInteractiveRgb;
                }

                const offset = tileX * 4 + (scene.sizeY - 1 - tileY) * width * 4;
                if (type === LocModelType.WALL || type === LocModelType.WALL_CORNER) {
                    if (rotation === 0) {
                        pixels[offset] = rgb;
                        pixels[offset + width] = rgb;
                        pixels[offset + width * 2] = rgb;
                        pixels[offset + width * 3] = rgb;
                    } else if (rotation === 1) {
                        pixels[offset] = rgb;
                        pixels[offset + 1] = rgb;
                        pixels[offset + 2] = rgb;
                        pixels[offset + 3] = rgb;
                    } else if (rotation === 2) {
                        pixels[offset + 3] = rgb;
                        pixels[offset + width + 3] = rgb;
                        pixels[offset + width * 2 + 3] = rgb;
                        pixels[offset + width * 3 + 3] = rgb;
                    } else if (rotation === 3) {
                        pixels[offset + width * 3] = rgb;
                        pixels[offset + width * 3 + 1] = rgb;
                        pixels[offset + width * 3 + 2] = rgb;
                        pixels[offset + width * 3 + 3] = rgb;
                    }
                }

                if (type === LocModelType.WALL_RECT_CORNER) {
                    if (rotation === 0) {
                        pixels[offset] = rgb;
                    } else if (rotation === 1) {
                        pixels[offset + 3] = rgb;
                    } else if (rotation === 2) {
                        pixels[offset + width * 3 + 3] = rgb;
                    } else if (rotation === 3) {
                        pixels[offset + width * 3] = rgb;
                    }
                }

                if (type === LocModelType.WALL_CORNER) {
                    if (rotation === 3) {
                        pixels[offset] = rgb;
                        pixels[offset + width] = rgb;
                        pixels[offset + width * 2] = rgb;
                        pixels[offset + width * 3] = rgb;
                    } else if (rotation === 0) {
                        pixels[offset] = rgb;
                        pixels[offset + 1] = rgb;
                        pixels[offset + 2] = rgb;
                        pixels[offset + 3] = rgb;
                    } else if (rotation === 1) {
                        pixels[offset + 3] = rgb;
                        pixels[offset + width + 3] = rgb;
                        pixels[offset + width * 2 + 3] = rgb;
                        pixels[offset + width * 3 + 3] = rgb;
                    } else if (rotation === 2) {
                        pixels[offset + width * 3] = rgb;
                        pixels[offset + width * 3 + 1] = rgb;
                        pixels[offset + width * 3 + 2] = rgb;
                        pixels[offset + width * 3 + 3] = rgb;
                    }
                }
            }
        }

        const locTag = scene.getLocTag(level, tileX, tileY);
        if (locTag !== BigInt(0)) {
            const locFlags = scene.getLocFlags(level, tileX, tileY, locTag);
            const rotation = (locFlags >> 6) & 0x3;
            const type = locFlags & 0x1f;

            const locId = getIdFromTag(locTag);
            const locType = this.locTypeLoader.load(locId);

            if (locType.mapSceneId !== -1) {
                const mapScene = this.mapScenes[locType.mapSceneId];
                if (mapScene) {
                    const x = ((locType.sizeX * 4 - mapScene.subWidth) / 2) | 0;
                    const y = ((locType.sizeY * 4 - mapScene.subHeight) / 2) | 0;
                    mapScene.drawAt(tileX * 4 + x, (scene.sizeY - tileY - locType.sizeY) * 4 + y);
                }
            } else if (type === LocModelType.WALL_DIAGONAL) {
                let rgb = wallRgb;
                if (isEntityInteractive(locTag)) {
                    rgb = wallInteractiveRgb;
                }

                const offset = tileX * 4 + (scene.sizeY - 1 - tileY) * width * 4;
                if (rotation !== 0 && rotation !== 2) {
                    pixels[offset] = rgb;
                    pixels[offset + width + 1] = rgb;
                    pixels[offset + width * 2 + 2] = rgb;
                    pixels[offset + width * 3 + 3] = rgb;
                } else {
                    pixels[offset + width * 3] = rgb;
                    pixels[offset + width * 2 + 1] = rgb;
                    pixels[offset + width + 2] = rgb;
                    pixels[offset + 3] = rgb;
                }
            }
        }

        const floorDecorationTag = scene.getFloorDecorationTag(level, tileX, tileY);
        if (floorDecorationTag !== BigInt(0)) {
            const locId = getIdFromTag(floorDecorationTag);
            const locType = this.locTypeLoader.load(locId);

            if (locType.mapSceneId !== -1) {
                const mapScene = this.mapScenes[locType.mapSceneId];
                if (mapScene) {
                    const x = ((locType.sizeX * 4 - mapScene.subWidth) / 2) | 0;
                    const y = ((locType.sizeY * 4 - mapScene.subHeight) / 2) | 0;
                    mapScene.drawAt(tileX * 4 + x, y + (scene.sizeY - tileY - locType.sizeY) * 4);
                }
            }
        }
    }
}
