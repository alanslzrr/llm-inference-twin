// The two settings in three dimensions: the requests in line on a conveyor and the server that takes one or four of them.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, LineBasicMaterial, LineSegments, Mesh, MeshLambertMaterial, Vector3,
} from "./vendor/three.js";
import { onLanguage, t } from "./language.js";
import { colour, Stage } from "./stage3d.js";
import { calm } from "./tiles.js";

// Measurements in pixels of the largest drawing. x: towards the server, y: up, z: towards the viewer. The line ends at x = 0.
const BASE = { end: 212, front: 38, low: -24, high: 96 }, SERVER = { x: [16, 202], y: [-14, 94], z: [-30, 30], wall: 3.5, fans: 164 };
const DEEP = 2 * BASE.front, HIGH = BASE.high - BASE.low;
const BELT = 19, BLOCK = 30, PITCH = 21, INNER = { x: 26, width: 130, z: 24, depth: 38 };
// A change of time above JUMP seconds is not a movement. LAG: seconds of the movements. LEADER: where the lines start beside the texts under a lane.
const JUMP = 5, LAG = 0.08, LEADER = 200, SHORTEST = 230;
const EDGE = [0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7];

const tall = (tokens) => 8 + (80 * tokens) / 2048;
const floor = (bay, bays) => SERVER.y[0] + 4 + ((SERVER.y[1] - SERVER.y[0] - 7) * (bays - 1 - bay)) / bays;
const room = (bays) => (SERVER.y[1] - SERVER.y[0] - 7) / bays - SERVER.wall;

/** Faces and lines of the objects that do not move. */
class Shape {
  constructor() { Object.assign(this, { faces: [], shades: [], edges: [], details: [] }); }

  /** Flat convex face, counterclockwise from outside. */
  face(points, shade = 1, edges = true) {
    for (let i = 2; i < points.length; i++) {
      this.faces.push(...points[0], ...points[i - 1], ...points[i]);
      this.shades.push(...Array(9).fill(shade));
    }
    if (edges) points.forEach((p, i) => this.edges.push(...p, ...points[(i + 1) % points.length]));
  }

  box([x0, x1], [y0, y1], [z0, z1], shade, edges) {
    this.face([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], shade, edges);
    this.face([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], shade, edges);
    this.face([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], shade, edges);
    this.face([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], shade, edges);
    this.face([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], shade, edges);
    this.face([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], shade, edges);
  }

  detail(...points) { this.details.push(...points.flat()); }
}

const ring = (x, y, z, radius, sides) => Array.from({ length: sides }, (_, i) => {
  const a = (i / sides) * 2 * Math.PI;
  return [x + radius * Math.cos(a), y + radius * Math.sin(a), z];
});

/** Conveyor of a given length with its rollers, on the base that it shares with the server. */
function conveyor(shape, length) {
  shape.box([-length - 10, BASE.end], [BASE.low, BASE.low + 5], [-BASE.front, BASE.front]);
  const start = -length, legs = Math.max(2, Math.round(length / 110) + 1);
  for (const side of [-1, 1]) {
    const z = side > 0 ? [BELT, BELT + 3] : [-BELT - 3, -BELT];
    shape.box([start, 10], [-8, 1], z);
    for (let i = 0; i < legs; i++) {
      const x = start + 8 + ((length - 16) * i) / (legs - 1);
      shape.box([x - 3, x + 3], [BASE.low + 5, -8], z);
    }
  }
  shape.box([start, 10], [-8, -6], [-BELT, BELT], 0.55, false);
  const count = Math.floor((length + 8) / 10);
  for (let i = 0; i < count; i++) {
    const x = start + 5 + i * 10, arc = Array.from({ length: 6 }, (_, k) => [x - 4 * Math.cos((k * Math.PI) / 5), -4 + 4 * Math.sin((k * Math.PI) / 5)]);
    for (let k = 0; k < 5; k++) shape.face([[...arc[k], BELT], [...arc[k + 1], BELT], [...arc[k + 1], -BELT], [...arc[k], -BELT]], 0.9, false);
    for (const [u, v] of [arc[0], arc[2], arc[3]]) shape.detail([u, v, BELT], [u, v, -BELT]);
    ring(x, -4.5, BELT + 3.1, 1.4, 8).forEach((p, k, all) => shape.detail(p, all[(k + 1) % 8]));
  }
}

