/*
 * Adapted from rs-map-viewer by dennisdev (https://github.com/dennisdev/rs-map-viewer, commit d3c569b),
 * src/mapviewer/webgl/npc/Npc.ts (queuePath, updateMovement), BSD-2-Clause, Copyright (c) 2022-2023,
 * dennisdev. Licence text in THIRD_PARTY_NOTICES.md.
 *
 * The client's actor movement, one 20 ms cycle at a time: the server's steps go into a path queue
 * (at most 10), and each cycle the actor steps x and y on their own toward the oldest queued tile at
 * 4 units (1/128 tile) a cycle, 2 while it is still turning to face the way it goes, 6 once more
 * than two steps are queued and 8 past three (it catches up instead of waiting), doubled running and
 * halved crawling; a step of more than two tiles is a jump. Its facing turns toward the way it goes
 * (or a set facing while standing) by its turn speed a cycle, the short way round.
 *
 * Added here: a facing kept while moving (facing what it interacts with: no slowing to turn), and
 * holds (an animation that stops movement): held cycles with steps queued are made up afterwards at
 * the catch-up pace of 8 a cycle.
 */

export const MoveType = { CRAWL: 0, WALK: 1, RUN: 2 } as const;
export type MoveType = (typeof MoveType)[keyof typeof MoveType];

const QUEUE = 10;

export class Mover {
  x: number;
  y: number;
  /** Facing drawn now and the facing it turns toward (0-2047). */
  rotation: number;
  orientation: number;
  readonly pathX = new Int32Array(QUEUE);
  readonly pathY = new Int32Array(QUEUE);
  readonly pathType = new Uint8Array(QUEUE);
  pathLength = 0;
  /** Whether the last cycle moved it. */
  moved = false;
  /** Whether it walks at half pace while it is still turning to face the way it goes. */
  slowTurn = true;
  /** A facing it keeps while it moves (facing what it interacts with; -1 none): it then never slows to turn. */
  facing = -1;
  /** Held in place by an animation this cycle (the client lets some actions stop movement). */
  hold = false;
  /** Cycles it was held with steps queued: it then makes up for them at the catch-up pace. */
  stalled = 0;
  /** Whether held cycles are made up for (see `stalled`). */
  catchUp = true;

  constructor(
    x: number,
    y: number,
    orientation: number,
    /** Units a cycle it turns (players 32; npcs their own). */
    readonly turnSpeed = 32,
    /** Size in tiles (where a queued tile's centre is). */
    readonly size = 1,
  ) {
    this.x = x;
    this.y = y;
    this.rotation = orientation & 2047;
    this.orientation = this.rotation;
  }

  /** Queues a step to the tile (tile coordinates, in the same space as x/y / 128). */
  queue(tileX: number, tileY: number, type: MoveType): void {
    if (this.pathLength < QUEUE - 1) this.pathLength++;
    for (let i = this.pathLength; i > 0; i--) {
      this.pathX[i] = this.pathX[i - 1];
      this.pathY[i] = this.pathY[i - 1];
      this.pathType[i] = this.pathType[i - 1];
    }
    this.pathX[0] = tileX;
    this.pathY[0] = tileY;
    this.pathType[0] = type;
  }

  /** Puts it on a spot at once, with nothing queued (a teleport, or a correction). */
  place(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.pathLength = 0;
  }

  /** One client cycle. */
  cycle(): void {
    this.moved = false;
    if (this.pathLength === 0) this.stalled = 0;
    if (this.hold && this.pathLength > 0) {
      this.stalled++;
    } else if (this.pathLength > 0) {
      const currX = this.x;
      const currY = this.y;
      const nextX = this.pathX[this.pathLength - 1] * 128 + this.size * 64;
      const nextY = this.pathY[this.pathLength - 1] * 128 + this.size * 64;
      if (currX < nextX) this.orientation = currY < nextY ? 1280 : currY > nextY ? 1792 : 1536;
      else if (currX > nextX) this.orientation = currY < nextY ? 768 : currY > nextY ? 256 : 512;
      else if (currY < nextY) this.orientation = 1024;
      else if (currY > nextY) this.orientation = 0;

      const type = this.pathType[this.pathLength - 1];
      if (Math.abs(nextX - currX) <= 256 && Math.abs(nextY - currY) <= 256) {
        let speed = 4;
        if (this.slowTurn && this.facing < 0 && this.rotation !== this.orientation && this.turnSpeed !== 0) speed = 2;
        if (this.pathLength > 2) speed = 6;
        if (this.pathLength > 3) speed = 8;
        if (this.catchUp && this.stalled > 0 && this.pathLength > 1) {
          speed = 8;
          this.stalled--;
        }
        if (type === MoveType.RUN) speed <<= 1;
        else if (type === MoveType.CRAWL) speed >>= 1;
        if (currX < nextX) this.x = Math.min(nextX, this.x + speed);
        else if (currX > nextX) this.x = Math.max(nextX, this.x - speed);
        if (currY < nextY) this.y = Math.min(nextY, this.y + speed);
        else if (currY > nextY) this.y = Math.max(nextY, this.y - speed);
        this.moved = this.x !== currX || this.y !== currY;
        if (this.x === nextX && this.y === nextY) {
          this.pathLength--;
          if (this.stalled > 0) this.stalled--;
        }
      } else {
        this.x = nextX;
        this.y = nextY;
        this.pathLength--;
      }
    }
    if (this.facing >= 0) this.orientation = this.facing & 2047;

    const delta = (this.orientation - this.rotation) & 2047;
    if (delta !== 0) {
      const dir = delta > 1024 ? -1 : 1;
      this.rotation += dir * this.turnSpeed;
      if (delta < this.turnSpeed || delta > 2048 - this.turnSpeed) this.rotation = this.orientation;
      this.rotation &= 2047;
    }
  }
}
