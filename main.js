// Coral Cove: a small sea-floor world for kids, WebXR (Quest 3) and desktop.
import * as THREE from 'three';

// ---------- helpers ----------
let seed = 20261123;
function rnd() {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rr = (a, b) => a + (b - a) * rnd();
const pick = a => a[Math.floor(rnd() * a.length)];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TIME = { value: 0 };
const tmpC = new THREE.Color();
const dummy = new THREE.Object3D();

// ---------- world layout ----------
const START = { x: 0, z: 10 };
const PALACE = { x: 0, z: -36 };
const SHIP = { x: 30, z: 16 };
const KELP = { x: -28, z: 4 };
const WORLD_R = 54;
const PLATEAU = 1.3;
const WATER = 22;
const ISLAND = { x: -30, z: -32 };
const shore = a => 1 + 0.12 * Math.sin(a * 5 + 1) + 0.06 * Math.sin(a * 11 + 2);

// the island: a rock that comes up from the sea floor, with a beach above the water
function islandH(x, z) {
    const dx = x - ISLAND.x, dz = z - ISLAND.z, d = Math.hypot(dx, dz);
    if (d > 22) return -99;
    const dd = d / shore(Math.atan2(dz, dx));
    if (dd < 5) return WATER + 1.4 - dd * dd * 0.02;
    if (dd < 8.5) return WATER + 0.9 - (dd - 5) / 3.5 * 1.4;
    return (WATER - 0.5) * (1 - smooth(8.5, 18, dd)) + 0.3 * Math.sin(x * 1.3 + z * 0.7) * smooth(8.5, 10, dd) * (1 - smooth(14, 18, dd));
}

function terrainH(x, z) {
    let h = 0.55 * Math.sin(x * 0.09 + 1.3) + 0.45 * Math.cos(z * 0.075 - 0.4)
        + 0.25 * Math.sin((x + z) * 0.17) + 0.12 * Math.sin(x * 0.37 - z * 0.29)
        + 0.05 * Math.sin(x * 1.1 + z * 0.9);
    const dp = Math.hypot(x - PALACE.x, z - PALACE.z);
    h += (0.4 - h) * smooth(17, 11, dp);
    h += (PLATEAU - 0.06 - h) * clamp((10 - dp) / 1.4, 0, 1);
    const r = Math.hypot(x, z);
    h += Math.min(14, Math.pow(Math.max(0, r - WORLD_R + 4) / 8, 2) * 4);
    return Math.max(h, islandH(x, z));
}

// walk height: terrain, or the palace platform where it is higher
function height(x, z) {
    const dp = Math.hypot(x - PALACE.x, z - PALACE.z);
    const h = terrainH(x, z);
    if (dp > 11) return h;
    return Math.max(h, PLATEAU + 0.03 - Math.max(0, dp - 9) * 0.6);
}

const zones = [
    { x: PALACE.x, z: PALACE.z, r: 11.5 },
    { x: SHIP.x, z: SHIP.z, r: 8 },
    { x: START.x, z: START.z, r: 2.5 },
    { x: ISLAND.x, z: ISLAND.z, r: 19 },
];
const free = (x, z, pad = 0) => Math.hypot(x, z) < WORLD_R - 3
    && zones.every(q => Math.hypot(x - q.x, z - q.z) > q.r + pad);
const inPath = (x, z) => Math.abs(x) < 2.2 && z > -26 && z < 12;

const colliders = [];   // { x, z, r }

// ---------- geometry tools ----------
function xf(g, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
    const m = new THREE.Matrix4().compose(V(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), V(...s));
    return g.applyMatrix4(m);
}

// parts: [geometry, color] where color is hex or fn(x,y,z) -> [r,g,b] in sRGB 0..1
function merge(parts) {
    const pos = [], nor = [], col = [];
    for (const [g0, c] of parts) {
        const g = g0.index ? g0.toNonIndexed() : g0;
        if (!g.attributes.normal) g.computeVertexNormals();
        const p = g.attributes.position.array, n = g.attributes.normal.array;
        for (let i = 0; i < p.length; i += 3) {
            pos.push(p[i], p[i + 1], p[i + 2]);
            nor.push(n[i], n[i + 1], n[i + 2]);
            if (typeof c === 'function') {
                const [r, gg, b] = c(p[i], p[i + 1], p[i + 2]);
                tmpC.setRGB(r, gg, b, THREE.SRGBColorSpace);
            } else tmpC.set(c);
            col.push(tmpC.r, tmpC.g, tmpC.b);
        }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    out.computeBoundingSphere();
    return out;
}

// ---------- materials with sway, fish wag and caustics ----------
const CAUSTIC = `
vec2 cHash(vec2 p) {
    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
    return fract(sin(p) * 43758.5453);
}
float caustic(vec2 p, float t) {
    p *= 2.4;
    p += 0.45 * vec2(sin(p.y * 0.7 + t * 0.7), cos(p.x * 0.6 + t * 0.55));
    p += 0.2 * vec2(sin(p.y * 1.9 - t * 0.9), cos(p.x * 1.7 + t * 0.8));
    vec2 i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            vec2 g = vec2(float(x), float(y));
            vec2 o = cHash(i + g);
            o = 0.5 + 0.4 * sin(t * 0.9 + 6.2831 * o);
            float d = length(g + o - f);
            if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
        }
    }
    float e = 1.0 - smoothstep(0.0, 0.12, d2 - d1);
    return e * e * (0.6 + 0.4 * sin(p.x * 0.4 + p.y * 0.3 + t));
}
`;

function mat(opts = {}, fx = {}) {
    const { caust = 0, sway = 0, wag = 0, Kind = THREE.MeshLambertMaterial } = fx;
    const m = new Kind(opts);
    m.onBeforeCompile = sh => {
        sh.uniforms.uTime = TIME;
        let v = 'uniform float uTime;\n' + sh.vertexShader;
        let f = sh.fragmentShader;
        let bend = '';
        if (sway) bend += `
            #ifdef USE_INSTANCING
            vec2 ip_ = instanceMatrix[3].xz;
            #else
            vec2 ip_ = modelMatrix[3].xz;
            #endif
            float hh_ = position.y * position.y * ${sway.toFixed(4)};
            transformed.x += sin(uTime * 1.3 + ip_.x * 0.7 + ip_.y * 0.4) * hh_;
            transformed.z += cos(uTime * 1.05 + ip_.y * 0.6 - ip_.x * 0.3) * hh_ * 0.6;`;
        if (wag) bend += `
            float tw_ = 1.0 - smoothstep(-0.6, 0.05, position.z);
            transformed.x += sin(uTime * 11.0 + float(gl_InstanceID) * 1.7 - position.z * 4.0) * tw_ * ${wag.toFixed(4)};`;
        v = v.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + bend);
        if (caust) {
            v = 'varying vec3 vWP;\nvarying vec3 vWN;\n' + v;
            v = v.replace('#include <project_vertex>', `#include <project_vertex>
                vec4 wp_ = vec4(transformed, 1.0);
                vec3 wn_ = objectNormal;
                #ifdef USE_INSTANCING
                wp_ = instanceMatrix * wp_;
                wn_ = mat3(instanceMatrix) * wn_;
                #endif
                vWP = (modelMatrix * wp_).xyz;
                vWN = normalize(mat3(modelMatrix) * wn_);`);
            f = 'uniform float uTime;\nvarying vec3 vWP;\nvarying vec3 vWN;\n' + CAUSTIC + f;
            f = f.replace('#include <opaque_fragment>', `
                float cfade_ = 1.0 - smoothstep(6.0, 26.0, distance(vWP, cameraPosition));
                outgoingLight += diffuseColor.rgb * caustic(vWP.xz, uTime) * ${caust.toFixed(3)} * smoothstep(0.1, 0.8, vWN.y) * cfade_ * (1.0 - smoothstep(${(WATER - 0.4).toFixed(2)}, ${WATER.toFixed(2)}, vWP.y));
                #include <opaque_fragment>`);
        }
        sh.vertexShader = v;
        sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => `cc|${caust}|${sway}|${wag}|${Kind.name}`;
    return m;
}

// ---------- renderer and scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

const FOG = 0x0e5a75;
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(FOG, 0.026);
scene.background = new THREE.Color(FOG);

const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 220);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
const EYE = 1.2;
camera.position.set(0, EYE, 0);

scene.add(new THREE.HemisphereLight(0xb8f0ff, 0x4a6a6a, 1.7));
const sun = new THREE.DirectionalLight(0xe0fbff, 1.5);
sun.position.set(0.3, 1, 0.25);
scene.add(sun);

// ---------- water dome, surface, light rays ----------
const ABOVE = { value: 0 };
const SKY = 0xc7e6f5;
const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uAbove: ABOVE },
    vertexShader: `varying vec3 vD; void main() { vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform float uAbove; varying vec3 vD;
        void main() {
            vec3 d = normalize(vD);
            float y = d.y;
            vec3 c;
            if (uAbove > 0.5) {
                vec3 hz = vec3(0.78, 0.9, 0.96), zen = vec3(0.30, 0.58, 0.92);
                float s = max(dot(d, normalize(vec3(0.3, 0.55, 0.25))), 0.0);
                c = mix(hz, zen, pow(max(y, 0.0), 0.6)) + vec3(1.0, 0.95, 0.8) * (pow(s, 600.0) * 2.0 + pow(s, 8.0) * 0.25);
                if (y < 0.0) c = hz;
            } else {
                vec3 deep = vec3(0.01, 0.10, 0.17), mid = vec3(0.055, 0.353, 0.459), top = vec3(0.45, 0.85, 0.95);
                c = y < 0.0 ? mix(mid, deep, clamp(-y * 2.5, 0.0, 1.0)) : mix(mid, top, pow(y, 1.6));
            }
            gl_FragColor = vec4(c, 1.0);
        }`,
}));
dome.renderOrder = -1;
scene.add(dome);

const surface = new THREE.Mesh(new THREE.PlaneGeometry(700, 700, 1, 1), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, depthWrite: false, fog: false, transparent: true,
    uniforms: { uTime: TIME, uIsland: { value: new THREE.Vector2(ISLAND.x, ISLAND.z) } },
    vertexShader: `varying vec3 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uTime; uniform vec2 uIsland; varying vec3 vW;
        float shoreN(float a) { return 1.0 + 0.12 * sin(a * 5.0 + 1.0) + 0.06 * sin(a * 11.0 + 2.0); }
        void main() {
            vec2 p = vW.xz;
            float w = sin(p.x * 0.35 + uTime * 0.7) * sin(p.y * 0.3 - uTime * 0.5) + 0.5 * sin((p.x + p.y) * 0.22 + uTime * 0.9)
                    + 0.3 * sin(p.x * 0.9 - p.y * 0.7 + uTime * 1.3);
            float d = distance(vW, cameraPosition);
            vec2 q = p - uIsland;
            float an = atan(q.y, q.x + 1e-4);
            float dd = length(q) / shoreN(an);
            float foam = 1.0 - smoothstep(0.0, 0.8, abs(dd - 7.5 - 0.3 * sin(uTime * 1.3 + an * 7.0)));
            if (cameraPosition.y > ${WATER.toFixed(1)}) {
                vec3 c = mix(vec3(0.03, 0.30, 0.42), vec3(0.10, 0.52, 0.60), smoothstep(0.2, 1.6, w + 0.5));
                float g = pow(max(0.0, sin(p.x * 2.3 + uTime * 1.7) * sin(p.y * 2.1 - uTime * 1.3)), 16.0);
                c += vec3(g * 0.6 + foam * 0.75);
                float f = 1.0 - exp(-pow(d * 0.009, 2.0));
                c = mix(c, vec3(0.78, 0.9, 0.96), f);
                gl_FragColor = vec4(c, mix(0.82, 1.0, max(f, foam)));
            } else {
                vec3 c = mix(vec3(0.30, 0.72, 0.85), vec3(0.85, 1.0, 1.0), smoothstep(0.5, 1.5, w + 0.5)) + vec3(foam * 0.25);
                float fade = exp(-d * 0.013);
                gl_FragColor = vec4(mix(vec3(0.055, 0.353, 0.459), c, fade), 1.0);
            }
        }`,
}));
surface.rotation.x = -Math.PI / 2;
surface.position.y = WATER;
surface.renderOrder = 1;
scene.add(surface);

function buildRays() {
    const g = new THREE.CylinderGeometry(0.5, 2.6, 26, 14, 1, true);
    g.translate(0, -13, 0);
    const m = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
        uniforms: { uTime: TIME },
        vertexShader: `varying float vEdge; varying float vH; varying float vSeed; varying float vDist;
            void main() {
                vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
                vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
                vec3 v = normalize(cameraPosition - w.xyz);
                vEdge = abs(dot(n, v)); vH = uv.y; vSeed = instanceMatrix[3].x + instanceMatrix[3].z; vDist = length(cameraPosition - w.xyz);
                gl_Position = projectionMatrix * viewMatrix * w;
            }`,
        fragmentShader: `uniform float uTime; varying float vEdge; varying float vH; varying float vSeed; varying float vDist;
            void main() {
                float a = pow(vEdge, 2.0) * vH * (0.55 + 0.45 * sin(uTime * 0.5 + vSeed)) * 0.11 * smoothstep(2.0, 7.0, vDist);
                gl_FragColor = vec4(vec3(0.75, 0.97, 1.0), a);
            }`,
    });
    const n = 22;
    const mesh = new THREE.InstancedMesh(g, m, n);
    for (let i = 0; i < n; i++) {
        const a = rr(0, Math.PI * 2), r = rr(2, 44);
        dummy.position.set(Math.cos(a) * r, 21, Math.sin(a) * r);
        dummy.rotation.set(rr(-0.12, 0.12) + 0.08, 0, rr(-0.12, 0.12) + 0.05);
        dummy.scale.set(rr(0.6, 1.4), rr(0.8, 1.05), rr(0.6, 1.4));
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    rays = mesh;
}
let rays = null;

// ---------- terrain ----------
function buildTerrain() {
    const g = new THREE.PlaneGeometry(200, 200, 210, 210);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const col = [];
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        p.setY(i, terrainH(x, z));
        const n = 0.5 + 0.5 * Math.sin(x * 1.7 + z * 0.3) * Math.sin(z * 1.3 - x * 0.4);
        const n2 = 0.5 + 0.5 * Math.sin(x * 0.21 - z * 0.33);
        const rock = smooth(WORLD_R - 3, WORLD_R + 5, Math.hypot(x, z));
        let r = 0.98 - 0.07 * n - 0.05 * n2, gg = 0.82 - 0.07 * n - 0.03 * n2, b = 0.60 - 0.05 * n;
        r += (0.45 - r) * rock; gg += (0.42 - gg) * rock; b += (0.50 - b) * rock;
        const ih = islandH(x, z);
        if (ih > -50) {
            const isl = clamp(ih / 3, 0, 1), k = 0.85 + 0.15 * Math.sin(ih * 2.7 + x * 0.3);
            let ir = 0.52 * k, ig = 0.46 * k, ib = 0.42 * k;
            const s2 = smooth(WATER - 0.8, WATER + 0.2, ih);
            ir += (0.97 - ir) * s2; ig += (0.9 - ig) * s2; ib += (0.72 - ib) * s2;
            r += (ir - r) * isl; gg += (ig - gg) * isl; b += (ib - b) * isl;
        }
        tmpC.setRGB(r, gg, b, THREE.SRGBColorSpace);
        col.push(tmpC.r, tmpC.g, tmpC.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, mat({ vertexColors: true }, { caust: 0.55 })));
}

// ---------- instancing ----------
function instanced(geo, material, items, add = true) {
    const m = new THREE.InstancedMesh(geo, material, items.length);
    items.forEach((it, i) => {
        dummy.position.set(...it.p);
        dummy.rotation.set(...(it.r || [0, 0, 0]));
        if (typeof it.s === 'number') dummy.scale.setScalar(it.s); else dummy.scale.set(...it.s);
        dummy.updateMatrix();
        m.setMatrixAt(i, dummy.matrix);
        if (it.c !== undefined) m.setColorAt(i, tmpC.set(it.c));
    });
    m.computeBoundingSphere();
    if (add) scene.add(m);
    return m;
}

// ---------- rocks ----------
function rockGeo() {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.18 * Math.sin(x * 3.1 + y * 2.3) * Math.sin(z * 2.7 + y * 1.9) + 0.07 * Math.sin(x * 7 + z * 5);
        x *= k; y *= k; z *= k;
        if (y < -0.3) y = -0.3 + (y + 0.3) * 0.3;
        p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return g;
}

function buildRocks() {
    const items = [];
    const cols = [0x8d8296, 0x7d8a8f, 0x9a8a7a, 0x6f7b88, 0xa08fa8];
    for (let i = 0; i < 70; i++) {
        const a = i / 70 * Math.PI * 2 + rr(-0.04, 0.04), r = WORLD_R + rr(-0.5, 5);
        const x = Math.cos(a) * r, z = Math.sin(a) * r, s = rr(3, 7);
        items.push({ p: [x, height(x, z) - s * 0.2, z], r: [rr(0, 3), rr(0, 3), 0], s: [s * rr(0.8, 1.3), s * rr(0.6, 1.1), s], c: pick(cols) });
    }
    let n = 0;
    while (n < 55) {
        const x = rr(-46, 46), z = rr(-46, 46);
        if (!free(x, z, 1) || inPath(x, z)) continue;
        const s = rr(0.35, 1.9), sy = s * rr(0.5, 1.0), y = height(x, z) - s * 0.15;
        items.push({ p: [x, y, z], r: [0, rr(0, 6), 0], s: [s * rr(0.8, 1.4), sy, s * rr(0.8, 1.3)], c: pick(cols) });
        if (s > 0.9) colliders.push({ x, z, r: s * 1.0, top: y + sy * 1.05, land: true });
        n++;
    }
    instanced(rockGeo(), mat({}, { caust: 0.8 }), items);
}

