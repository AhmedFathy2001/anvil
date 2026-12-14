/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * src/rs/map/MapImageRenderer.ts (renderMinimap, drawTile, drawLoc), BSD-2-Clause,
 * Copyright (c) 2023, dennisdev; Copyright (c) 2022, Abex; Copyright (c) 2022, Mark.
 * Licence text in THIRD_PARTY_NOTICES.md. Changed: draws into a plain pixel array, visits the locs
 * row by row as the client does, and keeps the wall and door marks apart as well (`lines`) so a
 * zoomed-out minimap can still show them (hud/modern.ts), and takes the locs a recording says came or went
 * after the map loaded (`changes`) in place of the map's own, as the client's scene holds them.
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
/**
 * A loc that came after the map loaded or a map loc that went since, in the scene's tiles: its origin
 * (south-west) tile, level, shape and quarter turns.
 */
export interface SceneLocChange {
    id: number;
    tileX: number;
    tileY: number;
    level: number;
    type: number;
    rotation: number;
}

/** What changed in the scene since it loaded: locs that came (`added`) and map locs that went (`removed`). */
export interface MinimapLocChanges {
    added: readonly SceneLocChange[];
    removed: readonly SceneLocChange[];
}

/** The scene layer a shape is held in: 0 wall, 1 wall decoration, 2 scenery (diagonal walls too), 3 floor decoration. */
export function locLayer(type: number): number {
    return type <= 3 ? 0 : type <= 8 ? 1 : type <= 21 ? 2 : 3;
}

/** The loc a slot holds as drawn: the map's own, or what a recorded change put there. */
interface SlotLoc {
    id: number;
    type: number;
    rotation: number;
    interactive: boolean;
}

export class MinimapRenderer {
    /**
     * After renderMinimap: the wall and door marks of the image alone (their colour where one shows
     * in the image, else 0), the 1-pixel lines a zoomed-out minimap must not lose between samples.
     */
    lines: Int32Array = new Int32Array(0);

    constructor(
        readonly locTypeLoader: LocTypeLoader,
        readonly mapScenes: IndexedSprite[],
    ) {}

    /** Per slot (level, tile, layer): the loc a recorded change put there, or null where a map loc went. */
    private changed = new Map<string, { loc: SlotLoc | null; gone: number }>();

