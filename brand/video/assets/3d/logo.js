// The logo in 3D parts, for every bookend (intro, outros, transition, scoreboard).
// Every colour region of brand/svg/logo.svg (inlined in logo-svg.js) is extruded and bevelled on the ink
// silhouette, its back crimson: front-on it IS the flat logo. It is only ever seen whole (moved, turned) or
// fading in layer by layer in place before pressing together: never as loose parts flying about.
// The family colour (interclub blue, jeux libres purple) replaces the crimson, as in the families' 2D logos.
// Pure: draw(t) depends on t alone, so HyperFrames can seek any frame.
import * as THREE from "./three.module.js";
import { SVGLoader } from "./SVGLoader.js";
import SVG from "./logo-svg.js";

export { THREE };
export const clamp01 = (x) => Math.min(Math.max(x, 0), 1);
export const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const ease = {
  out3: (x) => 1 - Math.pow(1 - x, 3),
  out5: (x) => 1 - Math.pow(1 - x, 5),
  in3: (x) => x * x * x,
  inOut3: (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  back: (x, s = 1.70158) => 1 + (s + 1) * Math.pow(x - 1, 3) + s * Math.pow(x - 1, 2),
};

const CRIMSON = "#cb2543";
const LAYER = { "#08070a": 0, "#6a182a": 1, "#cb2543": 2, "#e5e5e8": 3 };

/** A dark room with soft panels in the family colour and white: what the gloss reflects (turn it to sweep). */
function environment(renderer, colour) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new THREE.Scene();
  const c = new THREE.Color(colour);
  room.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), new THREE.MeshBasicMaterial({ color: c.clone().multiplyScalar(0.08), side: THREE.BackSide })));
  const panel = (col, x, y, z, w, h, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
  };
  panel(c, 0, 6, 2, 14, 3, 2.2);
  panel(c.clone().lerp(new THREE.Color("#ffffff"), 0.35), -7, 1, 1, 3, 9, 1.4);
  panel(c.clone().multiplyScalar(0.5), 7, -1, 0, 4, 9, 2.5);
  panel("#ffffff", 2.5, 3, 7, 3, 1.4, 2.2);
  panel("#ffffff", -4, -3, 5, 5, 0.6, 1.2);
  const rt = pmrem.fromScene(room, 0.03);
  pmrem.dispose();
  return rt.texture;
}

function materials(colour) {
  const c = new THREE.Color(colour), dark = c.clone().multiplyScalar(0.45);
  return {
    "#08070a": new THREE.MeshPhysicalMaterial({ color: 0x17161b, metalness: 0.6, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.12 }),
    "#6a182a": new THREE.MeshPhysicalMaterial({ color: dark, metalness: 0.15, roughness: 0.36, clearcoat: 1, clearcoatRoughness: 0.1 }),
    "#cb2543": new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.1, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 }),
    "#e5e5e8": new THREE.MeshPhysicalMaterial({ color: "#e5e5e8", metalness: 0, roughness: 0.4, clearcoat: 0.7, clearcoatRoughness: 0.15 }),
    back: new THREE.MeshPhysicalMaterial({ color: c, metalness: 0.1, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08 }),
  };
}

/** The pieces, laid out as the logo (height in world units), centred on the origin. */
function buildLogo(height, colour) {
  const data = new SVGLoader().parse(SVG);
  const [, , w, h] = data.xml.getAttribute("viewBox").split(/\s+/).map(Number);
  const k = height / h, mats = materials(colour);
  const root = new THREE.Group(), pieces = [];
  for (const path of data.paths) {
    const fill = path.userData.style.fill.toLowerCase(), layer = LAYER[fill] ?? 2, ink = layer === 0;
    for (const shape of SVGLoader.createShapes(path)) {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: ink ? 70 : 45, curveSegments: 6, bevelEnabled: true, bevelThickness: ink ? 14 : 12, bevelSize: ink ? 6 : 5, bevelSegments: 3 });
      geo.scale(k, -k, -k); // SVG y runs down; z flipped too so the faces keep their winding
      geo.computeBoundingBox();
      const c = geo.boundingBox.getCenter(new THREE.Vector3()), size = geo.boundingBox.getSize(new THREE.Vector3());
      if (Math.max(size.x, size.y) < 0.03 * height / 4.2) { geo.dispose(); continue; } // trace dust
      geo.translate(-c.x, -c.y, -c.z);
      geo.computeVertexNormals();
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo, mats[fill] ?? mats[CRIMSON]));
      if (ink) { const back = new THREE.Mesh(geo, mats.back); back.position.z = -0.09 * height / 4.2; g.add(back); }
      g.position.set(c.x - (w * k) / 2, c.y + (h * k) / 2, ink ? 0 : (0.09 + layer * 0.004) * height / 4.2);
      g.userData = { layer, home: g.position.clone() };
      root.add(g);
      pieces.push(g);
    }
  }
  return { root, pieces };
}

/**
 * A canvas with one or more logos. `logos` = how many (the scoreboard draws one per board).
 * camera: "perspective" (bookends, z toward the viewer) or "pixels" (orthographic, 1 unit = 1 px, y down → up).
 */
