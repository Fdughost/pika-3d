import * as THREE from 'three'
import { GLTFLoader } from './lib/GLTFLoader.js'
import { createMotion, attachSurface, standingRig, poseShader } from './motion.js?v=12'

const scale = 0.00016

// The lids and corneal relief are part of the sculpt. Track the studio
// catchlight in head space so it travels over the iris as the viewer orbits.
function glaze(mask, day, night, light, occlusion) {
  mask.geometry.setAttribute('occlusion', new THREE.BufferAttribute(new Uint8Array(occlusion),1,true))
  for (const texture of [day, night]) {
    texture.flipY = false
    texture.colorSpace = THREE.SRGBColorSpace
  }
  mask.material.onBeforeCompile = shader => {
    shader.uniforms.dayEyes = {value:day}
    shader.uniforms.nightEyes = {value:night}
    shader.uniforms.light = light
    const coords = `
      uniform float light;
      varying vec3 local;
      varying vec3 viewRay;
      varying float uncover;
      const mat3 pose = mat3(
        0.8779014, 0.0783402, -0.4723896,
        -0.1377069, 0.9861559, -0.092376,
        0.4586131, 0.1461483, 0.8765356
      );
    `
    shader.vertexShader = 'attribute float occlusion;\n' + coords + shader.vertexShader.replace(
      '#include <begin_vertex>', `
        #include <begin_vertex>
        vec3 pivot = vec3(0.,900.,840.);
        local = (position / 0.00016 - pivot - vec3(-74.,0.,47.)) * pose + pivot;
        uncover = (1.-smoothstep(.08,.73,occlusion))*(1.-smoothstep(1040.,1340.,local.z));
        uncover *= .9/(.6+.4*occlusion)-1.;
        uncover *= walking ? 1. : smoothstep(.0,.055,length(headPose[3].xyz));
        float ex = abs(local.x)-205.;
        float ey = local.y-922.-ex*.235;
        float lid = exp(-pow(abs(ex)/81.,2.)-pow(abs(ey-56.)/31.,2.));
        if (local.z > 1200.) {
          // Move the upper lid down over the convex cornea as it narrows.
          float closure = light > 0. ? light : .25 * light;
          transformed += pose * vec3(0.,-8.,5.)*0.00016*closure*lid;
        }
        viewRay = ((cameraPosition - headPose[3].xyz) * mat3(headPose) - position) * pose;
      `
    )
    shader.fragmentShader = coords + `
      uniform bool walking;
      uniform float lamp;
      uniform vec3 source;
      uniform mat4 headPose;
      uniform sampler2D dayEyes, nightEyes;
    ` + shader.fragmentShader.replace(
      '#include <map_fragment>', `
        #include <map_fragment>
        diffuseColor.rgb *= pow(1.+uncover,2.2);
        if (walking) {
          // The original portrait bake darkens the tucked underside. Match
          // its exposed fur to the pale throat, preserving muzzle markings.
          float cheek = 1.-smoothstep(744.,1200.,local.z);
          float chin = (1.-smoothstep(514.,608.,local.y))*
                       (1.-smoothstep(1253.,1374.,local.z));
          float edge = max(cheek,chin)*(1.-smoothstep(993.,1280.,local.y));
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.69,.63,.55),.71*edge);
          float throat = (1.-smoothstep(464.,553.,local.y))*smoothstep(763.,1072.,local.z);
          diffuseColor.rgb *= 1.-.14*throat;
          float rim = (1.-smoothstep(476.,610.,local.y))*smoothstep(292.,460.,abs(local.x));
          diffuseColor.rgb *= 1.-.23*rim;
        }
        vec2 eye = vec2(local.x - sign(local.x)*205., local.y - 922.);
        vec2 strip = (vMapUv * vec2(3584.,1280.) - vec2(1280.,384.)) / vec2(1024.,512.);
        if (all(lessThan(abs(strip-0.5), vec2(0.49)))) {
          vec3 day = texture2D(dayEyes, strip).rgb;
          vec3 night = texture2D(nightEyes, strip).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, day, max(0.,light));
          diffuseColor.rgb = mix(diffuseColor.rgb, night, max(0.,-light));
        }
        float radius = length(vec2(eye.x/88., (eye.y - sign(local.x)*eye.x*.22)/63.));
        if (local.z > 1200. && radius < 1.) {
          vec3 V = normalize(viewRay);
          vec3 N = normalize(vec3(eye/106.,1.));
          vec3 lightRay = vec3(-.36,.4-.14*abs(light),1.);
          if (lamp > 0.) {
            lightRay = source * mat3(headPose) * pose;
          }
          vec3 H = normalize(V + normalize(lightRay));
          float cosH = max(dot(N,H),0.);
          vec2 pane = (N.xy - H.xy) * vec2(23., 30.);
          float highlight = 1.-smoothstep(.57,1.39,length(pane));
          float glint = exp(-dot(pane-vec2(2.6,.6),pane-vec2(2.6,.6))*4.);
          float window = (.022*pow(cosH,66.)+.55*highlight+.24*glint)*(1.+.44*light);
          window *= smoothstep(-.35,.15,lightRay.z);
          float fresnel = pow(1.-clamp(dot(N,V),0.,1.),4.);
          diffuseColor.rgb += (1.-smoothstep(.74,1.,radius))
            * (vec3(.73,.88,1.)*(window+.075*fresnel));
        }
      `
    )
  }
}

