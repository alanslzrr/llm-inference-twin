// Scene of a drawing in three dimensions: light, turning, highlighted parts, labels and colours of the page.
// It draws only when something changes, and never while it is out of view.
import {
  AmbientLight, Color, DirectionalLight, Group, OrthographicCamera, PCFShadowMap, PerspectiveCamera, Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from "./vendor/three.js";
import { onLanguage } from "./language.js";
import { calm } from "./tiles.js";

const NS = "http://www.w3.org/2000/svg";
const pixel = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
const colours = new Map();
addEventListener("theme", () => colours.clear());

/** Colour of a CSS value, with the variables of the page. */
export function colour(css) {
  if (!colours.has(css)) {
    const probe = document.createElement("i");
    probe.style.color = css;
    probe.style.forcedColorAdjust = "none";
    document.body.append(probe);
    pixel.fillStyle = getComputedStyle(probe).color;
    probe.remove();
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
    colours.set(css, new Color().setRGB(r / 255, g / 255, b / 255, "srgb"));
  }
  return colours.get(css);
}

/**
 * Base of the drawings. A drawing adds its objects to `this.model`, names each one after its part, and defines:
 *   height(width)        height of the drawing in pixels
 *   aim(width, height)   place the camera; `this.back()` is the direction from the model to the camera
 *   paint()              colours of the materials, after a change of theme, values or highlighted part (`this.marked`)
 *   label(width, height) labels in `this.overlay`, where they stay until this method changes them
 */
export class Stage {
  #angle; #marked; #size = ""; #pending = false; #visible = true; #stale = true; #step; #loop; #last;

  constructor(host, { azimuth = -0.66, reach = 0.75, elevation = 0.4, flat = false } = {}) {
    Object.assign(this, { host, azimuth, reach, elevation });
    this.#angle = azimuth;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.debug.checkShaderErrors = false;
    Object.assign(this.renderer.shadowMap, { enabled: true, type: PCFShadowMap, autoUpdate: false });
    this.scene = new Scene();
    this.camera = flat ? new OrthographicCamera(-1, 1, 1, -1, 1, 4000) : new PerspectiveCamera(18, 1, 10, 2000);
    this.sun = new DirectionalLight(0xffffff, 2.15);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow, { bias: -0.0006, normalBias: 0.12, radius: 3 });
    this.model = new Group();
    this.scene.add(new AmbientLight(0xffffff, 1.1), this.sun, this.sun.target, this.model);
    this.overlay = document.createElementNS(NS, "svg");
    this.overlay.setAttribute("aria-hidden", "true");
    host.classList.add("model");
    host.replaceChildren(this.renderer.domElement, this.overlay);
    host.tabIndex = 0;
    host.setAttribute("role", "img");
    this.#listen();
  }

  #listen() {
    const { host } = this, tell = (detail) => host.dispatchEvent(new CustomEvent("part", { detail, bubbles: true }));
    let from;
    host.addEventListener("pointerdown", (event) => {
      if (event.button) return;
      from = { x: event.clientX, angle: this.#angle };
      host.setPointerCapture(event.pointerId);
    });
    host.addEventListener("pointermove", (event) => {
      if (from) return this.turn(from.angle - (event.clientX - from.x) * 0.006);
      tell(event.target.closest?.("[data-part]")?.dataset.part ?? this.#under(event));
    });
    for (const type of ["pointerup", "pointercancel"]) host.addEventListener(type, () => { from = undefined; });
    host.addEventListener("pointerleave", () => tell());
    host.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -0.12, ArrowRight: 0.12 }[event.key];
      if (step) { event.preventDefault(); this.turn(this.#angle + step); }
    });
    host.addEventListener("part", (event) => this.mark(event.detail ?? undefined));
    this.renderer.domElement.addEventListener("webglcontextrestored", () => this.refresh());
    addEventListener("theme", () => { this.paint(); this.render(); });
    onLanguage(() => this.render());
    new ResizeObserver(() => this.render()).observe(host);
    new IntersectionObserver(([entry]) => {
      this.#visible = entry.isIntersecting;
      if (this.#visible && this.#stale) this.render();
      this.#run();
    }, { rootMargin: "100px" }).observe(host);
    document.addEventListener("visibilitychange", () => this.#run());
    calm.addEventListener("change", () => this.#run());
  }

  get angle() { return this.#angle; }
  get marked() { return this.#marked; }

  turn(angle) {
    this.#angle = Math.max(this.azimuth - this.reach, Math.min(this.azimuth + this.reach, angle));
    this.render();
  }

  mark(name) {
    if (name === this.#marked) return;
    this.#marked = name;
    this.paint(); this.render();
  }

  #under(event) {
    const box = this.host.getBoundingClientRect(), ray = new Raycaster();
    ray.setFromCamera(new Vector2(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2), this.camera);
    const meshes = [];
    this.model.traverseVisible((object) => { if (object.isMesh && object.name) meshes.push(object); });
    return ray.intersectObjects(meshes, false)[0]?.object.name;
  }

  /** Direction from the model to the camera. */
  back(azimuth = this.#angle) {
    const { elevation } = this;
    return new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
  }

  /** Light from the upper left. The shadows cover a square of 2 x reach around the centre. */
  light(center, reach, direction = [-0.42, 1.05, 0.8]) {
    this.sun.target.position.copy(center);
    this.sun.position.copy(center).add(new Vector3(...direction).normalize().multiplyScalar(200));
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 50, far: 360 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  /** Draw in the next frame. `refresh` also computes the shadows again, for changes in the objects. */
  render() {
    this.#stale = true;
    if (this.#pending || !this.#visible) return;
    this.#pending = true;
    requestAnimationFrame(() => { this.#pending = false; if (this.#stale) this.#view(); });
  }

  refresh() { this.renderer.shadowMap.needsUpdate = true; this.render(); }

  /** Calls step(seconds) in every frame in view, until step is undefined. With reduced motion nothing moves. */
  animate(step) { this.#step = step; this.#run(); }

  #run() {
    const active = this.#step && this.#visible && !document.hidden && !calm.matches;
    if (!active) { cancelAnimationFrame(this.#loop); this.#loop = undefined; return; }
    if (this.#loop) return;
    this.#last = performance.now();
    const tick = (now) => {
      this.#loop = requestAnimationFrame(tick);
      const seconds = Math.min(0.05, Math.max(0, now - this.#last) / 1000);
      this.#last = now;
      this.#step(seconds);
      if (this.#step) this.#view(); else this.#run();
    };
    this.#loop = requestAnimationFrame(tick);
  }

  #view() {
    const { host, renderer } = this, width = host.clientWidth;
    if (!width) return;
    this.#stale = false;
    const height = Math.round(this.height(width)), ratio = Math.min(2.5, Math.max(1.5, devicePixelRatio)), size = `${width} ${height} ${ratio}`;
    if (size !== this.#size) {
      this.#size = size;
      host.style.height = `${height}px`;
      renderer.setPixelRatio(ratio);
      renderer.setSize(width, height, false);
      this.overlay.setAttribute("viewBox", `0 0 ${width} ${height}`);
      this.camera.aspect = width / height;
    }
    this.aim(width, height);
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
    renderer.render(this.scene, this.camera);
    this.label(width, height);
  }

  /** Pixel of the drawing where a point of the model is seen. */
  project(point) {
    const [width, height] = this.#size.split(" "), p = new Vector3(...point).project(this.camera);
    return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
  }

  add(parent, name, attributes, text) {
    const element = document.createElementNS(NS, name);
    for (const key in attributes) element.setAttribute(key, attributes[key]);
    if (text !== undefined) element.textContent = text;
    parent.append(element);
    return element;
  }

  /** Text of a label { name, title, value?, x, y }, with a line from it to the point (x, y). */
  write(item, x, y, anchor) {
    const group = this.add(this.overlay, "g", { "data-part": item.name, class: item.name === this.#marked ? "on" : "" });
    this.add(group, "path", {}); this.add(group, "circle", { cx: item.x, cy: item.y, r: 2.5 });
    const text = this.add(group, "text", { x, y, "text-anchor": anchor });
    this.add(text, "tspan", {}, item.value === undefined ? item.title : `${item.title} `);
    if (item.value !== undefined) this.add(text, "tspan", { class: "value" }, item.value);
    return { group, length: text.getComputedTextLength() };
  }

  /** Labels in a column on each side. `turn` is where the lines leave the column, in pixels from each side. */
  columns(items, width, height, turn = { left: 150, right: 132 }) {
    for (const side of ["left", "right"]) {
      const column = items.filter((item) => item.side === side).sort((a, b) => a.y - b.y), gap = 30, left = side === "left";
      column.forEach((item, i) => { item.at = Math.max(16, item.y, i ? column[i - 1].at + gap : 0); });
      let limit = height - 14;
      for (const item of column.toReversed()) { item.at = Math.min(item.at, limit); limit = item.at - gap; }
      for (const item of column) {
        const { group, length } = this.write(item, left ? 0 : width, item.at + 4, left ? "start" : "end");
        const at = left ? length + 8 : width - length - 8, corner = left ? Math.max(at + 6, turn.left) : Math.min(at - 6, width - turn.right);
        group.firstChild.setAttribute("d", `M${at},${item.at}H${corner}L${item.x},${item.y}`);
      }
    }
  }

  /** Two labels in each corner: [near, far, above, left]. The line of the one farther from the model passes beside the other. */
  corners(items, groups, width, height) {
    for (const [near, far, above, left] of groups) {
      const [first, second] = [near, far].map((name) => {
        const item = items.find((other) => other.name === name);
        return { item, ...this.write(item, left ? 0 : width, 0, left ? "start" : "end") };
      });
      const inside = (v) => (left ? v : width - v), beside = Math.max(first.length, second.length + 6) + 8;
      const [y1, y2] = above ? [36, 14] : [height - 28, height - 6];
      first.group.lastChild.setAttribute("y", y1); second.group.lastChild.setAttribute("y", y2);
      first.group.firstChild.setAttribute("d", `M${inside(first.length / 2)},${above ? y1 + 6 : y1 - 15}L${first.item.x},${first.item.y}`);
      second.group.firstChild.setAttribute("d", `M${inside(second.length + 6)},${y2 - 4}H${inside(beside)}L${second.item.x},${second.item.y}`);
    }
  }
}
