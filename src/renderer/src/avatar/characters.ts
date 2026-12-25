import type { AvatarId } from "@shared/settings";
import {
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Pose } from "./pose";

/** A character is about 2 units tall, stands on 0, and looks toward +z. */
export interface Character {
  root: Group;
  /** The middle of its head, for when there is only room for that. */
  headHeight: number;
  apply(pose: Pose): void;
  /** From the palette. */
  setColors(main: Color, second: Color): void;
}

/** To add a character, build it here and name it in shared/settings.ts. */
export const BUILDERS: Record<AvatarId, () => Character> = { robot, cat };

const matte = (color: string, roughness = 0.45) => new MeshStandardMaterial({ color, roughness });

function add(parent: Object3D, geometry: Mesh["geometry"], material: MeshStandardMaterial) {
  const mesh = new Mesh(geometry, material);
  parent.add(mesh);
  return mesh;
}

/** The parts every character has. */
function skeleton(shoulders: { x: number; y: number }, neck: number) {
  const root = new Group();
  const body = new Group();
  const head = new Group();
  head.position.y = neck;
  const [left, right] = [-1, 1].map((side) => {
    const arm = new Group();
    arm.position.set(side * shoulders.x, shoulders.y, 0);
    body.add(arm);
    return arm;
  }) as [Group, Group];
  body.add(head);
  root.add(body);
  const apply = (pose: Pose) => {
    root.position.y = pose.lift;
    root.rotation.y = pose.spin;
    body.rotation.set(pose.leanForward, 0, pose.leanSideways);
    body.scale.set(1 - pose.stretch / 2, 1 + pose.stretch, 1 - pose.stretch / 2);
    head.rotation.set(pose.headDown, pose.headTurn, pose.headTilt);
    // Arms swing out sideways, and stop short of the head.
    left.rotation.z = -0.15 - pose.leftArm * 2.5;
    right.rotation.z = 0.15 + pose.rightArm * 2.5;
  };
  return { root, body, head, arms: [left, right] as const, apply };
}

/** Two eyes and a mouth. Its origin is between the eyes. */
function makeFace(
  parent: Object3D,
  material: MeshStandardMaterial,
  size: {
    apart: number;
    eye: number;
    mouth: number;
    /** Eyes on a round head look outward. */ outward: number;
  },
) {
  const face = new Group();
  parent.add(face);
  const eyes = [-1, 1].map((side) => {
    const eye = new Group();
    eye.position.x = side * size.apart;
    eye.rotation.y = side * size.outward;
    const open = add(eye, new CapsuleGeometry(size.eye, size.eye * 0.9, 6, 16), material);
    open.scale.z = 0.35;
    const smiling = add(
      eye,
      new TorusGeometry(size.eye * 1.15, size.eye * 0.34, 8, 20, Math.PI),
      material,
    );
    smiling.position.y = -size.eye * 0.4;
    face.add(eye);
    return { eye, open, smiling };
  });
  const lips = add(
    face,
    new TorusGeometry(size.eye * 0.95, size.eye * 0.24, 8, 20, Math.PI),
    material,
  );
  const mouth = add(face, new SphereGeometry(size.eye * 0.9, 16, 12), material);
  lips.position.y = mouth.position.y = -size.mouth;
  const reach = size.eye * 0.55;
  const apply = (pose: Pose) => {
    face.position.x = pose.lookX * reach;
    face.position.y = pose.lookY * reach;
    const joyful = pose.joy > 0.5;
    for (const { open, smiling } of eyes) {
      open.visible = !joyful;
      smiling.visible = joyful;
      open.scale.y = Math.max(0.1, pose.eyes);
    }
    const talking = pose.mouth > 0.08;
    mouth.visible = talking;
    lips.visible = !talking;
    mouth.scale.set(1, Math.max(0.15, pose.mouth), 0.35);
    // The arc is the top half of a ring, so a smile is upside down.
    const curve = Math.abs(pose.smile) < 0.15 ? 0.15 : pose.smile;
    lips.scale.y = -curve * 0.8;
  };
  return { face, apply };
}