// Blend from the back of the coat toward the viewer. Bucket depths use
// strand midpoints. Sorting is only necessary after the camera settles.
function coatSorter(buffer, roots) {
  const source = new Int16Array(buffer)
  const count = source.length / 11
  const bin = new Uint16Array(count)
  const offsets = new Uint32Array(1024)
  const sorted = new Int16Array(source.length)
  const shape = new Uint32Array(roots)
  const sortedShape = new Uint32Array(count)
  let previous = new THREE.Vector3()
  function sort(direction) {
    if (previous.distanceToSquared(direction) < 0.00001) return false
    previous.copy(direction)
    offsets.fill(0)
    for (let i = 0, j = 0; i < count; i++, j += 11) {
      const x = source[j] + 0.5 * source[j+3] + source[j+6]
      const y = source[j+1] + 0.5 * source[j+4] + source[j+7] - 12000
      const z = source[j+2] + 0.5 * source[j+5] + source[j+8]
      const depth = x * direction.x + y * direction.y + z * direction.z
      bin[i] = THREE.MathUtils.clamp(512 + Math.floor(depth / 64), 0, 1023)
      offsets[bin[i]]++
    }
    let start = 0
    for (let k = 0; k < offsets.length; k++) {
      const size = offsets[k]
      offsets[k] = start
      start += size * 11
    }
    for (let i = 0; i < count; i++) {
      const out = offsets[bin[i]]
      sortedShape[out/11] = shape[i]
      for (let k = 0; k < 11; k++) sorted[out+k] = source[11*i+k]
      offsets[bin[i]] += 11
    }
    return true
  }
  return { sorted, sortedShape, sort }
}