// ---------- corals, grass, kelp, shells ----------
const CORAL_COLS = [0xff6f91, 0xff9671, 0xffc75f, 0xc56cf0, 0x7ee8fa, 0xff5e78, 0xf9f871, 0x9b5de5, 0x00c2ff, 0xff8fab, 0xff7b3a];

function brainGeo() {
    const g = new THREE.IcosahedronGeometry(0.5, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.05 * Math.sin(x * 22) * Math.sin(y * 22) * Math.sin(z * 22);
        x *= k; y *= k * 0.75; z *= k;
        if (y < -0.05) y = -0.05 + (y + 0.05) * 0.2;
        p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    return merge([[g, (x, y, z) => { const k = 0.85 + 0.15 * Math.sin(x * 30 + z * 20); return [k, k, k]; }]]);
}

function branchGeo() {
    const parts = [];
    const up = V(0, 1, 0);
    function br(p, dir, len, rad, depth) {
        const c = new THREE.CylinderGeometry(rad * 0.75, rad, len, 6, 1);
        c.translate(0, len / 2, 0);
        c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
        c.translate(p.x, p.y, p.z);
        parts.push([c, (x, y) => { const k = 0.7 + 0.3 * Math.min(1, y / 0.9); return [k, k, k]; }]);
        const end = p.clone().addScaledVector(dir, len);
        if (depth === 0) {
            const s = new THREE.SphereGeometry(rad * 0.95, 6, 4);
            s.translate(end.x, end.y, end.z);
            parts.push([s, 0xffffff]);
            return;
        }
        const n = 2 + (rnd() < 0.4 ? 1 : 0);
        for (let k = 0; k < n; k++) {
            const nd = dir.clone().add(V(rr(-0.8, 0.8), rr(0.2, 0.7), rr(-0.8, 0.8))).normalize();
            br(end, nd, len * rr(0.65, 0.85), rad * 0.72, depth - 1);
        }
    }
    br(V(0, -0.05, 0), up.clone(), 0.32, 0.06, 3);
    return merge(parts);
}

function tubeGeo() {
    const parts = [];
    for (let k = 0; k < 7; k++) {
        const h = rr(0.2, 0.65), r = rr(0.04, 0.08), a = rr(0, 6.28), d = rr(0, 0.16);
        const c = new THREE.CylinderGeometry(r, r * 1.15, h, 9, 1);
        c.translate(Math.cos(a) * d, h / 2 - 0.03, Math.sin(a) * d);
        parts.push([c, (x, y) => y > h - 0.04 ? [0.35, 0.2, 0.3] : [1, 1, 1]]);
    }
    return merge(parts);
}

function fanGeo() {
    const g = new THREE.RingGeometry(0.03, 0.55, 26, 6, 0, Math.PI);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, 0.06 * Math.sin(p.getX(i) * 6));
    g.computeVertexNormals();
    return merge([[g, (x, y) => { const k = 0.6 + 0.4 * Math.min(1, Math.hypot(x, y) / 0.5); return [k, k, k]; }]]);
}

function anemoneGeo() {
    const parts = [[xf(new THREE.CylinderGeometry(0.11, 0.14, 0.12, 10), [0, 0.06, 0]), 0xd0a0b0]];
    for (let k = 0; k < 26; k++) {
        const a = k / 26 * Math.PI * 2 + rr(-0.1, 0.1), d = rr(0.02, 0.1);
        const c = new THREE.ConeGeometry(0.014, rr(0.15, 0.24), 5);
        c.translate(0, 0.1, 0);
        const dir = V(Math.cos(a) * d * 6, 1, Math.sin(a) * d * 6).normalize();
        c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), dir));
        c.translate(Math.cos(a) * d, 0.11, Math.sin(a) * d);
        parts.push([c, (x, y) => y > 0.26 ? [1, 0.95, 1] : [1, 0.6, 0.85]]);
    }
    return merge(parts);
}

function buildReef() {
    const centers = [];
    let guard = 0;
    while (centers.length < 46 && guard++ < 2000) {
        const a = rr(0, Math.PI * 2), r = rr(3.5, 47);
        const x = Math.cos(a) * r + START.x * 0.3, z = Math.sin(a) * r;
        if (free(x, z, 0.5)) centers.push({ x, z });
    }
    for (let i = 0; i < 10; i++) {
        const a = i / 10 * Math.PI * 2, x = PALACE.x + Math.sin(a) * 13.5, z = PALACE.z + Math.cos(a) * 13.5;
        if (free(x, z)) centers.push({ x, z });
    }
    const types = { brain: [], branch: [], tube: [], fan: [], anemone: [] };
    const keys = ['brain', 'branch', 'branch', 'tube', 'fan', 'anemone', 'brain', 'tube'];
    for (const c of centers) {
        const n = Math.floor(rr(5, 13));
        const pal = [pick(CORAL_COLS), pick(CORAL_COLS), pick(CORAL_COLS)];
        for (let k = 0; k < n; k++) {
            const x = c.x + rr(-2.6, 2.6), z = c.z + rr(-2.6, 2.6);
            if (!free(x, z)) continue;
            const t = pick(keys), s = t === 'brain' ? rr(0.45, 1.1) : rr(0.7, 1.9);
            types[t].push({ p: [x, height(x, z) - 0.03, z], r: [0, rr(0, 6.28), 0], s, c: pick(pal) });
        }
    }
    const coralMat = mat({ vertexColors: true }, { caust: 0.6 });
    instanced(brainGeo(), coralMat, types.brain);
    instanced(branchGeo(), coralMat, types.branch);
    instanced(tubeGeo(), coralMat, types.tube);
    instanced(fanGeo(), mat({ vertexColors: true, side: THREE.DoubleSide }, { caust: 0.4, sway: 0.25 }), types.fan);
    instanced(anemoneGeo(), mat({ vertexColors: true }, { sway: 0.9 }), types.anemone);
    return centers;
}

function buildGrass() {
    const g = new THREE.PlaneGeometry(0.05, 0.5, 1, 4);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const t = p.getY(i) + 0.25;
        p.setX(i, p.getX(i) * (1 - t * 1.6));
        p.setY(i, t);
    }
    g.computeVertexNormals();
    const geo = merge([[g, (x, y) => { const k = 0.55 + 0.45 * y / 0.5; return [k, k, k]; }]]);
    const items = [], cols = [0x5fae4f, 0x7cc35a, 0x4f9a5e, 0x8fcf6a, 0x6fbf73];
    for (let i = 0; i < 46; i++) {
        const cx = rr(-46, 46), cz = rr(-46, 46);
        if (!free(cx, cz, 1)) continue;
        const col = pick(cols);
        for (let k = 0; k < 90; k++) {
            const a = rr(0, 6.28), d = Math.sqrt(rnd()) * rr(1.5, 3.2);
            const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
            if (!free(x, z)) continue;
            items.push({ p: [x, height(x, z) - 0.02, z], r: [rr(-0.15, 0.15), rr(0, 6.28), rr(-0.15, 0.15)], s: [1, rr(0.6, 1.7), 1], c: col });
        }
    }
    instanced(geo, mat({ vertexColors: true, side: THREE.DoubleSide }, { sway: 0.5 }), items);
}

function buildKelp() {
    const g = new THREE.PlaneGeometry(0.34, 1, 1, 24);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const t = p.getY(i) + 0.5;
        const w = 0.4 + 0.6 * Math.sin(Math.PI * Math.min(1, t * 1.15));
        p.setX(i, p.getX(i) * w + Math.sin(t * 25) * 0.05);
        p.setY(i, t * 8);
    }
    g.computeVertexNormals();
    const geo = merge([[g, (x, y) => { const t = y / 8; return [0.28 + 0.4 * t, 0.40 + 0.3 * t, 0.12 + 0.05 * t]; }]]);
    const items = [];
    for (let i = 0; i < 130; i++) {
        const a = rr(0, 6.28), d = Math.sqrt(rnd()) * 13;
        const x = KELP.x + Math.cos(a) * d, z = KELP.z + Math.sin(a) * d;
        if (!free(x, z)) continue;
        items.push({ p: [x, height(x, z) - 0.05, z], r: [0, rr(0, 6.28), 0], s: [rr(0.8, 1.3), rr(0.6, 1.3), 1], c: pick([0xffffff, 0xe8f0c0, 0xd0e8a0]) });
    }
    for (let i = 0; i < 40; i++) {
        const a = rr(0, 6.28), r = rr(WORLD_R - 9, WORLD_R - 4);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (Math.hypot(x - PALACE.x, z - PALACE.z) < 12 || Math.hypot(x - ISLAND.x, z - ISLAND.z) < 18) continue;
        items.push({ p: [x, height(x, z) - 0.05, z], r: [0, rr(0, 6.28), 0], s: [1, rr(0.7, 1.4), 1], c: 0xffffff });
    }
    instanced(geo, mat({ vertexColors: true, side: THREE.DoubleSide }, { sway: 0.018 }), items);
}

function buildShells() {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        pts.push(new THREE.Vector2(0.004 + 0.07 * Math.sin(Math.PI * Math.min(1, t * 1.1)) * (1 - 0.6 * t) * (1 + 0.1 * Math.sin(t * 30)), t * 0.2));
    }
    const conch = new THREE.LatheGeometry(pts, 12);
    conch.rotateZ(Math.PI / 2);
    conch.translate(0.1, 0.035, 0);
    const geo = merge([[conch, (x, y, z) => { const k = 0.8 + 0.2 * Math.sin(x * 60); return [k, k * 0.97, k * 0.94]; }]]);
    const items = [], cols = [0xffe0f0, 0xfff1d6, 0xffd1b3, 0xe8d5ff, 0xffffff];
    let n = 0;
    while (n < 70) {
        const x = rr(-46, 46), z = rr(-46, 46);
        if (!free(x, z)) continue;
        items.push({ p: [x, height(x, z), z], r: [0, rr(0, 6.28), 0], s: rr(0.8, 1.6), c: pick(cols) });
        n++;
    }
    instanced(geo, mat({ vertexColors: true }, { caust: 0.5 }), items);
}

// ---------- palace ----------
function buildPalace() {
    const parts = [];
    const pearl = 0xf3eaf7, pink = 0xffb3d1, lav = 0xc9b6ff, aqua = 0x9ff3ee, gold = 0xffb36b, floor = 0xf6d9cf;
    const TOP = PLATEAU;
    parts.push([xf(new THREE.CylinderGeometry(9.0, 11.0, 1.2, 48), [0, TOP - 0.57, 0]), floor]);
    parts.push([xf(new THREE.CylinderGeometry(8.2, 8.4, 0.12, 48), [0, TOP + 0.06, 0]), pink]);
    const tower = (x, z, r, h, col, spire) => {
        parts.push([xf(new THREE.CylinderGeometry(r, r * 1.12, h, 22), [x, TOP + h / 2, z]), col]);
        parts.push([xf(new THREE.TorusGeometry(r * 1.12, 0.12, 6, 24), [x, TOP + h * 0.78, z], [Math.PI / 2, 0, 0]), gold]);
        parts.push([xf(new THREE.TorusGeometry(r * 1.1, 0.16, 6, 24), [x, TOP + h, z], [Math.PI / 2, 0, 0]), pearl]);
        const sh = h * 0.6;
        const pts = [];
        for (let k = 0; k <= 22; k++) {
            const t = k / 22;
            pts.push(new THREE.Vector2(Math.max(0.01, r * 1.2 * (1 - t) * (0.9 + 0.1 * Math.cos(t * Math.PI * 14))), t * sh));
        }
        parts.push([xf(new THREE.LatheGeometry(pts, 22), [x, TOP + h, z]), spire]);
        parts.push([xf(new THREE.SphereGeometry(0.28, 12, 8), [x, TOP + h + sh + 0.1, z]), gold]);
        const out = Math.atan2(x, z);
        for (let k = 0; k < 2; k++) {
            const wy = TOP + h * (0.35 + k * 0.25);
            const wx = x + Math.sin(out) * r * 1.02, wz = z + Math.cos(out) * r * 1.02;
            parts.push([xf(new THREE.CapsuleGeometry(0.22, 0.4, 3, 8), [wx, wy, wz], [0, out, 0], [1, 1, 0.3]), 0x3a3060]);
        }
        colliders.push({ x: PALACE.x + x, z: PALACE.z + z, r: r * 1.12 + 0.2, top: TOP + h * 1.6, land: false });
    };
    const ring = [];
    const cols = [pink, lav, aqua, pink, lav, aqua, pink];
    for (let i = 0; i < 7; i++) {
        const a = (i + 0.5) / 7 * Math.PI * 2;
        const x = Math.sin(a) * 6.6, z = Math.cos(a) * 6.6;
        const h = rr(5.5, 8.5);
        ring.push({ x, z });
        tower(x, z, rr(0.9, 1.2), h, cols[i], i % 2 ? pink : lav);
    }
    tower(0, -1.8, 2.2, 12, lav, pink);
    tower(-3.2, -3.6, 1.2, 9, aqua, lav);
    tower(3.2, -3.6, 1.2, 9, pink, aqua);
    for (let i = 0; i < 6; i++) {
        const a = ring[i], b = ring[i + 1];
        const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, len = Math.hypot(b.x - a.x, b.z - a.z);
        const ang = -Math.atan2(b.z - a.z, b.x - a.x);
        parts.push([xf(new THREE.BoxGeometry(len, 3.0, 0.5), [mx, TOP + 1.5, mz], [0, ang, 0]), pearl]);
        for (let k = 0; k < 6; k++) {
            const t = (k + 0.5) / 6;
            parts.push([xf(new THREE.SphereGeometry(0.3, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
                [a.x + (b.x - a.x) * t, TOP + 3.0, a.z + (b.z - a.z) * t]), aqua]);
        }
        for (let k = 0; k <= 8; k++) {
            const t = k / 8;
            colliders.push({ x: PALACE.x + a.x + (b.x - a.x) * t, z: PALACE.z + a.z + (b.z - a.z) * t, r: 0.5, top: TOP + 3.3, land: true });
        }
    }
    parts.push([xf(new THREE.TorusGeometry(2.5, 0.35, 10, 28, Math.PI), [0, TOP + 2.6, 6.8]), aqua]);
    parts.push([xf(new THREE.TorusGeometry(2.5, 0.12, 6, 28, Math.PI), [0, TOP + 2.6, 7.15]), gold]);
    for (const sx of [-2.5, 2.5]) {
        parts.push([xf(new THREE.CylinderGeometry(0.35, 0.4, 2.6, 12), [sx, TOP + 1.3, 6.8]), pearl]);
        colliders.push({ x: PALACE.x + sx, z: PALACE.z + 6.8, r: 0.5, top: TOP + 5.3, land: false });
    }
    const m = new THREE.Mesh(merge(parts), mat({ vertexColors: true }, { caust: 0.35 }));
    m.position.set(PALACE.x, 0, PALACE.z);
    scene.add(m);
}

// ---------- ship ----------
function buildShip() {
    const wood = (x, y, z) => { const k = 0.5 + 0.5 * Math.sin(y * 16 + Math.sin(z * 0.7)); return [0.40 + 0.1 * k, 0.27 + 0.06 * k, 0.16 + 0.04 * k]; };
    const plank = (x, y, z) => { const k = 0.5 + 0.5 * Math.sin(x * 9); return [0.50 + 0.08 * k, 0.36 + 0.05 * k, 0.22 + 0.03 * k]; };
    const hull = new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    hull.scale(2.4, 1.9, 7);
    const parts = [[hull, wood]];
    parts.push([xf(new THREE.BoxGeometry(4.3, 0.15, 9), [0, -0.3, -0.6]), plank]);
    parts.push([xf(new THREE.BoxGeometry(3.2, 1.7, 2.4), [0, 0.5, -4.3]), wood]);
    for (const sx of [-1, 1]) parts.push([xf(new THREE.BoxGeometry(0.05, 0.4, 0.5), [sx * 1.62, 0.8, -4.0]), 0x1d2a33]);
    parts.push([xf(new THREE.CylinderGeometry(0.14, 0.19, 9, 8), [0, 4.2, 0.8], [0.22, 0, 0]), wood]);
    parts.push([xf(new THREE.CylinderGeometry(0.08, 0.08, 4, 6), [0, 6.4, 1.3], [0.22, 0, Math.PI / 2]), wood]);
    const sail = new THREE.PlaneGeometry(3.4, 2.6, 8, 5);
    const sp = sail.attributes.position;
    for (let i = 0; i < sp.count; i++) sp.setZ(i, 0.25 * Math.sin(sp.getX(i) * 1.3) + 0.15 * Math.sin(sp.getY(i) * 2.1));
    sail.computeVertexNormals();
    parts.push([xf(sail, [0, 5.0, 1.05], [0.22, 0, 0]), 0xd8cfb8]);
    parts.push([xf(new THREE.CylinderGeometry(0.12, 0.16, 2.4, 8), [0, 0.7, -2.2], [-0.5, 0, 0.3]), wood]);
    const m = new THREE.Mesh(merge(parts), mat({ vertexColors: true, side: THREE.DoubleSide }, { caust: 0.6 }));
    m.position.set(SHIP.x, height(SHIP.x, SHIP.z) + 0.8, SHIP.z);
    m.rotation.set(0.05, 0.9, 0.3);
    m.updateMatrixWorld();
    scene.add(m);
    for (let z = -6; z <= 6; z += 1.5) {
        const w = V(0, 0, z).applyMatrix4(m.matrixWorld);
        colliders.push({ x: w.x, z: w.z, r: 2.2 * Math.sqrt(Math.max(0.15, 1 - (z / 7) ** 2)), top: w.y + 1.4, land: false });
    }
}

// ---------- particles: bubbles, sparkles, coins ----------
const BN = 420;
const bub = { p: new Float32Array(BN * 3), v: new Float32Array(BN * 3), s: new Float32Array(BN), life: new Float32Array(BN), born: new Float32Array(BN), pop: new Uint8Array(BN), next: 0 };
const bubMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    vertexShader: `varying float vEdge; varying vec3 vN;
        void main() {
            vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
            vec3 n = normalize(mat3(modelMatrix * instanceMatrix) * normal);
            vEdge = abs(dot(n, normalize(cameraPosition - w.xyz))); vN = n;
            gl_Position = projectionMatrix * viewMatrix * w;
        }`,
    fragmentShader: `varying float vEdge; varying vec3 vN;
        void main() {
            float rim = 1.0 - vEdge;
            float a = 0.06 + pow(rim, 2.5) * 0.75;
            float spec = pow(max(dot(vN, normalize(vec3(0.3, 1.0, 0.4))), 0.0), 40.0);
            gl_FragColor = vec4(mix(vec3(0.6, 0.92, 1.0), vec3(1.0), rim * rim) + spec, a + spec);
        }`,
}), BN);
bubMesh.frustumCulled = false;
bubMesh.renderOrder = 3;
scene.add(bubMesh);
bub.life.fill(0);

