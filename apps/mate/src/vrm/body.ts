// A VRM character drawn with three.js: procedural poses blended smoothly,
// expressions, blinking, eyes and head following the pointer, and hair and
// clothes swinging when the window carries the character around.
//
// update() runs every frame and allocates nothing: vectors, quaternions and
// the pose target are reused.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  VRMLoaderPlugin, VRMSpringBoneCollider, VRMSpringBoneColliderShapePlane, VRMUtils,
  type VRM, type VRMSpringBoneColliderGroup,
} from "@pixiv/three-vrm";
import type { Body, Frame, Gesture, HandItem, Motion, Point } from "../types";
import {
  addRotation, ARM_AIM, ARM_ROTATE, BONE_INDEX, FACE, POSE_BONES, PoseTarget, targetPose,
  type Anchor, type ArmGoal, type BoneName, type FaceName, type Proportions,
} from "./poses";
import { thumbFor, twoBone, wristFor } from "./reach";

const FINGERS = ["Index", "Middle", "Ring", "Little"] as const;
const SEGMENTS = ["Proximal", "Intermediate", "Distal"] as const;
/** Bend per segment at a full curl, and how much more each finger curls than the index. */
const SEGMENT_BEND = [1.2, 1.45, 0.95];
const FINGER_SPREAD = [0.85, 1, 1.1, 1.2];
/** How far each finger turns aside when the hand fans out (positive toward the thumb). */
const FINGER_FAN = [0.2, -0.1, -0.22, -0.34];
/** Thumb fold per segment (metacarpal, proximal, intermediate in VRM 0.x, distal):
 *  across toward the fingers (about the up axis) and down under the palm (about
 *  the arm's axis), so a full curl tucks it over the fingers in a fist. */
const THUMB_ACROSS = [0.35, 0.45, 0.4, 0.3];
const THUMB_DOWN = [0.3, 0.35, 0.25, 0.2];

/** Names models use for each expression, VRM 1.0 preset first (VRM 0.x presets are mapped by three-vrm). */
const FACE_NAMES: Record<FaceName, string[]> = {
  happy: ["happy", "joy"],
  angry: ["angry"],
  sad: ["sad", "sorrow"],
  relaxed: ["relaxed", "fun"],
  // VRM 0.x has no surprised preset; VRoid exports a custom "Surprised".
  surprised: ["surprised", "surprise"],
  aa: ["aa", "a"],
  ih: ["ih", "i"],
  ou: ["ou", "u"],
  ee: ["ee", "e"],
  oh: ["oh", "o"],
  blink: ["blink"],
  blinkLeft: ["blinkleft"],
  blinkRight: ["blinkright"],
  // Few models have one; without it the body paints pink on her cheeks.
  blush: ["blush", "blushing"],
};
const FACE_INDEX = Object.fromEntries(FACE.map((f, i) => [f, i])) as Record<FaceName, number>;
const MOUTH = new Set<FaceName>(["aa", "ih", "ou", "ee", "oh"]);

const I = BONE_INDEX;
/** Foot and toe bone indices, left then right. */
const FEET = [
  [I.leftFoot, I.leftToes],
  [I.rightFoot, I.rightToes],
] as const;
/** Upper arm, lower arm and hand bone indices, left then right. */
const ARM_BONES = [
  [I.leftUpperArm, I.leftLowerArm, I.leftHand],
  [I.rightUpperArm, I.rightLowerArm, I.rightHand],
] as const;

interface Measure {
  /** Feet to top of the head, in metres, at rest. */
  height: number;
  /** Grip and hip-joint heights above the ground at rest, in metres. */
  grip: number;
  hipJoint: number;
  /** Ankle and toe bones above the ground at rest, in metres. */
  sole: number;
  toeSole: number;
  /** Ankle to the toes bone. */
  toe: number;
  /** Thigh thickness: the seat lies this far below the hip joints. */
  seatDrop: number;
  /** Bone lengths, in metres. */
  thigh: number;
  shin: number;
  upperArm: number;
  lowerArm: number;
  /** Wrist to the middle finger's knuckle (the palm's length), in metres. */
  palm: number;
  /** Head bone to the top of the head, in metres. */
  head: number;
  /** Hip joints beside and below the hips bone, in metres. */
  hipWidth: number;
  hipDrop: number;
}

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

/** The floor plane for spring bones. Joints rest right on it: their hit
 *  radius (up to 10 cm on some long ponytails) would hold them in the air.
 *  The collider is a level, unrotated child of the scene with no offset, so
 *  the distance is a plain height difference (it runs for every joint). */
class FloorShape extends VRMSpringBoneColliderShapePlane {
  calculateCollision(matrix: THREE.Matrix4, position: THREE.Vector3, radius: number, target: THREE.Vector3): number {
    target.set(0, 1, 0);
    return position.y - matrix.elements[13] - Math.min(radius, 0.012);
  }
}

