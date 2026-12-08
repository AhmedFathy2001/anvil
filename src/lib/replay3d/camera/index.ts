/**
 * Camera direction for 3D replays (the Director's maths): presets computed per frame from the actors'
 * positions, saved shots over the timeline with eased blends between them. Pure except three.ts.
 *
 *   const actorsAt = actorTrack(replay.frames, (x, y, p) => renderer.worldToScene(x, y, p));
 *   const pose = poseAtTime(shots, { actorsAt, subject: 'me', aspect: 16 / 9 }, ms);
 *   applyPose(camera, pose);
 */
export { DEFAULT_FOV, FALLBACK_POSE, presetPose, smoothedGroup, smoothedSubject } from './presets';
export { blendPose, ease, poseAtTime, sortShots, TRANSITION_MS, type DirectorContext } from './shots';
export { applyPose, poseOf } from './three';
export { actorTrack, clipDuration, facingVector, tickAt, TICK_MS, type ToScene, type TrackFrame } from './track';
export { PRESET_LABELS, PRESETS, type ActorPoint, type ActorsAt, type CameraPose, type PresetId, type Shot, type ShotContext, type Vec3 } from './types';