function emitBubble(x, y, z, vx, vy, vz, s, life, poppable) {
    const i = bub.next;
    bub.next = (i + 1) % BN;
    bub.p.set([x, y, z], i * 3);
    bub.v.set([vx, vy, vz], i * 3);
    bub.s[i] = s;
    bub.life[i] = life;
    bub.born[i] = TIME.value;
    bub.pop[i] = poppable ? 1 : 0;
}

const SN = 260;
const spk = { p: new Float32Array(SN * 3), v: new Float32Array(SN * 3), life: new Float32Array(SN), max: new Float32Array(SN), c: new Float32Array(SN * 3), s: new Float32Array(SN), next: 0 };
const spkMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }), SN);
for (let i = 0; i < SN; i++) spkMesh.setColorAt(i, tmpC.setRGB(0, 0, 0));
spkMesh.frustumCulled = false;
spkMesh.renderOrder = 4;
scene.add(spkMesh);

function sparkle(pos, hex, n = 20, speed = 1.2, size = 0.025) {
    const c = new THREE.Color(hex);
    for (let k = 0; k < n; k++) {
        const i = spk.next;
        spk.next = (i + 1) % SN;
        const d = V(rr(-1, 1), rr(-0.3, 1.2), rr(-1, 1)).normalize().multiplyScalar(speed * rr(0.3, 1));
        spk.p.set([pos.x, pos.y, pos.z], i * 3);
        spk.v.set([d.x, d.y, d.z], i * 3);
        spk.life[i] = spk.max[i] = rr(0.7, 1.4);
        spk.c.set([c.r, c.g, c.b], i * 3);
        spk.s[i] = size * rr(0.6, 1.4);
    }
}

const CN = 70;
const coins = [];
const coinMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 14),
    new THREE.MeshLambertMaterial({ color: 0xffc83d, emissive: 0x6a4300 }), CN);
coinMesh.frustumCulled = false;
scene.add(coinMesh);
for (let i = 0; i < CN; i++) coins.push({ p: V(), v: V(), r: V(), w: V(), life: 0 });
let coinNext = 0;

function coinBurst(pos, n) {
    for (let k = 0; k < n; k++) {
        const c = coins[coinNext];
        coinNext = (coinNext + 1) % CN;
        c.p.copy(pos);
        c.v.set(rr(-0.9, 0.9), rr(1.8, 3.0), rr(-0.9, 0.9));
        c.w.set(rr(-8, 8), rr(-8, 8), rr(-8, 8));
        c.life = rr(4, 6);
        c.ground = height(pos.x, pos.z) + 0.01;
    }
}

// ---------- audio ----------
let AC = null, master = null, ambLP = null, ambG = null, NOISE = null;
function audioInit() {
    if (AC) { AC.resume(); return; }
    AC = new (window.AudioContext || window.webkitAudioContext)();
    master = AC.createGain();
    master.gain.value = 0.8;
    master.connect(AC.destination);
    const len = AC.sampleRate * 4, buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    const src = AC.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const lp = AC.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const g = AC.createGain();
    g.gain.value = 0.35;
    ambLP = lp;
    ambG = g;
    NOISE = AC.createBuffer(1, AC.sampleRate, AC.sampleRate);
    const nd = NOISE.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const lfo = AC.createOscillator(), lg = AC.createGain();
    lfo.frequency.value = 0.08;
    lg.gain.value = 0.12;
    lfo.connect(lg);
    lg.connect(g.gain);
    lfo.start();
    src.connect(lp);
    lp.connect(g);
    g.connect(master);
    src.start();
}

// under the water: low and soft; above the water: brighter, like waves
function setAmbient(above) {
    if (!AC) return;
    ambLP.frequency.setTargetAtTime(above ? 1400 : 380, AC.currentTime, 0.3);
    ambG.gain.setTargetAtTime(above ? 0.22 : 0.35, AC.currentTime, 0.3);
}

function noiseHit(dur, f, q, vol, when = 0) {
    if (!AC) return;
    const t0 = AC.currentTime + when;
    const n = AC.createBufferSource(), bp = AC.createBiquadFilter(), g = AC.createGain();
    n.buffer = NOISE;
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(f, t0);
    bp.frequency.exponentialRampToValueAtTime(f * 0.4, t0 + dur);
    bp.Q.value = q;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    n.connect(bp);
    bp.connect(g);
    g.connect(master);
    n.start(t0);
    n.stop(t0 + dur + 0.05);
}
const splashSnd = (v = 1) => { noiseHit(0.6, 1400, 0.8, 0.35 * v); noiseHit(0.3, 3200, 1, 0.15 * v, 0.05); };

function whistle(vol = 0.07) {
    if (!AC) return;
    const t0 = AC.currentTime;
    const o = AC.createOscillator(), g = AC.createGain(), vib = AC.createOscillator(), vg = AC.createGain();
    o.frequency.setValueAtTime(1400, t0);
    o.frequency.exponentialRampToValueAtTime(2600, t0 + 0.25);
    o.frequency.exponentialRampToValueAtTime(1700, t0 + 0.55);
    vib.frequency.value = 14;
    vg.gain.value = 60;
    vib.connect(vg);
    vg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    vib.start(t0);
    o.stop(t0 + 0.65);
    vib.stop(t0 + 0.65);
    for (let i = 0; i < 5; i++) tone(2500 + Math.random() * 800, 0.02, vol * 0.6, 'square', 0.65 + i * 0.05);
}

function bark(vol = 0.12) {
    if (!AC) return;
    for (let k = 0; k < 2; k++) {
        const t0 = AC.currentTime + k * 0.26;
        const o = AC.createOscillator(), lp = AC.createBiquadFilter(), g = AC.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(380, t0);
        o.frequency.exponentialRampToValueAtTime(220, t0 + 0.16);
        lp.type = 'lowpass';
        lp.frequency.value = 900;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
        o.connect(lp);
        lp.connect(g);
        g.connect(master);
        o.start(t0);
        o.stop(t0 + 0.2);
    }
}

function tone(f, dur, vol = 0.2, type = 'sine', when = 0, slideTo = 0) {
    if (!AC) return;
    const t0 = AC.currentTime + when;
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
}

const PENTA = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5];
const chime = () => { const f = PENTA[Math.floor(Math.random() * PENTA.length)]; tone(f, 1.3, 0.16); tone(f * 2, 0.7, 0.04, 'triangle'); };
const popSnd = () => tone(650 + Math.random() * 500, 0.09, 0.14, 'sine', 0, 220);
const blub = () => tone(160 + Math.random() * 120, 0.16, 0.07, 'sine', 0, 520);
const fanfare = () => [0, 2, 4, 5, 7].forEach((k, i) => { tone(PENTA[k], 1.0, 0.14, 'sine', i * 0.11); tone(PENTA[k] * 2, 0.5, 0.03, 'triangle', i * 0.11); });
const magicSnd = () => [7, 5, 4, 2].forEach((k, i) => tone(PENTA[k], 0.6, 0.08, 'triangle', i * 0.06));
const clicks = () => { for (let i = 0; i < 4; i++) tone(1800 + Math.random() * 400, 0.03, 0.06, 'square', i * 0.07); };
function whaleSong(vol) {
    if (!AC) return;
    const t0 = AC.currentTime;
    const o = AC.createOscillator(), g = AC.createGain(), lp = AC.createBiquadFilter(), vib = AC.createOscillator(), vg = AC.createGain();
    lp.type = 'lowpass';
    lp.frequency.value = 700;
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(150, t0);
    o.frequency.linearRampToValueAtTime(260, t0 + 1.3);
    o.frequency.linearRampToValueAtTime(130, t0 + 3.2);
    vib.frequency.value = 5;
    vg.gain.value = 6;
    vib.connect(vg);
    vg.connect(o.frequency);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t0 + 3.4);
    o.connect(lp);
    lp.connect(g);
    g.connect(master);
    o.start(t0);
    vib.start(t0);
    o.stop(t0 + 3.5);
    vib.stop(t0 + 3.5);
}

// ---------- touchable things ----------
const touchables = [];   // { p, r, feet, head, cd, act(src) }
const animators = [];    // fn(dt, t)

const STAR_COLS = [0xff7a3d, 0xff4f6d, 0xb15cff, 0xffc93c, 0xff8fd1];
function buildStars() {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
        const a = i / 10 * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.055 : 0.15;
        if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.012, bevelSegments: 2 });
    g.rotateX(-Math.PI / 2);
    const mats = STAR_COLS.map(c => mat({ color: c }, { caust: 0.5 }));
    const spots = [];
    for (let i = 0; i < 7; i++) { const a = i / 7 * 6.28 + 0.4, d = rr(2, 6); spots.push([START.x + Math.cos(a) * d, START.z + Math.sin(a) * d]); }
    while (spots.length < 40) { const x = rr(-46, 46), z = rr(-46, 46); if (free(x, z)) spots.push([x, z]); }
    for (const [x, z] of spots) {
        const k = Math.floor(rnd() * STAR_COLS.length);
        const m = new THREE.Mesh(g, mats[k]);
        const y0 = height(x, z) + 0.01;
        m.position.set(x, y0, z);
        m.rotation.y = rr(0, 6.28);
        m.scale.setScalar(rr(0.9, 1.5));
        scene.add(m);
        const st = { spin: 0 };
        touchables.push({
            p: m.position, r: 0.28, feet: 0.55, cd: 0,
            act() { st.spin = 1; sparkle(m.position, STAR_COLS[k], 24, 1.0); chime(); },
        });
        animators.push(dt => {
            if (st.spin <= 0) return;
            st.spin = Math.max(0, st.spin - dt * 0.8);
            m.rotation.y += dt * 14 * st.spin;
            m.position.y = y0 + Math.sin(Math.PI * (1 - st.spin)) * 0.25;
        });
    }
}

function buildChest(x, z, yaw) {
    const g = new THREE.Group();
    g.position.set(x, height(x, z) - 0.04, z);
    g.rotation.set(rr(-0.06, 0.06), yaw, rr(-0.06, 0.06));
    const wood = 0x8a5a2b, dark = 0x5b3a1a, gold = 0xffc23a;
    const body = merge([
        [xf(new THREE.BoxGeometry(0.9, 0.5, 0.6), [0, 0.25, 0]), wood],
        [xf(new THREE.BoxGeometry(0.94, 0.06, 0.64), [0, 0.03, 0]), dark],
        [xf(new THREE.BoxGeometry(0.08, 0.52, 0.62), [-0.3, 0.25, 0]), gold],
        [xf(new THREE.BoxGeometry(0.08, 0.52, 0.62), [0.3, 0.25, 0]), gold],
        [xf(new THREE.BoxGeometry(0.82, 0.04, 0.52), [0, 0.48, 0]), 0xffe066],
        [xf(new THREE.BoxGeometry(0.12, 0.14, 0.04), [0, 0.4, 0.31]), gold],
    ]);
    const cm = mat({ vertexColors: true }, { caust: 0.5 });
    g.add(new THREE.Mesh(body, cm));
    const lidGeo = merge([
        [xf(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 16, 1, false, 0, Math.PI), [0, 0, 0.3], [0, 0, Math.PI / 2]), wood],
        [xf(new THREE.CylinderGeometry(0.315, 0.315, 0.08, 16, 1, false, 0, Math.PI), [-0.3, 0, 0.3], [0, 0, Math.PI / 2]), gold],
        [xf(new THREE.CylinderGeometry(0.315, 0.315, 0.08, 16, 1, false, 0, Math.PI), [0.3, 0, 0.3], [0, 0, Math.PI / 2]), gold],
    ]);
    const lid = new THREE.Group();
    lid.position.set(0, 0.5, -0.3);
    lid.add(new THREE.Mesh(lidGeo, cm));
    g.add(lid);
    const glow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 10),
        new THREE.MeshBasicMaterial({ color: 0xffcc55, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    glow.position.y = 0.6;
    g.add(glow);
    scene.add(g);
    g.updateMatrixWorld();
    colliders.push({ x, z, r: 0.6, top: g.position.y + 0.85, land: true });
    const top = V(0, 0.6, 0).applyMatrix4(g.matrixWorld);
    const st = { open: 0, target: 0, fired: false, wait: 0 };
    animators.push((dt, t, feet) => {
        const d = Math.hypot(feet.x - x, feet.z - z);
        const up = feet.y - g.position.y;
        if (d < 3.0 && up < 2.5 && !st.fired) { st.target = 1; st.fired = true; st.wait = 0.45; }
        if (d > 5.5 || up > 4) { st.target = 0; st.fired = false; }
        st.open += (st.target - st.open) * Math.min(1, dt * 3);
        lid.rotation.x = -st.open * 1.9;
        glow.material.opacity = st.open * (0.22 + 0.06 * Math.sin(t * 5));
        if (st.wait > 0) {
            st.wait -= dt;
            if (st.wait <= 0) {
                coinBurst(top, 18);
                sparkle(top, 0xffd166, 40, 1.6, 0.03);
                for (let k = 0; k < 14; k++) emitBubble(top.x + rr(-0.3, 0.3), top.y, top.z + rr(-0.3, 0.3), rr(-0.2, 0.2), rr(0.4, 1), rr(-0.2, 0.2), rr(0.03, 0.08), 9, true);
                fanfare();
            }
        }
        if (st.open > 0.5 && rnd() < dt * 6) sparkle(top, 0xffe08a, 1, 0.4, 0.02);
    });
}

function buildClam(x, z, s, yaw) {
    const g = new THREE.Group();
    g.position.set(x, height(x, z), z);
    g.rotation.y = yaw;
    g.scale.setScalar(s);
    const col = (px, py, pz) => { const a = Math.atan2(pz + 0.9, px); const k = 0.5 + 0.5 * Math.cos(a * 18); return [0.85 + 0.13 * k, 0.62 + 0.2 * k, 0.80 + 0.15 * k]; };
    const scallop = g0 => {
        const p = g0.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const px = p.getX(i), pz = p.getZ(i);
            if (Math.abs(p.getY(i)) < 0.05) p.setY(i, p.getY(i) + 0.05 * Math.cos(Math.atan2(pz + 0.9, px) * 18));
        }
        g0.computeVertexNormals();
        return g0;
    };
    const bottom = scallop(new THREE.SphereGeometry(0.9, 32, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2));
    bottom.scale(1, 0.5, 1);
    bottom.translate(0, 0.45, 0);
    const top = scallop(new THREE.SphereGeometry(0.9, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2));
    top.scale(1, 0.4, 1);
    top.translate(0, 0, 0.9);
    const m = mat({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x3a2a3a }, { caust: 0.5 });
    g.add(new THREE.Mesh(merge([[bottom, col]]), m));
    const lid = new THREE.Group();
    lid.position.set(0, 0.45, -0.9);
    lid.add(new THREE.Mesh(merge([[top, col]]), m));
    g.add(lid);
    const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x8a7f9a }));
    pearl.position.set(0, 0.55, 0.05);
    g.add(pearl);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 10),
        new THREE.MeshBasicMaterial({ color: 0xffe6ff, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    halo.position.copy(pearl.position);
    g.add(halo);
    scene.add(g);
    g.updateMatrixWorld();
    colliders.push({ x, z, r: 0.95 * s, top: g.position.y + 0.9 * s, land: false });
    const wp = pearl.getWorldPosition(V());
    const st = { wide: 0 };
    touchables.push({
        p: wp, r: 0.35 * s + 0.1, head: 1.0 * s + 0.3, cd: 0,
        act() { st.wide = 1; sparkle(wp, 0xffe6ff, 50, 1.8, 0.03); fanfare(); },
    });
    const ph = rr(0, 6);
    animators.push((dt, t) => {
        st.wide = Math.max(0, st.wide - dt * 0.4);
        lid.rotation.x = -(0.35 + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.5 + ph)) + 0.5 * st.wide);
        halo.scale.setScalar(1 + 0.15 * Math.sin(t * 2 + ph) + st.wide);
    });
}