function robot(): Character {
  const { root, body, head, arms, apply } = skeleton({ x: 0.47, y: 0.86 }, 1.06);
  const shell = matte("#dbe3f0", 0.32);
  const joint = matte("#c5cbd6", 0.5);
  const paint = matte("#ffffff", 0.35);
  const screen = matte("#12151d", 0.18);
  const light = new MeshStandardMaterial({ color: "#000000" });
  const lamp = new MeshStandardMaterial({ color: "#000000" });

  const torso = add(body, new SphereGeometry(0.46, 40, 28), shell);
  torso.scale.set(1, 1.12, 0.88);
  torso.position.y = 0.6;
  const belt = add(body, new TorusGeometry(0.45, 0.045, 12, 48), paint);
  belt.rotation.x = Math.PI / 2;
  belt.scale.y = 0.88;
  belt.position.y = 0.5;
  const badge = add(body, new SphereGeometry(0.09, 20, 14), lamp);
  badge.scale.z = 0.4;
  badge.position.set(0, 0.79, 0.385);
  const neck = add(body, new CylinderGeometry(0.14, 0.17, 0.16, 20), joint);
  neck.position.y = 1.08;

  for (const arm of arms) {
    const upper = add(arm, new CapsuleGeometry(0.085, 0.3, 6, 16), paint);
    upper.position.y = -0.2;
    const hand = add(arm, new SphereGeometry(0.125, 20, 14), shell);
    hand.position.y = -0.44;
  }

  const skull = add(head, new RoundedBoxGeometry(1.22, 0.86, 0.8, 6, 0.32), shell);
  skull.position.y = 0.46;
  const visor = add(head, new RoundedBoxGeometry(0.98, 0.6, 0.2, 5, 0.1), screen);
  visor.position.set(0, 0.45, 0.33);
  for (const side of [-1, 1]) {
    const ear = add(head, new CylinderGeometry(0.17, 0.17, 0.12, 24), paint);
    ear.rotation.z = Math.PI / 2;
    ear.position.set(side * 0.64, 0.45, 0);
  }
  const stalk = add(head, new CylinderGeometry(0.022, 0.03, 0.2, 10), joint);
  stalk.position.y = 0.96;
  const bulb = add(head, new SphereGeometry(0.085, 20, 14), lamp);
  bulb.position.y = 1.1;
  const mount = new Group();
  mount.position.set(0, 0.5, 0.435);
  head.add(mount);
  const face = makeFace(mount, light, { apart: 0.22, eye: 0.075, mouth: 0.17, outward: 0 });

  return {
    root,
    headHeight: 1.6,
    apply: (pose) => {
      apply(pose);
      face.apply(pose);
      lamp.emissiveIntensity = 0.25 + pose.glow * 1.1;
      bulb.scale.setScalar(0.9 + pose.glow * 0.3);
    },
    setColors: (main, second) => {
      paint.color.copy(main);
      lamp.emissive.copy(second);
      // Bright enough to read on the dark screen, in any palette.
      light.emissive.copy(main).lerp(new Color("#ffffff"), 0.6);
    },
  };
}