/** Scratch objects for update(); never held across calls. */
const S = {
  v: new THREE.Vector3(),
  w: new THREE.Vector3(),
  a: new THREE.Vector3(),
  b: new THREE.Vector3(),
  u: new THREE.Vector3(),
  l: new THREE.Vector3(),
  n: new THREE.Vector3(),
  x: new THREE.Vector3(),
  y: new THREE.Vector3(),
  z: new THREE.Vector3(),
  q: new THREE.Quaternion(),
  r: new THREE.Quaternion(),
  t: new THREE.Quaternion(),
  e: new THREE.Euler(),
  m: new THREE.Matrix4(),
  goal: new THREE.Vector2(),
  // Turning a hand to what it holds.
  hu: new THREE.Vector3(),
  hf: new THREE.Vector3(),
  hn: new THREE.Vector3(),
  hq: new THREE.Quaternion(),
  hw: new THREE.Quaternion(),
  hm: new THREE.Matrix4(),
  hr: new THREE.Matrix4(),
  // A palm meeting another's.
  tp: { x: 0, y: 0 },
  tv: new THREE.Vector3(),
};
/** Scratch for reach.ts: the arm's two directions, and the wrist, palm and fingers for a touch. */
const LIMB = new Float64Array(6);
const PALM = new Float64Array(12);
/** The palm's middle: this share of the way from the wrist to the middle knuckle, and this far (heights) in front of the bones. */
const PALM_ALONG = 0.75;
const PALM_OUT = 0.016;
const REST_X = new THREE.Vector3(1, 0, 0);
/** Floor height that never touches anything. */
/** How much harder hair and clothes feel the window's moves than they are. */
const SWING_GAIN = 1.8;
const NO_FLOOR = -1e4;
const UP = new THREE.Vector3(0, 1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;
/** Her lower lip below and in front of the head bone, in heights, for a face without an open-mouth shape to measure it from. */
const MOUTH_DROP = 0.001;
const MOUTH_OUT = 0.058;

export class VrmBody implements Body {
  readonly kind = "vrm" as const;
  readonly element: HTMLCanvasElement;
  get grip(): number {
    return this.measure.grip / this.measure.height;
  }
  get seat(): number {
    return (this.measure.hipJoint - this.measure.seatDrop) / this.measure.height;
  }
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
  private readonly root = new THREE.Group();
  private readonly lookTarget = new THREE.Object3D();
  private readonly measure: Measure;
  private readonly proportions: Proportions;
  private readonly flip: boolean;
  private frame: Frame = { width: 1, height: 1, character: 1, anchor: { x: 0.5, y: 0.5 } };
  private ratio = 1;
  /** Pixels per metre. */
  private ppm = 1;

  /** Normalized bone per POSE_BONES entry, and its blended rotation. */
  private readonly nodes: (THREE.Object3D | null)[];
  private readonly current: THREE.Quaternion[];
  /** Finger bones: node, blended rotation, side (0 left, 1 right), finger, segment (thumb = -1). */
  private readonly fingers: { node: THREE.Object3D; q: THREE.Quaternion; side: 0 | 1; finger: number; segment: number }[] = [];
  private readonly target = new PoseTarget();
  private readonly hipsOffset = new THREE.Vector3();
  private readonly restHips = new THREE.Vector3();
  private yaw = 0;
  private roll = 0;
  /** A twirl on top of the yaw (dancing), and how high she is off the ground (hopping), in heights. */
  private spin = 0;
  private lift = 0;
  /** Where the hips would be without the pose's offset (world), for the anchor. */
  private readonly restAt = new THREE.Vector3();
  /** Seconds since what she rests on changed (standing ⇄ sitting), to start those moves gently. */
  private restingAge = 10;
  private restingOn: Anchor = "feet";

  /** Expression names to set per FACE entry (empty when the model lacks it). */
  private readonly faceNames: string[][];
  private readonly faceWeights = new Float64Array(FACE.length);
  private readonly hasSurprised: boolean;
  private readonly hasWink: boolean;
  /** The model has no single blink: blinking closes the two eyes' expressions, which winks share. */
  private readonly blinkPair: boolean;
  /** Painted cheeks for models without a blush, left then right; null with one. */
  private readonly blush: { sprite: THREE.Sprite; material: THREE.SpriteMaterial; width: number }[] | null;
  private blushShown = false;
  private blinkIn = 2.5;
  private blinkT = -1;
  private blinkAgain = false;

  /** The gesture shown, how long ago it changed, and whether that change eases slowly (idle gestures). */
  private gestureNow: Gesture = "none";
  private gestureAge = 10;
  private softSwitch = false;
  private wasSoft = false;

  private readonly lastLook = { side: 0, height: 0 };
  /** Looking: the eyes' target eases quickly, the head's turn and nod slower, the upper body's turn slowest. */
  private readonly eyeAt = new THREE.Vector3();
  private eyeReady = false;
  private headTurn = 0;
  private headNod = 0;
  private bodyTurn = 0;
  private readonly headPoint = { x: 0, y: 0, r: 10 };
  /** Meals (0.1.62): each hand's bones for where it grips and how a held thing leans, and what she holds. */
  private readonly gripBones: ({ hand: THREE.Object3D; index: THREE.Object3D; middle: THREE.Object3D; little: THREE.Object3D } | null)[];
  /**
   * Per arm (0.1.63): how far each bone's rest direction (elbow from shoulder,
   * wrist from elbow) is off the bone's own x axis, which `hinge` lines up
   * with the reach, as [upper, upper⁻¹, lower⁻¹] (VRM 1.0 terms). A few degrees
   * on some models: enough for a palm that must land on a point to miss it.
   */
  private readonly armRest: THREE.Quaternion[][];
  private item: HandItem | null = null;
  /** Which way (1 screen right, -1 left) a held cup stands from each hand's grip, kept until the palm clearly turns. */
  private readonly cupSide = [-1, 1];
  private drawn = false;
  /** Her lower lip in the head bone's own frame (metres), measured at load (measureLip). */
  private readonly lip = new THREE.Vector3();
  private readonly handsOut = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 }, leftAngle: 0, rightAngle: 0, mouth: { x: 0, y: 0 }, turn: 0 };

  /** Camera offset from the anchored feature: goal + settle, where `settle`
   *  eases to zero after a change of anchor kind. */
  private readonly cameraAt = new THREE.Vector2();
  private readonly settle = new THREE.Vector2();
  private readonly settleVel = new THREE.Vector2();
  private cameraReady = false;
  private lastAnchor: Anchor = "feet";
  /** Window movement since the last frame, in world units. */
  private readonly moved = new THREE.Vector2();
  /** Window moves not yet felt by the springs, and the push they feel (world units per second). */
  private readonly push = new THREE.Vector2();
  private readonly pushVel = new THREE.Vector2();
  private readonly cruise = new THREE.Vector2();
  /** After a pick-up or a drop the brain moves the window right after the frame: the settle that keeps her still, before that move. */
  private readonly expect = new THREE.Vector2();
  private expecting = false;
  private readonly pixel = new Uint8Array(4);
  /** The ground under her, for hair, tails and skirts to rest on (null without springs). */
  private readonly floor: VRMSpringBoneCollider | null = null;
  private floorY = NO_FLOOR;
  /** Clips anything below the floor (rigid hair ornaments, a shoe tip): always
   *  one plane, moved out of the way off the ground, so shaders never recompile. */
  private readonly clip = new THREE.Plane(new THREE.Vector3(0, 1, 0), -NO_FLOOR);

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
    this.renderer.clippingPlanes = [this.clip];
    this.flip = vrm.meta?.metaVersion === "0";

    const key = new THREE.DirectionalLight(0xffffff, Math.PI * 0.95);
    key.position.set(0.6, 1.2, 1.6);
    const fill = new THREE.AmbientLight(0xffffff, Math.PI * 0.18);
    this.scene.add(key, fill, this.root, this.lookTarget);
    this.root.add(vrm.scene);
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;

    // Nothing reads bones' Euler .rotation, so skip re-deriving it on each of
    // the hundreds of quaternion writes a frame (ours, the rig, spring bones).
    const noSync = (): void => {};
    vrm.scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) o.quaternion._onChange(noSync);
    });
    vrm.humanoid?.normalizedHumanBonesRoot.traverse((o) => o.quaternion._onChange(noSync));

    this.nodes = POSE_BONES.map((name) => this.bone(name));
    this.gripBones = (["left", "right"] as const).map((side) => {
      const hand = this.bone(`${side}Hand`);
      const index = this.bone(`${side}IndexProximal`);
      const middle = this.bone(`${side}MiddleProximal`);
      const little = this.bone(`${side}LittleProximal`);
      return hand && index && middle && little ? { hand, index, middle, little } : null;
    });
    this.current = POSE_BONES.map(() => new THREE.Quaternion());
    this.armRest = ARM_BONES.map((bones, side) => {
      const s = side === 0 ? 1 : -1;
      const rest = (node: THREE.Object3D | null) => {
        const q = new THREE.Quaternion();
        const v = node?.position.clone() ?? new THREE.Vector3();
        if (this.flip) v.set(-v.x, v.y, -v.z);
        if (v.lengthSq() > 1e-12) q.setFromUnitVectors(new THREE.Vector3(s, 0, 0), v.normalize());
        return q;
      };
      const upper = rest(this.nodes[bones[1]]);
      return [upper, upper.clone().invert(), rest(this.nodes[bones[2]]).invert()];
    });
    const sides = [["left", 0], ["right", 1]] as const;
    for (const [side, s] of sides) {
      FINGERS.forEach((f, i) =>
        SEGMENTS.forEach((seg, j) => {
          const node = this.bone(`${side}${f}${seg}`);
          if (node) this.fingers.push({ node, q: new THREE.Quaternion(), side: s, finger: i, segment: j });
        }),
      );
      // VRM 1.0 thumbs: metacarpal, proximal, distal; VRM 0.x: proximal, intermediate, distal.
      ["ThumbMetacarpal", "ThumbProximal", "ThumbIntermediate", "ThumbDistal"].forEach((seg, j) => {
        const node = this.bone(`${side}${seg}`);
        if (node) this.fingers.push({ node, q: new THREE.Quaternion(), side: s, finger: -1, segment: j });
      });
    }
    const rest = vrm.humanoid?.normalizedRestPose?.hips?.position;
    this.restHips.set(rest?.[0] ?? 0, rest?.[1] ?? this.nodes[I.hips]?.position.y ?? 0, rest?.[2] ?? 0);

    const names = vrm.expressionManager?.expressions.map((e) => e.expressionName) ?? [];
    const find = (alias: string) => names.find((n) => n.toLowerCase() === alias);
    this.faceNames = FACE.map((face) => {
      for (const alias of FACE_NAMES[face]) {
        const name = find(alias);
        if (name) return [name];
      }
      // No single blink: close both eyes.
      if (face === "blink") return ["blinkleft", "blinkright"].map(find).filter((n): n is string => !!n);
      return [];
    });
    this.hasSurprised = this.faceNames[FACE_INDEX.surprised].length > 0;
    this.hasWink = this.faceNames[FACE_INDEX.blinkLeft].length > 0 && this.faceNames[FACE_INDEX.blinkRight].length > 0;
    this.blinkPair = !find("blink");

    const springs = vrm.springBoneManager;
    if (springs && springs.joints.size) {
      // Long hair and tails would otherwise sink through the floor when she
      // sits on it. A plane collider, raised to her floor while she stands or
      // sits on the ground, keeps them on top.
      this.floor = new VRMSpringBoneCollider(new FloorShape({ normal: new THREE.Vector3(0, 1, 0) }));
      this.floor.position.y = NO_FLOOR;
      this.scene.add(this.floor);
      const group: VRMSpringBoneColliderGroup = { colliders: [this.floor], name: "floor" };
      for (const joint of springs.joints) joint.colliderGroups = [...joint.colliderGroups, group];
    }

    this.measure = this.measureRest();
    const h = this.measure.height;
    this.measureLip();
    this.proportions = {
      thigh: this.measure.thigh / h,
      shin: this.measure.shin / h,
      sole: this.measure.sole / h,
      seatDrop: this.measure.seatDrop / h,
      head: this.measure.head / h,
      toe: this.measure.toe / h,
      hipWidth: this.measure.hipWidth / h,
      hipDrop: this.measure.hipDrop / h,
      // In the pose's terms (VRM 1.0: forward is +z).
      lipDrop: -this.lip.y / h,
      lipOut: (this.flip ? -this.lip.z : this.lip.z) / h,
    };
    this.blush = this.faceNames[FACE_INDEX.blush].length ? null : this.paintCheeks();
  }

  /** Two soft pink spots on the cheeks, on the head bone, hidden until she blushes. */
  private paintCheeks(): { sprite: THREE.Sprite; material: THREE.SpriteMaterial; width: number }[] | null {
    const head = this.vrm.humanoid?.getRawBoneNode("head");
    const at = (name: string) => this.bone(name)?.getWorldPosition(new THREE.Vector3()) ?? null;
    const top = at("head");
    if (!head || !top) return null;
    const h = this.measure.height;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const g = canvas.getContext("2d");
    if (!g) return null;
    const fill = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    fill.addColorStop(0, "rgba(255,255,255,1)");
    fill.addColorStop(0.55, "rgba(255,255,255,0.7)");
    fill.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = fill;
    g.fillRect(0, 0, 64, 64);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    // Which way her face points along z: VRM 0.x models face -z, unless
    // loadVrm has already turned them round.
    const ahead = Math.cos(this.vrm.scene.rotation.y) * (this.flip ? -1 : 1) >= 0 ? 1 : -1;
    const eyes = [at("leftEye"), at("rightEye")];
    head.updateWorldMatrix(true, false);
    const scale = head.getWorldScale(new THREE.Vector3()).x || 1;
    const cheeks = [0, 1].map((side) => {
      const eye = eyes[side];
      const other = eyes[1 - side];
      const out = eye && other ? Math.sign(eye.x - other.x) || (side ? -1 : 1) : side ? -1 : 1;
      // Below and a little outside the eye, on the face; without eye bones,
      // from the head bone.
      const p = eye && other && eye.y > top.y
        ? new THREE.Vector3(eye.x + out * 0.008 * h, eye.y - 0.025 * h, eye.z + ahead * 0.034 * h)
        : new THREE.Vector3(top.x + out * 0.032 * h, top.y + 0.045 * h, top.z + ahead * 0.075 * h);
      const material = new THREE.SpriteMaterial({
        map,
        color: 0xff5c8a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      head.worldToLocal(sprite.position.copy(p));
      const width = (0.048 * h) / scale;
      sprite.scale.set(width, (0.026 * h) / scale, 1);
      sprite.visible = false;
      sprite.renderOrder = 2;
      head.add(sprite);
      return { sprite, material, width };
    });
    return cheeks;
  }

  /** Shows the painted cheeks at `amount`, the one turned away fading. */
  private paint(amount: number): void {
    const cheeks = this.blush;
    if (!cheeks) return;
    const show = amount > 0.01;
    if (show !== this.blushShown) {
      this.blushShown = show;
      for (const c of cheeks) c.sprite.visible = show;
    }
    if (!show) return;
    // Where they were last drawn: the nearer the camera, the more seen.
    S.a.setFromMatrixPosition(cheeks[0].sprite.matrixWorld);
    S.b.setFromMatrixPosition(cheeks[1].sprite.matrixWorld);
    const dx = S.b.x - S.a.x;
    const dz = S.b.z - S.a.z;
    const turn = dz / (Math.sqrt(dx * dx + dz * dz) || 1);
    for (let i = 0; i < 2; i++) {
      // Gone by the time the cheek is about 65 degrees round.
      const away = Math.max(0, i === 0 ? turn : -turn);
      const c = cheeks[i];
      c.material.opacity = 0.85 * amount * Math.min(1, Math.max(0, (0.9 - away) / 0.35));
      c.sprite.scale.x = c.width * Math.sqrt(Math.max(0.1, 1 - turn * turn));
    }
  }

  private bone(name: string): THREE.Object3D | null {
    return this.vrm.humanoid?.getNormalizedBoneNode(name as never) ?? null;
  }

  private measureRest(): Measure {
    this.vrm.update(0);
    this.vrm.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.vrm.scene, true);
    const height = Math.max(0.3, box.max.y - Math.min(0, box.min.y));
    const ground = Math.max(0, box.min.y);
    const at = (name: string) => this.bone(name)?.getWorldPosition(new THREE.Vector3()) ?? null;
    const span = (a: string, b: string, fallback: number) => {
      const p = at(a);
      const q = at(b);
      return p && q ? p.distanceTo(q) : fallback * height;
    };
    const foot = at("leftFoot")?.y ?? ground + height * 0.045;
    const pelvis = at("hips");
    const hipAt = at("leftUpperLeg");
    const toes = at("leftToes")?.y ?? foot;
    const grip = (at("upperChest") ?? at("chest") ?? at("neck"))?.y;
    const hipJoint = at("leftUpperLeg")?.y;
    const head = at("head")?.y;
    // Halos, hats and tall ears reach above the skull, which is about 3.7
    // times as tall above the head bone as the eyes are (3 times the neck).
    const eye = (at("leftEye") ?? at("rightEye"))?.y;
    const neck = at("neck")?.y;
    let skull = Infinity;
    if (head !== undefined && eye !== undefined && eye > head) skull = 3.7 * (eye - head);
    else if (head !== undefined && neck !== undefined && head > neck) skull = 3 * (head - neck);
    return {
      height,
      grip: (grip ?? height * 0.72) - ground,
      hipJoint: (hipJoint ?? height * 0.5) - ground,
      sole: Math.max(0, foot - ground),
      toeSole: Math.max(0, toes - ground),
      toe: span("leftFoot", "leftToes", 0.07),
      seatDrop: height * 0.05,
      thigh: span("leftUpperLeg", "leftLowerLeg", 0.23),
      shin: span("leftLowerLeg", "leftFoot", 0.23),
      upperArm: span("leftUpperArm", "leftLowerArm", 0.15),
      lowerArm: span("leftLowerArm", "leftHand", 0.14),
      palm: span("leftHand", "leftMiddleProximal", 0.038),
      head: head !== undefined ? Math.max(0.05 * height, Math.min(box.max.y - head, skull)) : 0.15 * height,
      hipWidth: pelvis && hipAt ? Math.abs(hipAt.x - pelvis.x) : 0.055 * height,
      hipDrop: pelvis && hipAt ? Math.max(0, pelvis.y - hipAt.y) : 0.03 * height,
    };
  }

  /**
   * Her lower lip, at rest, in the head bone's own frame: from the face's
   * "aa" (open mouth) shape, the middle of what moves down most as the mouth
   * opens (the lower lip), at the front of it. Without that shape, a point a
   * little below and in front of the head bone. Once, at load.
   */
  private measureLip(): void {
    const h = this.measure.height;
    const f = this.flip ? -1 : 1;
    this.lip.set(0, -MOUTH_DROP * h, f * MOUTH_OUT * h);
    const head = this.nodes[I.head];
    const aa = this.vrm.expressionManager?.expressions.find((e) => e.expressionName.toLowerCase() === "aa");
    if (!head || !aa) return;
    const shapes: { mesh: THREE.Mesh; move: THREE.BufferAttribute | THREE.InterleavedBufferAttribute }[] = [];
    let most = 0;
    for (const bind of aa.binds) {
      const { primitives, index } = bind as { primitives?: THREE.Mesh[]; index?: number };
      if (!primitives || index === undefined) continue;
      for (const mesh of primitives) {
        const move = mesh.geometry?.morphAttributes.position?.[index];
        if (!move) continue;
        shapes.push({ mesh, move });
        for (let i = 0; i < move.count; i++) most = Math.max(most, -move.getY(i));
      }
    }
    // Less than a millimetre in a metre and a half: no mouth shape to go by.
    if (!(most > 0.0005 * h)) return;
    head.updateWorldMatrix(true, false);
    const local = S.m.copy(head.matrixWorld).invert();
    let n = 0;
    let x = 0;
    let y = 0;
    let front = -Infinity;
    for (const { mesh, move } of shapes) {
      mesh.updateWorldMatrix(true, false);
      for (let i = 0; i < move.count; i++) {
        if (-move.getY(i) < 0.5 * most) continue;
        mesh.getVertexPosition(i, S.v).applyMatrix4(mesh.matrixWorld).applyMatrix4(local);
        x += S.v.x;
        y += S.v.y;
        front = Math.max(front, f * S.v.z);
        n++;
      }
    }
    if (n) this.lip.set(x / n, y / n, f * front);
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
    const mx = dx / this.ppm;
    const my = -dy / this.ppm;
    if (this.expecting) {
      // The move that goes with a pick-up or a drop: she stays where she is
      // on screen, so hair and clothes feel nothing. Any difference from the
      // anchor she was put on eases out.
      this.expecting = false;
      this.settle.set(this.expect.x + mx, this.expect.y + my);
      return;
    }
    this.moved.x += mx;
    this.moved.y += my;
    // The world moves with the window under a camera that follows it (see
    // swing()): she keeps her place, but hair and clothes feel the push.
    this.push.x += mx;
    this.push.y += my;
  }

  /** Moves the world by the window's recent moves so hair and clothes swing
   *  when she is carried, thrown or starts and stops walking. Spring bones
   *  trail in a steady move as if in a strong wind, so mostly changes of
   *  speed are passed on; jumps of the window (a fast throw, a ledge
   *  snapping into place) are smoothed and capped so they swing without
   *  flinging. */
  private swing(dt: number): void {
    const limit = 4 * this.measure.height;
    let vx = this.push.x / dt;
    let vy = this.push.y / dt;
    const speed = Math.sqrt(vx * vx + vy * vy);
    if (speed > limit) {
      vx *= limit / speed;
      vy *= limit / speed;
    }
    this.push.set(0, 0);
    const kc = 1 - Math.exp(-dt / 0.4);
    this.cruise.x += (vx - this.cruise.x) * kc;
    this.cruise.y += (vy - this.cruise.y) * kc;
    vx -= 0.85 * this.cruise.x;
    vy -= 0.85 * this.cruise.y;
    const k = 1 - Math.exp(-dt / 0.05);
    this.pushVel.x += (vx - this.pushVel.x) * k;
    this.pushVel.y += (vy - this.pushVel.y) * k;
    if (Math.abs(this.pushVel.x) + Math.abs(this.pushVel.y) < 1e-6) return;
    // Felt a little stronger than it is: at desktop speeds real cloth would
    // hardly stir, and a companion's hair and skirt should.
    const mx = SWING_GAIN * this.pushVel.x * dt;
    const my = SWING_GAIN * this.pushVel.y * dt;
    this.root.position.x += mx;
    this.root.position.y += my;
    this.cameraAt.x += mx;
    this.cameraAt.y += my;
    if (Math.abs(this.root.position.x) > 500 || Math.abs(this.root.position.y) > 500) {
      // Far from the origin precision suffers: recentre and settle the springs.
      this.cameraAt.x -= this.root.position.x;
      this.cameraAt.y -= this.root.position.y;
      this.root.position.set(0, 0, 0);
      this.pushVel.set(0, 0);
      this.cruise.set(0, 0);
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

  update(dt: number, motion: Motion): void {
    const step = Math.min(dt, 0.1);
    const target = targetPose(motion, this.lastLook, this.proportions, this.target);
    this.trackHead(target, motion, step);
    this.blend(target, motion.gesture, step);
    this.expressions(target, motion, step);
    this.swing(step);
    if (this.floor) {
      this.floor.position.y = this.floorY;
      this.floor.updateWorldMatrix(false, false);
    }
    this.vrm.update(step);
    this.anchor(target, step);
    this.renderer.render(this.scene, this.camera);
    const head = this.nodes[I.head];
    if (head) {
      head.getWorldPosition(S.v);
      S.v.y += this.measure.height * 0.07;
      this.headPoint.x = this.frame.width / 2 + (S.v.x - this.camera.position.x) * this.ppm;
      this.headPoint.y = this.frame.height / 2 - (S.v.y - this.camera.position.y) * this.ppm;
      this.headPoint.r = this.frame.character * 0.11;
    }
    this.item = motion.item ?? null;
    this.drawn = true;
  }

  private trackHead(target: PoseTarget, motion: Motion, dt: number): void {
    const head = this.nodes[I.head];
    if (!head) return;
    head.getWorldPosition(S.w);
    let turn = 0;
    let nod = 0;
    if (motion.look) {
      this.toWorld(motion.look, S.w.z + 0.9, S.v);
      const dx = S.v.x - S.w.x;
      const dy = S.v.y - S.w.y;
      const reach = this.measure.height * 0.6;
      this.lastLook.side = Math.max(-1, Math.min(1, dx / reach));
      this.lastLook.height = Math.atan2(dy + this.measure.height * 0.12, Math.abs(dx) + 0.01);
      // The head turns part of the way; the eyes do the rest.
      const k = target.headTrack;
      turn = Math.max(-0.8, Math.min(0.8, (Math.atan2(dx, 0.9) - this.yaw) * k));
      nod = Math.max(-0.35, Math.min(0.42, -Math.atan2(dy, Math.sqrt(dx * dx + 0.81)) * k));
    } else {
      // Look ahead, a little below the horizon.
      S.v.set(S.w.x + Math.sin(this.yaw) * 2, S.w.y - 0.1, S.w.z + 2);
      this.lastLook.side = 0;
      this.lastLook.height = 0;
    }
    if (target.gaze > 0) {
      // The pose looks elsewhere (away, down): the eyes go there instead.
      S.a.set(S.w.x + Math.sin(this.yaw) * 2 + target.gazeSide * 1.6, S.w.y - 0.1 - target.gazeDown * 1.2, S.w.z + 2);
      S.v.lerp(S.a, target.gaze);
    }
    // The eyes get there first, the head follows, the upper body turns a
    // little last; the head then turns back on the chest to stay on target.
    if (!this.eyeReady) {
      this.eyeAt.copy(S.v);
      this.eyeReady = true;
    } else this.eyeAt.lerp(S.v, 1 - Math.exp(-dt / 0.05));
    this.lookTarget.position.copy(this.eyeAt);
    const kh = 1 - Math.exp(-dt / 0.2);
    this.headTurn += (turn - this.headTurn) * kh;
    this.headNod += (nod - this.headNod) * kh;
    const chest = Math.max(-0.22, Math.min(0.22, 0.3 * turn));
    this.bodyTurn += (chest - this.bodyTurn) * (1 - Math.exp(-dt / 0.45));
    const t = this.headTurn - this.bodyTurn;
    addRotation(target, "neck", this.headNod * 0.35, t * 0.4, 0);
    addRotation(target, "head", this.headNod * 0.65, t * 0.6, 0);
    addRotation(target, "spine", 0, this.bodyTurn * 0.3, 0);
    addRotation(target, "chest", 0, this.bodyTurn * 0.35, 0);
    addRotation(target, "upperChest", 0, this.bodyTurn * 0.35, 0);
  }

  /** Writes a goal (in VRM 1.0 terms) mirrored for VRM 0.x rigs, eased by k. */
  private ease(index: number, goal: THREE.Quaternion, k: number): void {
    const node = this.nodes[index];
    if (!node) return;
    // VRM 0.x rigs face the other way: mirror the rotation.
    if (this.flip) goal.set(-goal.x, goal.y, -goal.z, goal.w);
    const q = this.current[index];
    q.slerp(goal, k);
    node.quaternion.copy(q);
  }

  private blend(target: PoseTarget, gesture: Gesture, dt: number): void {
    // Sitting down and getting up start slowly instead of snapping out of the
    // old pose, then follow at the pose's own pace.
    if (target.anchor !== this.restingOn) {
      this.restingOn = target.anchor;
      this.restingAge = 0;
    }
    this.restingAge += dt;
    const ramp = 0.25 + 0.75 * Math.min(1, this.restingAge / 0.4) ** 2;
    const k = 1 - Math.exp(-target.follow * ramp * dt);
    // Idle gestures start and end softly: the upper body sets off slowly.
    // Reactions (a pat, a reach) still answer at once.
    if (gesture !== this.gestureNow) {
      this.gestureNow = gesture;
      this.gestureAge = 0;
      this.softSwitch = target.soft || (this.wasSoft && gesture === "none");
    }
    this.wasSoft = target.soft;
    this.gestureAge += dt;
    const soft = this.softSwitch ? 0.3 + 0.7 * Math.min(1, this.gestureAge / 0.7) ** 2 : 1;
    const kUpper = soft < 1 ? 1 - Math.exp(-target.follow * ramp * soft * dt) : k;
    const rot = target.rot;
    const freeL = target.arms[0].mode !== ARM_ROTATE;
    const freeR = target.arms[1].mode !== ARM_ROTATE;
    // A hand turned to what it holds is set with its arm.
    const holdL = freeL && target.arms[0].hold > 0;
    const holdR = freeR && target.arms[1].hold > 0;
    for (let i = 0; i < POSE_BONES.length; i++) {
      if ((freeL && (i === I.leftUpperArm || i === I.leftLowerArm)) || (freeR && (i === I.rightUpperArm || i === I.rightLowerArm))) continue;
      if ((holdL && i === I.leftHand) || (holdR && i === I.rightHand)) continue;
      if (target.has[i]) S.q.setFromEuler(S.e.set(rot[i * 3], rot[i * 3 + 1], rot[i * 3 + 2], "XYZ"));
      else S.q.identity();
      this.ease(i, S.q, i === I.hips || i >= I.leftUpperLeg ? k : kUpper);
    }
    // Fingers curl toward the palm, the outer ones a little more, each as
    // the pose says or with the hand's curl; fanning turns the first joints aside.
    const digits = target.digits;
    for (const f of this.fingers) {
      const d = digits[f.side * 5 + f.finger + 1];
      const c = Number.isNaN(d) ? target.curl[f.side] : d;
      const sign = f.side === 0 ? -1 : 1;
      if (f.finger >= 0) {
        const fan = f.segment === 0 ? sign * target.spread[f.side] * FINGER_FAN[f.finger] : 0;
        S.e.set(0, fan, sign * c * SEGMENT_BEND[f.segment] * FINGER_SPREAD[f.finger]);
      }
      // The thumb folds in toward the palm from its root.
      else S.e.set(c * THUMB_DOWN[f.segment], -sign * c * THUMB_ACROSS[f.segment], 0);
      S.q.setFromEuler(S.e);
      if (this.flip) S.q.set(-S.q.x, S.q.y, -S.q.z, S.q.w);
      f.q.slerp(S.q, kUpper);
      f.node.quaternion.copy(f.q);
    }
    const h = this.measure.height;
    S.v.set(target.hips[0] * h, target.hips[1] * h, target.hips[2] * h);
    if (this.flip) S.v.set(-S.v.x, S.v.y, -S.v.z);
    this.hipsOffset.lerp(S.v, k);
    this.nodes[I.hips]?.position.copy(this.restHips).add(this.hipsOffset);
    this.yaw += (target.yaw - this.yaw) * (1 - Math.exp(-7 * dt));
    this.roll += (target.roll - this.roll) * (1 - Math.exp(-18 * dt));
    // A twirl follows the pose closely (it keeps the beat) the short way
    // round; when it stops, she turns back to the front gently.
    let turn = target.spin - this.spin;
    turn -= TAU * Math.round(turn / TAU);
    this.spin += turn * (1 - Math.exp(-(target.spin === 0 ? 6 : 30) * dt));
    if (this.spin > Math.PI) this.spin -= TAU;
    else if (this.spin < -Math.PI) this.spin += TAU;
    this.lift += (target.lift - this.lift) * k;
    this.vrm.scene.rotation.set(0, this.yaw + this.spin + (this.flip ? Math.PI : 0), 0);
    this.root.rotation.set(0, 0, this.roll);
    if (freeL || freeR) {
      // Aimed and reaching arms need the body where it is now.
      this.nodes[I.hips]?.updateWorldMatrix(true, true);
      if (freeL) this.solveArm(0, target.arms[0], kUpper);
      if (freeR) this.solveArm(1, target.arms[1], kUpper);
    }
  }

  /** Turns an arm goal into upper and lower arm rotations that bend the elbow like a hinge. */
  private solveArm(side: 0 | 1, goal: ArmGoal, k: number): void {
    const [upperI, lowerI] = ARM_BONES[side];
    const upper = this.nodes[upperI];
    const lower = this.nodes[lowerI];
    if (!upper || !lower || !upper.parent) return;
    const u = S.u;
    const l = S.l;
    if (goal.mode === ARM_AIM) {
      u.fromArray(goal.upper);
      l.fromArray(goal.lower);
    } else {
      // Two-bone IK toward a point near a body part, in the shoulder's frame.
      const mark = this.nodes[BONE_INDEX[goal.landmark]] ?? this.nodes[I.chest] ?? this.nodes[I.spine];
      if (!mark) return;
      this.reachPoint(mark, goal.offset, goal.axes, S.w);
      // On the way between two points (the table and her mouth).
      const mark2 = goal.blend > 0 ? this.nodes[BONE_INDEX[goal.landmark2]] : null;
      if (mark2) S.w.lerp(this.reachPoint(mark2, goal.offset2, goal.axes2, S.b), Math.min(1, goal.blend));
      upper.getWorldPosition(S.a);
      upper.parent.getWorldQuaternion(S.q).invert();
      // A palm that meets another's (0.1.63): on the spot on screen both reach for.
      if (goal.touch > 0) this.touchPoint(side, goal, S.q, S.w);
      const d = S.w.sub(S.a).applyQuaternion(S.q);
      if (this.flip) d.set(-d.x, d.y, -d.z);
      const a = this.measure.upperArm;
      const b = this.measure.lowerArm;
      if (goal.touch > 0) {
        // Exactly there when it can be; out of reach, straight toward it.
        const p = goal.pole;
        twoBone(d.x, d.y, d.z, a, b, p[0], p[1], p[2], LIMB);
        u.fromArray(LIMB, 0);
        l.fromArray(LIMB, 3);
        this.hinge(side, u, l, goal.twist, S.q, S.r);
        // The bones themselves along u and l, not their x axes.
        const [restU, restUInv, restLInv] = this.armRest[side];
        S.q.multiply(restUInv);
        S.r.premultiply(restU).multiply(restLInv);
        if (goal.hold > 0) this.holdHand(side, goal, S.q, S.r, k);
        this.ease(upperI, S.q, k);
        this.ease(lowerI, S.r, k);
        return;
      }
      const dist = Math.max(Math.abs(a - b) + 1e-3, Math.min((a + b) * 0.999, d.length()));
      d.normalize();
      const cosA = Math.max(-1, Math.min(1, (a * a + dist * dist - b * b) / (2 * a * dist)));
      // The elbow points along the pole, kept perpendicular to the reach.
      const n = S.n.fromArray(goal.pole);
      n.addScaledVector(d, -n.dot(d));
      if (n.lengthSq() < 1e-8) n.set(0, -1, 0).addScaledVector(d, -d.y);
      n.normalize();
      u.copy(d).multiplyScalar(cosA).addScaledVector(n, Math.sqrt(1 - cosA * cosA));
      l.copy(d).multiplyScalar(dist).addScaledVector(u, -a).normalize();
    }
    this.hinge(side, u, l, goal.twist, S.q, S.r);
    // (Before easing: it mirrors the goals in place for VRM 0.x rigs.)
    if (goal.hold > 0) this.holdHand(side, goal, S.q, S.r, k);
    this.ease(upperI, S.q, k);
    this.ease(lowerI, S.r, k);
  }

  /**
   * A palm meeting another companion's (0.1.63): moves the wrist target
   * `out` (world) `goal.touch` of the way to where the palm's middle lands
   * on `goal.touchX`, `goal.touchY` (window CSS pixels), facing `goal.palm`
   * with the fingers along `goal.palmFingers` (screen terms), and turns the
   * hand so by as much (through `hold`). `toShoulder` takes world
   * directions into the shoulder's frame.
   */
  private touchPoint(side: 0 | 1, goal: ArmGoal, toShoulder: THREE.Quaternion, out: THREE.Vector3): void {
    const h = this.measure.height;
    const hips = this.nodes[I.hips];
    const z = (hips ? hips.matrixWorld.elements[14] : 0) + goal.touchZ * h;
    S.tp.x = goal.touchX;
    S.tp.y = goal.touchY;
    const at = this.toWorld(S.tp, z, S.tv);
    // Screen terms are world terms: the camera looks straight down -z.
    const n = goal.palm;
    const f = goal.palmFingers;
    wristFor(at.x, at.y, at.z, n[0], n[1], n[2], f[0], f[1], f[2], PALM_ALONG * this.measure.palm, PALM_OUT * h, PALM);
    const w = Math.min(1, goal.touch);
    at.set(PALM[0], PALM[1], PALM[2]);
    out.lerp(at, w);
    // The hand: its thumb side and fingers, in the shoulder's frame (VRM 1.0 terms).
    thumbFor(side, PALM[3], PALM[4], PALM[5], PALM[6], PALM[7], PALM[8], PALM, 9);
    const flip = this.flip ? -1 : 1;
    S.tv.set(PALM[9], PALM[10], PALM[11]).applyQuaternion(toShoulder);
    goal.holdDir[0] = flip * S.tv.x;
    goal.holdDir[1] = S.tv.y;
    goal.holdDir[2] = flip * S.tv.z;
    S.tv.set(PALM[6], PALM[7], PALM[8]).applyQuaternion(toShoulder);
    goal.holdFingers[0] = flip * S.tv.x;
    goal.holdFingers[1] = S.tv.y;
    goal.holdFingers[2] = flip * S.tv.z;
    goal.hold = w;
  }

  /**
   * Turns a hand so what it holds points along `goal.holdDir` and its
   * fingers about along `goal.holdFingers` (body space, VRM 1.0 terms),
   * mixed with the wrist's own rotation by `goal.hold`, below the arm's goal
   * rotations `upper` and `lower`.
   */
  private holdHand(side: 0 | 1, goal: ArmGoal, upper: THREE.Quaternion, lower: THREE.Quaternion, k: number): void {
    const u = S.hu.fromArray(goal.holdDir);
    if (u.lengthSq() < 1e-10) return;
    u.normalize();
    const f = S.hf.fromArray(goal.holdFingers);
    f.addScaledVector(u, -f.dot(u));
    if (f.lengthSq() < 1e-8) f.set(0, 0, 1).addScaledVector(u, -u.z);
    if (f.lengthSq() < 1e-8) f.set(1, 0, 0).addScaledVector(u, -u.x);
    f.normalize();
    const n = S.hn.crossVectors(f, u);
    // At rest the fingers point along ±x (out of each side) and the thumb
    // side forward (+z): the rotation that takes those onto f and u.
    const s = side === 0 ? 1 : -1;
    S.hr.set(s, 0, 0, 0, 0, 0, 1, 0, 0, -s, 0, 0, 0, 0, 0, 1);
    S.hm.makeBasis(f, u, n).multiply(S.hr);
    S.hq.setFromRotationMatrix(S.hm);
    // Below the arm: (upper · lower)⁻¹ · that.
    S.hw.copy(upper).multiply(lower).invert();
    S.hq.premultiply(S.hw);
    const handI = ARM_BONES[side][2];
    const rot = this.target.rot;
    if (this.target.has[handI]) S.hw.setFromEuler(S.e.set(rot[handI * 3], rot[handI * 3 + 1], rot[handI * 3 + 2], "XYZ"));
    else S.hw.identity();
    S.hw.slerp(S.hq, Math.min(1, goal.hold));
    this.ease(handI, S.hw, k);
  }

  /** A point `offset` (heights, VRM 1.0 terms) from a bone, in its own frame or along another bone's axes, in world space. */
  private reachPoint(mark: THREE.Object3D, offset: Float64Array, axesBone: BoneName | null, out: THREE.Vector3): THREE.Vector3 {
    const h = this.measure.height;
    S.v.set(offset[0] * h, offset[1] * h, offset[2] * h);
    if (this.flip) S.v.set(-S.v.x, S.v.y, -S.v.z);
    // The offset lies in the landmark's own frame, or in another bone's
    // (a point by her other elbow, measured along her chest).
    const axes = axesBone ? this.nodes[BONE_INDEX[axesBone]] ?? mark : mark;
    axes.getWorldQuaternion(S.q);
    S.v.applyQuaternion(S.q);
    return mark.getWorldPosition(out).add(S.v);
  }

  /**
   * Rotations (VRM 1.0 terms) that point the upper arm along `u` and the
   * forearm along `l`, with the elbow bending only about the upper arm's own
   * hinge axis, then rolling the forearm by `twist`.
   */
  private hinge(side: 0 | 1, u: THREE.Vector3, l: THREE.Vector3, twist: number, upperOut: THREE.Quaternion, lowerOut: THREE.Quaternion): void {
    const s = side === 0 ? 1 : -1;
    const bend = Math.acos(Math.max(-1, Math.min(1, u.dot(l))));
    // Hinge axis from the bend; for a nearly straight arm, from the shortest
    // turn out of the rest pose, so the arm never spins.
    const y = S.y.crossVectors(l, u).multiplyScalar(s);
    S.x.copy(REST_X).multiplyScalar(s);
    upperOut.setFromUnitVectors(S.x, u);
    const fallback = S.z.copy(UP).applyQuaternion(upperOut);
    const w = y.lengthSq() > 1e-10 ? Math.min(1, Math.max(0, (bend - 0.04) / 0.3)) : 0;
    if (w > 0) y.normalize();
    y.multiplyScalar(w).addScaledVector(fallback, 1 - w);
    y.addScaledVector(u, -y.dot(u)).normalize();
    // Basis: the bone's rest x axis maps onto ±u, its y onto the hinge.
    const x = S.x.copy(u).multiplyScalar(s);
    const z = S.z.crossVectors(x, y);
    upperOut.setFromRotationMatrix(S.m.makeBasis(x, y, z));
    lowerOut.setFromAxisAngle(AXIS_Y, -s * bend);
    if (twist) lowerOut.multiply(S.t.setFromAxisAngle(AXIS_X, twist));
  }

  private expressions(target: PoseTarget, motion: Motion, dt: number): void {
    const manager = this.vrm.expressionManager;
    if (!manager) return;
    // Blink every few seconds, now and then a quick double blink: the lids
    // close fast and open a little slower.
    this.blinkIn -= dt;
    if (this.blinkT < 0 && this.blinkIn <= 0) {
      this.blinkT = 0;
      this.blinkAgain = !this.blinkAgain && Math.random() < 0.25;
      this.blinkIn = this.blinkAgain ? 0.2 : 1.8 + Math.random() * 4.2;
    }
    let blink = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const u = this.blinkT;
      blink = u < 0.055 ? Math.sin((u / 0.055) * Math.PI * 0.5) : Math.cos(Math.min(1, (u - 0.055) / 0.1) * Math.PI * 0.5);
      if (u >= 0.155) this.blinkT = -1;
    }
    const face = target.face;
    const w = this.faceWeights;
    // A wink holds one eye shut: no blinking meanwhile. Without wink
    // expressions she smiles instead.
    const wink = Math.max(face[FACE_INDEX.blinkLeft], face[FACE_INDEX.blinkRight]);
    const smile = this.hasWink ? face[FACE_INDEX.happy] : Math.max(face[FACE_INDEX.happy], wink);
    blink = Math.max(blink * (1 - wink), face[FACE_INDEX.blink]);
    // Smiles already close or narrow the eyes; blinking on top pushes the lids
    // through the eyeballs on many models.
    const narrowed = Math.min(1, w[FACE_INDEX.happy] + 0.5 * w[FACE_INDEX.relaxed]);
    blink *= 1 - narrowed;
    if (motion.eyesClosed && narrowed < 0.5) blink = 1;
    const kFace = 1 - Math.exp(-11 * dt);
    const kMouth = 1 - Math.exp(-24 * dt);
    for (let i = 0; i < FACE.length; i++) {
      const name = FACE[i];
      let want = name === "blink" ? blink : name === "happy" ? smile : face[i];
      // No surprised face: open the mouth instead.
      if (name === "oh" && !this.hasSurprised) want = Math.max(want, 0.55 * face[FACE_INDEX.surprised]);
      w[i] = name === "blink" ? want : w[i] + (want - w[i]) * (MOUTH.has(name) ? kMouth : kFace);
      // Sharing the blink's expressions: a wink must not cancel the blink.
      const value = this.blinkPair && (name === "blinkLeft" || name === "blinkRight") ? Math.max(w[i], w[FACE_INDEX.blink]) : w[i];
      for (const n of this.faceNames[i]) manager.setValue(n, value);
    }
    this.paint(w[FACE_INDEX.blush]);
  }

  /** Places the camera so the anchored feature sits on the window's anchor. */
  private anchor(target: PoseTarget, dt: number): void {
    const kind = target.anchor;
    // feature() reads only normalized bones; render() updates the rest.
    const hips = this.nodes[I.hips];
    if (hips) hips.updateWorldMatrix(true, true);
    else this.vrm.scene.updateMatrixWorld(true);
    const goal = this.goalFor(kind, S.goal);
    // Off the ground (a hop) she rises above the anchor; the floor stays.
    const lift = kind === "grip" ? 0 : this.lift * this.measure.height;
    goal.y -= lift;
    // The feature (world) is in S.v: on the ground, it is the floor.
    const ground = kind === "feet" || kind === "floor";
    this.floorY = ground ? S.v.y - lift + 0.004 : NO_FLOOR;
    this.clip.constant = ground ? -(S.v.y - lift - 0.006) : -NO_FLOOR;
    if (this.expecting) {
      // The window did not move after a pick-up or drop after all: keep her
      // still and ease onto the anchor.
      this.expecting = false;
      this.settle.copy(this.expect);
    }
    if (!this.cameraReady) {
      this.settle.set(0, 0);
      this.settleVel.set(0, 0);
      this.cameraReady = true;
    } else {
      if (kind !== this.lastAnchor) {
        // Switching what rests on the anchor (feet to seat, seat to grip…):
        // keep her still on screen, wherever the brain moved the window,
        // then ease onto the new anchor.
        this.settle.set(this.cameraAt.x + this.moved.x - goal.x, this.cameraAt.y + this.moved.y - goal.y);
        if (kind === "grip" || this.lastAnchor === "grip") {
          // Picked up or let go: right after this frame the brain moves the
          // window up by grip (less the seat when seated) or down by grip, in
          // rest-pose units. Show her where that move will leave her; carry()
          // corrects for any other move.
          this.expect.copy(this.settle);
          this.expecting = true;
          const h = this.measure.height;
          const lift = kind === "grip" ? (this.lastAnchor === "feet" ? this.grip : this.grip - this.seat) : -this.grip;
          this.settle.y += lift * h;
          this.settleVel.set(0, 0);
        }
      }
      // A critically damped spring: she starts moving gently (sitting down,
      // getting up) and arrives without overshooting.
      const ω = Math.max(6.5, target.follow);
      const decay = Math.exp(-ω * dt);
      const sx = this.settle.x;
      const sy = this.settle.y;
      const vx = this.settleVel.x;
      const vy = this.settleVel.y;
      this.settle.set((sx + (vx + ω * sx) * dt) * decay, (sy + (vy + ω * sy) * dt) * decay);
      this.settleVel.set((vx - ω * (vx + ω * sx) * dt) * decay, (vy - ω * (vy + ω * sy) * dt) * decay);
    }
    this.lastAnchor = kind;
    this.moved.set(0, 0);
    this.cameraAt.copy(goal).add(this.settle);
    this.camera.position.set(this.cameraAt.x, this.cameraAt.y, 20);
    this.camera.lookAt(this.cameraAt.x, this.cameraAt.y, 0);
  }

  /** Camera position that puts the feature on the window's anchor. */
  private goalFor(kind: Anchor, out: THREE.Vector2): THREE.Vector2 {
    const f = this.feature(kind, S.v);
    return out.set(
      f.x - (this.frame.anchor.x - this.frame.width / 2) / this.ppm,
      f.y + (this.frame.anchor.y - this.frame.height / 2) / this.ppm,
    );
  }

  private feature(kind: Anchor, out: THREE.Vector3): THREE.Vector3 {
    const n = this.nodes;
    if (kind === "grip") {
      const grip = n[I.upperChest] ?? n[I.chest] ?? n[I.neck];
      if (grip) return out.setFromMatrixPosition(grip.matrixWorld);
    }
    const hips = n[I.hips];
    if (hips) {
      out.setFromMatrixPosition(hips.matrixWorld);
      // Across, where the hips would be without the pose's offset: a pose
      // that sways her hips over planted feet keeps the feet in place.
      if (hips.parent) out.x = this.restAt.copy(this.restHips).applyMatrix4(hips.parent.matrixWorld).x;
    } else out.set(0, 0, 0);
    const l = n[I.leftUpperLeg];
    const r = n[I.rightUpperLeg];
    let seat = out.y - this.measure.seatDrop;
    if (l && r) seat = (l.matrixWorld.elements[13] + r.matrixWorld.elements[13]) / 2 - this.measure.seatDrop;
    if (kind === "seat") return out.setY(seat);
    // The lowest of heels and toes, each by its height above the ground at rest.
    let soles = Infinity;
    for (const [foot, toes] of FEET) {
      const f = n[foot];
      if (f) soles = Math.min(soles, f.matrixWorld.elements[13] - this.measure.sole);
      const t = n[toes];
      if (t) soles = Math.min(soles, t.matrixWorld.elements[13] - this.measure.toeSole);
    }
    if (soles === Infinity) soles = out.y - this.measure.height * 0.5;
    return out.setY(kind === "floor" ? Math.min(seat, soles) : soles);
  }

  hit(point: Point): boolean {
    const gl = this.renderer.getContext();
    const x = Math.round(point.x * this.ratio);
    const y = Math.round((this.frame.height - point.y) * this.ratio);
    if (x < 0 || y < 0 || x >= gl.drawingBufferWidth || y >= gl.drawingBufferHeight) return false;
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.pixel);
    return this.pixel[3] > 24;
  }

  head(): { x: number; y: number; r: number } {
    return this.headPoint;
  }

  /**
   * Meals (0.1.62): her hands' grips (her own left and right hand, wherever
   * they are on screen) and her mouth, in window CSS pixels, from the last
   * frame; null before the first one. Each angle is the way what that hand
   * holds leans (radians, 0 pointing right, the y axis down the screen): a
   * fork, spoon or chopsticks point out of the fist on the thumb's side; a
   * cup, held by its handle, stands up along the thumb with its body on the
   * palm's side (0 upright with the body to the right of the grip, π upright
   * with it to the left). `mouth` is her lower lip (measureLip), `turn` how
   * far her face is turned toward screen right (the sine of it: -1 … 1). The
   * object is reused frame to frame; nothing is drawn here.
   */
  hands(): { left: Point; right: Point; leftAngle: number; rightAngle: number; mouth: Point; turn: number } | null {
    if (!this.drawn) return null;
    const out = this.handsOut;
    const h = this.measure.height;
    const cup = this.item === "cup" || this.item === "mug" || this.item === "teacup";
    for (let side = 0; side < 2; side++) {
      const bones = this.gripBones[side];
      const at = side === 0 ? out.left : out.right;
      if (!bones) {
        const hand = this.nodes[side === 0 ? I.leftHand : I.rightHand];
        if (hand) this.toScreen(S.v.setFromMatrixPosition(hand.matrixWorld), at);
        continue;
      }
      // Along the fingers, across the knuckles (little finger to index), and
      // out of the palm.
      S.a.setFromMatrixPosition(bones.hand.matrixWorld);
      S.b.setFromMatrixPosition(bones.middle.matrixWorld);
      S.x.subVectors(S.b, S.a).normalize();
      S.y.setFromMatrixPosition(bones.index.matrixWorld).sub(S.z.setFromMatrixPosition(bones.little.matrixWorld)).normalize();
      if (side === 0) S.n.crossVectors(S.x, S.y);
      else S.n.crossVectors(S.y, S.x);
      S.n.normalize();
      // The grip: in the curled fingers, a little in from the knuckles.
      S.v.lerpVectors(S.a, S.b, 0.85).addScaledVector(S.n, 0.012 * h);
      this.toScreen(S.v, at);
      let angle: number;
      if (cup) {
        // Up the thumb, seen a little from the front so a cup held toward
        // the camera still stands up; the body on the palm's side.
        const ux = S.y.x;
        const uy = S.y.y + 0.25;
        const s = this.cupSide;
        if (S.n.x > 0.2) s[side] = 1;
        else if (S.n.x < -0.2) s[side] = -1;
        angle = Math.atan2(-uy, ux) + (s[side] * Math.PI) / 2;
      } else {
        // Out of the fist past the thumb, leaning a little the way the fingers point.
        S.u.copy(S.y).addScaledVector(S.x, 0.1);
        angle = Math.atan2(-S.u.y, S.u.x);
      }
      if (side === 0) out.leftAngle = angle;
      else out.rightAngle = angle;
    }
    const head = this.nodes[I.head];
    if (head) {
      // Her lower lip, and which way her face points (VRM 0.x rigs face the other way).
      this.toScreen(S.v.copy(this.lip).applyMatrix4(head.matrixWorld), out.mouth);
      out.turn = S.u.set(0, 0, this.flip ? -1 : 1).transformDirection(head.matrixWorld).x;
    }
    return out;
  }

  /** A world point to window CSS pixels, as of the last frame. */
  private toScreen(v: THREE.Vector3, out: Point): void {
    out.x = this.frame.width / 2 + (v.x - this.camera.position.x) * this.ppm;
    out.y = this.frame.height / 2 - (v.y - this.camera.position.y) * this.ppm;
  }

  dispose(): void {
    if (this.blush) {
      this.blush[0].material.map?.dispose();
      for (const c of this.blush) c.material.dispose();
    }
    VRMUtils.deepDispose(this.vrm.scene);
    this.renderer.dispose();
  }
}