// ---------- fish ----------
function fishGeo(colFn, tall = 1, tailCol = null) {
    const body = new THREE.SphereGeometry(0.5, 16, 10);
    body.scale(0.32, 0.44 * tall, 0.8);
    body.translate(0, 0, 0.08);
    const tail = new THREE.ConeGeometry(0.2 * tall, 0.3, 4);
    tail.rotateX(Math.PI / 2);
    tail.scale(0.15, 1, 1);
    tail.translate(0, 0, -0.45);
    const fin = new THREE.ConeGeometry(0.12, 0.2, 4);
    fin.scale(0.12, 1, 1.6);
    fin.rotateX(-0.6);
    fin.translate(0, 0.2 * tall, -0.02);
    const parts = [[body, colFn], [tail, tailCol || colFn], [fin, tailCol || colFn]];
    for (const sx of [-1, 1]) {
        parts.push([xf(new THREE.SphereGeometry(0.055, 8, 6), [sx * 0.12, 0.04, 0.32]), 0xffffff]);
        parts.push([xf(new THREE.SphereGeometry(0.035, 8, 6), [sx * 0.155, 0.045, 0.34]), 0x111111]);
    }
    return merge(parts);
}

const fishMat = mat({ vertexColors: true }, { wag: 0.12 });
const SPECIES = {
    orange: fishGeo((x, y, z) => (Math.abs(z - 0.28) < 0.05 || Math.abs(z - 0.02) < 0.05 || Math.abs(z + 0.25) < 0.04) ? [1, 1, 1] : [1, 0.45, 0.08], 1.05),
    blue: fishGeo((x, y, z) => y > 0.1 && z < 0.2 && z > -0.2 ? [0.08, 0.12, 0.35] : [0.15, 0.4, 0.98], 1.15, (x, y, z) => [1, 0.85, 0.1]),
    yellow: fishGeo((x, y, z) => z > 0.38 ? [1, 1, 0.85] : [1, 0.86, 0.12], 1.7),
    purple: fishGeo((x, y, z) => z > -0.05 ? [0.7, 0.25, 0.9] : [1, 0.85, 0.1], 1.0),
    silver: fishGeo((x, y, z) => y > 0.05 ? [0.35, 0.5, 0.7] : [0.85, 0.92, 1], 0.8),
    pink: fishGeo((x, y, z) => { const k = 0.5 + 0.5 * Math.sin(z * 30); return [1, 0.55 + 0.2 * k, 0.75]; }, 1.2),
};

const schools = [];
function makeSchool(kind, n, cx, cz, radius, y, speed, spread, scale, swirl = 0) {
    const mesh = new THREE.InstancedMesh(SPECIES[kind], fishMat, n);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const fish = [];
    for (let i = 0; i < n; i++) {
        const off = V(rr(-1, 1), rr(-0.5, 0.5), rr(-1, 1)).multiplyScalar(spread);
        fish.push({ p: V(cx + off.x + radius, y + off.y, cz + off.z), v: V(0, 0, speed), off, ph: rr(0, 6.28), sp: rr(0.85, 1.15) });
    }
    schools.push({ mesh, fish, cx, cz, radius, y, speed, scale, swirl, a0: rr(0, 6.28), dir: rnd() < 0.5 ? 1 : -1 });
}

const tgt = V(), dv = V(), look = V();
function updateSchools(dt, t, actors) {
    for (const s of schools) {
        const a = s.a0 + s.dir * (s.radius > 0 ? t * s.speed / s.radius : 0);
        const cx = s.cx + Math.cos(a) * s.radius, cz = s.cz + Math.sin(a) * s.radius;
        const cy = s.y + Math.sin(t * 0.3 + s.a0) * 0.4;
        const sw = t * s.swirl * s.dir, cs = Math.cos(sw), sn = Math.sin(sw);
        s.fish.forEach((f, i) => {
            const ox = f.off.x * cs - f.off.z * sn, oz = f.off.x * sn + f.off.z * cs;
            tgt.set(cx + ox + Math.sin(t * 0.7 + f.ph) * 0.3, cy + f.off.y + Math.sin(t * 1.1 + f.ph) * 0.15, cz + oz + Math.cos(t * 0.6 + f.ph) * 0.3);
            dv.subVectors(tgt, f.p).multiplyScalar(1.6);
            f.v.lerp(dv, Math.min(1, dt * 1.5));
            for (const q of actors) {
                const dx = f.p.x - q.x, dy = f.p.y - q.y, dz = f.p.z - q.z;
                const d2 = dx * dx + dy * dy + dz * dz;
                if (d2 < 1.6) {
                    const d = Math.sqrt(d2) + 0.01, k = (1.27 - d) * 14 * dt / d;
                    f.v.x += dx * k; f.v.y += dy * k * 0.5; f.v.z += dz * k;
                }
            }
            const sp = f.v.length(), lo = 0.35 * f.sp, hi = 4.5;
            if (sp < lo) f.v.multiplyScalar(lo / (sp + 1e-4)); else if (sp > hi) f.v.multiplyScalar(hi / sp);
            f.p.addScaledVector(f.v, dt);
            const gy = height(f.p.x, f.p.z) + 0.3;
            if (f.p.y < gy) f.p.y = gy;
            if (f.p.y > WATER - 0.6) f.p.y = WATER - 0.6;
            dummy.position.copy(f.p);
            dummy.lookAt(look.copy(f.p).add(f.v));
            dummy.scale.setScalar(s.scale * f.sp);
            dummy.updateMatrix();
            s.mesh.setMatrixAt(i, dummy.matrix);
        });
        s.mesh.instanceMatrix.needsUpdate = true;
    }
}

// ---------- turtle, whale, jellyfish, crabs ----------
function buildTurtle(cx, cz, R, y, speed, sc) {
    const g = new THREE.Group();
    const shell = new THREE.SphereGeometry(0.5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    shell.scale(1.1, 0.55, 1.4);
    const belly = new THREE.SphereGeometry(0.5, 20, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    belly.scale(1.0, 0.2, 1.3);
    const body = merge([
        [shell, (x, y, z) => { const k = Math.abs(Math.sin(x * 9) * Math.sin(z * 8)) > 0.15 ? 1 : 0.6; return [0.36 * k + 0.1, 0.48 * k + 0.08, 0.22 * k + 0.05]; }],
        [belly, 0xe8dcae],
        [xf(new THREE.SphereGeometry(0.15, 14, 10), [0, 0.02, 0.8], [0, 0, 0], [1, 0.85, 1.3]), 0x8fa060],
        [xf(new THREE.SphereGeometry(0.03, 6, 4), [-0.09, 0.07, 0.88]), 0x111111],
        [xf(new THREE.SphereGeometry(0.03, 6, 4), [0.09, 0.07, 0.88]), 0x111111],
    ]);
    const m = mat({ vertexColors: true });
    g.add(new THREE.Mesh(body, m));
    const flips = [];
    const fg = new THREE.MeshLambertMaterial({ color: 0x7f9256 });
    for (const [sx, z, len] of [[-1, 0.35, 0.7], [1, 0.35, 0.7], [-1, -0.5, 0.3], [1, -0.5, 0.3]]) {
        const piv = new THREE.Group();
        piv.position.set(sx * 0.45, -0.02, z);
        piv.rotation.y = sx * (z > 0 ? 0.5 : 0.9);
        const geo = new THREE.BoxGeometry(len, 0.03, len * 0.32);
        geo.translate(sx * len / 2, 0, 0);
        const fm = new THREE.Mesh(geo, fg);
        piv.add(fm);
        g.add(piv);
        flips.push({ fm, sx, front: z > 0 });
    }
    g.scale.setScalar(sc);
    scene.add(g);
    const a0 = rr(0, 6.28);
    animators.push((dt, t) => {
        const a = a0 + t * speed / R;
        g.position.set(cx + Math.cos(a) * R, y + Math.sin(t * 0.4 + a0) * 0.5, cz + Math.sin(a) * R);
        look.set(cx + Math.cos(a + 0.05) * R, g.position.y, cz + Math.sin(a + 0.05) * R);
        g.lookAt(look);
        g.rotation.z += Math.sin(t * 0.8) * 0.06;
        for (const f of flips) f.fm.rotation.z = f.sx * Math.sin(t * 1.7 + (f.front ? 0 : 1.2)) * (f.front ? 0.55 : 0.3);
    });
}

function buildWhale() {
    const g = new THREE.Group();
    const body = new THREE.SphereGeometry(1, 28, 18);
    body.scale(1.6, 1.4, 6);
    const tailGeo = merge([
        [xf(new THREE.ConeGeometry(0.7, 3.2, 12), [0, 0, -1.4], [-Math.PI / 2, 0, 0]), 0x34445c],
        [xf(new THREE.BoxGeometry(4.2, 0.12, 1.3), [0, 0, -3.0]), 0x34445c],
    ]);
    const m = mat({ vertexColors: true });
    g.add(new THREE.Mesh(merge([
        [body, (x, y, z) => y < -0.35 ? (Math.sin(x * 18) > 0.6 ? [0.62, 0.66, 0.7] : [0.8, 0.83, 0.86]) : [0.2, 0.27, 0.38]],
        [xf(new THREE.BoxGeometry(2.4, 0.12, 0.9), [-1.9, -0.7, 2.2], [0, 0.5, -0.5]), 0x2b3a50],
        [xf(new THREE.BoxGeometry(2.4, 0.12, 0.9), [1.9, -0.7, 2.2], [0, -0.5, 0.5]), 0x2b3a50],
        [xf(new THREE.SphereGeometry(0.12, 8, 6), [-1.2, -0.2, 4.2]), 0x111111],
        [xf(new THREE.SphereGeometry(0.12, 8, 6), [1.2, -0.2, 4.2]), 0x111111],
    ]), m));
    const tail = new THREE.Group();
    tail.position.z = -5.4;
    tail.add(new THREE.Mesh(tailGeo, m));
    g.add(tail);
    g.scale.setScalar(1.3);
    scene.add(g);
    let songT = 8;
    animators.push((dt, t, feet) => {
        const R = 30, a = t * 0.03 + 2.0;
        g.position.set(Math.cos(a) * R, 15 + Math.sin(t * 0.1) * 2, Math.sin(a) * R);
        look.set(Math.cos(a + 0.02) * R, g.position.y, Math.sin(a + 0.02) * R);
        g.lookAt(look);
        tail.rotation.x = Math.sin(t * 0.7) * 0.28;
        songT -= dt;
        if (songT <= 0) {
            songT = rr(18, 30);
            const d = g.position.distanceTo(feet);
            whaleSong(0.12 * clamp(1 - (d - 25) / 60, 0.15, 1));
        }
    });
}

const JELLY_COLS = [0xff7ad9, 0xb38cff, 0x7af5ff, 0xffb38a];
function buildJellies() {
    const bell = new THREE.SphereGeometry(0.26, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    const inner = new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const tparts = [];
    for (let k = 0; k < 10; k++) {
        const a = k / 10 * 6.28, len = rr(0.5, 1.1);
        tparts.push([xf(new THREE.CylinderGeometry(0.006, 0.01, len, 4, 6), [Math.cos(a) * 0.18, -len / 2, Math.sin(a) * 0.18]), 0xffffff]);
    }
    const tent = merge(tparts);
    const spots = [];
    for (let i = 0; i < 6; i++) spots.push([KELP.x + rr(-9, 9), KELP.z + rr(-9, 9)]);
    for (let i = 0; i < 6; i++) spots.push([rr(-20, 20), rr(-25, 12)]);
    spots.push([START.x + 2, START.z - 4]);
    for (const [x, z] of spots) {
        const c = pick(JELLY_COLS);
        const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide };
        const g = new THREE.Group();
        const b = new THREE.Mesh(bell, new THREE.MeshBasicMaterial({ color: c, opacity: 0.45, ...add }));
        const inn = new THREE.Mesh(inner, new THREE.MeshBasicMaterial({ color: 0xffffff, opacity: 0.35, ...add }));
        const tm = new THREE.Mesh(tent, mat({ color: c, opacity: 0.5, ...add }, { sway: 0.15, Kind: THREE.MeshBasicMaterial }));
        g.add(b, inn, tm);
        const y0 = height(x, z) + rr(1.6, 4.5);
        g.position.set(x, y0, z);
        scene.add(g);
        const st = { boost: 0 }, ph = rr(0, 6.28);
        touchables.push({
            p: g.position, r: 0.45, head: 0.6, cd: 0,
            act() { st.boost = 1; sparkle(g.position, c, 30, 1.2); chime(); },
        });
        animators.push((dt, t) => {
            const pulse = Math.sin(t * 2.0 + ph);
            b.scale.set(1 - 0.12 * pulse, 1 + 0.15 * pulse, 1 - 0.12 * pulse);
            inn.scale.copy(b.scale);
            st.boost = Math.max(0, st.boost - dt * 0.5);
            const gy = height(g.position.x, g.position.z);
            g.position.y += (Math.max(0, pulse) * 0.18 - 0.08 + st.boost * 1.2) * dt;
            if (g.position.y > gy + 6) g.position.y = gy + 6;
            if (g.position.y < gy + 1.2) g.position.y += dt * 0.4;
            if (g.position.y > WATER - 1) g.position.y = WATER - 1;
            g.position.x = x + Math.sin(t * 0.07 + ph) * 2;
            g.position.z = z + Math.cos(t * 0.05 + ph) * 2;
        });
    }
}

function buildCrabs() {
    const red = 0xe2532d;
    const body = merge([
        [xf(new THREE.SphereGeometry(0.5, 14, 10), [0, 0.05, 0], [0, 0, 0], [0.44, 0.16, 0.32]), red],
        [xf(new THREE.CylinderGeometry(0.01, 0.01, 0.09, 5), [-0.05, 0.14, 0.12]), red],
        [xf(new THREE.CylinderGeometry(0.01, 0.01, 0.09, 5), [0.05, 0.14, 0.12]), red],
        [xf(new THREE.SphereGeometry(0.03, 8, 6), [-0.05, 0.19, 0.12]), 0xffffff],
        [xf(new THREE.SphereGeometry(0.03, 8, 6), [0.05, 0.19, 0.12]), 0xffffff],
        [xf(new THREE.SphereGeometry(0.016, 6, 4), [-0.05, 0.2, 0.145]), 0x111111],
        [xf(new THREE.SphereGeometry(0.016, 6, 4), [0.05, 0.2, 0.145]), 0x111111],
        [xf(new THREE.SphereGeometry(0.5, 10, 8), [-0.24, 0.06, 0.16], [0, 0.4, 0], [0.12, 0.08, 0.16]), 0xf0683f],
        [xf(new THREE.SphereGeometry(0.5, 10, 8), [0.24, 0.06, 0.16], [0, -0.4, 0], [0.12, 0.08, 0.16]), 0xf0683f],
    ]);
    const lp = [];
    for (const sx of [-1, 1]) for (const z of [-0.08, -0.01, 0.06]) {
        lp.push([xf(new THREE.BoxGeometry(0.2, 0.018, 0.018), [sx * 0.24, 0.0, z], [0, 0, sx * -0.55]), 0xc9452a]);
    }
    const legs = merge(lp);
    const m = mat({ vertexColors: true }, { caust: 0.4 });
    const homes = [[2.5, 6], [-5, 1], [26, 10], [12, -8], [6, -24], [-16, -14], [-22, 12], [18, 24]];
    for (const [hx, hz] of homes) {
        const g = new THREE.Group();
        g.add(new THREE.Mesh(body, m));
        const lg = new THREE.Mesh(legs, m);
        g.add(lg);
        g.rotation.y = rr(0, 6.28);
        g.scale.setScalar(1.2);
        g.position.set(hx, height(hx, hz), hz);
        scene.add(g);
        const st = { dir: 1, walk: rr(1, 3), rest: 0, fast: 0 };
        const right = V();
        touchables.push({
            p: g.position, r: 0.3, feet: 0.8, cd: 0,
            act() { st.fast = 1.6; st.rest = 0; st.walk = 1.6; clicks(); sparkle(g.position, 0xff9070, 10, 0.6); },
        });
        animators.push((dt, t, feet) => {
            right.set(Math.cos(g.rotation.y), 0, -Math.sin(g.rotation.y));
            if (st.fast > 0) {
                st.fast -= dt;
                const away = (g.position.x - feet.x) * right.x + (g.position.z - feet.z) * right.z;
                st.dir = away >= 0 ? 1 : -1;
            }
            let sp = 0;
            if (st.rest > 0) { st.rest -= dt; if (st.rest <= 0) { st.walk = rr(1.5, 3.5); st.dir = rnd() < 0.5 ? 1 : -1; } }
            else { st.walk -= dt; sp = st.fast > 0 ? 1.4 : 0.35; if (st.walk <= 0) st.rest = rr(1, 3); }
            g.position.addScaledVector(right, st.dir * sp * dt);
            const dx = g.position.x - hx, dz = g.position.z - hz, d = Math.hypot(dx, dz);
            if (d > 3.5) { g.position.x = hx + dx / d * 3.5; g.position.z = hz + dz / d * 3.5; st.dir *= -1; }
            g.position.y = height(g.position.x, g.position.z) + 0.02;
            lg.rotation.x = sp > 0 ? Math.sin(t * 22) * 0.15 : 0;
            lg.position.y = sp > 0 ? Math.abs(Math.sin(t * 22)) * 0.01 : 0;
        });
    }
}

function buildVents() {
    const spots = [[-3, -2], [-22, -6], [14, -20], [20, 6], [-8, -30]];
    const g = new THREE.ConeGeometry(0.55, 0.7, 9, 1);
    g.translate(0, 0.25, 0);
    instanced(g, mat({ color: 0x6b6470 }, { caust: 0.6 }), spots.map(([x, z]) => ({ p: [x, height(x, z), z], s: 1 })));
    for (const [x, z] of spots) colliders.push({ x, z, r: 0.5, top: height(x, z) + 0.6, land: true });
    const st = spots.map(() => ({ t: 0, burst: rr(0, 6) }));
    animators.push((dt, t) => {
        spots.forEach(([x, z], i) => {
            const s = st[i];
            s.t -= dt;
            s.burst -= dt;
            const rate = s.burst < 0 ? 0.03 : 0.12;
            if (s.burst < -1.5) s.burst = rr(5, 10);
            if (s.t <= 0) {
                s.t = rate;
                emitBubble(x + rr(-0.06, 0.06), height(x, z) + 0.6, z + rr(-0.06, 0.06), rr(-0.05, 0.05), rr(0.3, 0.6), rr(-0.05, 0.05), rr(0.02, 0.07), 30, true);
            }
        });
    });
}

// ---------- the mermaid ----------
// She is made of simple shapes. Upright she looks at you; when she swims, the body tips forward.
const MER = { pos: V(-3, 3.2, 4), vel: V(), yaw: 0, pitch: 1.3, k: 1, wave: 0, spin: 0, state: 'swim', wp: 0, timer: 0, hello: 0, leave: 0, twirl: 0, blowT: 5, waveT: 8 };
const MER_WPS = [[0, 3.5, 2], [-20, 3.5, 6], [-6, 4, -20], [PALACE.x, 6, PALACE.z + 13], [14, 3.5, -12], [SHIP.x - 7, 4, SHIP.z - 3], [8, 3, 8]];
let merParts = null;

function starGeo(ro, ri, depth) {
    const sh = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
        const a = i / 10 * Math.PI * 2 + Math.PI / 2, r = i % 2 ? ri : ro;
        if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    sh.closePath();
    return new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false });
}