/** Server without its front, so that its bays are seen, and with its fans at the right. */
function server(shape, bays) {
  const { x: [x0, x1], y: [y0, y1], z: [z0, z1], wall, fans } = SERVER;
  for (const x of [x0 + 4, x1 - 14]) for (const z of [z0 + 4, z1 - 14]) shape.box([x, x + 10], [BASE.low + 5, y0], [z, z + 10], 0.8);
  shape.box([x0, x1], [y0, y0 + 4], [z0, z1]);
  shape.box([x0, x1], [y1 - wall, y1], [z0, z1]);
  shape.box([x0, fans], [y0 + 4, y1 - wall], [z0, z0 + wall], 0.82);
  shape.box([fans, x1], [y0 + 4, y1 - wall], [z0, z1]);
  for (let bay = 0; bay < bays; bay++) {
    const y = floor(bay, bays), high = room(bays);
    if (bay < bays - 1) shape.box([x0, fans], [y - wall, y], [z0 + wall, z1]);
    // Accelerator: its board, the chip and the memory around it.
    shape.box([30, 154], [y, y + 1.2], [-20, 26], 0.8);
    shape.box([76, 106], [y + 1.2, y + 3], [-10, 18], 0.95);
    for (const x of [[58, 71], [111, 124]]) for (const z of [-10, 0, 10]) shape.box(x, [y + 1.2, y + 2.4], [z, z + 8], 0.62);
    for (let x = 22; x < fans; x += 6) shape.detail([x, y, z0 + wall + 0.1], [x, y + high, z0 + wall + 0.1]);
  }
  for (let i = 0; i < 3; i++) {
    const x = (fans + x1) / 2, y = 9 + i * 31, z = z1 + 0.1;
    shape.face(ring(x, y, z, 13.5, 28), 0.6);
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * 2 * Math.PI, at = (angle, radius) => [x + radius * Math.cos(angle), y + radius * Math.sin(angle), z + 0.1];
      shape.face([at(a, 3), at(a + 0.25, 12), at(a + 0.75, 12), at(a + 0.6, 3)], 0.85, false);
      shape.detail(at(a, 3), at(a + 0.25, 12));
    }
    shape.face(ring(x, y, z + 0.2, 4.5, 16), 1);
  }
  for (let x = fans + 5; x < x1 - 2; x += 4) shape.detail([x, y1 + 0.1, 18], [x, y1 + 0.1, -18]);
}

const CAPACITY = 420;

/** Boxes and lines that move in one setting. They are written again in place. */
class Blocks {
  constructor(parent) {
    const cube = new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
    this.mesh = new InstancedMesh(cube, new MeshLambertMaterial({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), CAPACITY);
    this.mesh.setColorAt(0, new Color());
    Object.assign(this.mesh, { castShadow: true, receiveShadow: true });
    // The line of requests and the bays have their own lines, because those of a long line are fainter.
    [this.queue, this.bays] = [CAPACITY, 16].map((boxes) => {
      const object = lines(0.62);
      object.geometry.setAttribute("position", new BufferAttribute(new Float32Array(boxes * EDGE.length * 3), 3).setUsage(DynamicDrawUsage));
      return object;
    });
    for (const object of [this.mesh, this.queue, this.bays]) { object.frustumCulled = false; parent.add(object); }
  }

  start() { this.count = this.queue.count = this.bays.count = 0; }

  /** Box with its lines in `outline`, of the colour between two at k. */
  box(x, y, z, w, h, d, outline, from, to = from, k = 0) {
    const matrix = this.mesh.instanceMatrix.array, tone = this.mesh.instanceColor.array, i = this.count++, m = i * 16, c = i * 3;
    matrix[m] = w; matrix[m + 5] = h; matrix[m + 10] = d;
    matrix[m + 12] = x; matrix[m + 13] = y; matrix[m + 14] = z; matrix[m + 15] = 1;
    tone[c] = from.r + (to.r - from.r) * k; tone[c + 1] = from.g + (to.g - from.g) * k; tone[c + 2] = from.b + (to.b - from.b) * k;
    const points = outline.geometry.attributes.position.array;
    let at = outline.count++ * EDGE.length * 3;
    for (const corner of EDGE) {
      points[at++] = x + (corner & 1 ? w : 0); points[at++] = y + (corner & 2 ? h : 0); points[at++] = z + (corner & 4 ? d : 0);
    }
  }

  end() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = this.mesh.instanceColor.needsUpdate = true;
    for (const { geometry, count } of [this.queue, this.bays]) {
      geometry.setDrawRange(0, count * EDGE.length);
      geometry.attributes.position.needsUpdate = true;
    }
  }
}

