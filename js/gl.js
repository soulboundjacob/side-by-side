import { asset } from './config.js?v=2612022155';
// Live 3D layer (three.js). Every model is built in Blender and exported as a
// GLB into assets/models/; this file only loads and renders them. The 2D stage
// canvas sits on top, cleared transparent, for overlays and the HUD.
// (No import of the stage here: callers pass it in, so this file never ends up
// with a second copy of that module under a different cache-busting URL.)

let T = null, loader = null, tmp = null;

export const gl = {
  ok: false, cv: null, r: null, T: null, cache: new Map(), ready: null,

  init() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      try {
        T = await import('./vendor/three.module.js?v=2612022155');
        const { GLTFLoader } = await import('./vendor/GLTFLoader.js?v=2612022155');
        loader = new GLTFLoader(); tmp = new T.Vector3(); this.T = T;
        this.cv = document.getElementById('gl');
        this.r = new T.WebGLRenderer({ canvas: this.cv, antialias: true, alpha: true, powerPreference: 'high-performance' });
        this.r.shadowMap.enabled = true; this.r.shadowMap.type = T.PCFShadowMap;
        this.r.outputColorSpace = T.SRGBColorSpace;
        this.r.toneMapping = T.ACESFilmicToneMapping; this.r.toneMappingExposure = 1.05;
        this.ok = true;
      } catch (e) { console.warn('3D unavailable, using pictures', e); this.ok = false; }
      return this.ok;
    })();
    return this.ready;
  },

  load(name) {
    if (!this.cache.has(name)) {
      this.cache.set(name, loader.loadAsync(asset(`assets/models/${name}.glb`)).then(g => {
        // A textured material whose name ends in #RRGGBB is tinted with that colour
        // (one white knit, paint or cloth texture serves every colour of it).
        g.scene.traverse(o => {
          if (!o.isMesh) return;
          for (const m of [].concat(o.material)) {
            const hex = /#([0-9a-f]{6})$/i.exec(m.name || '');
            if (hex && m.map) m.color.set('#' + hex[1]);
          }
        });
        return g.scene;
      }));
    }
    return this.cache.get(name);
  },

  // Meshes cast and receive shadows unless their name says otherwise.
  shadows(root) {
    root.traverse(o => { if (o.isMesh) { o.castShadow = !/^noshadow/.test(o.name); o.receiveShadow = true; } });
    return root;
  },

  size(st) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.w !== st.W || this.h !== st.H || this.dpr !== dpr) {
      this.w = st.W; this.h = st.H; this.dpr = dpr;
      this.r.setPixelRatio(dpr); this.r.setSize(st.W, st.H, false);
      this.cv.style.width = st.W + 'px'; this.cv.style.height = st.H + 'px';
    }
  },

  // top/bottom: px kept clear for the HUD and controls; the view centre shifts to suit.
  // shift: optional [x, y] projection skew, so a camera that slides sideways keeps
  // one plane of the scene fixed on screen (parallax without losing alignment).
  render(scene, cam, st, top = 0, bottom = 0, shift = null) {
    this.size(st);
    cam.aspect = st.W / st.H;
    cam.setViewOffset(st.W, st.H, 0, -(top - bottom) / 2, st.W, st.H);
    cam.updateProjectionMatrix();
    if (shift) {
      cam.projectionMatrix.elements[8] += shift[0]; cam.projectionMatrix.elements[9] += shift[1];
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    this.cv.style.display = 'block';
    this.r.render(scene, cam);
  },

  hide() { if (this.cv) this.cv.style.display = 'none'; },

  // World point -> CSS px on screen (after the last render's camera settings).
  project(cam, x, y, z) {
    tmp.set(x, y, z).project(cam);
    return [(tmp.x + 1) / 2 * this.w, (1 - tmp.y) / 2 * this.h];
  },
};