function buildMermaid() {
    const L = (c, e = 0x000000) => new THREE.MeshLambertMaterial({ color: c, emissive: e });
    const mesh = (g, m, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) => {
        const o = new THREE.Mesh(g, m);
        o.position.set(...p);
        o.rotation.set(...r);
        o.scale.set(...s);
        return o;
    };
    const skin = L(0xb57a52, 0x1a0e08), hair = L(0x2d2a78, 0x0a0820), top = L(0xffc94a, 0x221800), pearl = L(0xfff4fa, 0x332a33);
    const root = new THREE.Group(), body = new THREE.Group();
    root.add(body);
    // body
    body.add(mesh(new THREE.CapsuleGeometry(0.085, 0.16, 6, 14), skin, [0, 0.06, 0]));
    body.add(mesh(new THREE.CylinderGeometry(0.094, 0.09, 0.1, 18), top, [0, 0.11, 0], [0, 0, 0], [1, 1, 0.97]));
    for (const sx of [-1, 1]) body.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.07, 6), top, [sx * 0.05, 0.18, 0], [0, 0, sx * 0.25]));
    body.add(mesh(new THREE.TorusGeometry(0.088, 0.013, 6, 22), pearl, [0, -0.04, 0], [Math.PI / 2, 0, 0]));
    body.add(mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.07, 10), skin, [0, 0.21, 0]));
    // head and face
    const head = new THREE.Group();
    head.position.y = 0.34;
    body.add(head);
    head.add(mesh(new THREE.SphereGeometry(0.125, 22, 16), skin));
    const eyeW = new THREE.MeshBasicMaterial({ color: 0xffffff }), eyeB = new THREE.MeshBasicMaterial({ color: 0x2a1a10 });
    const cheek = L(0xff8f9c, 0x220808);
    for (const sx of [-1, 1]) {
        head.add(mesh(new THREE.SphereGeometry(0.026, 12, 8), eyeW, [sx * 0.045, 0.005, 0.108], [0, 0, 0], [1, 1.15, 0.6]));
        head.add(mesh(new THREE.SphereGeometry(0.018, 10, 8), eyeB, [sx * 0.046, 0.002, 0.121], [0, 0, 0], [1, 1.2, 0.6]));
        head.add(mesh(new THREE.SphereGeometry(0.006, 6, 4), eyeW, [sx * 0.04, 0.012, 0.132]));
        head.add(mesh(new THREE.SphereGeometry(0.02, 10, 6), cheek, [sx * 0.075, -0.04, 0.095], [0, sx * 0.6, 0], [1, 0.7, 0.3]));
    }
    head.add(mesh(new THREE.TorusGeometry(0.024, 0.005, 6, 14, Math.PI), L(0x8a2f3e), [0, -0.048, 0.117], [0, 0, Math.PI]));
    // hair: a cap tipped back over the forehead, volume at the back, long strands
    head.add(mesh(new THREE.SphereGeometry(0.138, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.56), hair, [0, 0.012, -0.012], [-0.42, 0, 0], [1.04, 1, 1.06]));
    head.add(mesh(new THREE.SphereGeometry(0.13, 18, 12), hair, [0, -0.045, -0.055], [0, 0, 0], [1.08, 1.05, 0.85]));
    const strands = [];
    for (let k = 0; k < 5; k++) {
        const piv = new THREE.Group();
        piv.position.set((k - 2) * 0.045, -0.06, -0.09 + Math.abs(k - 2) * 0.015);
        piv.rotation.z = (k - 2) * 0.12;
        const len = 0.44 - Math.abs(k - 2) * 0.05;
        const g = new THREE.ConeGeometry(0.05, len, 8);
        g.rotateX(Math.PI);
        g.translate(0, -len / 2, 0);
        piv.add(new THREE.Mesh(g, hair));
        head.add(piv);
        strands.push(piv);
    }
    head.add(mesh(starGeo(0.036, 0.015, 0.012), L(0xff7a3d, 0x2a1000), [0.105, 0.07, 0.035], [0, Math.PI / 2 + 0.4, 0]));
    // arms: shoulder, elbow, hand
    const arms = [];
    for (const sx of [-1, 1]) {
        const sh = new THREE.Group();
        sh.position.set(sx * 0.105, 0.18, 0);
        body.add(sh);
        sh.add(mesh(new THREE.CapsuleGeometry(0.026, 0.1, 4, 10), skin, [0, -0.07, 0]));
        const el = new THREE.Group();
        el.position.y = -0.15;
        sh.add(el);
        el.add(mesh(new THREE.CapsuleGeometry(0.023, 0.09, 4, 10), skin, [0, -0.06, 0]));
        el.add(mesh(new THREE.SphereGeometry(0.03, 10, 8), skin, [0, -0.13, 0], [0, 0, 0], [0.8, 1.1, 0.5]));
        arms.push({ sh, el, sx });
    }
    // tail: a chain of segments, coral pink to orange, then the fin
    const tail = [];
    let parent = body;
    const c1 = new THREE.Color(0xff6f9f), c2 = new THREE.Color(0xff9b4a);
    for (let i = 0; i < 8; i++) {
        const seg = new THREE.Group();
        seg.position.y = i === 0 ? -0.07 : -0.1;
        parent.add(seg);
        const t = i / 7, r = 0.088 * (1 - 0.6 * t * t * 0.6 - 0.25 * t);
        const m = new THREE.MeshLambertMaterial({ color: c1.clone().lerp(c2, t), emissive: 0x1a0808 });
        seg.add(mesh(new THREE.SphereGeometry(1, 16, 12), m, [0, -0.05, 0], [0, 0, 0], [r, 0.105, r * 0.85]));
        tail.push(seg);
        parent = seg;
    }
    const finMat = new THREE.MeshLambertMaterial({ color: 0xffd27a, emissive: 0x332000, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });
    const lobe = s => {
        const sh = new THREE.Shape();
        sh.moveTo(0, 0);
        sh.bezierCurveTo(s * 0.08, -0.02, s * 0.2, -0.08, s * 0.25, -0.23);
        sh.bezierCurveTo(s * 0.15, -0.17, s * 0.06, -0.15, 0, -0.07);
        return new THREE.ShapeGeometry(sh, 10);
    };
    const fin = new THREE.Group();
    fin.position.y = -0.1;
    parent.add(fin);
    fin.add(new THREE.Mesh(lobe(1), finMat), new THREE.Mesh(lobe(-1), finMat));
    root.scale.setScalar(0.95);
    scene.add(root);
    merParts = { root, body, head, strands, arms, tail, fin, finW: V(), mouth: V() };
    touchables.push({
        p: MER.pos, r: 0.42, cd: 0,
        act() {
            if (!isCop()) { MER.twirl = 1.3; MER.hello = 1.5; }
            sparkle(MER.pos, 0xff9ed8, 40, 1.4, 0.03);
            giggle();
        },
    });
}

const giggle = () => [0, 2, 4, 7, 5, 7].forEach((k, i) => tone(PENTA[k] * 1.5, 0.18, 0.09, 'triangle', i * 0.07));
const helloSnd = () => [2, 4, 7].forEach((k, i) => { tone(PENTA[k], 0.9, 0.11, 'sine', i * 0.16); tone(PENTA[k] * 2, 0.5, 0.03, 'triangle', i * 0.16); });

const angLerp = (a, b, k) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
const mt = V(), mv = V();

// pilot only: where she goes
function mermaidBrain(dt, t, head, fwdFlat) {
    const M = MER;
    const follow = opt.mer === 0;
    M.leave = Math.max(0, M.leave - dt);
    if (M.state === 'swim' && M.leave <= 0 && (follow || M.pos.distanceTo(head) < 5)) M.state = 'come';
    let speed;
    if (M.state === 'swim') {
        const w = MER_WPS[M.wp];
        mt.set(w[0], w[1], w[2]);
        speed = 1.6;
        if (M.pos.distanceTo(mt) < 2.5) M.wp = (M.wp + 1 + Math.floor(rnd() * 2)) % MER_WPS.length;
    } else {
        mt.copy(head).addScaledVector(fwdFlat, 1.6);
        if (height(mt.x, mt.z) > WATER - 1.5) {
            // the kid is on the island: wait in the water next to the beach
            const ix = mt.x - ISLAND.x, iz = mt.z - ISLAND.z, k = 10.5 * shore(Math.atan2(iz, ix)) / Math.max(0.01, Math.hypot(ix, iz));
            mt.x = ISLAND.x + ix * k;
            mt.z = ISLAND.z + iz * k;
        }
        mt.y = Math.min(WATER - 0.35, Math.max(head.y - 0.15, height(mt.x, mt.z) + 1.1));
        const d = M.pos.distanceTo(mt);
        if (M.state === 'come') {
            speed = 2.6;
            if (d < 0.7) { M.state = 'hover'; M.timer = 16; M.hello = 2.5; M.waveT = 10; helloSnd(); }
        } else {
            speed = 2.6;
            if (d > 4) M.state = 'come';
            if (!follow) {
                M.timer -= dt;
                if (M.timer <= 0) { M.state = 'swim'; M.leave = 20; }
            }
        }
    }
    mv.subVectors(mt, M.pos);
    const d = mv.length();
    mv.multiplyScalar(d > 1e-3 ? Math.min(speed, d * 1.3) / d : 0);
    M.vel.lerp(mv, Math.min(1, dt * 2));
    M.pos.addScaledVector(M.vel, dt);
    // do not swim through the head of the kid
    const hx = M.pos.x - head.x, hz = M.pos.z - head.z, hd = Math.hypot(hx, hz);
    if (hd < 0.9 && Math.abs(M.pos.y - head.y) < 0.9) {
        const k = hd > 1e-3 ? 0.9 / hd : 0;
        if (k) { M.pos.x = head.x + hx * k; M.pos.z = head.z + hz * k; } else M.pos.x += 0.9;
    }
    const v = M.vel.length(), hor = Math.hypot(M.vel.x, M.vel.z);
    M.k += (clamp((v - 0.35) / 1.0, 0, 1) - M.k) * Math.min(1, dt * 2);
    M.pos.y = Math.max(M.pos.y, height(M.pos.x, M.pos.z) + 0.6 + 0.5 * (1 - M.k));
    if (M.state === 'hover') M.pos.y += Math.cos(t * 1.4) * 0.07 * dt;
    if (height(M.pos.x, M.pos.z) < WATER - 1.5) M.pos.y = Math.min(M.pos.y, WATER - 0.3);
    const faceYaw = Math.atan2(head.x - M.pos.x, head.z - M.pos.z);
    const moveYaw = hor > 0.05 ? Math.atan2(M.vel.x, M.vel.z) : faceYaw;
    M.yaw = angLerp(M.yaw, M.k > 0.4 ? moveYaw : faceYaw, Math.min(1, dt * 3));
    const elev = Math.atan2(M.vel.y, hor + 1e-3);
    M.pitch += (M.k * clamp(Math.PI / 2 - elev, 0.3, 2.4) * 0.92 - M.pitch) * Math.min(1, dt * 2.5);
    // wave hello now and then, blow a few bubbles at you
    if (M.state === 'hover') {
        M.waveT -= dt;
        if (M.waveT <= 0) { M.waveT = rr(9, 14); M.hello = 2; }
        M.blowT -= dt;
        if (M.blowT <= 0 && merParts) {
            M.blowT = rr(6, 10);
            merParts.head.getWorldPosition(mt);
            mv.subVectors(head, mt).normalize();
            mt.addScaledVector(mv, 0.15);
            mermaidBubbles(mt, mv);
        }
    }
    M.hello = Math.max(0, M.hello - dt);
    M.wave += ((M.hello > 0 ? 1 : 0) - M.wave) * Math.min(1, dt * 4);
    if (M.twirl > 0) { M.twirl = Math.max(0, M.twirl - dt); M.spin = (1 - M.twirl / 1.3) * Math.PI * 2; } else M.spin = 0;
}

function mermaidBubbles(p, d) {
    for (let k = 0; k < 10; k++) emitBubble(p.x, p.y, p.z, d.x * 0.7 + rr(-0.15, 0.15), d.y * 0.7 + rr(0, 0.2), d.z * 0.7 + rr(-0.15, 0.15), rr(0.025, 0.06), 12, true);
    blub();
    evPush(['b', r2(p.x), r2(p.y), r2(p.z), r4(d.x), r4(d.y), r4(d.z)]);
}

// pilot and copilot: put the parts in place
function poseMermaid(dt, t) {
    const P = merParts, M = MER;
    if (!P) return;
    P.root.position.copy(M.pos);
    P.root.rotation.set(0, M.yaw + M.spin, 0);
    P.body.rotation.x = M.pitch;
    const f = 1.6 + 3.4 * M.k, amp = 0.6 + 0.8 * M.k;
    P.tail.forEach((s, i) => { s.rotation.x = Math.sin(t * f - i * 0.55) * (0.06 + 0.06 * i / 7) * amp; });
    P.fin.rotation.x = Math.sin(t * f - 4.6) * 0.35 * amp;
    P.strands.forEach((s, i) => { s.rotation.x = 0.2 + 0.25 * M.k + Math.sin(t * 2.2 - i) * 0.12; });
    for (const a of P.arms) {
        const swimZ = a.sx * (0.12 + 0.05 * Math.sin(t * 2)), hovZ = a.sx * (0.55 + 0.18 * Math.sin(t * 1.6 + a.sx));
        let z = swimZ * M.k + hovZ * (1 - M.k), ez = a.sx * -0.35 * (1 - M.k), ex = 0;
        if (a.sx > 0 && M.wave > 0.01) {
            z += (2.55 - z) * M.wave;
            ez += (0.35 + Math.sin(t * 9) * 0.45 - ez) * M.wave;
        }
        if (a.sx < 0 && M.k < 0.5) ex = -0.3 * (1 - M.k);
        a.sh.rotation.set(0, 0, z);
        a.el.rotation.set(ex, 0, ez);
    }
    P.head.rotation.y = Math.sin(t * 0.7) * 0.15 * (1 - M.k);
    if (M.k > 0.5 && rnd() < dt * 6) {
        P.fin.getWorldPosition(P.finW);
        sparkle(P.finW, rnd() < 0.5 ? 0xffb3e0 : 0xffe08a, 1, 0.3, 0.016);
    }
}

