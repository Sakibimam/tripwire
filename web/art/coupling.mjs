// Original model, rendered offline. The treasury app does not load Three.js.
import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const scene = new T.Scene();
const bg = "#ffffff";
const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(1080, 740);
renderer.setClearColor(bg,0);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
const room = new RoomEnvironment();
const pmrem = new T.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(room, .025).texture;
const camera = new T.OrthographicCamera(-4.50, 4.50, 3.0833, -3.0833, .01, 100);
camera.position.set(-3.75, 2.6, 9);
camera.lookAt(0, 0, 0);

const root = new T.Group();
scene.add(root);
const parts = [-1, 1].map(() => { const g = new T.Group(); root.add(g); return g; });
const metal = (color, roughness, metalness = 1) => new T.MeshStandardMaterial({ color, roughness, metalness });
const steel = metal("#b2b3ac", .23), edge = metal("#dbdcd2", .20), graphite = metal("#272820", .31, .88);
const recess = metal("#24251f", .52, .43), cable = metal("#858b85", .34), collar = metal("#918f80", .32);
const orange = metal("#e14316", .33, .34), copper = metal("#a55928", .27, .88);
const TAU = Math.PI * 2;

function mesh(g, geometry, material) {
  const item = new T.Mesh(geometry, material);
  g.add(item);
  return item;
}
// A closed surface of revolution, including bevels, shoulders and the inner bore.
function lathe(g, sign, shape, mat, facets = 120) {
  const points = [...shape, shape[0]].map(([x, r]) => new T.Vector2(r, sign * x));
  if (sign < 0) points.reverse();
  const geo = new T.LatheGeometry(points, facets);
  return mesh(g, geo.rotateZ(-Math.PI / 2), mat);
}
function sleeve(g, s, x, len, rad, bore, bevel, mat, facets) {
  return lathe(g, s, [[x,bore],[x,rad-bevel],[x+bevel,rad],[x+len-bevel,rad],[x+len,rad-bevel],[x+len,bore]], mat, facets);
}
function strand(x0, x1, radius, pitch, phi, thickness, wave = 0, turns = 40) {
  const pts = [];
  for (let i=0; i<=110; i++) {
    const t=i/110, a=phi+t*pitch;
    const r=radius+wave*Math.cos(t*turns+phi*2);
    pts.push(new T.Vector3(x0+(x1-x0)*t, r*Math.cos(a), r*Math.sin(a)));
  }
  return new T.TubeGeometry(new T.CatmullRomCurve3(pts), 108, thickness, 6, false);
}

// Independent red conductor. It never separates with the metal assembly.
sleeve(root, 1, -4.12, 8.24, .124, .008, .014, orange);
for (const [i,s] of [-1,1].entries()) {
  const g = parts[i];
  sleeve(g,s,.015,1.80,.51,.16,.032,recess);
  // Contact face: concentric machined seats and six captive contact pins.
  sleeve(g,s,.018,.18,.678,.187,.035,graphite);
  sleeve(g,s,.022,.035,.63,.545,.012,edge);
  sleeve(g,s,.009,.031,.298,.165,.008,copper);
  for(let k=0;k<6;k++) {
    const a=TAU*k/6;
    const pin = sleeve(g,s,.008,.036,.052,.018,.009,edge,24);
    pin.position.set(0,.415*Math.cos(a),.415*Math.sin(a));
  }
  // Stepped shell, swaged lock nut and recessed witness marks.
  sleeve(g,s,.125,1.02,.70,.48,.055,steel);
  sleeve(g,s,.18,.12,.716,.63,.014,collar);
  for (let j=0;j<3;j++) sleeve(g,s,.28+j*.046,.019,.705,.65,.005,graphite);
  sleeve(g,s,.46,.47,.80,.55,.058,i === 0 ? edge : graphite,6);
  const graduations=[];
  for(let j=0;j<60;j++) {
    const w=j%5===0?.068:.038;
    graduations.push(new T.BoxGeometry(w,.003,.012).translate(s*(.46-w/2),.701,0).rotateX(TAU*j/60));
  }
  mesh(g,mergeGeometries(graduations),recess);
  for(let j=0;j<2;j++) sleeve(g,s,.995+j*.058,.023,.703,.64,.006,graphite);
  sleeve(g,s,1.112,.39,.628,.42,.042,graphite);
  const ribs = [];
  for(let j=0;j<76;j++) {
    const a=TAU*j/76;
    const rib = new T.BoxGeometry(.23,.029,.023).translate(s*1.31,.63,0).rotateX(a);
    ribs.push(rib);
  }
  mesh(g,mergeGeometries(ribs),collar);
  lathe(g,s,[[1.475,.32],[1.475,.58],[1.50,.61],[1.59,.61],[1.65,.54],[1.8,.42],[1.81,.36]],steel);
  // Woven stainless shield, interleaved over/under in opposed helices.
  const strands = [];
  for(const handed of [-1,1]) for(let j=0;j<14;j++) for(let n=0;n<3;n++) {
    const phi=TAU*j/14+n*.069;
    strands.push(strand(s*1.68,s*2.99,.338,handed*5.0,phi,.017,
      handed*.015,70));
  }
  sleeve(g,s,1.7,1.29,.326,.16,.02,graphite);
  mesh(g,mergeGeometries(strands),cable);
  sleeve(g,s,2.925,.105,.363,.129,.018,edge);
  sleeve(g,s,2.987,.062,.256,.125,.015,graphite);
}

const light = new T.DirectionalLight(0xfff7df, 2.0);
light.position.set(-4,5,3); scene.add(light);
const bounce = new T.DirectionalLight(0xffffff,1.3);
bounce.position.set(3,-1,-3); scene.add(bounce);

function smooth(a) { const x=Math.min(1,Math.max(0,a)); return x*x*(3-2*x); }
const sheet = document.createElement("canvas");
sheet.width=1080; sheet.height=740;
const ctx=sheet.getContext("2d");
export function renderFrame(p) {
  const opened = smooth((p - .60) / .34);
  const turn = smooth(p);
  root.rotation.set(.12+turn*.52, -.05+turn*.29, .55-turn*.28);
  parts.forEach((g,i) => {
    const s=i===0?-1:1;
    g.position.x=s*opened*.88;
    g.rotation.x=s*(.09*turn+.21*opened);
  });
  renderer.render(scene,camera);
  ctx.fillStyle=bg; ctx.fillRect(0,0,1080,740);
  ctx.save(); ctx.translate(550,461); ctx.rotate(-.40+.21*turn); ctx.scale(395,55);
  const falloff=ctx.createRadialGradient(0,0,0,0,0,1);
  falloff.addColorStop(0,"rgba(59,52,40,.21)"); falloff.addColorStop(.53,"rgba(77,67,50,.105)"); falloff.addColorStop(1,"rgba(88,78,61,0)");
  ctx.fillStyle=falloff; ctx.fillRect(-1,-1,2,2); ctx.restore();
  ctx.drawImage(renderer.domElement,0,0);
  return sheet.toDataURL("image/png").split(",")[1];
}