function makeFur(buffer, roots, uniforms, segments = 4, offset = 0, count = buffer.byteLength / 22) {
  const geometry = new THREE.InstancedBufferGeometry()
  const vertices = []
  const triangles = []
  for (let i = 0; i <= segments; i++) {
    vertices.push(-1, i / segments, 0, 1, i / segments, 0)
    if (i === segments) break
    const j = 2 * i
    triangles.push(j, j + 1, j + 2, j + 2, j + 1, j + 3)
  }
  geometry.setIndex(triangles)
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
  const path = new THREE.InstancedInterleavedBuffer(new Int16Array(buffer, offset, count*11), 11)
  const appearance = new THREE.InstancedInterleavedBuffer(new Uint8Array(buffer, offset, count*22), 22)
  for (const [i, name] of ['root', 'lengthVector', 'bend'].entries()) {
    geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(path, 3, 3 * i))
  }
  geometry.setAttribute('tint', new THREE.InterleavedBufferAttribute(appearance, 4, 18, true))
  const shape = new Int8Array(roots, offset/22*4, count*4)
  geometry.setAttribute('shape', new THREE.InstancedBufferAttribute(shape,4))
  geometry.instanceCount = count
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    forceSinglePass: true,
    depthWrite: false,
    uniforms: { ...uniforms, pixelSize: {value:2}, coverage: {value:1}, origin: {value:new THREE.Vector3()}, attachment: {value:0} },
    vertexShader: poseShader + `
      attribute vec4 shape;
      uniform float attachment;
      uniform vec3 origin;
      attribute vec3 root, lengthVector, bend;
      attribute vec4 tint;
      uniform float pixelSize, coverage;
      varying vec4 color;
      void main() {
        float t = position.y;
        float wave = sin(dot(root,vec3(.0011,.00038,-.00072)));
        vec3 curl = cross(lengthVector,bend) * (.92*wave/max(length(lengthVector),1.));
        vec3 delta = lengthVector + 4.0 * (1.0 - t) * bend;
        vec3 point = root + t * delta + 10.*t*(1.-t)*(1.-2.*t)*curl;
        float part = shape.w + attachment;
        vec3 p = deform(point/16.+origin,part);
        vec3 drift = gust(p)*min(length(lengthVector)*.021,76.);
        if (part == 3.) {
          // Drag the tips over each passing elbow and stifle. Keep the
          // centre of the bib free to swing between the forelegs.
          vec3 rest = root/16.+origin;
          float side = smoothstep(-233.,233.,rest.x);
          vec2 travel = mix(limbTravel.xz,limbTravel.yw,side);
          float bendZ = rest.z > 0. ? travel.x : travel.y;
          float reach = 1.-smoothstep(150.,542.,abs(abs(rest.z)-887.));
          float brush = reach*smoothstep(118.,398.,abs(rest.x))*(1.-smoothstep(770.,1380.,rest.y));
          drift.z += .43*brush*bendZ;
          drift.x += .12*brush*abs(bendZ)*sign(rest.x);
          drift.y += reach*10.*sin(2.*walkBeat-.83);
        }
        if (part == 0. && breath > 0.) {
          float collar = smoothstep(180.,720.,p.y)*smoothstep(120.,840.,p.z);
          drift.x += 35.*collar*follow;
        }
        if (part == 6.) {
          // Jaw roots stay on the skull. Tips slide against the moving
          // mantle and trail the turn instead of rotating through the neck.
          vec3 rest = point/16.+origin;
          float contact = t*t*(1.-smoothstep(1160.,1680.,rest.z));
          vec3 shoulder = rest+spineShift(rest)+bladeShift(rest);
          p += .58*contact*(shoulder-p);
          // Separate the loaded side from the lifted side of the ruff.
          float cheek = smoothstep(134.,426.,abs(rest.x));
          float load = mix(scapula.x,scapula.z,smoothstep(-217.,217.,rest.x));
          drift.x += .91*cheek*load*sign(rest.x);
          drift.y += 1.5*cheek*load;
          drift.x -= 12.*cos(walkBeat-.48);
          drift.y += 8.*sin(2.*walkBeat-.74);
        }
        if (part == 5.) drift *= smoothstep(-82.,218.,p.y);
        p += drift*t*t;
        if (part == 5.) p.y = max(-82.,p.y);
        p *= .00016;
        vec4 eye = modelViewMatrix * vec4(p, 1.0);
        vec3 tangent = delta - 4.0*t*bend + 10.*(1.-6.*t+6.*t*t)*curl;
        if (part == 1.) tangent = mat3(headPose)*tangent;
        if (part == 6.) tangent = mat3(neckPose)*tangent;
        vec3 flow = mat3(modelViewMatrix) * (tangent + 32.*t*drift);
        vec3 across = normalize(cross(flow, eye.xyz));
        float width = tint.a * 2.8333 * (1.0 - t * 0.96);
        // Approximate bundles of fine hairs with wider translucent ribbons
        // when subsampling the moving coat.
        width *= coverage;
        // Keep the short chin hairs fine when rendering sparse, wider bundles.
        float chin = 0.;
        if (walking && (part == 1. || part == 6.)) {
          vec3 jawLocal = neckLocal(p/.00016);
          chin = smoothstep(56.,316.,jawLocal.z)*(1.-smoothstep(-397.,-324.,jawLocal.y));
          width *= 1.-.43*chin;
        }
        float actual = max(width, pixelSize * 0.49);
        eye.xyz += across * position.x * actual * 0.00016;
        float fine = smoothstep(400.,2200.,length(lengthVector));
        // The soft undercoat in the bib scatters more light than the guard hairs.
        float bib = smoothstep(12500.,20000.,root.z)*(1.-smoothstep(7200.,11000.,root.y));
        float opacity = mix(.77,mix(.32,.18,bib),fine);
        vec3 light = illuminate(p/.00016, shape.xyz/127., part);
        // Lift the original resting-pose occlusion on the exposed jaw.
        vec3 jawTint = max(tint.rgb,vec3(.69,.64,.59));
        vec3 lit = mix(tint.rgb,jawTint,chin)*light;
        if (part == 3. || part == 6.) {
          // Contact shadow on the moving ruff measured from the lower jaw.
          vec3 jaw = (neckPose*vec4(0.,1347.,1830.,1.)).xyz;
          vec3 gap = (p/.00016-jaw)/vec3(310.,220.,510.);
          // Adjacent locks share diffuse bounce from the pale undercoat.
          // Limit dark streaks when a single ribbon represents many hairs.
          vec3 local = neckLocal(p/.00016);
          float throat = (1.-smoothstep(-450.,-305.,local.y))*
                         (1.-smoothstep(360.,590.,local.z))*smoothstep(-782.,-380.,local.z);
          float ruff = max(collarWeight(local),throat);
          float sparse = smoothstep(2.,5.,coverage);
          vec3 bounce = vec3(.78,.735,.69)*light;
          lit = mix(lit,bounce,ruff*(.22+.44*sparse));
          lit *= 1.-.22*exp(-dot(gap,gap));
        }
        color = vec4(lit * (0.91 + 0.17 * t), opacity*min(1.,1.04*width/actual));
        gl_Position = projectionMatrix * eye;
      }
    `,
    fragmentShader: `
      varying vec4 color;
      void main() {
        gl_FragColor = color;
      }
    `
  })
  const fur = new THREE.Mesh(geometry, material)
  fur.frustumCulled = false
  return fur
}