export function logoScene(canvas, { colour = CRIMSON, camera = "perspective", logos = 1, exposure = 1.15 } = {}) {
  const W = canvas.width, H = canvas.height;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(W, H, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = exposure;
  const scene = new THREE.Scene();
  scene.environment = environment(renderer, colour);
  const key = new THREE.DirectionalLight("#fff0ec", 1.4);
  scene.add(key);
  let cam;
  if (camera === "pixels") {
    cam = new THREE.OrthographicCamera(0, W, 0, -H, -3000, 3000);
    key.position.set(300, 400, 600);
  } else {
    cam = new THREE.PerspectiveCamera(30, W / H, 0.1, 200);
    cam.position.set(0, 0, 10);
    key.position.set(3, 4, 6);
  }
  // world units per frame pixel at z = 0 (perspective), so templates place the logo in px
  const unit = camera === "pixels" ? 1 : (2 * 10 * Math.tan((30 * Math.PI) / 360)) / H;
  const height = camera === "pixels" ? 1 : 4.2;
  const all = Array.from({ length: logos }, () => {
    const { root, pieces } = buildLogo(height, colour);
    const g = new THREE.Group(); g.add(root); scene.add(g);
    return { g, pieces };
  });
  const fade = (p, o) => p.traverse((m) => { if (m.material) { m.material.opacity = o; m.material.transparent = o < 1; m.visible = o > 0.001; } });

  return {
    renderer, scene, camera: cam,
    /** The first logo's group (bookends have one). */
    get logo() { return all[0].g; },
    logos: all.map((x) => x.g),
    /** Put a logo with its centre on frame pixel (x, y), `px` high. z (world units) brings it toward the viewer. */
    place(g, x, y, px, z = 0) {
      if (camera === "pixels") { g.position.set(x, -y, z); g.scale.setScalar(px); return; }
      g.position.set((x - W / 2) * unit, (H / 2 - y) * unit, z);
      g.scale.setScalar(Math.max(0.0001, (px * unit) / height));
    },
    whole(i = 0) { for (const p of all[i].pieces) { p.position.copy(p.userData.home); p.rotation.set(0, 0, 0); fade(p, 1); } },
    /** Layer by layer (ink, dark, colour, white) the logo fades in, in place but held apart in depth, then presses together. */
    press(t, t0 = 0, dur = 1.6, i = 0) {
      const shut = ease.inOut3(seg(t, t0 + dur * 0.55, t0 + dur));
      for (const p of all[i].pieces) {
        const u = p.userData, a = t0 + u.layer * dur * 0.12;
        p.position.copy(u.home); p.rotation.set(0, 0, 0);
        if (u.layer) p.position.z += (u.layer * 0.55 + 0.2) * (height / 4.2) * (1 - shut);
        fade(p, ease.out3(seg(t, a, a + dur * 0.35)));
      }
    },
    draw(t) { scene.environmentRotation.set(0.2, t * 0.4, 0); renderer.render(scene, cam); },
  };
}

/** Frame pixel centre of an element (the composition may be scaled in the Studio preview). */
export function centreOf(el, root) {
  const r = el.getBoundingClientRect(), R = root.getBoundingClientRect(), k = R.width / root.offsetWidth;
  return [(r.left + r.width / 2 - R.left) / k, (r.top + r.height / 2 - R.top) / k];
}

/**
 * Draw on every seek, after the GSAP timeline has moved the page (so the logo can follow elements).
 * The template's <head> registers the wait (module scripts run late):
 *   <script>window.__hf = window.__hf || {}; (window.__hf.buildReady ||= {}).logo = new Promise((r) => (window.__logoReady = r));</script>
 */
export function drive(scene, renderAt) {
  (async () => {
    await document.fonts.ready;
    await scene.renderer.compileAsync(scene.scene, scene.camera).catch(() => {});
    window.addEventListener("hf-seek", (e) => renderAt(e.detail.time));
    renderAt(0);
    window.__logoReady?.();
  })();
}

/**
 * The outros' logo. With the result (details): once the result clears, the logo's layers fade in at mid
 * and press together, then it rises into the end card's logo slot with one turn, landing on `end`.
 * Without: it grows on the slot, spinning, whole. Then it sways gently.
 * mid / slot: [x, y, height] in frame pixels.
 */
export function outroLogo(L, t, { end, details, mid, slot }) {
  const [sx, sy, sp] = slot, PI = Math.PI;
  const settled = seg(t, end, end + 1.2);
  const sway = Math.sin((t - end) * 0.6) * 0.22 * settled;
  if (details) {
    L.press(t, end - 2.5, 1.5);
    const [mx, my, mp] = mid, r = ease.inOut3(seg(t, end - 0.6, end));
    L.logo.visible = t >= end - 2.5;
    L.place(L.logo, mx + (sx - mx) * r, my + (sy - my) * r, mp + (sp - mp) * r);
    L.logo.rotation.set(0, PI * 2 * r + sway, 0);
  } else {
    L.whole();
    const k = seg(t, end, end + 0.7);
    L.logo.visible = t >= end;
    L.place(L.logo, sx, sy, Math.max(0.001, sp * ease.back(k, 1.4)));
    L.logo.rotation.set(0, -PI * 3 * (1 - ease.out3(k)) + sway, 0);
  }
}
