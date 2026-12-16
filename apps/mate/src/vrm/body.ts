// A VRM character drawn with three.js: procedural poses blended smoothly,
// expressions, blinking, eyes and head following the pointer, and hair and
// clothes swinging when the window carries the character around.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils, type VRM } from "@pixiv/three-vrm";
import type { Body, Frame, Motion, Point } from "../types";
import { targetPose, type Anchor, type PoseTarget } from "./poses";

const BONES = [
  "hips", "spine", "chest", "upperChest", "neck", "head",
  "leftShoulder", "rightShoulder", "leftUpperArm", "rightUpperArm",
  "leftLowerArm", "rightLowerArm", "leftHand", "rightHand",
  "leftUpperLeg", "rightUpperLeg", "leftLowerLeg", "rightLowerLeg",
  "leftFoot", "rightFoot",
] as const;

const FINGERS = ["Index", "Middle", "Ring", "Little"] as const;
const SEGMENTS = ["Proximal", "Intermediate", "Distal"] as const;
/** Bend per segment at a full curl, and how much more each finger curls than the index. */
const SEGMENT_BEND = [1.25, 1.45, 0.95];
const FINGER_SPREAD = [0.85, 1, 1.1, 1.2];

/** Arm chains that can be aimed, with the upper arm's rest direction. */
const CHAINS: [string, string, THREE.Vector3][] = [
  ["leftUpperArm", "leftLowerArm", new THREE.Vector3(1, 0, 0)],
  ["rightUpperArm", "rightLowerArm", new THREE.Vector3(-1, 0, 0)],
];

const EXPRESSIONS = ["happy", "angry", "sad", "relaxed", "surprised", "aa", "oh", "blink"] as const;

interface Measure {
  /** Feet to top of the head, in metres, at rest. */
  height: number;
  /** Grip and hip-joint heights above the ground at rest, in metres. */
  grip: number;
  hipJoint: number;
  /** Sole below the foot bone, in metres. */
  sole: number;
  /** Thigh thickness: the seat lies this far below the hip joints. */
  seat: number;
}

const scratch = {
  v: new THREE.Vector3(),
  w: new THREE.Vector3(),
  q: new THREE.Quaternion(),
};

export async function loadVrm(data: ArrayBuffer | string): Promise<VRM> {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = typeof data === "string" ? await loader.loadAsync(data) : await loader.parseAsync(data, "");
  const vrm = gltf.userData.vrm as VRM | undefined;
  if (!vrm) throw new Error("not a VRM file");
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse((o) => {
    // The scene moves with the window; bounds computed at rest would cull it.
    o.frustumCulled = false;
  });
  await shrinkTextures(vrm.scene, MAX_TEXTURE);
  return vrm;
}

/** The largest texture side kept. A companion is at most about 900 pixels tall,
 *  so 2048-pixel textures only cost GPU memory (about 22 MB each with mipmaps). */
const MAX_TEXTURE = 1024;

/** Halves textures larger than `max` before they reach the GPU. The file on
 *  disk is never changed. */
async function shrinkTextures(scene: THREE.Object3D, max: number): Promise<void> {
  const seen = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.material) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) seen.add(value);
      }
      // MToon keeps its textures in uniforms.
      const uniforms = (material as THREE.ShaderMaterial).uniforms;
      if (uniforms) for (const u of Object.values(uniforms)) if (u?.value instanceof THREE.Texture) seen.add(u.value);
    }
  });
  await Promise.all(
    [...seen].map(async (texture) => {
      const image = texture.image as { width?: number; height?: number; close?: () => void } | undefined;
      if (!image?.width || !image.height) return;
      const scale = max / Math.max(image.width, image.height);
      if (scale >= 1) return;
      try {
        const smaller = await createImageBitmap(image as ImageBitmapSource, {
          resizeWidth: Math.max(1, Math.round(image.width * scale)),
          resizeHeight: Math.max(1, Math.round(image.height * scale)),
          resizeQuality: "high",
          imageOrientation: "none",
          premultiplyAlpha: "none",
          colorSpaceConversion: "none",
        });
        image.close?.();
        texture.image = smaller;
        texture.needsUpdate = true;
      } catch {
        // Keep the full-size texture.
      }
    }),
  );
}