function shadow(motion) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { ...motion.uniforms, intensity: {value:1}, feet:{value:motion.feet} },
    vertexShader: `
      varying vec2 point;
      void main(){
        point = position.xy / 0.00016;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      varying vec2 point;
      uniform float intensity;
      uniform bool walking;
      uniform vec4 feet[4];
      uniform float lamp;
      uniform vec3 source;
      float soft(vec2 p, vec2 r, float k) {
        vec2 q = p/r;
        return exp(-pow(dot(q,q),k));
      }
      void main(){
        vec2 p = point;
        float penumbra = soft(p-vec2(184.,105.),vec2(1100.,1870.),1.1);
        float base = soft(vec2(p.x-60., max(0.,abs(p.y)-820.)),vec2(700.,715.),2.);
        float tail = soft(vec2(p.x-945., max(0.,abs(p.y-48.)-688.)),vec2(252.,447.),1.25);
        float wrist = soft(p-vec2(339.,-1325.),vec2(473.,319.),1.4);
        float a = max(base,max(tail,wrist));
        if (walking) {
          penumbra = .71*soft(p,vec2(795.,1690.),1.3);
          a = 0.;
          for (int i=0; i<4; i++) {
            vec2 paw = vec2(i%2==0 ? -240. : 240., i<2 ? -989. : 831.);
            vec2 q = p-paw-vec2(feet[i].x,-feet[i].z);
            a = max(a,soft(q,vec2(176.,218.),1.3)*(1.-.005*feet[i].y));
          }
        }
        if (lamp > 0.) {
          vec2 shift = vec2(source.x,-source.z)*(walking ? 1160. : 630.)/(source.y+.36);
          float projected = soft(p+shift,vec2(walking ? 628. : 828.,1630.),1.55);
          penumbra = .57*penumbra + (lamp == 1. ? .94 : .6)*projected;
        }
        gl_FragColor = vec4(0.021,0.034,0.039,min(.97,intensity*(0.47*penumbra+0.5*a)));
      }
    `
  })
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.9), material)
  mesh.rotation.x = -Math.PI/2
  mesh.position.y = -84 * scale
  mesh.renderOrder = -1
  return mesh
}