const lines = (opacity) => new LineSegments(new BufferGeometry(), new LineBasicMaterial({ transparent: true, opacity }));
const put = (list, x, y, z, w, h, d, inside) => { list[0] = x; list[1] = y; list[2] = z; list[3] = w; list[4] = h; list[5] = d; list[6] = inside; };

/** Block of a request: where it is and where it goes, as x, y, z, width, height, depth and 1 inside the server. */
function take(items, k) {
  let item = items.get(k);
  if (!item) items.set(k, item = { at: new Float64Array(7), goal: new Float64Array(7), fresh: true });
  item.gone = false;
  return item;
}

export class Queues3D extends Stage {
  #lanes; #state; #layout; #lines; #seen; #moved; #lag = LAG; #still = 0;

  /** views: elements of each setting { waiting, rows } and its colour. The drawing fills the place of `waiting`, and a line joins each row to its bay. */
  constructor(host, views) {
    super(host, { azimuth: -0.3, reach: 0.22, elevation: 0.36, flat: true });
    this.#lines = this.add(this.overlay, "g", {});
    this.#lanes = views.map(({ waiting, rows, color }) => {
      const group = new Group(), material = new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      const solid = Object.assign(new Mesh(new BufferGeometry(), material), { castShadow: true, receiveShadow: true }), edges = lines(0.62), details = lines(0.2);
      group.add(solid, edges, details);
      this.model.add(group);
      const leaders = rows.map(({ slot }) => ({ slot, path: this.add(this.#lines, "path", {}), dot: this.add(this.#lines, "circle", { r: 2.5 }) }));
      return { group, solid, edges, details, blocks: new Blocks(group), items: new Map(), waiting, leaders, color, bays: rows.length };
    });
    new ResizeObserver(() => { this.#layout = undefined; }).observe(host);
    onLanguage(() => { this.#layout = undefined; this.#name(); });
    calm.addEventListener("change", () => this.#place(true));
    this.#name(); this.paint();
  }

  #name() {
    this.host.setAttribute("aria-label", t("Drawing of the two settings: the requests in line on a conveyor and the server with its bays. The figures are also in the text beside each one. The arrow keys turn it."));
  }

  /** state: { requests, now, longest, lanes: [{ queue, bays, doing }] }. Each request keeps its block while it advances. */
  draw(state) {
    const last = this.#state, other = state.requests !== last?.requests;
    if (other) for (const { items } of this.#lanes) items.clear();
    this.#state = state;
    if (!this.#layout) return this.render();
    // The faster the time passes, the shorter the way to the next place, so that the drawing never stays behind.
    const passed = other ? Infinity : Math.abs(state.now - last.now);
    this.#lag = Math.min(LAG, 0.023 / Math.sqrt(passed));
    this.#place(passed > JUMP);
  }

  /** Give each request its place at this moment. After a jump in time it is there at once. */
  #place(jump) {
    if (!this.#state || !this.#layout) return;
    const { requests, longest, lanes } = this.#state, { length, scale } = this.#layout, pitch = Math.min(PITCH, length / longest), left = -BLOCK / 2;
    this.#lanes.forEach(({ items, blocks, bays: count }, index) => {
      const { queue, bays, doing } = lanes[index];
      blocks.queue.material.opacity = 0.62 * Math.min(1, Math.max(0.12, (pitch * scale - 2) / 9));
      for (const item of items.values()) item.gone = true;
      for (let i = 0; i < queue.length; i++) {
        const x = -(i + 1) * pitch, item = take(items, queue[i]);
        put(item.goal, x, 0, left, pitch * 0.8, tall(requests[queue[i]][1]), BLOCK, 0);
        if (item.fresh) put(item.at, x - 30, 0, left, pitch * 0.8, 0, BLOCK, 0);
        item.fresh = false; item.doing = undefined;
      }
      for (let bay = 0; bay < count; bay++) {
        if (bays[bay] === undefined) continue;
        const item = take(items, bays[bay]), y = floor(bay, count) + 3, high = room(count) - (count > 1 ? 5 : 22), back = INNER.z - INNER.depth;
        put(item.goal, INNER.x, y, back, INNER.width, high, INNER.depth, 1);
        if (item.fresh) put(item.at, INNER.x, y, back, 0, high, INNER.depth, 1);
        item.fresh = false; item.doing = doing[bay]; item.bay = bay;
      }
      // An answered request leaves its bay towards the right, unless another one takes it.
      for (const [k, item] of items) {
        if (!item.gone) continue;
        if (item.doing && bays[item.bay] === undefined) { item.goal[0] = INNER.x + INNER.width; item.goal[3] = 0; } else items.delete(k);
      }
    });
    this.#still = 0;
    if (jump || calm.matches) { this.#step(Infinity); this.render(); } else this.animate(this.#step);
  }

  #step = (seconds) => {
    const near = seconds ? 1 - Math.exp(-seconds / this.#lag) : 0;
    let moving = false;
    for (const { items, blocks, tones } of this.#lanes) {
      blocks.start();
      for (const [k, item] of items) {
        const { at, goal, doing } = item;
        for (let i = 0; i < 7; i++) {
          const rest = goal[i] - at[i];
          if (Math.abs(rest) * (1 - near) < 0.05) at[i] = goal[i]; else { at[i] += rest * near; moving = true; }
        }
        const x = at[0], y = at[1], z = at[2], w = at[3], h = at[4], d = at[5];
        if (item.gone && w < 0.5) { items.delete(k); continue; }
        blocks.box(x, y, z, w, h, d, doing ? blocks.bays : blocks.queue, tones.waiting, tones.rest, at[6]);
        if (!doing) continue;
        blocks.box(x - 0.3, y - 0.3, z - 0.3, w * (doing.writing ? 1 : doing.share) + 0.3, h + 0.6, d + 0.6, blocks.bays, tones.read);
        if (doing.writing) blocks.box(x - 0.6, y - 0.6, z - 0.6, w * doing.share + 0.6, h + 1.2, d + 1.2, blocks.bays, tones.written);
      }
      blocks.end();
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.#still = moving ? 0 : this.#still + 1;
    if (this.#still > 2) this.animate();
  };

  paint() {
    if (!this.#lanes) return;
    const ink = colour("var(--ink)"), mix = (color, share) => colour(`color-mix(in oklab, ${color} ${share}%, var(--solid))`), rest = colour("color-mix(in oklab, var(--solid), var(--surface) 45%)");
    for (const lane of this.#lanes) {
      const { solid, edges, details, blocks, color } = lane;
      solid.material.color.copy(colour("var(--solid)"));
      for (const object of [edges, details, blocks.queue, blocks.bays]) object.material.color.copy(ink);
      lane.tones = { waiting: mix(color, 86), rest, read: mix(color, 48), written: mix(color, 94) };
    }
    if (this.#layout) this.#step(0);
  }

  height() { return this.host.parentElement.offsetHeight; }

  /** How much a unit of each axis is seen across and up the drawing: x across, z across, x up, z down, y up. */
  #axes(angle = this.angle) {
    const { elevation } = this;
    return [Math.cos(angle), -Math.sin(angle), -Math.sin(angle) * Math.sin(elevation), Math.cos(angle) * Math.sin(elevation), Math.cos(elevation)];
  }

  /** The place of each lane in the page. The server keeps its proportions and the conveyor takes the rest of the width. */
  #measure() {
    const host = this.host.getBoundingClientRect(), box = (element) => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return { x: left - host.left, y: top - host.top, width, height };
    };
    const places = this.#lanes.map(({ waiting, leaders }) => ({ ...box(waiting), rows: leaders.map(({ slot }) => box(slot)) }));
    const [{ width, height }] = places, [a, b, c, d, e] = this.#axes(this.azimuth);
    const scale = Math.min(1.1, width / (a * (SHORTEST + BASE.end + 10) + DEEP * b), (height - (width * c) / a) / (DEEP * (d - (b * c) / a) + HIGH * e));
    const length = Math.floor((width / scale - DEEP * b) / a - BASE.end - 10);
    if (length !== this.#layout?.length) this.#build(length);
    this.#layout = { places, scale, length };
    this.#place(true);
  }

  #build(length) {
    for (const { solid, edges, details, bays } of this.#lanes) {
      const shape = new Shape();
      conveyor(shape, length);
      server(shape, bays);
      for (const [object, points] of [[solid, shape.faces], [edges, shape.edges], [details, shape.details]]) {
        object.geometry.dispose();
        object.geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
      }
      solid.geometry.setAttribute("color", new BufferAttribute(new Float32Array(shape.shades), 3));
      solid.geometry.computeVertexNormals();
    }
  }

  /** Each lane fits its place at any angle, with the server at its right end, and both have the same scale. */
  aim(width, height) {
    const fresh = !this.#layout;
    if (fresh) this.#measure();
    const key = `${this.angle} ${width} ${height}`;
    if (!fresh && key === this.#seen) return;
    this.#seen = key; this.#moved = true;
    const { places, length, scale: full } = this.#layout, [a, b, c, d, e] = this.#axes(), long = length + BASE.end + 10;
    const across = long * a + DEEP * b, tallness = long * c + DEEP * d + HIGH * e, [first, second] = places;
    const scale = Math.min(full, first.width / across, first.height / tallness), { camera } = this;
    // The second lane is lower in the model, as far as its place is in the page.
    const apart = (second.y - first.y) / scale / e, middle = (BASE.end - length - 10) / 2, center = (BASE.low + BASE.high) / 2;
    this.#lanes[1].group.position.y = -apart;
    const back = this.back(), right = new Vector3(a, 0, b), up = new Vector3().crossVectors(back, right);
    camera.position.set(middle, center, 0)
      .addScaledVector(right, (width / 2 - first.x - first.width) / scale + across / 2)
      .addScaledVector(up, (first.y + first.height / 2 - height / 2) / scale);
    const target = camera.position.clone();
    camera.position.addScaledVector(back, 1500);
    camera.lookAt(target);
    Object.assign(camera, { left: -width / 2 / scale, right: width / 2 / scale, top: height / 2 / scale, bottom: -height / 2 / scale });
    this.#light(new Vector3(middle, center - apart / 2, 0), long / 2, apart / 2 + HIGH / 2);
  }

  #light(center, across, tallness) {
    const { sun } = this, reach = Math.hypot(across, tallness);
    this.light(center, reach);
    sun.position.sub(center).multiplyScalar(reach / 100).add(center);
    Object.assign(sun.shadow, { bias: -0.0002, normalBias: 0.8 });
    Object.assign(sun.shadow.camera, { near: reach, far: reach * 3 });
    sun.shadow.camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  label() {
    if (!this.#moved) return;
    this.#moved = false;
    this.#lanes.forEach(({ group, bays, leaders }, index) => {
      const { rows, x, width } = this.#layout.places[index], beside = rows[0].x > x + width / 2;
      leaders.forEach(({ path, dot }, bay) => {
        // Under the lane, the lines rise side by side, and the one of the highest bay is the first.
        const row = rows[bay], y = row.y + row.height / 2, inside = beside ? 6 : 6 + (bays - 1 - bay) * 9;
        const point = this.project([INNER.x + INNER.width - inside, group.position.y + floor(bay, bays) + room(bays) / 2, INNER.z + 0.6]);
        dot.setAttribute("cx", point.x); dot.setAttribute("cy", point.y);
        path.setAttribute("d", beside ? `M${row.x - 8},${y}H${row.x - 20}L${point.x},${point.y}` : `M${LEADER},${y}H${point.x}V${point.y}`);
      });
    });
  }
}