// ---------- the island: palms, rocks, clouds ----------
function islandPoint(a, dd) {
    const r = dd * shore(a);
    const x = ISLAND.x + Math.cos(a) * r, z = ISLAND.z + Math.sin(a) * r;
    return [x, height(x, z), z];
}

function buildIsland() {
    // palms: a bent trunk and drooping leaves
    for (const [a, dd, lean] of [[3.0, 2.2, 0.0], [3.9, 3.2, 1.2], [2.2, 3.6, -0.9]]) {
        const [x, y, z] = islandPoint(a, dd);
        const parts = [];
        let px = 0, py = 0, pz = 0;
        const segs = 9, len = 0.55;
        for (let i = 0; i < segs; i++) {
            const tilt = 0.04 * i;
            const c = new THREE.CylinderGeometry(0.11 - i * 0.006, 0.13 - i * 0.006, len, 8);
            c.rotateZ(-tilt);
            c.translate(px + Math.sin(tilt) * len / 2, py + len / 2, pz);
            parts.push([c, (vx, vy) => { const k = 0.8 + 0.2 * Math.sin(vy * 18); return [0.55 * k, 0.42 * k, 0.28 * k]; }]);
            px += Math.sin(tilt) * len;
            py += Math.cos(tilt) * len;
        }
        for (let k = 0; k < 8; k++) {
            const ang = k / 8 * Math.PI * 2;
            const leaf = new THREE.PlaneGeometry(0.45, 2.2, 1, 8);
            const lp = leaf.attributes.position;
            for (let i = 0; i < lp.count; i++) {
                const t = (lp.getY(i) + 1.1) / 2.2;
                lp.setX(i, lp.getX(i) * (1 - t * 0.8));
                lp.setZ(i, -t * t * 1.2);
                lp.setY(i, t * 2.0);
            }
            leaf.rotateX(-1.1);
            leaf.rotateY(ang);
            leaf.translate(px, py, pz);
            parts.push([leaf, (vx, vy) => [0.25, 0.55 + 0.1 * Math.sin(vx * 5), 0.2]]);
        }
        for (let k = 0; k < 3; k++) parts.push([xf(new THREE.SphereGeometry(0.1, 8, 6), [px + Math.cos(k * 2.1) * 0.15, py - 0.12, pz + Math.sin(k * 2.1) * 0.15]), 0x5a3a1a]);
        const m = new THREE.Mesh(merge(parts), mat({ vertexColors: true, side: THREE.DoubleSide }));
        m.position.set(x, y - 0.1, z);
        m.rotation.y = lean;
        scene.add(m);
        colliders.push({ x, z, r: 0.3, top: y + 5, land: false });
    }
    // rocks on the beach; the seals like the flat ones
    const items = [];
    for (const [a, dd, s] of [[1.0, 6.4, 1.1], [0.3, 6.8, 0.8], [1.7, 6.6, 0.9], [4.4, 6.5, 1.2], [5.4, 6.2, 0.7]]) {
        const [x, y, z] = islandPoint(a, dd);
        const sy = s * 0.55, by = y - s * 0.15;
        items.push({ p: [x, by, z], r: [0, a, 0], s: [s * 1.2, sy, s], c: 0x8a8070 });
        colliders.push({ x, z, r: s * 1.0, top: by + sy * 1.05, land: true });
    }
    instanced(rockGeo(), mat({}, { caust: 0.3 }), items);
    // clouds, only seen from above the water
    const cparts = [];
    for (let i = 0; i < 9; i++) {
        const a = rr(0, 6.28), r = rr(90, 140), cx = Math.cos(a) * r, cz = Math.sin(a) * r, cy = rr(55, 80);
        for (let k = 0; k < 6; k++) cparts.push([xf(new THREE.SphereGeometry(rr(5, 9), 12, 8), [cx + rr(-10, 10), cy + rr(-1.5, 2), cz + rr(-6, 6)], [0, 0, 0], [1.4, 0.5, 1]), 0xffffff]);
    }
    scene.add(new THREE.Mesh(merge(cparts), new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })));
}

// ---------- dolphins and seals ----------
function dolphinParts() {
    const body = new THREE.SphereGeometry(1, 26, 16);
    const bp = body.attributes.position;
    for (let i = 0; i < bp.count; i++) {
        const z = bp.getZ(i), k = z < 0 ? 1 + z * 0.55 : 1 - z * z * 0.15;
        bp.setX(i, bp.getX(i) * 0.3 * k);
        bp.setY(i, bp.getY(i) * 0.33 * k);
    }
    body.computeVertexNormals();
    const skin = (x, y, z) => y > -0.06 + 0.06 * z ? [0.42, 0.52, 0.64] : [0.88, 0.9, 0.93];
    const g = merge([
        [body, skin],
        [xf(new THREE.SphereGeometry(0.21, 16, 12), [0, 0.05, 0.72]), skin],
        [xf(new THREE.CapsuleGeometry(0.065, 0.22, 4, 10), [0, -0.04, 1.02], [Math.PI / 2, 0, 0]), (x, y) => y > -0.05 ? [0.42, 0.52, 0.64] : [0.85, 0.87, 0.9]],
        [xf(new THREE.ConeGeometry(0.16, 0.42, 4), [0, 0.37, -0.12], [-0.6, 0, 0], [0.15, 1, 1]), 0x5a6a7c],
        [xf(new THREE.BoxGeometry(0.42, 0.03, 0.15), [-0.32, -0.15, 0.32], [0, 0.45, -0.5]), 0x5a6a7c],
        [xf(new THREE.BoxGeometry(0.42, 0.03, 0.15), [0.32, -0.15, 0.32], [0, -0.45, 0.5]), 0x5a6a7c],
        [xf(new THREE.SphereGeometry(0.035, 8, 6), [-0.19, 0.07, 0.8]), 0x111111],
        [xf(new THREE.SphereGeometry(0.035, 8, 6), [0.19, 0.07, 0.8]), 0x111111],
    ]);
    const lobe = s => {
        const sh = new THREE.Shape();
        sh.moveTo(0, 0);
        sh.bezierCurveTo(s * 0.15, 0.05, s * 0.4, 0.15, s * 0.46, 0.32);
        sh.bezierCurveTo(s * 0.26, 0.24, s * 0.1, 0.26, 0, 0.2);
        const geo = new THREE.ShapeGeometry(sh, 8);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0, -0.45);
        return geo;
    };
    const cone = new THREE.ConeGeometry(0.14, 0.5, 10);
    cone.rotateX(-Math.PI / 2);
    cone.translate(0, 0, -0.25);
    const tail = merge([[cone, 0x4a5a6c], [lobe(1), 0x4a5a6c], [lobe(-1), 0x4a5a6c]]);
    return { g, tail };
}

function sealParts() {
    const pts = [];
    for (let i = 0; i <= 16; i++) {
        const t = i / 16;
        pts.push(new THREE.Vector2(0.02 + 0.33 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.9), -0.75 + t * 1.3));
    }
    const body = new THREE.LatheGeometry(pts, 18);
    body.rotateX(Math.PI / 2);
    body.scale(1, 0.82, 1);
    const fur = (x, y, z) => {
        const sp = Math.sin(x * 23 + z * 7) * Math.sin(z * 19 - x * 5) > 0.55 ? 0.8 : 1;
        return y < -0.12 ? [0.86, 0.82, 0.76] : [0.68 * sp, 0.64 * sp, 0.6 * sp];
    };
    const g = merge([
        [body, fur],
        [xf(new THREE.BoxGeometry(0.3, 0.03, 0.14), [-0.28, -0.2, 0.25], [0, 0.4, -0.35]), 0x4a443e],
        [xf(new THREE.BoxGeometry(0.3, 0.03, 0.14), [0.28, -0.2, 0.25], [0, -0.4, 0.35]), 0x4a443e],
    ]);
    const head = merge([
        [xf(new THREE.SphereGeometry(0.2, 16, 12), [0, 0.02, 0.15]), fur],
        [xf(new THREE.SphereGeometry(0.11, 12, 8), [0, -0.03, 0.32], [0, 0, 0], [1, 0.8, 1]), (x, y, z) => [0.82, 0.78, 0.72]],
        [xf(new THREE.SphereGeometry(0.03, 8, 6), [0, 0.0, 0.42]), 0x111111],
        [xf(new THREE.SphereGeometry(0.042, 10, 8), [-0.09, 0.08, 0.3]), 0x111111],
        [xf(new THREE.SphereGeometry(0.042, 10, 8), [0.09, 0.08, 0.3]), 0x111111],
        [xf(new THREE.SphereGeometry(0.011, 6, 4), [-0.085, 0.095, 0.338]), 0xffffff],
        [xf(new THREE.SphereGeometry(0.011, 6, 4), [0.095, 0.095, 0.338]), 0xffffff],
    ]);
    const rear = merge([
        [xf(new THREE.BoxGeometry(0.16, 0.03, 0.3), [-0.1, 0, -0.15], [0, -0.35, 0]), 0x4a443e],
        [xf(new THREE.BoxGeometry(0.16, 0.03, 0.3), [0.1, 0, -0.15], [0, 0.35, 0]), 0x4a443e],
    ]);
    return { g, head, rear };
}

function makeSeal(geo, m) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo.g, m));
    const head = new THREE.Group();
    head.position.set(0, 0.06, 0.52);
    head.add(new THREE.Mesh(geo.head, m));
    g.add(head);
    const rear = new THREE.Group();
    rear.position.set(0, -0.02, -0.72);
    rear.add(new THREE.Mesh(geo.rear, m));
    g.add(rear);
    scene.add(g);
    return { g, head, rear };
}

const swimmers = [];
function splash(x, z, v) {
    _sp.set(x, WATER + 0.1, z);
    sparkle(_sp, 0xffffff, 26, 2.2, 0.035);
    for (let k = 0; k < 8; k++) emitBubble(x + rr(-0.4, 0.4), WATER - rr(0.2, 0.8), z + rr(-0.4, 0.4), 0, rr(0.2, 0.5), 0, rr(0.03, 0.08), 3, false);
    splashSnd(v);
}
const _sp = V();

function buildSwimmers() {
    const dp = dolphinParts();
    const dm = mat({ vertexColors: true, side: THREE.DoubleSide });
    for (let i = 0; i < 4; i++) {
        const g = new THREE.Group();
        g.add(new THREE.Mesh(dp.g, dm));
        const tail = new THREE.Group();
        tail.position.z = -0.92;
        tail.add(new THREE.Mesh(dp.tail, dm));
        g.add(tail);
        g.scale.setScalar(i === 3 ? 0.65 : rr(0.95, 1.1));
        scene.add(g);
        swimmers.push({
            kind: 'dolphin', g, tail, home: { x: 10, z: -5, R: 18, y: 9 }, speed: 4.2, engage: 38,
            dR: (i - 1.5) * 0.9, da: i * 0.22, dy: (i % 2) * 0.6 - 0.3, ph: i * 0.23,
        });
    }
    const sp = sealParts();
    const sm = mat({ vertexColors: true });
    for (let i = 0; i < 2; i++) {
        const s = makeSeal(sp, sm);
        swimmers.push({
            kind: 'seal', g: s.g, tail: s.rear, head: s.head, home: { x: -10, z: -14, R: 7, y: 5 }, speed: 2.4, engage: 20,
            dR: i * 1.2, da: i * 1.6, dy: i * 0.7, ph: i * 0.5,
        });
    }
    for (const s of swimmers) {
        s.cx = s.home.x; s.cz = s.home.z; s.R = s.home.R; s.by = s.home.y;
        s.a = rr(0, 6.28); s.dir = s.kind === 'seal' ? -1 : 1; s.leapK = 0; s.rollT = 0;
        s.prev = s.g.position.clone(); s.py = s.home.y; s.tp = V(); s.tq = new THREE.Quaternion(); s.has = false;
        touchables.push({
            p: s.g.position, r: s.kind === 'dolphin' ? 0.8 : 0.6, head: s.kind === 'dolphin' ? 1.1 : 0.8, cd: 0,
            act() {
                if (!isCop()) s.rollT = 1;
                sparkle(s.g.position, s.kind === 'dolphin' ? 0x9ee8ff : 0xffe0b0, 30, 1.4, 0.03);
                if (s.kind === 'dolphin') whistle(); else bark();
            },
        });
    }
    // seals that lie on the beach
    const beach = [[0.55, 5.6], [1.0, 6.4], [1.45, 5.4]];
    beach.forEach(([a, dd], i) => {
        const s = makeSeal(sp, sm);
        const [x, , z] = islandPoint(a, dd);
        const gy = groundAt(x, z, 99);
        s.g.position.set(x, gy + 0.2, z);
        s.g.rotation.y = Math.atan2(Math.cos(a), Math.sin(a)) + rr(-0.4, 0.4);
        const st = { barkT: rr(3, 8), clap: 0, ph: rr(0, 6) };
        touchables.push({
            p: s.g.position, r: 0.7, feet: 1.0, head: 1.2, cd: 0,
            act() { st.clap = 1.2; bark(); sparkle(s.g.position, 0xffe0b0, 24, 1.2, 0.03); },
        });
        animators.push((dt, t, feet) => {
            const near = Math.hypot(feet.x - x, feet.z - z) < 14 && feet.y > WATER - 3;
            st.barkT -= dt;
            if (near && st.barkT <= 0) { st.barkT = rr(4, 9); st.clap = 0.6; bark(0.08); }
            st.clap = Math.max(0, st.clap - dt);
            s.head.rotation.x = -0.45 - 0.15 * Math.sin(t * 0.8 + st.ph) - (st.clap > 0 ? 0.25 * Math.abs(Math.sin(t * 14)) : 0);
            s.head.rotation.y = 0.3 * Math.sin(t * 0.4 + st.ph);
            s.rear.rotation.x = -0.4 + 0.15 * Math.sin(t * 1.1 + st.ph);
        });
    });
}

const _dv = V(), _look = V();
function updateSwimmers(dt, t, head, copMode) {
    const atTop = head.y > WATER - 1.5;
    for (const s of swimmers) {
        if (copMode) {
            if (s.has) {
                s.g.position.lerp(s.tp, Math.min(1, dt * 12));
                s.g.quaternion.slerp(s.tq, Math.min(1, dt * 12));
            }
        } else {
            const dist = Math.hypot(head.x - s.cx, head.z - s.cz);
            const near = dist < s.engage && (s.kind === 'dolphin' || head.y < WATER - 1);
            let tx = s.home.x, tz = s.home.z, tR = s.home.R, ty = s.home.y, leap = 0;
            if (near) {
                tx = head.x; tz = head.z;
                if (s.kind === 'dolphin') {
                    tR = atTop ? 6 : 5;
                    ty = atTop ? WATER - 0.9 : clamp(head.y + 1.5, 3, WATER - 3);
                    leap = atTop ? 1 : 0;
                } else { tR = 3.5; ty = clamp(head.y, 2, WATER - 1.5); }
                // keep the circle out of the island, the palace and the edge of the world
                for (const [ox, oz, rr0] of [[ISLAND.x, ISLAND.z, 12.5], [PALACE.x, PALACE.z, 12]]) {
                    const ix = tx - ox, iz = tz - oz, id = Math.hypot(ix, iz), need = rr0 + tR;
                    if (id < need) { const k = need / Math.max(id, 0.01); tx = ox + ix * k; tz = oz + iz * k; }
                }
                const r0 = Math.hypot(tx, tz), lim = WORLD_R - 6 - tR;
                if (r0 > lim) { tx *= lim / r0; tz *= lim / r0; }
            }
            const kk = Math.min(1, dt * 0.5);
            s.cx += (tx - s.cx) * kk; s.cz += (tz - s.cz) * kk;
            s.R += (tR - s.R) * kk; s.by += (ty - s.by) * kk;
            s.leapK += (leap - s.leapK) * Math.min(1, dt * 0.7);
            const R = Math.max(2, s.R + s.dR);
            s.a += s.dir * s.speed / R * dt;
            const x = s.cx + Math.cos(s.a + s.da) * R, z = s.cz + Math.sin(s.a + s.da) * R;
            const P = 5.5, u = ((t / P + s.ph) % 1 + 1) % 1;
            const jump = u < 0.28 ? Math.sin(u / 0.28 * Math.PI) * 2.2 : -Math.sin((u - 0.28) / 0.72 * Math.PI) * 1.2;
            const porp = Math.sin(t * 0.8 + s.ph * 6) * (s.kind === 'dolphin' ? 0.8 : 0.4);
            let y = s.by + s.dy * (1 - s.leapK) + s.leapK * jump + (1 - s.leapK) * porp;
            y = Math.max(y, height(x, z) + 1.2);
            if (s.leapK < 0.5) y = Math.min(y, WATER - 0.8);
            s.prev.copy(s.g.position);
            s.g.position.set(x, y, z);
            _dv.subVectors(s.g.position, s.prev);
            if (_dv.lengthSq() > 1e-6) s.g.lookAt(_look.copy(s.g.position).add(_dv));
            if (s.rollT > 0) { s.rollT = Math.max(0, s.rollT - dt * 0.8); s.g.rotateZ((1 - s.rollT) * Math.PI * 2); }
            else if (s.kind === 'seal') s.g.rotateZ(Math.sin(t * 0.5 + s.ph * 4) * 0.8);
            if (s.kind === 'dolphin' && s.leapK > 0.5 && s.py < WATER && y >= WATER && rnd() < 0.35 && Math.hypot(x - head.x, z - head.z) < 15) whistle(0.05);
        }
        const y = s.g.position.y;
        if ((s.py < WATER) !== (y < WATER)) splash(s.g.position.x, s.g.position.z, clamp(1 - Math.hypot(s.g.position.x - head.x, s.g.position.z - head.z) / 40, 0.1, 1));
        s.py = y;
        if (s.kind === 'dolphin') s.tail.rotation.x = Math.sin(t * 7 + s.ph * 9) * 0.3;
        else { s.tail.rotation.y = Math.sin(t * 5 + s.ph * 9) * 0.45; s.head.rotation.x = Math.sin(t * 0.9) * 0.15; }
    }
}