// Subsample the parametric grids without copying the vertex and UV buffers.
function makeDraftIndices(scene) {
  const meshes = []
  scene.traverse(mesh => {
    if (!mesh.isMesh || mesh.name === 'Whiskers') return
    const {geometry} = mesh
    const stride = geometry.index.getX(2) === 0 ? geometry.index.getX(0) : geometry.index.getX(2)
    const last = geometry.attributes.position.count / stride - 1
    const step = mesh.name === 'Mask' ? 4 : 3
    const indices = []
    for (let v = 0; v < last; v += step) {
      for (let u = 0; u < stride-1; u += step) {
        const right = Math.min(stride-1, u+step)
        const next = Math.min(last,v+step)*stride
        indices.push(v*stride+u,v*stride+right,next+u,next+u,v*stride+right,next+right)
      }
    }
    const original = geometry.index
    const draft = new THREE.Uint16BufferAttribute(indices,1)
    meshes.push({geometry,original,draft})
  })
  return reduced => {
    for (const {geometry,original,draft} of meshes) geometry.setIndex(reduced ? draft : original)
  }
}

// The startup meshes use the original UVs and the first 5% of each
// priority-ordered coat. Keep the same strand counts on low-density devices.
const quickFraction = .05

function walkFiles(path) {
  return Promise.all([new GLTFLoader().loadAsync(path+'walk.glb?v=12'), binary(path+'walk.bin?v=12')])
}

function bodyFiles(path) {
  const textures = new THREE.TextureLoader()
  return Promise.all([
    new GLTFLoader().loadAsync(path+'base.glb'),
    textures.loadAsync(path+'day.jpg'),
    textures.loadAsync(path+'night.jpg'),
    binary(path+'coat.bin'), binary(path+'roots.bin'), binary(path+'mask-ao.bin')
  ])
}

async function firstLevel(load) {
  try {
    return {files:await load('./quick/'), fraction:quickFraction}
  } catch (error) {
    console.warn('Startup assets unavailable, loading full model', error)
    return {files:await load('./'), fraction:1}
  }
}

export function loadWalk() {
  return firstLevel(walkFiles)
}

function disposeGroup(group) {
  group.removeFromParent()
  group.traverse(mesh => {
    if (!mesh.isMesh) return
    mesh.geometry.dispose()
    mesh.material.map?.dispose()
    mesh.material.dispose()
  })
}

function buildWalk({files:[walk, coat], fraction}, motion) {
  const group = walk.scene
  const draft = fraction === 1 ? makeDraftIndices(group) : null
  const selectDensity = standingRig(group, coat, motion, makeFur, fraction)
  function prepare(density, pixelSize) {
    draft?.(density < .04)
    selectDensity(density)
    const coverage = Math.min(5, 1/Math.sqrt(Math.min(density, fraction)))
    group.traverse(mesh => {
      if (!mesh.geometry?.isInstancedBufferGeometry) return
      mesh.material.uniforms.coverage.value = coverage
      mesh.material.uniforms.pixelSize.value = pixelSize
    })
  }
  return {group, prepare, fraction, dispose:() => disposeGroup(group)}
}

