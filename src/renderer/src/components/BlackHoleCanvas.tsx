import { useEffect, useRef } from 'react'
import * as THREE from 'three'

export interface BlackHoleEffect {
  type: 'none' | 'success' | 'failure'
  key: number
}

export interface OrbitUniforms {
  rx1: number
  ry1: number
  rx2: number
  ry2: number
  rx3: number
  ry3: number
}

interface Props {
  active: boolean
  size: number
  dropActive: boolean
  pullActive: boolean
  hoverActive: boolean
  orbit: OrbitUniforms
  effect: BlackHoleEffect
}

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uDrop;
  uniform float uPull;
  uniform float uSuccess;
  uniform float uFailure;
  uniform float uHover;
  uniform float uOrbitRx1;
  uniform float uOrbitRy1;
  uniform float uOrbitRx2;
  uniform float uOrbitRy2;
  uniform float uOrbitRx3;
  uniform float uOrbitRy3;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = rot * p * 2.03 + 7.1;
      a *= 0.5;
    }
    return v;
  }

  vec3 orbitLayer(vec2 p, float rx, float ry, float width, float spin, float seed) {
    vec2 q = vec2(p.x / rx, p.y / ry);
    float qr = length(q);
    float ang = atan(q.y, q.x);
    float d = qr - 1.0;
    float line = exp(-pow(d / width, 2.0));
    float halo = exp(-pow(d / (width * 4.0), 2.0));
    float gradient = 0.55 + 0.45 * sin(ang - spin * 0.55 + seed);
    vec3 ringCol = mix(
      vec3(0.28, 0.68, 1.0),
      vec3(0.70, 0.42, 1.0),
      0.5 + 0.5 * sin(ang + spin * 0.35 + seed * 1.7)
    );
    vec3 col = ringCol * line * (0.38 + 0.28 * gradient);
    col += ringCol * halo * 0.11;

    // 沿轨道持续运动的光点
    float b1 = fract((ang / 6.2831853) * 4.0 - spin * 0.075 + seed);
    float bead1 = exp(-pow(abs(b1 - 0.5) / 0.035, 2.0));
    float b2 = fract((ang / 6.2831853) * 7.0 - spin * 0.045 + seed * 2.3 + 0.17);
    float bead2 = exp(-pow(abs(b2 - 0.5) / 0.018, 2.0));
    col += vec3(0.80, 0.93, 1.0) * line * bead1 * 1.4;
    col += vec3(0.74, 0.56, 1.0) * line * bead2 * 0.9;
    col += ringCol * halo * (bead1 * 0.55 + bead2 * 0.25);

    // 轨道上的细小星芒
    float sp = fract((ang / 6.2831853) * 13.0 + spin * 0.03 + seed * 5.1);
    col += vec3(0.92, 0.96, 1.0) * line * exp(-pow(abs(sp - 0.5) / 0.05, 2.0)) * 0.32;
    return col;
  }

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float t = uTime;
    float r = length(p);
    float horizon = 0.26;
    vec3 col = vec3(0.0);
    float excite = 1.0 + uDrop * 0.75 + uPull * 0.6 + uSuccess * 0.9 + uHover * 0.55;

    // 外围引力场辉光
    float halo = exp(-max(r - horizon, 0.0) * 2.7);
    col += vec3(0.16, 0.19, 0.62) * halo * 0.36 * (0.82 + 0.18 * sin(t * 0.55)) * (0.85 + uHover * 0.45);

    // 吸积盘：椭圆投影 + 螺旋扰动噪声（蓝紫霓虹）
    vec2 dp = vec2(p.x, p.y / 0.33);
    float dr = length(dp);
    float ang = atan(dp.y, dp.x);
    float twist = ang + 2.9 * log(dr + 0.06) - t * 0.9;
    float swirl = fbm(vec2(cos(twist), sin(twist)) * 1.7 + dr * 2.8 + vec2(t * 0.05, -t * 0.035));
    float streaks = smoothstep(0.22, 0.82, swirl);
    float diskInner = horizon * 1.04;
    float diskOuter = 0.52;
    float band = smoothstep(diskInner, horizon * 1.5, dr) * (1.0 - smoothstep(horizon * 1.75, diskOuter, dr));
    float heat = 1.0 - smoothstep(diskInner, diskOuter, dr);
    vec3 diskColor = mix(vec3(0.14, 0.22, 0.98), vec3(0.58, 0.28, 1.0), heat * 0.9)
      + vec3(0.55, 0.60, 1.0) * pow(max(heat, 0.0), 4.0) * 0.32;
    float diskAlpha = band * (0.34 + 0.66 * streaks) * (0.46 + 0.68 * heat);
    col += diskColor * diskAlpha * 1.42 * excite * uIntensity;

    // 光子环：压低亮度并收窄，叠加紫蓝内晕，让视界边缘融入吸积盘而非生硬白圈
    float ring = exp(-pow((r - horizon * 1.045) / 0.011, 2.0));
    col += vec3(0.68, 0.80, 1.0) * ring * (0.46 + 0.08 * sin(t * 2.1)) * (0.86 + 0.25 * uHover) * uIntensity;
    float ringHalo = exp(-pow((r - horizon * 1.10) / 0.065, 2.0));
    col += vec3(0.36, 0.34, 0.98) * ringHalo * (0.30 + 0.08 * sin(t * 1.4 + ang)) * (0.76 + 0.3 * uHover);
    float aura = exp(-pow((r - horizon * 1.16) / 0.10, 2.0));
    col += vec3(0.42, 0.30, 1.0) * aura * 0.26 * (0.7 + 0.3 * sin(t * 0.9 + ang)) * (0.8 + 0.3 * uHover);

    // 引力透镜弧
    float lens = exp(-pow((r - horizon * 1.26) / 0.065, 2.0));
    col += vec3(0.42, 0.48, 1.0) * lens * 0.2 * (0.65 + 0.35 * sin(t * 1.25 + ang * 2.0)) * (0.8 + 0.35 * uHover);

    // 事件视界：更宽的羽化过渡遮蔽光线，暗紫内缘衔接吸积盘与外晕
    float shadow = smoothstep(horizon - 0.05, horizon + 0.018, r);
    col *= shadow;
    col += vec3(0.13, 0.09, 0.40) * exp(-pow((r - horizon * 0.99) / 0.06, 2.0)) * 0.46 * (0.82 + 0.18 * sin(t * 1.1 + ang));

    // 稀疏星点
    vec2 sp = p * 22.0;
    vec2 cell = floor(sp);
    float starSeed = hash(cell);
    float star = step(0.977, starSeed);
    float sd = length(fract(sp) - 0.5);
    float twinkle = 0.55 + 0.45 * sin(t * 1.6 + starSeed * 30.0);
    col += vec3(0.72, 0.84, 1.0) * star * smoothstep(0.2, 0.0, sd) * 0.42 * twinkle * shadow;

    // 拖入文件时的扫描光环
    float scan = exp(-pow((r - 0.82) / 0.035, 2.0));
    col += vec3(0.55, 0.85, 1.0) * scan * uDrop * (0.5 + 0.3 * sin(t * 5.0));
    col += vec3(0.40, 0.32, 1.0) * uDrop * 0.16 * halo;

    // 吞噬成功闪光
    float flashR = 0.30 + (1.0 - uSuccess) * 0.42;
    col += vec3(0.78, 0.84, 1.0) * uSuccess * exp(-pow((r - flashR) / 0.055, 2.0)) * 0.95;

    // 失败橙红警示脉冲
    col += vec3(1.0, 0.34, 0.12) * uFailure * exp(-max(r - horizon, 0.0) * 3.4) * 0.6;

    // 边缘渐隐（同时避免在悬浮面板上出现暗色方块/圆盘背景）
    float edge = 1.0 - smoothstep(0.72, 1.0, r);
    col *= edge;

    // 三条轨道环与运动光点（画在渐隐之后，避免主轨道被边缘淡出）
    vec3 orbits = vec3(0.0);
    if (uOrbitRx1 > 0.01 && uOrbitRy1 > 0.01) {
      orbits += orbitLayer(p, uOrbitRx1, uOrbitRy1, 0.005, t * 1.3 + 5.0, 7.3) * (0.84 + uHover * 0.25);
    }
    if (uOrbitRx2 > 0.01 && uOrbitRy2 > 0.01) {
      orbits += orbitLayer(p, uOrbitRx2, uOrbitRy2, 0.0075, t, 0.0) * (0.92 + uHover * 0.35 + uDrop * 0.3);
    }
    if (uOrbitRx3 > 0.01 && uOrbitRy3 > 0.01) {
      orbits += orbitLayer(p, uOrbitRx3, uOrbitRy3, 0.0052, t * 0.62 + 11.0, 3.7) * (0.84 + uHover * 0.25);
    }
    col += orbits * uIntensity;

    // 透明度跟随发光强度：暗部近乎透明，让桌面透出来；亮部（吸积盘/光子环/轨道）保持实心发光
    float alpha = clamp(max(max(col.r, col.g), col.b) * 1.6, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`

const PARTICLE_VERTEX = /* glsl */ `
  attribute float aAngle;
  attribute float aRadius;
  attribute float aSpeed;
  attribute float aSize;
  attribute float aSeed;
  uniform float uTime;
  uniform float uPull;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    float speed = aSpeed * (1.0 + uPull * 2.2);
    float cycle = fract(aSeed + uTime * speed * (0.12 + aRadius * 0.1));
    float radius = mix(aRadius * 0.92 + 0.16, 0.17, cycle);
    float angle = aAngle + cycle * 4.4 + uTime * 0.18 * (0.5 + aSpeed);
    vec2 pos = vec2(cos(angle) * radius, sin(angle) * radius * 0.74);
    vAlpha =
      smoothstep(0.0, 0.16, cycle) *
      (1.0 - smoothstep(0.82, 1.0, cycle)) *
      smoothstep(0.30, 0.40, radius);
    vColor = mix(vec3(0.56, 0.40, 1.0), vec3(0.52, 0.92, 1.0), aSeed);
    gl_Position = vec4(pos, 0.0, 1.0);
    gl_PointSize = aSize * uPixelRatio * (0.7 + cycle * 0.9) * (1.0 + uPull * 0.35);
  }