function cat(): Character {
  const { root, body, head, arms, apply } = skeleton({ x: 0.33, y: 0.74 }, 0.92);
  const fur = matte("#ffffff", 0.75);
  const cream = matte("#fbf6ee", 0.8);
  const pink = matte("#f2a7b0", 0.7);
  const ink = matte("#20222a", 0.25);
  const collar = matte("#ffffff", 0.5);
  const brass = matte("#f0c14b", 0.3);

  const torso = add(body, new SphereGeometry(0.44, 40, 28), fur);
  torso.scale.set(1, 1.2, 0.9);
  torso.position.y = 0.5;
  const belly = add(body, new SphereGeometry(0.33, 32, 24), cream);
  belly.scale.set(1, 1.2, 0.6);
  belly.position.set(0, 0.46, 0.235);
  for (const side of [-1, 1]) {
    const foot = add(body, new SphereGeometry(0.17, 20, 14), cream);
    foot.scale.set(1, 0.65, 1.35);
    foot.position.set(side * 0.24, 0.1, 0.26);
  }
  for (const arm of arms) {
    const upper = add(arm, new CapsuleGeometry(0.095, 0.2, 6, 16), fur);
    upper.position.y = -0.16;
    const paw = add(arm, new SphereGeometry(0.115, 20, 14), cream);
    paw.position.y = -0.33;
  }
  const band = add(body, new TorusGeometry(0.27, 0.05, 12, 40), collar);
  band.rotation.x = Math.PI / 2;
  band.position.y = 0.93;
  const bell = add(body, new SphereGeometry(0.075, 18, 12), brass);
  bell.position.set(0, 0.87, 0.31);
  const tail = new Group();
  tail.position.set(0.12, 0.28, -0.32);
  body.add(tail);
  const curl = add(tail, new TorusGeometry(0.34, 0.075, 12, 28, Math.PI * 0.95), fur);
  curl.position.set(0.34, 0, 0);
  curl.rotation.z = Math.PI;
  const tip = add(tail, new SphereGeometry(0.09, 16, 12), cream);
  tip.position.set(0.68, 0.03, 0);

  const skull = add(head, new SphereGeometry(0.58, 44, 32), fur);
  skull.scale.set(1.08, 0.88, 0.92);
  skull.position.y = 0.46;
  const ears = [-1, 1].map((side) => {
    const ear = new Group();
    ear.position.set(side * 0.36, 0.86, 0);
    const outer = add(ear, new ConeGeometry(0.2, 0.36, 24), fur);
    outer.scale.z = 0.6;
    const inner = add(ear, new ConeGeometry(0.12, 0.24, 20), pink);
    inner.scale.z = 0.4;
    inner.position.set(0, -0.02, 0.085);
    head.add(ear);
    return { ear, side };
  });
  const muzzle = add(head, new SphereGeometry(0.23, 28, 20), cream);
  muzzle.scale.set(1.15, 0.72, 0.6);
  muzzle.position.set(0, 0.32, 0.45);
  const nose = add(head, new SphereGeometry(0.045, 14, 10), pink);
  nose.scale.set(1.3, 0.8, 0.8);
  nose.position.set(0, 0.42, 0.58);
  for (const side of [-1, 1]) {
    for (const row of [-1, 0, 1]) {
      const whisker = add(head, new CylinderGeometry(0.008, 0.008, 0.3, 6), ink);
      whisker.position.set(side * 0.44, 0.33 + row * 0.055, 0.42);
      whisker.rotation.set(0, side * 0.5, Math.PI / 2 + side * row * 0.16);
    }
  }
  const mount = new Group();
  mount.position.set(0, 0.53, 0.48);
  head.add(mount);
  const face = makeFace(mount, ink, { apart: 0.24, eye: 0.078, mouth: 0.235, outward: 0.42 });
  // The muzzle stands out from the rest of the face.
  for (const part of face.face.children.slice(2)) part.position.z = 0.115;

  return {
    root,
    headHeight: 1.42,
    apply: (pose) => {
      apply(pose);
      face.apply(pose);
      tail.rotation.z = pose.leanSideways * 2 + (pose.leftArm - 0.08) * 0.8 + pose.lift * 3;
      // The ears stand up when it listens, and droop when it is sad.
      for (const { ear, side } of ears) {
        ear.rotation.z = side * (-0.5 + Math.min(1, pose.glow) * 0.4);
      }
    },
    setColors: (main, second) => {
      fur.color.copy(main);
      collar.color.copy(second);
    },
  };
}