export class VrmBody implements Body {
  readonly kind = "vrm" as const;
  readonly element: HTMLCanvasElement;
  get grip(): number {
    return this.measure.grip / this.measure.height;
  }
  get seat(): number {
    return (this.measure.hipJoint - this.measure.seat) / this.measure.height;
  }
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  private readonly root = new THREE.Group();
  private readonly lookTarget = new THREE.Object3D();
  private readonly measure: Measure;
  private readonly flip: boolean;
  private frame: Frame = { width: 1, height: 1, character: 1, anchor: { x: 0.5, y: 0.5 } };
  private ratio = 1;
  /** Pixels per metre. */
  private ppm = 1;
  /** Camera offset from the anchored feature, smoothed between anchor kinds. */
  private cameraAt = new THREE.Vector2();
  private cameraReady = false;
  private readonly current = new Map<string, THREE.Quaternion>();
  private readonly hipsOffset = new THREE.Vector3();
  private yaw = 0;
  private roll = 0;
  private readonly weights = new Map<string, number>();
  private blinkIn = 2.5;
  private blinkT = -1;
  private lastLook = { side: 0, height: 0 };
  private headPoint = { x: 0, y: 0, r: 10 };

  constructor(private readonly vrm: VRM) {
    this.element = document.createElement("canvas");
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.element,
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      // Hit tests read a pixel between frames.
      preserveDrawingBuffer: true,
      powerPreference: "low-power",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.flip = vrm.meta?.metaVersion === "0";

    const key = new THREE.DirectionalLight(0xffffff, Math.PI * 0.95);
    key.position.set(0.6, 1.2, 1.6);
    const fill = new THREE.AmbientLight(0xffffff, Math.PI * 0.18);
    this.scene.add(key, fill, this.root, this.lookTarget);
    this.root.add(vrm.scene);
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;

    for (const name of [...BONES, ...this.fingerBones()]) {
      if (this.bone(name)) this.current.set(name, new THREE.Quaternion());
    }
    this.measure = this.measureRest();
  }

  private fingerBones(): string[] {
    const names: string[] = [];
    for (const side of ["left", "right"]) {
      for (const f of FINGERS) for (const s of SEGMENTS) names.push(`${side}${f}${s}`);
      names.push(`${side}ThumbMetacarpal`, `${side}ThumbProximal`, `${side}ThumbDistal`);
    }
    return names;
  }