// ---------- build world ----------
buildTerrain();
buildRays();
buildRocks();
buildReef();
buildGrass();
buildKelp();
buildShells();
buildPalace();
buildShip();
buildStars();
buildChest(4, 3, -0.6);
buildChest(SHIP.x - 6, SHIP.z + 5, 2.2);
buildChest(KELP.x + 1, KELP.z - 2, 0.8);
buildChest(9, -49, 3.4);
buildClam(PALACE.x, PALACE.z + 3.6, 1.3, 0);
buildClam(-2.8, 6, 0.6, 0.8);
buildClam(-14, -20, 0.8, 0.3);
makeSchool('orange', 10, START.x, START.z - 1, 4, 1.1, 0.6, 1.0, 0.22);
makeSchool('blue', 14, 8, -10, 7, 2.0, 1.2, 1.6, 0.3);
makeSchool('yellow', 12, PALACE.x, PALACE.z, 12, 3.0, 1.0, 1.6, 0.32);
makeSchool('purple', 10, -20, 8, 6, 1.5, 0.8, 1.2, 0.18);
makeSchool('silver', 70, -6, -12, 0, 3.0, 1.0, 2.2, 0.12, 0.7);
makeSchool('pink', 12, SHIP.x - 4, SHIP.z, 6, 1.6, 0.9, 1.4, 0.24);
makeSchool('orange', 10, -10, -20, 5, 1.3, 0.7, 1.0, 0.22);
buildTurtle(0, -6, 14, 3.2, 0.9, 1.3);
buildTurtle(-10, 10, 10, 2.4, 0.7, 1.0);
buildWhale();
buildJellies();
buildCrabs();
buildVents();
buildMermaid();
buildIsland();
buildSwimmers();

// ---------- options and actions (the copilot panel shows them) ----------
const OPT = [
    { k: 'mer', label: 'MERMAID', vals: ['FOLLOWS YOU', 'SWIMS FREE'] },
    { k: 'speed', label: 'WALK SPEED', vals: ['SLOW', 'NORMAL', 'FAST'] },
    { k: 'sound', label: 'SOUND', vals: ['ON', 'OFF'] },
];
const opt = { mer: 0, speed: 1, sound: 0 };
const SPEEDS = [1.0, 1.6, 2.4];
const ACTIONS = ['CALL THE MERMAID', 'BUBBLE SHOWER', 'GO TO THE START', 'GO TO THE PALACE', 'GO TO THE SHIP', 'GO TO THE KELP FOREST', 'GO TO THE ISLAND'];
const ISLE_A = Math.atan2(START.z - ISLAND.z, START.x - ISLAND.x);
const PLACES = [[START.x, START.z, 0, 0], [0, -25.5, 0, -36], [SHIP.x - 9, SHIP.z - 5, SHIP.x, SHIP.z], [KELP.x + 11, KELP.z - 1, KELP.x, KELP.z],
    [ISLAND.x + Math.cos(ISLE_A) * 3, ISLAND.z + Math.sin(ISLE_A) * 3, START.x, START.z]];

function loadOpt() {
    try {
        const s = JSON.parse(localStorage.getItem('undersea.opt') || '{}');
        for (const o of OPT) if (Number.isInteger(s[o.k]) && s[o.k] >= 0 && s[o.k] < o.vals.length) opt[o.k] = s[o.k];
    } catch (e) { /* no storage */ }
}
function saveOpt() {
    try { localStorage.setItem('undersea.opt', JSON.stringify(opt)); } catch (e) { /* no storage */ }
}
function applyOpt() {
    if (master) master.gain.value = opt.sound ? 0 : 0.8;
}
loadOpt();

// ---------- player ----------
function wandGeo(col) {
    return merge([
        [xf(new THREE.CylinderGeometry(0.011, 0.014, 0.2, 8), [0, 0, -0.1], [Math.PI / 2, 0, 0]), col],
        [xf(new THREE.TorusGeometry(0.05, 0.008, 8, 24), [0, 0, -0.25]), 0xffd166],
    ]);
}
const WAND_COLS = [0xff8fd1, 0x7af5ff];
const wandMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x332211 });

const hands = [0, 1].map(i => {
    const ctl = renderer.xr.getController(i);
    rig.add(ctl);
    const w = new THREE.Mesh(wandGeo(WAND_COLS[i]), wandMat);
    ctl.add(w);
    const tip = new THREE.Object3D();
    tip.position.set(0, 0, -0.25);
    ctl.add(tip);
    ctl.visible = false;
    const h = { ctl, wand: w, tip, src: null, wp: V(), dir: V(), blowT: 0, blowing: false, prev: {} };
    ctl.addEventListener('connected', e => { h.src = e.data; ctl.visible = true; w.visible = !e.data.hand; });
    ctl.addEventListener('disconnected', () => { h.src = null; ctl.visible = false; h.blowing = false; });
    return h;
});

function buzz(src, a = 0.4, ms = 40) {
    const act = src?.gamepad?.hapticActuators?.[0];
    if (act?.pulse) act.pulse(a, ms);
}

let playing = false, inXR = false;
let yaw = 0, pitch = 0, footY = height(START.x, START.z), vy = 0, grounded = true, swimHeld = false, diveHeld = false, floating = false;
const keys = {};
let mouseDown = false, lastX = 0, lastY = 0, deskBlowing = false;
const camW = V(), fwd = V(), rightV = V(), feet = V(), deskHand = V(), deskDir = V();
let blubT = 0;

rig.position.set(START.x, height(START.x, START.z), START.z);

// swim stroke: works on the sand and in the water, so you can swim higher up
function hop() { vy = Math.min(Math.max(vy, 0) + 1.7, 3.0); grounded = false; }

// the floor under you: the sand, or the top of a rock, a chest or a palace wall when you are above it
function groundAt(x, z, fy) {
    let g = height(x, z);
    for (const c of colliders) {
        if (c.land && c.top > g && c.top <= fy + 0.3 && Math.hypot(x - c.x, z - c.z) < c.r) g = c.top;
    }
    return g;
}

function blow(pos, dir, dt, h) {
    h.blowT -= dt;
    if (h.blowT > 0) return;
    h.blowT = 0.05;
    emitBubble(pos.x, pos.y, pos.z, dir.x * 1.3 + rr(-0.2, 0.2), dir.y * 1.3 + rr(0, 0.3), dir.z * 1.3 + rr(-0.2, 0.2), rr(0.025, 0.07), 14, true);
    blubT -= 0.05;
    if (blubT <= 0) { blubT = 0.35; blub(); }
}

const MAGIC_COLS = [0xff8fd1, 0x7af5ff, 0xffd166, 0xb38cff, 0x9dff8a];
function magic(pos, src, ci = Math.floor(rnd() * MAGIC_COLS.length)) {
    sparkle(pos, MAGIC_COLS[ci], 40, 1.5, 0.03);
    magicSnd();
    buzz(src, 0.5, 60);
    evPush(['m', r2(pos.x), r2(pos.y), r2(pos.z), ci]);
}

function shower(x, z) {
    for (let k = 0; k < 80; k++) {
        const a = rr(0, 6.28), d = rr(0.4, 2.4), bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d;
        emitBubble(bx, height(bx, bz) + rr(0, 0.4), bz, 0, rr(0.2, 0.9), 0, rr(0.03, 0.1), 25, true);
    }
    fanfare();
    evPush(['s', r2(x), r2(z)]);
}

function callMermaid() { MER.state = 'come'; MER.leave = 0; }

// ---------- fade and places ----------
const fadeM = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 10),
    new THREE.MeshBasicMaterial({ color: 0x06202c, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false }));
fadeM.renderOrder = 999;
fadeM.visible = false;
camera.add(fadeM);
const fade = { a: 0, dir: 0, cb: null };
function fadeTo(cb) { fade.dir = 1; fade.cb = cb; }
function fadeStep(dt) {
    if (!fade.dir) return;
    fade.a += fade.dir * dt * 3.5;
    if (fade.a >= 1) { fade.a = 1; const cb = fade.cb; fade.cb = null; fade.dir = -1; if (cb) cb(); }
    else if (fade.a <= 0) { fade.a = 0; fade.dir = 0; }
    fadeM.material.opacity = fade.a;
    fadeM.visible = fade.a > 0;
}

function placeNow(x, z, lx, lz) {
    const want = Math.atan2(-(lx - x), -(lz - z));
    if (inXR) {
        camera.getWorldDirection(fwd);
        rig.rotation.y += want - Math.atan2(-fwd.x, -fwd.z);
        rig.updateMatrixWorld(true);
        camera.getWorldPosition(camW);
        rig.position.x += x - camW.x;
        rig.position.z += z - camW.z;
    } else {
        yaw = want;
        pitch = 0;
        rig.position.x = x;
        rig.position.z = z;
    }
    footY = groundAt(x, z, 99);
    vy = 0;
    grounded = true;
    rig.position.y = footY;
    if (MER.state !== 'swim') MER.state = 'come';
}

function goPlace(i) {
    const p = PLACES[i];
    if (!p) return;
    if (playing) fadeTo(() => placeNow(...p)); else placeNow(...p);
}

function resolve(x, z, fy) {
    for (let it = 0; it < 2; it++) {
        for (const c of colliders) {
            if (fy >= c.top - 0.3) continue;
            const dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz), m = c.r + 0.25;
            if (d < m && d > 1e-4) { x = c.x + dx / d * m; z = c.z + dz / d * m; }
        }
    }
    const r = Math.hypot(x, z), lim = WORLD_R - 3;
    if (r > lim) { x *= lim / r; z *= lim / r; }
    return [x, z];
}

function controls(dt) {
    camera.getWorldPosition(camW);
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    fwd.normalize();
    rightV.set(-fwd.z, 0, fwd.x);
    let mx = 0, mz = 0, turn = 0;
    swimHeld = false;
    diveHeld = false;
    if (inXR) {
        for (const h of hands) {
            const gp = h.src?.gamepad;
            h.blowing = false;
            if (!gp) continue;
            const ax = gp.axes[2] || 0, ay = gp.axes[3] || 0;
            if (h.src.handedness === 'left') { mx += ax; mz += ay; } else { turn += ax; mz += ay; }
            const b = gp.buttons, pr = h.prev;
            const trig = b[0]?.pressed, grip = b[1]?.pressed, bA = b[4]?.pressed, bB = b[5]?.pressed;
            h.tip.getWorldPosition(h.wp);
            h.ctl.getWorldDirection(h.dir).negate();
            if (trig) { blow(h.wp, h.dir, dt, h); h.blowing = true; }
            if (grip && !pr.grip) magic(h.wp, h.src);
            if (bB) diveHeld = true;
            if (bA && !pr.bA) hop();
            if (bA) swimHeld = true;
            pr.grip = grip; pr.bB = bB; pr.bA = bA;
        }
    } else {
        if (keys.KeyW) mz -= 1;
        if (keys.KeyS) mz += 1;
        if (keys.KeyA) mx -= 1;
        if (keys.KeyD) mx += 1;
        if (keys.ArrowUp) mz -= 1;
        if (keys.ArrowDown) mz += 1;
        if (keys.ArrowLeft) turn -= 1;
        if (keys.ArrowRight) turn += 1;
        swimHeld = !!keys.Space;
        diveHeld = !!(keys.KeyQ || keys.ShiftLeft || keys.ShiftRight);
        deskBlowing = !!(mouseDown || keys.KeyE);
        if (deskBlowing) blow(deskHand, deskDir, dt, deskBlow);
    }
    const dead = v => Math.abs(v) < 0.15 ? 0 : v;
    mx = clamp(dead(mx), -1, 1);
    mz = clamp(dead(mz), -1, 1);
    turn = dead(turn);
    const SPEED = SPEEDS[opt.speed];
    let nx = camW.x + (fwd.x * -mz + rightV.x * mx) * SPEED * dt;
    let nz = camW.z + (fwd.z * -mz + rightV.z * mx) * SPEED * dt;
    [nx, nz] = resolve(nx, nz, footY);
    rig.position.x += nx - camW.x;
    rig.position.z += nz - camW.z;
    if (turn) {
        const ang = -turn * 1.25 * dt;
        if (inXR) {
            const ox = rig.position.x - nx, oz = rig.position.z - nz, c = Math.cos(ang), s = Math.sin(ang);
            rig.position.x = nx + ox * c + oz * s;
            rig.position.z = nz - ox * s + oz * c;
            rig.rotation.y += ang;
        } else yaw += ang;
    }
    // swimming: A/X pushes up (hold to rise), B/Y dives; at the top you float with the head out of the water
    const ground = groundAt(nx, nz, footY);
    const floatY = WATER + 0.3 - (inXR ? camera.position.y : EYE);
    floating = false;
    if (diveHeld) vy = Math.min(vy, -1.1);
    if (footY > floatY + 0.05) vy -= 6 * dt;
    else if (footY > floatY - 0.7 && !diveHeld) {
        floating = true;
        vy += (floatY - footY) * 6 * dt;
        vy *= 1 - Math.min(1, 2.5 * dt);
    } else {
        if (swimHeld) vy = Math.max(vy, 1.0);
        vy = Math.max(vy - 1.4 * dt, diveHeld ? -1.1 : -0.75);
    }
    footY += vy * dt;
    if (grounded && vy <= 0 && footY > ground && footY - ground < 0.35) footY = ground;
    if (footY <= ground) { footY = ground; if (vy < 0) vy = 0; }
    if (footY > WATER + 4) { footY = WATER + 4; vy = Math.min(vy, 0); }
    grounded = footY - ground < 0.02 && vy <= 0;
    rig.position.y = footY + (floating && !grounded ? Math.sin(TIME.value * 1.3) * 0.05 : 0);
    if (!inXR) camera.rotation.set(pitch, yaw, 0, 'YXZ');
}
const deskBlow = { blowT: 0 };

// ---------- copilot: a second device (the Mac) sees along and changes the options ----------
function isCop() { return !!(window.Copilot && Copilot.role === 'copilot'); }
const cop = {
    view: 0, off: 0, hp: V(START.x, 1.2, START.z), hq: new THREE.Quaternion(), f: 0, av: null, wands: null,
    on: [0, 0], blow: [0, 0], tips: [V(), V()], dirs: [V(), V()], bt: [{ blowT: 0 }, { blowT: 0 }],
};
let evOut = [];
function r2(v) { return Math.round(v * 100) / 100; }
function r4(v) { return Math.round(v * 10000) / 10000; }
function evPush(e) {
    if (window.Copilot && Copilot.role === 'pilot' && Copilot.copilots && evOut.length < 40) evOut.push(e);
}
const _cv = V(), _cq = new THREE.Quaternion(), _cp = V();

function copState() {
    camera.getWorldPosition(_cv);
    camera.getWorldQuaternion(_cq);
    const h = [r2(_cv.x), r2(_cv.y), r2(_cv.z), r4(_cq.x), r4(_cq.y), r4(_cq.z), r4(_cq.w)], hd = [];
    hands.forEach((c, i) => {
        if (inXR && c.src) {
            c.ctl.getWorldPosition(_cv);
            c.ctl.getWorldQuaternion(_cq);
            hd.push(c.wand.visible ? 1 : 3, r2(_cv.x), r2(_cv.y), r2(_cv.z), r4(_cq.x), r4(_cq.y), r4(_cq.z), r4(_cq.w), c.blowing ? 1 : 0);
        } else if (!inXR && playing && i === 0) {
            hd.push(2, r2(deskHand.x), r2(deskHand.y), r2(deskHand.z), r4(deskDir.x), r4(deskDir.y), r4(deskDir.z), 0, deskBlowing ? 1 : 0);
        } else hd.push(0, 0, 0, 0, 0, 0, 0, 1, 0);
    });
    const M = MER, ev = evOut;
    evOut = [];
    return {
        t: r2(TIME.value), h, f: r2(feet.y), hd, o: opt, ev,
        mm: [r2(M.pos.x), r2(M.pos.y), r2(M.pos.z), r4(M.yaw), r4(M.pitch), r4(M.k), r4(M.wave), r4(M.spin)],
        sw: swimmers.flatMap(w => [r2(w.g.position.x), r2(w.g.position.y), r2(w.g.position.z), r4(w.g.quaternion.x), r4(w.g.quaternion.y), r4(w.g.quaternion.z), r4(w.g.quaternion.w)]),
    };
}

