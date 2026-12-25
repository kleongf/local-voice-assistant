import type { AvatarId } from "@shared/settings";
import {
  CanvasTexture,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  WebGLRenderer,
} from "three";
import { BUILDERS, type Character } from "./characters";
import type { Mood } from "./mood";
import {
  approach,
  CLICK_REACTIONS,
  type Pose,
  poseFor,
  type Reaction,
  REACTION_SECONDS,
} from "./pose";

/*
 * The models use the same graphics chip, so the avatar draws as little as it
 * can: fewer frames while the model works, and none at all when nothing is
 * going on or the app is in the background.
 */
const FRAMES_PER_SECOND = 30;
const FRAMES_PER_SECOND_WHILE_BUSY = 15;
const SLEEP_AFTER = 45;
/** Long enough to finish a movement. */
const SETTLE_SECONDS = 2;

/** Narrower than this, only the head is shown. */
const HEAD_ONLY_BELOW = 100;

export class Stage {
  private readonly canvas = document.createElement("canvas");
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(26, 1, 0.1, 30);
  private readonly turntable = new Group();
  private readonly dots: Mesh<SphereGeometry, MeshBasicMaterial>[] = [];
  private readonly shadow: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly resizes = new ResizeObserver(() => this.resize());
  private readonly themes = new MutationObserver(() => this.readPalette());
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)");
  private readonly listening = new AbortController();

  private character!: Character;
  private characterId: AvatarId | null = null;
  private pose!: Pose;
  private mood: Mood = "loading";
  private level = 0;
  private pointer = { x: 0, y: 0 };
  /** In the window. Unknown until it moves. */
  private pointerAt: { x: number; y: number } | null = null;
  private reaction: { name: Reaction; at: number } | null = null;
  private clicks = 0;
  /** From dragging. It turns back when let go. */
  private turn = 0;
  private dragging = false;
  private focused = document.hasFocus();
  private lastEvent = performance.now();
  private lastFrame = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;

  /** Throws if there is no WebGL. */
  constructor(character: AvatarId) {
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
    });
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";

    // Two plain lights. Reflections would look a little richer, but preparing
    // them holds up the window while it opens.
    const sun = new DirectionalLight("#ffffff", 2.1);
    sun.position.set(-2, 4, 5);
    const sky = new HemisphereLight("#ffffff", "#8f96a8", 2.1);
    this.scene.add(sun, sky, this.turntable);

    for (const place of [0, 1, 2]) {
      const dot = new Mesh(
        new SphereGeometry(0.055 + place * 0.02, 16, 12),
        new MeshBasicMaterial({ transparent: true }),
      );
      dot.position.set(0.62 + place * 0.17, 1.95 + place * 0.12, 0.1);
      this.dots.push(dot);
      this.scene.add(dot);
    }
    this.shadow = new Mesh(
      new PlaneGeometry(1.5, 0.75),
      new MeshBasicMaterial({ map: softCircle(), transparent: true, depthWrite: false }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = -0.08;
    this.scene.add(this.shadow);

    this.setCharacter(character);
    this.themes.observe(document.documentElement, { attributes: true });
    const { signal } = this.listening;
    window.addEventListener("pointermove", this.onPointer, { signal, passive: true });
    window.addEventListener("focus", () => this.setFocused(true), { signal });
    window.addEventListener("blur", () => this.setFocused(false), { signal });
    this.still.addEventListener("change", () => this.wake(), { signal });
    // three.js draws again by itself only when asked to.
    this.canvas.addEventListener("webglcontextrestored", () => this.wake(), { signal });
  }

  /** Move to another place in the window. */
  attach(place: HTMLElement): void {
    this.resizes.disconnect();
    place.append(this.canvas);
    this.resizes.observe(place);
    this.resize();
  }

  /** Leave a place, unless the stage has already moved on. */
  detach(place: HTMLElement): void {
    if (this.canvas.parentElement !== place) return;
    this.resizes.disconnect();
    this.canvas.remove();
    this.rest();
  }

  setCharacter(id: AvatarId): void {
    if (id === this.characterId) return;
    if (this.characterId) free(this.turntable);
    this.characterId = id;
    this.character = BUILDERS[id]();
    this.turntable.add(this.character.root);
    this.pose = this.target(performance.now());
    this.readPalette();
    this.resize();
  }

  setMood(mood: Mood): void {
    if (mood === this.mood) return;
    // A finished answer is a small success.
    if (this.mood === "answering" && mood === "idle") this.play("cheer");
    this.mood = mood;
    this.wake();
  }

  setLevel(level: number): void {
    this.level = level;
  }

  poke(): void {
    this.play(CLICK_REACTIONS[this.clicks++ % CLICK_REACTIONS.length]!);
  }

  drag(pixels: number): void {
    this.dragging = true;
    this.turn += pixels * 0.012;
    this.wake();
  }

  drop(): void {
    this.dragging = false;
    // The short way back.
    this.turn = Math.atan2(Math.sin(this.turn), Math.cos(this.turn));
    this.wake();
  }

  dispose(): void {
    this.rest();
    this.listening.abort();
    this.resizes.disconnect();
    this.themes.disconnect();
    free(this.scene);
    this.renderer.dispose();
    // Otherwise the memory stays in use until the garbage collector runs.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  private play(name: Reaction): void {
    this.reaction = { name, at: performance.now() };
    this.wake();
  }

  private setFocused(focused: boolean): void {
    this.focused = focused;
    this.wake();
  }

  private readonly onPointer = ({ clientX, clientY }: PointerEvent): void => {
    this.pointerAt = { x: clientX, y: clientY };
    this.aim();
    this.wake();
  };

  /** Look at the pointer, from wherever the avatar is now. */
  private aim(): void {
    if (!this.pointerAt) return;
    const box = this.canvas.getBoundingClientRect();
    const from = (pixels: number) => Math.max(-1, Math.min(1, pixels / 420));
    this.pointer = {
      x: from(this.pointerAt.x - (box.left + box.width / 2)),
      y: from(box.top + box.height * 0.35 - this.pointerAt.y),
    };
  }

  /** Something happened, so draw for a while. */
  private wake(): void {
    this.lastEvent = performance.now();
    if (this.timer === undefined && this.canvas.clientWidth) this.next(0);
  }

  private rest(): void {
    clearTimeout(this.timer);
    cancelAnimationFrame(this.frame);
    this.timer = undefined;
  }

  private next(delay: number): void {
    this.timer = setTimeout(() => {
      this.frame = requestAnimationFrame((now) => this.draw(now));
    }, delay);
  }

  private get busy(): boolean {
    return this.mood !== "idle" && this.mood !== "sorry";
  }

  private quietFor(now: number): number {
    return (now - this.lastEvent) / 1000;
  }

  private asleep(now: number): boolean {
    return !this.busy && this.quietFor(now) > SLEEP_AFTER;
  }

  private target(now: number): Pose {
    const { mood, pointer, level, reaction } = this;
    const progress = reaction && (now - reaction.at) / 1000 / REACTION_SECONDS[reaction.name];
    if (progress !== null && progress >= 1) this.reaction = null;
    return poseFor({
      mood,
      time: now / 1000,
      pointer,
      level,
      asleep: this.asleep(now),
      moving: !this.still.matches,
      reaction: this.reaction && { name: this.reaction.name, progress: Math.max(0, progress!) },
    });
  }

  /** Whether another frame would look any different, or be worth its cost. */
  private restless(now: number): boolean {
    if (this.reaction || this.dragging) return true;
    const quiet = this.quietFor(now);
    if (!this.focused || this.still.matches) return quiet < SETTLE_SECONDS;
    return this.busy || quiet < SLEEP_AFTER + SETTLE_SECONDS;
  }

  private draw(now: number): void {
    // After a rest, one ordinary step instead of a leap.
    const seconds = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const target = this.target(now);
    const twirled = this.pose.spin > Math.PI && target.spin < Math.PI / 2;
    if (twirled) this.pose.spin -= Math.PI * 2;
    approach(this.pose, target, seconds);
    if (!this.dragging) this.turn *= Math.exp(-5 * seconds);
    this.turntable.rotation.y = this.turn;
    this.character.apply(this.pose);

    this.dots.forEach((dot, place) => {
      const beat = this.still.matches ? 1 : 0.65 + 0.35 * Math.sin(now / 260 - place * 0.9);
      dot.material.opacity = this.pose.dots * beat;
      dot.visible = this.pose.dots > 0.02;
      dot.scale.setScalar(0.8 + 0.3 * beat);
    });
    this.shadow.material.opacity = 0.28 - Math.min(0.2, Math.max(0, this.pose.lift) * 0.5);
    this.renderer.render(this.scene, this.camera);

    if (this.restless(now)) {
      const rate = this.busy ? FRAMES_PER_SECOND_WHILE_BUSY : FRAMES_PER_SECOND;
      // Waiting for the screen adds up to one of its frames.
      this.next(Math.max(0, 1000 / rate - (performance.now() - now) - 8));
    } else {
      this.timer = undefined;
    }
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas.parentElement ?? this.canvas;
    if (!width || !height) {
      // The window is too low to have room for it.
      this.rest();
      return;
    }
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const headOnly = width < HEAD_ONLY_BELOW;
    const middle = headOnly ? this.character.headHeight : 1.2;
    // Far enough to fit the height, and in a narrow place the width.
    const tall = headOnly ? 1.4 : 2.95;
    const wide = headOnly ? 1.5 : 2.3;
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const distance = Math.max(tall, wide / this.camera.aspect) / 2 / half;
    this.camera.position.set(0, middle + distance * 0.07, distance);
    this.camera.lookAt(0, middle, 0);
    this.camera.updateProjectionMatrix();
    this.aim();
    this.wake();
  }

  /** The palette is CSS, in color spaces that three.js cannot read. */
  private readPalette(): void {
    const style = getComputedStyle(document.documentElement);
    const pixel = new OffscreenCanvas(1, 1).getContext("2d")!;
    const read = (name: string) => {
      pixel.fillStyle = style.getPropertyValue(name);
      pixel.fillRect(0, 0, 1, 1);
      const [red, green, blue] = pixel.getImageData(0, 0, 1, 1).data;
      return new Color(`rgb(${red}, ${green}, ${blue})`);
    };
    const main = read("--accent");
    this.character.setColors(main, read("--accent-2"));
    for (const dot of this.dots) dot.material.color.copy(main);
    this.wake();
  }
}

function softCircle(): CanvasTexture<OffscreenCanvas> {
  const canvas = new OffscreenCanvas(64, 64);
  const context = canvas.getContext("2d")!;
  const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  gradient.addColorStop(0, "rgb(0 0 0 / 1)");
  gradient.addColorStop(1, "rgb(0 0 0 / 0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new CanvasTexture(canvas);
}

/** three.js leaves graphics memory for us to give back. */
function free(group: Group | Scene): void {
  group.traverse((part) => {
    if (!(part instanceof Mesh)) return;
    const mesh = part as Mesh;
    mesh.geometry.dispose();
    for (const material of [mesh.material].flat()) {
      if (material instanceof MeshBasicMaterial) material.map?.dispose();
      material.dispose();
    }
  });
  group.clear();
}