  /** Local rotations the pose asks for, in VRM 1.0 terms. */
  private targets(target: PoseTarget): Map<string, THREE.Quaternion> {
    const out = new Map<string, THREE.Quaternion>();
    const fromEuler = (e: readonly number[]) =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0], e[1], e[2], "XYZ"));
    for (const [name, e] of target.bones) out.set(name, fromEuler(e));
    for (const [upper, lower, rest] of CHAINS) {
      const au = target.aims.get(upper);
      const al = target.aims.get(lower);
      const qu = au
        ? new THREE.Quaternion().setFromUnitVectors(rest, new THREE.Vector3(...au))
        : out.get(upper) ?? new THREE.Quaternion();
      if (au) out.set(upper, qu);
      if (al) {
        const world = new THREE.Quaternion().setFromUnitVectors(rest, new THREE.Vector3(...al));
        out.set(lower, qu.clone().invert().multiply(world));
      }
    }
    // Fingers curl toward the palm, the outer ones a little more.
    const c = target.curl;
    for (const [side, sign] of [["left", -1], ["right", 1]] as const) {
      FINGERS.forEach((f, i) => {
        SEGMENTS.forEach((s, j) => {
          out.set(`${side}${f}${s}`, fromEuler([0, 0, sign * c * SEGMENT_BEND[j] * FINGER_SPREAD[i]]));
        });
      });
      out.set(`${side}ThumbMetacarpal`, fromEuler([0, sign * 0.25 * c, 0]));
      out.set(`${side}ThumbProximal`, fromEuler([0, sign * 0.45 * c, 0]));
      out.set(`${side}ThumbDistal`, fromEuler([0, sign * 0.35 * c, 0]));
    }
    return out;
  }

  private bone(name: string): THREE.Object3D | null {
    return this.vrm.humanoid?.getNormalizedBoneNode(name as never) ?? null;
  }

  private measureRest(): Measure {
    this.vrm.update(0);
    this.vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.vrm.scene, true);
    const height = Math.max(0.3, box.max.y - Math.min(0, box.min.y));
    const foot = this.bone("leftFoot")?.getWorldPosition(scratch.v).y ?? height * 0.05;
    const ground = Math.max(0, box.min.y);
    const grip = (this.bone("upperChest") ?? this.bone("chest") ?? this.bone("neck"))?.getWorldPosition(scratch.v).y;
    const hipJoint = this.bone("leftUpperLeg")?.getWorldPosition(scratch.v).y;
    return {
      height,
      grip: (grip ?? height * 0.72) - ground,
      hipJoint: (hipJoint ?? height * 0.5) - ground,
      sole: Math.max(0, foot - Math.max(0, box.min.y)),
      seat: height * 0.05,
    };
  }

  layout(frame: Frame, pixelRatio: number): void {
    this.frame = frame;
    this.ratio = pixelRatio;
    this.ppm = frame.character / this.measure.height;
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(frame.width, frame.height, false);
    this.element.style.width = `${frame.width}px`;
    this.element.style.height = `${frame.height}px`;
    const w = frame.width / this.ppm / 2;
    const h = frame.height / this.ppm / 2;
    this.camera.left = -w;
    this.camera.right = w;
    this.camera.top = h;
    this.camera.bottom = -h;
    this.camera.updateProjectionMatrix();
    this.cameraReady = false;
  }

  carry(dx: number, dy: number): void {
    // Move the world under a still camera offset: on screen nothing moves,
    // but hair and clothes feel the push.
    const mx = dx / this.ppm;
    const my = -dy / this.ppm;
    this.root.position.x += mx;
    this.root.position.y += my;
    this.camera.position.x += mx;
    this.camera.position.y += my;
    if (Math.abs(this.root.position.x) > 500 || Math.abs(this.root.position.y) > 500) {
      // Far from the origin precision suffers: recentre and settle the springs.
      this.camera.position.x -= this.root.position.x;
      this.camera.position.y -= this.root.position.y;
      this.root.position.set(0, 0, 0);
      this.vrm.springBoneManager?.reset();
    }
  }

  /** Window CSS pixels to a world point on the plane z. */
  private toWorld(p: Point, z: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(
      this.camera.position.x + (p.x - this.frame.width / 2) / this.ppm,
      this.camera.position.y - (p.y - this.frame.height / 2) / this.ppm,
      z,
    );
  }

  private toWindow(w: THREE.Vector3): Point {
    return {
      x: this.frame.width / 2 + (w.x - this.camera.position.x) * this.ppm,
      y: this.frame.height / 2 - (w.y - this.camera.position.y) * this.ppm,
    };
  }

  update(dt: number, motion: Motion): void {
    const step = Math.min(dt, 0.1);
    const target = targetPose(motion, this.lastLook);
    this.trackHead(target, motion);
    this.blend(target, step);
    this.expressions(target, motion, step);
    this.vrm.update(step);
    this.anchor(target.anchor, step);
    this.renderer.render(this.scene, this.camera);
    const head = this.bone("head");
    if (head) {
      head.getWorldPosition(scratch.v);
      scratch.v.y += this.measure.height * 0.07;
      const p = this.toWindow(scratch.v);
      this.headPoint = { x: p.x, y: p.y, r: this.frame.character * 0.11 };
    }
  }

  private trackHead(target: PoseTarget, motion: Motion): void {
    const head = this.bone("head");
    if (!head) return;
    head.getWorldPosition(scratch.w);
    if (motion.look) {
      this.toWorld(motion.look, scratch.w.z + 0.9, scratch.v);
      this.lookTarget.position.copy(scratch.v);
      const dx = scratch.v.x - scratch.w.x;
      const dy = scratch.v.y - scratch.w.y;
      const reach = this.measure.height * 0.6;
      this.lastLook = {
        side: Math.max(-1, Math.min(1, dx / reach)),
        height: Math.atan2(dy + this.measure.height * 0.12, Math.abs(dx) + 0.01),
      };
      // Turn the head part of the way; the eyes do the rest.
      const turn = Math.atan2(dx, 0.9) - motion.facing;
      const nod = -Math.atan2(dy, Math.hypot(dx, 0.9));
      const k = target.headTrack;
      const now = target.bones.get("head") ?? [0, 0, 0];
      target.bones.set("head", [
        now[0] + Math.max(-0.35, Math.min(0.45, nod * k)),
        now[1] + Math.max(-0.75, Math.min(0.75, turn * k)),
        now[2],
      ]);
    } else {
      // Look ahead, a little below the horizon.
      this.lookTarget.position.set(scratch.w.x + Math.sin(motion.facing) * 2, scratch.w.y - 0.1, scratch.w.z + 2);
      this.lastLook = { side: 0, height: 0 };
    }
  }

  private blend(target: PoseTarget, dt: number): void {
    const k = 1 - Math.exp(-target.follow * dt);
    const goals = this.targets(target);
    for (const [name, q] of this.current) {
      const goal = goals.get(name);
      if (goal) scratch.q.copy(goal);
      else scratch.q.identity();
      // VRM 0.x rigs face the other way: mirror the rotation.
      if (this.flip) scratch.q.set(-scratch.q.x, scratch.q.y, -scratch.q.z, scratch.q.w);
      q.slerp(scratch.q, k);
      this.bone(name)?.quaternion.copy(q);
    }
    const hx = target.hips[0] * this.measure.height;
    const hy = target.hips[1] * this.measure.height;
    const hz = target.hips[2] * this.measure.height;
    scratch.v.set(this.flip ? -hx : hx, hy, this.flip ? -hz : hz);
    this.hipsOffset.lerp(scratch.v, k);
    const hips = this.bone("hips");
    if (hips) {
      // Normalized hips rest at their original height; offsets add to it.
      const rest = this.vrm.humanoid?.normalizedRestPose?.hips?.position;
      hips.position.set(
        (rest?.[0] ?? 0) + this.hipsOffset.x,
        (rest?.[1] ?? hips.position.y) + this.hipsOffset.y,
        (rest?.[2] ?? 0) + this.hipsOffset.z,
      );
    }
    this.yaw += (target.yaw - this.yaw) * (1 - Math.exp(-7 * dt));
    this.roll += (target.roll - this.roll) * (1 - Math.exp(-18 * dt));
    this.vrm.scene.rotation.set(0, this.yaw + (this.flip ? Math.PI : 0), 0);
    this.root.rotation.set(0, 0, this.roll);
  }

  private expressions(target: PoseTarget, motion: Motion, dt: number): void {
    const manager = this.vrm.expressionManager;
    if (!manager) return;
    // Blink every few seconds unless the eyes are already closed.
    const closedByMood = motion.mood === "happy";
    this.blinkIn -= dt;
    if (this.blinkT < 0 && this.blinkIn <= 0) {
      this.blinkT = 0;
      this.blinkIn = 1.8 + Math.random() * 4.2;
    }
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      blink = Math.sin(Math.min(1, this.blinkT / 0.16) * Math.PI);
      if (this.blinkT >= 0.16) this.blinkT = -1;
    }
    if (motion.eyesClosed) blink = 1;
    if (closedByMood) blink = 0;
    const k = 1 - Math.exp(-12 * dt);
    for (const name of EXPRESSIONS) {
      const want = name === "blink" ? blink : target.expressions.get(name) ?? 0;
      const now = this.weights.get(name) ?? 0;
      const next = name === "blink" ? want : now + (want - now) * k;
      this.weights.set(name, next);
      manager.setValue(name, next);
    }
  }

  /** Places the camera so the anchored feature sits on the window's anchor. */
  private anchor(kind: Anchor, dt: number): void {
    this.vrm.scene.updateMatrixWorld(true);
    const feature = this.feature(kind, scratch.v);
    const goal = new THREE.Vector2(
      feature.x - (this.frame.anchor.x - this.frame.width / 2) / this.ppm,
      feature.y + (this.frame.anchor.y - this.frame.height / 2) / this.ppm,
    );
    if (!this.cameraReady) {
      this.cameraAt.copy(goal);
      this.cameraReady = true;
    } else {
      // Snappy enough to keep the feet planted, soft enough to hide a switch
      // between anchoring on the feet and on the seat.
      this.cameraAt.lerp(goal, 1 - Math.exp(-(kind === "grip" ? 30 : 16) * dt));
    }
    this.camera.position.set(this.cameraAt.x, this.cameraAt.y, 20);
    this.camera.lookAt(this.cameraAt.x, this.cameraAt.y, 0);
  }

  private feature(kind: Anchor, out: THREE.Vector3): THREE.Vector3 {
    const hips = this.bone("hips");
    const at = (name: string) => this.bone(name)?.getWorldPosition(new THREE.Vector3());
    if (kind === "grip") {
      const grip = at("upperChest") ?? at("chest") ?? at("neck");
      if (grip) return out.copy(grip);
    }
    const hipsAt = hips ? hips.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3();
    const l = at("leftUpperLeg");
    const r = at("rightUpperLeg");
    const seat = (l && r ? (l.y + r.y) / 2 : hipsAt.y) - this.measure.seat;
    if (kind === "seat") return out.set(hipsAt.x, seat, hipsAt.z);
    const feet = ["leftFoot", "rightFoot"].map(at).filter((v): v is THREE.Vector3 => !!v);
    const soles = (feet.length ? Math.min(...feet.map((f) => f.y)) : hipsAt.y - this.measure.height * 0.5) - this.measure.sole;
    return out.set(hipsAt.x, kind === "floor" ? Math.min(seat, soles) : soles, hipsAt.z);
  }

  hit(point: Point): boolean {
    const gl = this.renderer.getContext();
    const x = Math.round(point.x * this.ratio);
    const y = Math.round((this.frame.height - point.y) * this.ratio);
    if (x < 0 || y < 0 || x >= gl.drawingBufferWidth || y >= gl.drawingBufferHeight) return false;
    const px = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px[3] > 24;
  }

  head(): { x: number; y: number; r: number } {
    return this.headPoint;
  }

  dispose(): void {
    VRMUtils.deepDispose(this.vrm.scene);
    this.renderer.dispose();
  }
}