function buildBody({files:[glb, day, night, buffer, roots, occlusion], fraction}, motion, light) {
  const {sorted, sortedShape, sort} = coatSorter(buffer, roots)
  const draft = fraction === 1 ? makeDraftIndices(glb.scene) : null
  const fur = makeFur(sorted.buffer, sortedShape.buffer, motion.uniforms)
  const lightFur = makeFur(buffer, roots, motion.uniforms, 2)
  glaze(glb.scene.getObjectByName('Mask'), day, night, light, occlusion)
  const mantle = glb.scene.getObjectByName('Mantle')
  const tail = glb.scene.getObjectByName('Plume')
  for (const mesh of glb.scene.children) {
    attachSurface(mesh, mesh === mantle ? 0 : mesh === tail ? 2 : 1, motion.uniforms)
  }
  const group = new THREE.Group()
  group.add(glb.scene, fur, lightFur)
  let headFur, headCount
  const total = fur.geometry.instanceCount
  const batches = []
  let nextBatch

  // A CPU-backed WebGL context can take several seconds to draw all the
  // fibers. Yield between depth buckets so a drag can interrupt refinement.
  function refine(renderer, camera, pixelSize) {
    if (!batches.length) {
      const size = 7200
      for (let i = 0; i < total; i += size) {
        batches.push(makeFur(sorted.buffer, sortedShape.buffer, motion.uniforms, 3, i*22, Math.min(size, total-i)))
      }
    }
    let index = 0
    function paint() {
      const mesh = batches[index++]
      mesh.material.uniforms.pixelSize.value = pixelSize
      mesh.geometry.attributes.root.data.needsUpdate = true
      mesh.geometry.attributes.tint.data.needsUpdate = true
      mesh.geometry.attributes.shape.needsUpdate = true
      renderer.autoClear = false
      renderer.render(mesh, camera)
      renderer.autoClear = true
      if (index < batches.length) nextBatch = requestAnimationFrame(paint)
    }
    nextBatch = requestAnimationFrame(paint)
  }

  function prepare(camera, density, pixelSize, progressive) {
    cancelAnimationFrame(nextBatch)
    density = Math.min(density, fraction)
    const walking = motion.uniforms.walking.value
    const coverage = Math.min(5, 1/Math.sqrt(density))
    mantle.visible = tail.visible = !walking
    if (walking && !headFur) {
      headFur = headCoat(buffer, roots, motion.uniforms)
      headCount = headFur.geometry.instanceCount
      group.add(headFur)
    }
    if (headFur) headFur.visible = walking
    if (walking) {
      headFur.geometry.instanceCount = Math.ceil(headCount * (density / fraction))
      headFur.material.uniforms.coverage.value = coverage
      headFur.material.uniforms.pixelSize.value = pixelSize
    }
    fur.visible = !walking && density === 1 && !progressive
    draft?.(density < .12)
    lightFur.visible = !walking && !fur.visible
    if (!walking && density === 1 && sort(camera.position.clone().normalize())) {
      fur.geometry.attributes.root.data.needsUpdate = true
      fur.geometry.attributes.tint.data.needsUpdate = true
      fur.geometry.attributes.shape.needsUpdate = true
    }
    fur.material.uniforms.pixelSize.value = pixelSize
    lightFur.material.uniforms.pixelSize.value = pixelSize
    lightFur.material.uniforms.coverage.value = coverage
    lightFur.geometry.instanceCount = Math.ceil(total * (progressive ? .012 : density/fraction))
  }
  function dispose() {
    cancelAnimationFrame(nextBatch)
    disposeGroup(group)
    day.dispose()
    night.dispose()
  }
  return {group, prepare, refine, fraction, dispose, eyes:[day, night]}
}