function copApply(s) {
    cop.off = s.t - performance.now() / 1000;
    cop.hp.set(s.h[0], s.h[1], s.h[2]);
    cop.hq.set(s.h[3], s.h[4], s.h[5], s.h[6]).normalize();
    cop.f = s.f;
    let ch = false;
    for (const k in s.o) if (k in opt && opt[k] !== s.o[k]) { opt[k] = s.o[k]; ch = true; }
    if (ch) applyOpt();
    if (!cop.av) copBits();
    for (let i = 0; i < 2; i++) {
        const o = i * 9, on = s.hd[o];
        cop.on[i] = on;
        cop.blow[i] = s.hd[o + 8];
        const w = cop.wands[i];
        if (on === 1 || on === 3) {
            w.position.set(s.hd[o + 1], s.hd[o + 2], s.hd[o + 3]);
            w.quaternion.set(s.hd[o + 4], s.hd[o + 5], s.hd[o + 6], s.hd[o + 7]).normalize();
            w.updateMatrixWorld();
            cop.tips[i].set(0, 0, -0.25).applyMatrix4(w.matrixWorld);
            cop.dirs[i].set(0, 0, -1).applyQuaternion(w.quaternion);
        } else if (on === 2) {
            cop.tips[i].set(s.hd[o + 1], s.hd[o + 2], s.hd[o + 3]);
            cop.dirs[i].set(s.hd[o + 4], s.hd[o + 5], s.hd[o + 6]);
        }
        w.visible = on === 1;
    }
    const m = s.mm;
    MER.pos.set(m[0], m[1], m[2]);
    MER.yaw = m[3]; MER.pitch = m[4]; MER.k = m[5]; MER.wave = m[6]; MER.spin = m[7];
    if (s.sw) swimmers.forEach((w, i) => {
        const o = i * 7;
        if (s.sw.length < o + 7) return;
        w.tp.set(s.sw[o], s.sw[o + 1], s.sw[o + 2]);
        w.tq.set(s.sw[o + 3], s.sw[o + 4], s.sw[o + 5], s.sw[o + 6]).normalize();
        if (!w.has || w.g.position.distanceTo(w.tp) > 8) { w.g.position.copy(w.tp); w.g.quaternion.copy(w.tq); w.py = w.tp.y; }
        w.has = true;
    });
    for (const e of s.ev) {
        if (e[0] === 'm') { const ci = e[4]; sparkle(_cp.set(e[1], e[2], e[3]), MAGIC_COLS[ci] ?? 0xffffff, 40, 1.5, 0.03); magicSnd(); }
        else if (e[0] === 's') shower(e[1], e[2]);
        else if (e[0] === 'b') mermaidBubbles(_cp.set(e[1], e[2], e[3]), _cv.set(e[4], e[5], e[6]));
    }
}

// the kid as a small diver for the outside view, and the two wands
function copBits() {
    const L = c => new THREE.MeshLambertMaterial({ color: c });
    const hd = new THREE.Group();
    hd.add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), L(0xe0b090)));
    const mask = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.07, 0.05), new THREE.MeshLambertMaterial({ color: 0x5ad8ff, emissive: 0x0a3040 }));
    mask.position.set(0, 0.02, -0.1);
    hd.add(mask);
    const sn = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.22, 6), L(0xffd23a));
    sn.position.set(0.11, 0.08, -0.02);
    hd.add(sn);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), L(0x3a7bd5));
    cap.rotation.x = 0.25;
    hd.add(cap);
    const bg = new THREE.CylinderGeometry(0.15, 0.13, 1, 14);
    bg.translate(0, 0.5, 0);
    const body = new THREE.Mesh(bg, L(0xffb13a));
    hd.visible = body.visible = false;
    scene.add(hd, body);
    cop.av = { hd, body };
    cop.wands = WAND_COLS.map(c => { const w = new THREE.Mesh(wandGeo(c), wandMat); w.visible = false; scene.add(w); return w; });
}

function copRows() {
    return ACTIONS.map(a => [a, '']).concat(OPT.map(o => [o.label, o.vals[opt[o.k]]]));
}

function copSelect(i) {
    if (i === 0) callMermaid();
    else if (i === 1) { camera.getWorldPosition(_cv); shower(_cv.x, _cv.z); }
    else if (i >= 2 && i < ACTIONS.length) goPlace(i - 2);
    else {
        const o = OPT[i - ACTIONS.length];
        if (!o) return;
        opt[o.k] = (opt[o.k] + 1) % o.vals.length;
        applyOpt();
        saveOpt();
    }
}

function copRole(r) {
    if (r === 'copilot') {
        playing = false;
        ui.classList.add('hidden');
        audioInit();
        camera.rotation.order = 'YXZ';
        fade.a = 0; fade.dir = 0; fadeM.visible = false;
        if (!cop.av) copBits();
    } else {
        ui.classList.remove('hidden');
        if (cop.av) { cop.av.hd.visible = cop.av.body.visible = false; cop.wands.forEach(w => { w.visible = false; }); }
        loadOpt();
        applyOpt();
        camera.position.set(0, EYE, 0);
        camera.quaternion.identity();
        rig.rotation.set(0, 0, 0);
        rig.position.set(START.x, height(START.x, START.z), START.z);
        footY = rig.position.y;
        vy = 0;
        yaw = 0;
        pitch = 0;
    }
}

const _hp = V();
function copCamera(dt) {
    rig.position.set(0, 0, 0);
    rig.rotation.set(0, 0, 0);
    rig.updateMatrixWorld(true);
    const outside = cop.view === 1;
    if (cop.av) cop.av.hd.visible = cop.av.body.visible = outside;
    if (!outside) {
        if (camera.position.distanceTo(cop.hp) > 6) camera.position.copy(cop.hp);
        else camera.position.lerp(cop.hp, Math.min(1, dt * 14));
        camera.quaternion.slerp(cop.hq, Math.min(1, dt * 10));
    } else {
        _cv.set(0, 0, -1).applyQuaternion(cop.hq);
        _cv.y = 0;
        if (_cv.lengthSq() < 1e-4) _cv.set(0, 0, -1);
        _cv.normalize();
        const tx = cop.hp.x - _cv.x * 3.2, tz = cop.hp.z - _cv.z * 3.2;
        _hp.set(tx, Math.max(cop.hp.y + 1.2, height(tx, tz) + 1.2), tz);
        if (camera.position.distanceTo(_hp) > 12) camera.position.copy(_hp);
        else camera.position.lerp(_hp, Math.min(1, dt * 4));
        camera.lookAt(cop.hp.x, cop.hp.y - 0.3, cop.hp.z);
        cop.av.hd.position.copy(cop.hp);
        cop.av.hd.quaternion.copy(cop.hq);
        cop.av.body.position.set(cop.hp.x, cop.f, cop.hp.z);
        cop.av.body.rotation.y = Math.atan2(-_cv.x, -_cv.z);
        cop.av.body.scale.y = Math.max(0.3, cop.hp.y - 0.17 - cop.f);
    }
}

// ---------- particles update ----------
function updateParticles(dt, t, actors, handList) {
    const arr = bubMesh.instanceMatrix.array;
    for (let i = 0; i < BN; i++) {
        const o = i * 16, j = i * 3;
        if (bub.life[i] <= 0) { arr[o] = arr[o + 5] = arr[o + 10] = 0; continue; }
        bub.life[i] -= dt;
        const v = bub.v, p = bub.p;
        v[j + 1] += 0.9 * dt;
        const drag = 1 - Math.min(1, 1.3 * dt);
        v[j] *= drag; v[j + 1] *= drag; v[j + 2] *= drag;
        p[j] += v[j] * dt + Math.sin(t * 4 + i) * 0.12 * dt;
        p[j + 1] += v[j + 1] * dt;
        p[j + 2] += v[j + 2] * dt + Math.cos(t * 3.3 + i) * 0.12 * dt;
        if (p[j + 1] > WATER - 0.05) bub.life[i] = 0;
        const s = bub.s[i];
        if (bub.pop[i] && t - bub.born[i] > 0.9) {
            for (const h of handList) {
                const dx = p[j] - h.p.x, dy = p[j + 1] - h.p.y, dz = p[j + 2] - h.p.z;
                if (dx * dx + dy * dy + dz * dz < (s + 0.07) ** 2) {
                    bub.life[i] = 0;
                    popSnd();
                    sparkle(V(p[j], p[j + 1], p[j + 2]), 0xcff8ff, 6, 0.6, 0.012);
                    buzz(h.src, 0.25, 20);
                    break;
                }
            }
        }
        const w = Math.sin(t * 9 + i) * 0.08;
        arr[o] = s * (1 + w); arr[o + 1] = 0; arr[o + 2] = 0; arr[o + 3] = 0;
        arr[o + 4] = 0; arr[o + 5] = s * (1 - w); arr[o + 6] = 0; arr[o + 7] = 0;
        arr[o + 8] = 0; arr[o + 9] = 0; arr[o + 10] = s; arr[o + 11] = 0;
        arr[o + 12] = p[j]; arr[o + 13] = p[j + 1]; arr[o + 14] = p[j + 2]; arr[o + 15] = 1;
        if (bub.life[i] <= 0) arr[o] = arr[o + 5] = arr[o + 10] = 0;
    }
    bubMesh.instanceMatrix.needsUpdate = true;

    const sa = spkMesh.instanceMatrix.array, ca = spkMesh.instanceColor.array;
    for (let i = 0; i < SN; i++) {
        const o = i * 16, j = i * 3;
        if (spk.life[i] <= 0) { sa[o] = sa[o + 5] = sa[o + 10] = 0; ca[j] = ca[j + 1] = ca[j + 2] = 0; continue; }
        spk.life[i] -= dt;
        const k = Math.max(0, spk.life[i] / spk.max[i]);
        const v = spk.v, p = spk.p;
        const drag = 1 - Math.min(1, 1.8 * dt);
        v[j] *= drag; v[j + 1] = v[j + 1] * drag + 0.15 * dt; v[j + 2] *= drag;
        p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt;
        const s = spk.s[i] * (0.4 + 0.6 * k) * (1 + 0.3 * Math.sin(t * 20 + i));
        sa[o] = s; sa[o + 1] = 0; sa[o + 2] = 0; sa[o + 3] = 0;
        sa[o + 4] = 0; sa[o + 5] = s; sa[o + 6] = 0; sa[o + 7] = 0;
        sa[o + 8] = 0; sa[o + 9] = 0; sa[o + 10] = s; sa[o + 11] = 0;
        sa[o + 12] = p[j]; sa[o + 13] = p[j + 1]; sa[o + 14] = p[j + 2]; sa[o + 15] = 1;
        ca[j] = spk.c[j] * k; ca[j + 1] = spk.c[j + 1] * k; ca[j + 2] = spk.c[j + 2] * k;
    }
    spkMesh.instanceMatrix.needsUpdate = true;
    spkMesh.instanceColor.needsUpdate = true;

    coins.forEach((c, i) => {
        if (c.life <= 0) { dummy.scale.setScalar(0); }
        else {
            c.life -= dt;
            if (c.p.y > c.ground) {
                c.v.y -= 2.4 * dt;
                c.v.multiplyScalar(1 - Math.min(1, 0.8 * dt));
                c.p.addScaledVector(c.v, dt);
                c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
            } else { c.p.y = c.ground; c.r.x = 0; c.r.z = 0; }
            dummy.scale.setScalar(Math.min(1, c.life));
        }
        dummy.position.copy(c.p);
        dummy.rotation.set(c.r.x, c.r.y, c.r.z);
        dummy.updateMatrix();
        coinMesh.setMatrixAt(i, dummy.matrix);
    });
    coinMesh.instanceMatrix.needsUpdate = true;
}

// ---------- frame ----------
let lastT = performance.now();
const headP = V(), fwdFlat = V(), _eye = V();
let wasAbove = false;
renderer.setAnimationLoop(() => {
    const now = performance.now();
    const dt = Math.min((now - lastT) / 1000, 0.05);
    lastT = now;
    if (window.Copilot) Copilot.update();
    const copMode = isCop() && !renderer.xr.isPresenting;
    if (copMode) {
        TIME.value = now / 1000 + cop.off;
        copCamera(dt);
    } else {
        TIME.value += dt;
        if (playing) controls(dt);
        else { yaw += dt * 0.06; camera.rotation.set(-0.05, yaw, 0, 'YXZ'); }
    }
    const t = TIME.value;
    fadeStep(dt);

    if (copMode) headP.copy(cop.hp); else camera.getWorldPosition(headP);
    feet.set(headP.x, copMode ? cop.f : rig.position.y, headP.z);
    const handList = [];
    if (copMode) {
        for (let i = 0; i < 2; i++) {
            if (!cop.on[i]) continue;
            handList.push({ p: cop.tips[i], src: null });
            if (cop.blow[i]) blow(cop.tips[i], cop.dirs[i], dt, cop.bt[i]);
        }
    } else if (inXR) {
        for (const h of hands) if (h.src) { h.tip.getWorldPosition(h.wp); handList.push({ p: h.wp, src: h.src }); }
    } else if (playing) {
        camera.getWorldDirection(deskDir);
        deskHand.copy(headP).addScaledVector(deskDir, 0.6);
        deskHand.y -= 0.2;
        handList.push({ p: deskHand, src: null });
    }
    const actors = [headP, ...handList.map(h => h.p)];

    for (const a of animators) a(dt, t, feet);
    if (!copMode) {
        camera.getWorldDirection(fwdFlat);
        fwdFlat.y = 0;
        if (fwdFlat.lengthSq() < 1e-4) fwdFlat.set(0, 0, -1);
        fwdFlat.normalize();
        mermaidBrain(dt, t, headP, fwdFlat);
    }
    poseMermaid(dt, t);
    updateSwimmers(dt, t, headP, copMode);
    camera.getWorldPosition(_eye);
    const above = _eye.y > WATER;
    if (above !== wasAbove) {
        wasAbove = above;
        ABOVE.value = above ? 1 : 0;
        if (rays) rays.visible = !above;
        scene.fog.color.set(above ? SKY : FOG);
        scene.fog.density = above ? 0.008 : 0.026;
        scene.background.set(above ? SKY : FOG);
        setAmbient(above);
        if (playing || copMode) splash(_eye.x, _eye.z, 0.8);
    }
    if (playing || copMode) {
        for (const tb of touchables) {
            if (tb.cd > 0) { tb.cd -= dt; continue; }
            let hit = null;
            for (const h of handList) if (h.p.distanceTo(tb.p) < tb.r) { hit = h; break; }
            if (!hit && tb.feet && Math.hypot(feet.x - tb.p.x, feet.z - tb.p.z) < tb.feet && Math.abs(feet.y - tb.p.y) < 0.8) hit = { src: null };
            if (!hit && tb.head && headP.distanceTo(tb.p) < tb.head) hit = { src: null };
            if (hit) { tb.cd = 1.5; tb.act(); buzz(hit.src, 0.6, 50); }
        }
    }
    updateSchools(dt, t, actors);
    updateParticles(dt, t, actors, handList);
    dome.position.copy(_eye);
    renderer.render(scene, camera);
});

// ---------- UI and input ----------
const ui = document.getElementById('ui');
const vrBtn = document.getElementById('vr');
const screenBtn = document.getElementById('screen');

if (navigator.xr) {
    navigator.xr.isSessionSupported('immersive-vr').then(ok => { vrBtn.disabled = !ok; if (!ok) vrBtn.textContent = 'VR not found'; });
} else vrBtn.textContent = 'VR not found';

function startPlay() {
    audioInit();
    applyOpt();
    playing = true;
    ui.classList.add('hidden');
}

vrBtn.addEventListener('click', async () => {
    const session = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'] });
    await renderer.xr.setSession(session);
    inXR = true;
    yaw = 0;
    startPlay();
    session.addEventListener('end', () => {
        inXR = false;
        playing = false;
        camera.position.set(0, EYE, 0);
        ui.classList.remove('hidden');
    });
});

screenBtn.addEventListener('click', () => {
    camera.position.set(0, EYE, 0);
    pitch = 0;
    yaw = 0;
    startPlay();
});

addEventListener('keydown', e => {
    if (e.target && e.target.tagName === 'INPUT') return;
    keys[e.code] = true;
    if (e.code === 'KeyC' && isCop()) cop.view ^= 1;
    if (e.code === 'Space' && playing) { if (!e.repeat) hop(); e.preventDefault(); }
    if (e.code === 'Escape' && playing && !inXR) { playing = false; ui.classList.remove('hidden'); }
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('pointerdown', () => { if (isCop()) { audioInit(); applyOpt(); } });
renderer.domElement.addEventListener('pointerdown', e => { mouseDown = true; lastX = e.clientX; lastY = e.clientY; });
addEventListener('pointerup', () => { mouseDown = false; });
addEventListener('pointermove', e => {
    if (!mouseDown || !playing || inXR) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    yaw -= dx * 0.004;
    pitch = clamp(pitch - dy * 0.004, -1.3, 1.3);
});
addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
});

if (window.Copilot) Copilot.start({ name: 'undersea', getState: copState, setState: copApply, rows: copRows, select: copSelect, role: copRole });

// test hook for screenshots
window.__cove = {
    rig, camera, MER, cop, copSelect, opt,
    swimmers, setFoot(y) { footY = y; vy = 0; },
    setView(x, z, y, p) { rig.position.set(x, groundAt(x, z, 99), z); footY = rig.position.y; vy = 0; yaw = y; pitch = p; playing = true; ui.classList.add('hidden'); camera.position.set(0, EYE, 0); },
};