`

const PARTICLE_FRAGMENT = /* glsl */ `
  precision highp float;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uExcite;
  uniform float uIntensity;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    float glow = smoothstep(0.5, 0.0, d);
    glow = pow(glow, 2.0);
    gl_FragColor = vec4(vColor * (1.15 + uExcite * 0.8), glow * vAlpha * (0.75 + uExcite * 0.5) * uIntensity);
  }
`

function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export default function BlackHoleCanvas({ active, size, dropActive, pullActive, hoverActive, orbit, effect }: Props): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const activeRef = useRef(active)
  const propsRef = useRef({ dropActive, pullActive, hoverActive, orbit })
  const effectRef = useRef({ lastKey: effect.key, pending: effect.type })
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const particleUniformsRef = useRef<Record<string, THREE.IUniform> | null>(null)
  const rafRef = useRef(0)

  activeRef.current = active
  propsRef.current = { dropActive, pullActive, hoverActive, orbit }
  if (effect.key !== effectRef.current.lastKey) {
    effectRef.current = { lastKey: effect.key, pending: effect.type }
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
    } catch {
      return
    }
    rendererRef.current = renderer
    renderer.setClearColor(0x000000, 0)
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(dpr)

    const scene = new THREE.Scene()
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

    const uniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uIntensity: { value: 1 },
      uDrop: { value: 0 },
      uPull: { value: 0 },
      uSuccess: { value: 0 },
      uFailure: { value: 0 },
      uHover: { value: 0 },
      uOrbitRx1: { value: 0 },
      uOrbitRy1: { value: 0 },
      uOrbitRx2: { value: 0 },
      uOrbitRy2: { value: 0 },
      uOrbitRx3: { value: 0 },
      uOrbitRy3: { value: 0 }
    }

    const quadGeo = new THREE.PlaneGeometry(2, 2)
    const quadMat = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    const quad = new THREE.Mesh(quadGeo, quadMat)
    quad.frustumCulled = false
    scene.add(quad)

    // 粒子光环：外围旋入
    const count = 420
    const rand = mulberry32(20241224)
    const positions = new Float32Array(count * 3)
    const angles = new Float32Array(count)
    const radii = new Float32Array(count)
    const speeds = new Float32Array(count)
    const sizes = new Float32Array(count)
    const seeds = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      angles[i] = rand() * Math.PI * 2
      radii[i] = 0.35 + rand() * 0.62
      speeds[i] = 0.35 + rand() * 0.9
      sizes[i] = 1.6 + rand() * 3.2
      seeds[i] = rand()
    }
    const pointsGeo = new THREE.BufferGeometry()
    pointsGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    pointsGeo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
    pointsGeo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1))
    pointsGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    pointsGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    pointsGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    const particleUniforms: Record<string, THREE.IUniform> = {
      uTime: { value: 0 },
      uPull: { value: 0 },
      uExcite: { value: 0 },
      uIntensity: { value: 1 },
      uPixelRatio: { value: dpr }
    }
    particleUniformsRef.current = particleUniforms
    const pointsMat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERTEX,
      fragmentShader: PARTICLE_FRAGMENT,
      uniforms: particleUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
    const points = new THREE.Points(pointsGeo, pointsMat)
    points.frustumCulled = false
    scene.add(points)

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect()
      const w = Math.max(1, Math.round(rect.width))
      const h = Math.max(1, Math.round(rect.height))
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      renderer.setSize(w, h, false)
      particleUniforms.uPixelRatio.value = renderer.getPixelRatio()
    }
    resize()
    const onResize = (): void => resize()
    window.addEventListener('resize', onResize)

    let last = performance.now()
    let time = 0
    const tick = (now: number): void => {
      rafRef.current = requestAnimationFrame(tick)
      if (!activeRef.current) {
        last = now
        return
      }
      const dt = Math.min(48, now - last) / 1000
      last = now
      time += dt * (reduced ? 0.25 : 1)

      const { dropActive: drop, pullActive: pull, hoverActive: hover, orbit: orbitUniforms } = propsRef.current
      const lerp = (cur: number, target: number, speed: number): number => cur + (target - cur) * Math.min(1, dt * speed)
      uniforms.uTime.value = time
      uniforms.uDrop.value = lerp(uniforms.uDrop.value as number, drop ? 1 : 0, 8)
      uniforms.uPull.value = lerp(uniforms.uPull.value as number, pull ? 1 : 0, 6)
      uniforms.uHover.value = lerp(uniforms.uHover.value as number, hover ? 1 : 0, 5)
      uniforms.uIntensity.value = lerp(uniforms.uIntensity.value as number, 1, 4)
      uniforms.uOrbitRx1.value = orbitUniforms.rx1
      uniforms.uOrbitRy1.value = orbitUniforms.ry1
      uniforms.uOrbitRx2.value = orbitUniforms.rx2
      uniforms.uOrbitRy2.value = orbitUniforms.ry2
      uniforms.uOrbitRx3.value = orbitUniforms.rx3
      uniforms.uOrbitRy3.value = orbitUniforms.ry3

      // 衰变脉冲
      const decay = Math.exp(-dt * 5.2)
      let success = (uniforms.uSuccess.value as number) * decay
      let failure = (uniforms.uFailure.value as number) * decay
      if (effectRef.current.pending !== 'none') {
        if (effectRef.current.pending === 'success') success = 1
        else failure = 1
        effectRef.current = { lastKey: effectRef.current.lastKey, pending: 'none' }
      }
      if (success < 0.002) success = 0
      if (failure < 0.002) failure = 0
      uniforms.uSuccess.value = success
      uniforms.uFailure.value = failure

      particleUniforms.uTime.value = time
      particleUniforms.uPull.value =
        (uniforms.uPull.value as number) +
        (uniforms.uDrop.value as number) * 0.25 +
        (uniforms.uHover.value as number) * 0.12
      particleUniforms.uExcite.value = Math.max(
        success,
        failure,
        (uniforms.uDrop.value as number) * 0.6,
        (uniforms.uHover.value as number) * 0.35
      )

      renderer.render(scene, camera)
    }
    rafRef.current = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(rafRef.current)
      window.removeEventListener('resize', onResize)
      quadGeo.dispose()
      quadMat.dispose()
      pointsGeo.dispose()
      pointsMat.dispose()
      renderer.dispose()
      rendererRef.current = null
      particleUniformsRef.current = null
    }
  }, [])

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    const w = Math.max(1, Math.round(size))
    renderer.setSize(w, w, false)
    if (particleUniformsRef.current) particleUniformsRef.current.uPixelRatio.value = renderer.getPixelRatio()
  }, [size])

  return (
    <canvas
      ref={canvasRef}
      className="blackhole-canvas"
      style={{ width: size, height: size }}
      aria-hidden="true"
      data-testid="blackhole-canvas"
    />
  )
}