    renderMinimap(scene: Scene, level: number, changes?: MinimapLocChanges): Int32Array {
        this.changed = new Map();
        if (changes) {
            // A loc that came takes its slot whatever the map had there; a map loc that went leaves it empty.
            for (const r of changes.removed) {
                this.changed.set(`${r.level},${r.tileX},${r.tileY},${locLayer(r.type)}`, { loc: null, gone: r.id });
            }
            for (const a of changes.added) {
                const layer = locLayer(a.type);
                if (layer === 1) continue;
                let interactive = false;
                try {
                    interactive = this.locTypeLoader.load(a.id).isInteractive !== 0;
                } catch {
                    continue;
                }
                this.changed.set(`${a.level},${a.tileX},${a.tileY},${layer}`, {
                    loc: { id: a.id, type: a.type, rotation: a.rotation, interactive },
                    gone: -1,
                });
            }
        }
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
                // On the top plane under a bridge the shifted level is past the last one: nothing
                // is there (the client's bridge-shifted scene has no tile), so nothing is drawn.
                if (realLevel < scene.tiles.length && (scene.tileRenderFlags[level][tileX][tileY] & 0x18) === 0) {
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

        const lines = new Int32Array(width * height);
        this.lines = lines;
        // Row by row, south to north and west to east within a row, as the client draws its locs (a
        // map scene icon spilling onto the next tile covers what that tile drew before it).
        for (let tileY = 0; tileY < scene.sizeY; tileY++) {
            for (let tileX = 0; tileX < scene.sizeX; tileX++) {
                let realLevel = level;
                if ((scene.tileRenderFlags[1][tileX][tileY] & 0x2) === 2) {
                    realLevel++;
                }
                if (realLevel < scene.tiles.length && (scene.tileRenderFlags[level][tileX][tileY] & 0x18) === 0) {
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

        // A mark another loc's map scene icon drew over afterwards is not a mark any more.
        for (let i = 0; i < lines.length; i++) {
            if (lines[i] !== 0 && pixels[i] !== lines[i]) {
                lines[i] = 0;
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
        const lines = this.lines;
        let rgb = wallRgb;
        const mark = (i: number) => {
            pixels[i] = rgb;
            if (lines.length === pixels.length) {
                lines[i] = rgb;
            }
        };
        const wall = this.slot(scene, level, tileX, tileY, 0);
        if (wall) {
            const { rotation, type } = wall;
            const locType = this.locTypeLoader.load(wall.id);

            if (locType.mapSceneId !== -1) {
                const mapScene = this.mapScenes[locType.mapSceneId];
                if (mapScene) {
                    const x = ((locType.sizeX * 4 - mapScene.subWidth) / 2) | 0;
                    const y = ((locType.sizeY * 4 - mapScene.subHeight) / 2) | 0;
                    mapScene.drawAt(tileX * 4 + x, y + (scene.sizeY - tileY - locType.sizeY) * 4);
                }
            } else {
                rgb = wall.interactive ? wallInteractiveRgb : wallRgb;

                const offset = tileX * 4 + (scene.sizeY - 1 - tileY) * width * 4;
                if (type === LocModelType.WALL || type === LocModelType.WALL_CORNER) {
                    if (rotation === 0) {
                        mark(offset);
                        mark(offset + width);
                        mark(offset + width * 2);
                        mark(offset + width * 3);
                    } else if (rotation === 1) {
                        mark(offset);
                        mark(offset + 1);
                        mark(offset + 2);
                        mark(offset + 3);
                    } else if (rotation === 2) {
                        mark(offset + 3);
                        mark(offset + width + 3);
                        mark(offset + width * 2 + 3);
                        mark(offset + width * 3 + 3);
                    } else if (rotation === 3) {
                        mark(offset + width * 3);
                        mark(offset + width * 3 + 1);
                        mark(offset + width * 3 + 2);
                        mark(offset + width * 3 + 3);
                    }
                }

                if (type === LocModelType.WALL_RECT_CORNER) {
                    if (rotation === 0) {
                        mark(offset);
                    } else if (rotation === 1) {
                        mark(offset + 3);
                    } else if (rotation === 2) {
                        mark(offset + width * 3 + 3);
                    } else if (rotation === 3) {
                        mark(offset + width * 3);
                    }
                }

                if (type === LocModelType.WALL_CORNER) {
                    if (rotation === 3) {
                        mark(offset);
                        mark(offset + width);
                        mark(offset + width * 2);
                        mark(offset + width * 3);
                    } else if (rotation === 0) {
                        mark(offset);
                        mark(offset + 1);
                        mark(offset + 2);
                        mark(offset + 3);
                    } else if (rotation === 1) {
                        mark(offset + 3);
                        mark(offset + width + 3);
                        mark(offset + width * 2 + 3);
                        mark(offset + width * 3 + 3);
                    } else if (rotation === 2) {
                        mark(offset + width * 3);
                        mark(offset + width * 3 + 1);
                        mark(offset + width * 3 + 2);
                        mark(offset + width * 3 + 3);
                    }
                }
            }
        }

        const loc = this.slot(scene, level, tileX, tileY, 2);
        if (loc) {
            const { rotation, type } = loc;
            const locType = this.locTypeLoader.load(loc.id);

            if (locType.mapSceneId !== -1) {
                const mapScene = this.mapScenes[locType.mapSceneId];
                if (mapScene) {
                    const x = ((locType.sizeX * 4 - mapScene.subWidth) / 2) | 0;
                    const y = ((locType.sizeY * 4 - mapScene.subHeight) / 2) | 0;
                    mapScene.drawAt(tileX * 4 + x, (scene.sizeY - tileY - locType.sizeY) * 4 + y);
                }
            } else if (type === LocModelType.WALL_DIAGONAL) {
                rgb = loc.interactive ? wallInteractiveRgb : wallRgb;

                const offset = tileX * 4 + (scene.sizeY - 1 - tileY) * width * 4;
                if (rotation !== 0 && rotation !== 2) {
                    mark(offset);
                    mark(offset + width + 1);
                    mark(offset + width * 2 + 2);
                    mark(offset + width * 3 + 3);
                } else {
                    mark(offset + width * 3);
                    mark(offset + width * 2 + 1);
                    mark(offset + width + 2);
                    mark(offset + 3);
                }
            }
        }

        const floor = this.slot(scene, level, tileX, tileY, 3);
        if (floor) {
            const locType = this.locTypeLoader.load(floor.id);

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

    /** The loc a slot holds (layer 0 wall, 2 scenery, 3 floor decoration): a recorded change's, else the map's own. */
    private slot(scene: Scene, level: number, tileX: number, tileY: number, layer: 0 | 2 | 3): SlotLoc | null {
        const tag =
            layer === 0
                ? scene.getWallTag(level, tileX, tileY)
                : layer === 2
                  ? scene.getLocTag(level, tileX, tileY)
                  : scene.getFloorDecorationTag(level, tileX, tileY);
        const id = tag !== BigInt(0) ? getIdFromTag(tag) : -1;
        const c = this.changed.get(`${level},${tileX},${tileY},${layer}`);
        if (c?.loc) return c.loc;
        // A map loc that went: only the one that was there (another since is the map's again).
        if (id === -1 || (c && c.gone === id)) return null;
        const flags = scene.getLocFlags(level, tileX, tileY, tag);
        return { id, type: flags & 0x1f, rotation: (flags >> 6) & 0x3, interactive: isEntityInteractive(tag) };
    }
}
