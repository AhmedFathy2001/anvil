/** Camera poses ↔ three.js cameras. */
import type * as THREE from 'three';

import type { CameraPose } from './types';

/** Puts a perspective camera at a pose (aspect is the caller's). */
export function applyPose(camera: THREE.PerspectiveCamera, pose: CameraPose): void {
  camera.position.set(pose.position.x, pose.position.y, pose.position.z);
  camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
  if (camera.fov !== pose.fov) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }
}

/** The pose of a camera looking at `target` (an orbit-controls target). */
export function poseOf(camera: THREE.PerspectiveCamera, target: THREE.Vector3): CameraPose {
  return {
    position: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
    target: { x: target.x, y: target.y, z: target.z },
    fov: camera.fov,
  };
}