export async function loadPika(update, renderer) {
  const motion = createMotion()
  const light = {value:0}
  const scene = new THREE.Scene()
  const ground = shadow(motion)
  const camera = new THREE.PerspectiveCamera(21, 1, 0.02, 20)
  let body = buildBody(await firstLevel(bodyFiles), motion, light)
  let walk
  scene.add(body.group, ground, motion.tongue)
  const retired = []

  // Allow the replacement materials to acquire the old shader programs
  // before Three.js releases their last reference.
  function replaceLayer(previous, next) {
    if (previous) {
      previous.group.removeFromParent()
      retired.push(previous)
    }
    scene.add(next.group)
    return next
  }

  function installWalk(next) {
    next.group.visible = motion.uniforms.walking.value
    walk = replaceLayer(walk, next)
  }
  function attachWalk(level) {
    installWalk(buildWalk(level, motion))
  }

  // Spread full-resolution uploads and mipmap generation over separate frames.
  async function uploadTextures(layer) {
    const maps = new Set(layer.eyes)
    layer.group.traverse(mesh => {
      if (mesh.material?.map) maps.add(mesh.material.map)
    })
    for (const map of maps) {
      await new Promise(requestAnimationFrame)
      renderer.initTexture(map)
    }
    await new Promise(requestAnimationFrame)
  }

  // Start upgrades only after an interactive frame. Each layer can finish
  // independently, sharing the live motion uniforms, camera and eye light.
  async function upgradeBody() {
    const next = buildBody({files:await bodyFiles('./'), fraction:1}, motion, light)
    await uploadTextures(next)
    body = replaceLayer(body, next)
    update()
  }
  async function upgradeWalk() {
    const next = buildWalk({files:await walkFiles('./'), fraction:1}, motion)
    await uploadTextures(next)
    installWalk(next)
    if (motion.uniforms.walking.value) update()
  }
  function requestDetails(layer, load) {
    if (layer.fraction === 1 || layer.requested) return
    layer.requested = true
    requestAnimationFrame(() => {
      load().catch(error => {
        console.warn('Keeping startup detail', error)
        // A transient failure shouldn't leave the viewer on the lighter mesh.
        if (navigator.onLine) setTimeout(retry, 3000)
        else window.addEventListener('online', retry, {once:true})
      })
    })
    function retry() {
      load().catch(error => console.warn('Detail retry failed', error))
    }
  }

  function render(renderer, { yaw, pitch, height, center }, density = 1, progressive = false) {
    const { width, height: screen } = renderer.domElement
    camera.aspect = width / screen
    const distance = scale * height / (2 * Math.tan(camera.fov * Math.PI / 360))
    camera.position.setFromSphericalCoords(distance, Math.PI / 2 - pitch, yaw)
    const walking = motion.uniforms.walking.value
    const pixelSize = height/screen
    const refine = progressive && !walking && body.fraction === 1
    body.prepare(camera, density, pixelSize, refine)
    if (walk) walk.group.visible = walking
    if (walking) walk.prepare(density, pixelSize)
    const target = new THREE.Vector3(...center).multiplyScalar(scale)
    camera.position.add(target)
    camera.lookAt(target)
    camera.updateProjectionMatrix()
    ground.material.uniforms.intensity.value = THREE.MathUtils.smoothstep(pitch, -0.04, 0.09)
    renderer.render(scene, camera)
    while (retired.length) retired.pop().dispose()
    if (refine) body.refine(renderer, camera, pixelSize)
    requestDetails(body, upgradeBody)
    if (walking) requestDetails(walk, upgradeWalk)
  }
  function setLight(state) {
    light.value = {day:1, room:0, night:-1}[state]
  }
  return { render, scene, setLight, attachWalk, transition:motion.transition, animate:motion.update, environment:motion.environment }
}

async function binary(url) {
  const response = await fetch(url)
  if (!response.ok) throw Error(response.status)
  return response.arrayBuffer()
}

// Walking uses the original head, down to the ear tufts, with a different torso.
function headCoat(buffer, roots, uniforms) {
  const data = new Uint8Array(buffer)
  const shape = new Int8Array(roots)
  let count = 0
  for (let i=3; i<shape.length; i+=4) if (shape[i] === 1) count++
  const strands = new Uint8Array(count*22)
  const normals = new Int8Array(count*4)
  let j = 0
  for (let i=0; i<shape.length/4; i++) {
    if (shape[i*4+3] !== 1) continue
    strands.set(data.subarray(i*22, i*22+22), j*22)
    normals.set(shape.subarray(i*4, i*4+4), j*4)
    j++
  }
  return makeFur(strands.buffer, normals.buffer, uniforms, 2)
}
