import * as THREE from 'three'

const scale = .00016
const tau = 2 * Math.PI
const headOrigin = new THREE.Vector3(-74, 900, 887).multiplyScalar(scale)
const portrait = new THREE.Quaternion().setFromEuler(new THREE.Euler(-.105, .492, .089, 'ZYX'))

// The same deformation runs on a surface and on its follicles. Coordinates
// inside these functions are in sculpt units, before the conversion to metres.
export const poseShader = `
  uniform mat4 headPose, neckPose;
  uniform vec4 stride, jointsYZ, limbTravel, scapula;
  uniform vec3 bodyShift, hipShift, neckBend;
  uniform float clockTime, breeze, walkBeat, follow, breath;
  uniform vec3 tailOffsets[17];
  uniform bool walking;
  uniform float lamp;
  uniform vec3 source;

  vec3 neckLocal(vec3 p) {
    return (p-neckPose[3].xyz)*mat3(neckPose)-vec3(0.,1760.,1580.);
  }

  float collarWeight(vec3 local) {
    float across = smoothstep(-806.,-587.,local.z)*(1.-smoothstep(85.,280.,local.z));
    return across*smoothstep(-800.,-485.,local.y)*(1.-smoothstep(171.,356.,local.y));
  }

  float neckWeight(vec3 p) {
    return smoothstep(810.,1550.,p.z+.39*(p.y-1590.));
  }

  // A distant sun and a warmer nearby bulb. Apply in display space so that
  // hair and the baked sRGB skin respond with matching exposure.
  vec3 illuminate(vec3 p, vec3 normalAtRoot, float part) {
    if (lamp == 0.) return vec3(1.);
    vec3 N = part == 1. ? mat3(headPose)*normalAtRoot : normalAtRoot;
    if (part == 6.) N = mat3(neckPose)*normalAtRoot;
    if (part == 3.) {
      float amount = neckWeight(p);
      N = normalize(mix(N,mat3(neckPose)*N,amount));
    }
    // The ruff forms a continuous coat across the two underlying surfaces.
    // Shade their overlap with the normal of the tapering neck, in pose.
    if (walking && (part == 1. || part == 3. || part == 6.)) {
      vec3 local = neckLocal(p);
      float collar = collarWeight(local);
      vec3 radial = vec3(local.x,local.y+156.-.48*local.z,0.);
      radial.z = 65.-.48*radial.y;
      N = normalize(mix(N,mat3(neckPose)*normalize(radial),.96*collar));
    }
    vec3 L = source;
    float power = 1.;
    vec3 tint = vec3(1.,.955,.86);
    vec3 ambient = vec3(.72,.766,.86);
    if (lamp == 2.) {
      vec3 ray = vec3(0.,walking ? 1280. : 720.,620.) + 2490.*source - p;
      power = 1.53/(.64+dot(ray,ray)/6600000.);
      L = normalize(ray);
      tint = vec3(1.,.745,.48);
      ambient = vec3(.63,.608,.636);
    }
    float diffuse = max(0.,(dot(N,L)+.23)/1.23);
    return ambient + tint*power*(.075+.43*diffuse);
  }

  vec3 spineShift(vec3 p) {
    float shoulders = smoothstep(-940., 900., p.z);
    vec3 translation = mix(hipShift, bodyShift, shoulders);
    float height = smoothstep(700., 1530., p.y);
    float roll = translation.x * .00135;
    translation.y += p.x * roll * height;
    translation.x -= (p.y - 1200.) * roll * height;
    return translation;
  }

  // The blade slides over the rib cage. Keep the withers close to the
  // midline and let the lower end travel farther with the upper arm.
  vec3 bladeShift(vec3 p) {
    vec2 slide = mix(scapula.xy, scapula.zw, smoothstep(-240.,240.,p.x));
    float edge = smoothstep(38.,260.,abs(p.x));
    float reach = 1.-smoothstep(100.,537.,abs(p.z-875.+.43*(p.y-1360.)));
    float blade = edge*reach*smoothstep(766.,1280.,p.y);
    float top = smoothstep(1360.,1810.,p.y);
    return blade*vec3(sign(p.x)*.42*slide.x,slide.x*(1.+1.8*top),slide.y*(1.-.86*top));
  }

  float skinWeight(float low, float high, float y) {
    float t = clamp((y-low)/(high-low), 0., 1.);
    return mix(t, smoothstep(0., 1., t), .31);
  }

  // Ease the tucked skull into the raised nape, including the jaw coat.
  vec3 settleNape(vec3 p) {
    vec3 local = neckLocal(p);
    float rear = 1.-smoothstep(-578.,-106.,local.z);
    float nape = rear*smoothstep(-177.,335.,local.y);
    float cheek = (1.-smoothstep(-350.,254.,local.z))*smoothstep(74.,510.,abs(local.x));
    float throat = (1.-smoothstep(-412.,-165.,local.y))*(1.-smoothstep(-62.,348.,local.z));
    // Tuck the underside of the mandible into the throat. Compress the
    // back of the skull smoothly into the line of the upper neck.
    vec3 taper = vec3(.21*local.x*cheek,223.*nape+61.*throat,-99.*rear);
    return p-mat3(neckPose)*taper;
  }

  vec3 deform(vec3 p, float part) {
    if (part == 1.) {
      float ear = smoothstep(1230.,1560.,p.y);
      p.x += 23.*ear*follow;
      p.z -= 14.*ear*follow*sign(p.x);
      p = (headPose * vec4(p*.00016,1.)).xyz/.00016;
      return walking ? settleNape(p) : p;
    }
    if (part == 0. && breath > 0.) {
      float ribs = smoothstep(65.,550.,p.y)*(1.-smoothstep(470.,1190.,abs(p.z-80.)));
      p.xy += breath*ribs*vec2(.012*p.x,11.);
      // Let the folded ruff follow a turn, fading into the stationary back.
      float neck = smoothstep(290.,1030.,p.y)*smoothstep(40.,793.,p.z);
      vec3 turned = (headPose*vec4(p*.00016,1.)).xyz/.00016;
      p = mix(p,turned,.46*neck);
    }
    if (part == 2.) {
      float u = clamp((p.z+448.)*16./1445.,0.,16.);
      int i = min(15,int(u));
      p += mix(tailOffsets[i], tailOffsets[i+1], u-float(i));
    }
    if (part == 6.) return settleNape((neckPose*vec4(p,1.)).xyz);
    if (part == 3.) {
      vec3 cranial = (neckPose*vec4(p,1.)).xyz;
      float neck = neckWeight(p);
      vec3 bridge = mix(p+spineShift(p)+bladeShift(p),cranial,neck);
      // Flexion in the middle of the neck fades at the skull and sternum.
      return bridge + (4.*neck*(1.-neck))*neckBend;
    }
    if (part == 4.) {
      float end = smoothstep(1350.,2180.,-p.z);
      float height = smoothstep(1290.,2440.,p.y);
      float wave = walkBeat - end*.66 - height*1.17;
      vec3 base = spineShift(p);
      p.x += sin(wave)*end*(80.+153.*height);
      p.z += 56.*height*cos(wave);
      p.y -= height*19.*sin(wave)*sin(wave);
      return p + base;
    }
    if (part == 5.) {
      bool fore = p.z > 0.;
      vec3 torso = spineShift(p);
      if (fore) torso += bladeShift(p);
      vec3 displacement = mix(stride.xyz, torso, smoothstep(100.,1360.,p.y));
      displacement.yz = mix(stride.yz, jointsYZ.xy, skinWeight(100.,420.,p.y));
      displacement.yz = mix(displacement.yz, jointsYZ.zw, skinWeight(420.,750.,p.y));
      displacement.yz = mix(displacement.yz, torso.yz, skinWeight(750.,1360.,p.y));
      // Rotate the toes only in swing. With pitch bounded by lift the
      // sole cannot dip below its resting plane, even at take-off.
      vec2 foot = p.yz - vec2(50.,fore ? 980. : -840.);
      // Relax the spread of the weight-bearing digits as the pad lifts.
      float toes = (1.-smoothstep(-28.,95.,p.y))*smoothstep(-85.,105.,foot.y);
      p.x -= (p.x-sign(p.x)*258.)*.079*toes*smoothstep(0.,85.,stride.y);
      float pitch = stride.w * (1.-smoothstep(40.,180.,p.y));
      float s = sin(pitch), c = cos(pitch);
      p.yz += mat2(c,s,-s,c)*foot - foot;
      p += displacement;
    }
    return p;
  }

  vec3 gust(vec3 p) {
    if (breeze == 0.) return vec3(0.);
    float phase = 4.2*clockTime - .004*p.x + .002*p.z;
    float wave = .63+.32*sin(phase)+.24*sin(phase*1.74+p.y*.016);
    return breeze*vec3(wave, .29*sin(phase+.8), -.26*wave);
  }
`

// Stride progresses linearly over planted feet. The return stroke lifts
// the toes, then slows into contact. Hind paws follow the same side's front.
function step(phase, hind, side, target) {
  const t = (phase + (side < 0 ? .5 : 0) + (hind ? .19 : 0)) % 1
  const swing = Math.max(0, (t-.6)/.4)
  const arc = 4*swing*(1-swing)
  const lift = arc**3
  // Track the same virtual ground under all four feet. During swing, add
  // one whole stride to the ground trajectory, matching speed at contact.
  const span = 356
  const travel = swing**3*(10+swing*(6*swing-15))
  const forward = 1 + 2*(travel-t)/.6
  const pitch = .39*lift*Math.cos(Math.PI*swing)
  const height = (hind ? 138 : 164)*lift*(1.22-.44*swing)
  target.set(side*26*lift, height, span*forward, pitch)
}

// Solve the leg in its sagittal plane. Landmarks are ring centres sampled
// from the standing mesh, in sculpt units. Hocks fold behind the hind knee.
function solveLeg(foot, torso, hind, side, joints) {
  const ankleY = 100 + foot.y
  const ankleZ = (hind ? -889 : 930) + foot.z
  const hockZ = -1060 + .87*foot.z - .32*foot.y
  const hockY = hind ? ankleY + Math.sqrt(365**2 - (hockZ-ankleZ)**2) : ankleY
  const y = hind ? hockY : ankleY
  const z = hind ? hockZ : ankleZ
  // Apply the same roll weight as spineShift at the shoulder/hip ring.
  const roll = torso.x*.00135*THREE.MathUtils.smoothstep(1360,700,1530)
  const dy = 1360 + torso.y + side*260*roll - y
  const dz = (hind ? -963 : 872) + torso.z - z
  const reach = Math.hypot(dy, dz)
  const lower = hind ? 394 : 686
  const upper = hind ? 628 : 640
  const along = (lower**2 - upper**2 + reach**2)/(2*reach)
  // Round off the straight-leg limit to avoid a snap into full extension.
  const heightSquared = lower**2-along**2
  const bend = (hind ? 1 : -1)*Math.sqrt((heightSquared+Math.hypot(heightSquared,6900))/2)
  const kneeY = y + (dy*along-dz*bend)/reach
  const kneeZ = z + (dz*along+dy*bend)/reach
  const midY = hind ? hockY : (ankleY+kneeY)/2
  const midZ = hind ? hockZ : (ankleZ+kneeZ)/2
  joints.set(midY-420, midZ-(hind ? -1060 : 883), kneeY-750, kneeZ-(hind ? -894 : 838))
}

// Grow a curled, rounded ribbon out of the lip crease. The root remains
// under the muzzle as the tip sweeps up and to one side of the nose.
function makeTongue() {
  // Wrap each transverse row around an oval cross-section.
  const geometry = new THREE.PlaneGeometry(1, 1, 36, 18)
  const positions = geometry.attributes.position
  const uv = geometry.attributes.uv
  const colors = new THREE.BufferAttribute(new Float32Array(positions.count*3),3)
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    vertexColors:true, side:THREE.DoubleSide
  }))
  mesh.frustumCulled = false
  mesh.quaternion.copy(portrait)
  mesh.position.copy(headOrigin)
  geometry.setAttribute('color', colors)
  for (let i=0; i<positions.count; i++) {
    const angle = (uv.getX(i)-.25)*tau
    const x = Math.sin(angle)
    const t = uv.getY(i)
    const shade = (.24+.76*t)*(1-.25*x*x-.24*Math.exp(-90*x*x))*(.85+.15*Math.cos(angle))
    colors.setXYZ(i,.68*shade,.189*shade,.235*shade)
  }
  function lick(time) {
    const t = (time-.2)/.39
    mesh.visible = t>0 && t<1
    if (!mesh.visible) return
    const reach = ease(t,0,.4) - ease(t,.53,1)
    const curl = ease(t,.12,.74)
    for (let i=0; i<positions.count; i++) {
      const angle = (uv.getX(i)-.25)*tau
      const x = Math.sin(angle)
      const v = uv.getY(i)
      const s = v*reach
      const taper = Math.sqrt(1-v**6)
      const width = (38+23*v)*taper
      const thickness = 11*taper*Math.cos(angle)*reach
      const side = -6+x*width+s*(79*curl-23)
      const up = 596+s*(155*curl-20)-12*Math.sin(s*Math.PI)-thickness*(1-curl)
      const out = 1390+131*Math.sin(s*1.91)+thickness*curl-taper*(16*x*x+5*Math.exp(-75*x*x))
      positions.setXYZ(i,side*scale,(up-900)*scale,(out-840)*scale)
    }
    positions.needsUpdate = true
  }
  mesh.visible = false
  return {mesh, lick}
}

function ease(t, start, end) {
  const u = THREE.MathUtils.clamp((t-start)/(end-start), 0, 1)
  return u**3*(10+u*(6*u-15))
}

function glance(t) {
  return .28*ease(t, .05, .67) - .74*ease(t, .93, 1.93)
    + .09*ease(t, 2.02, 2.36) + .37*ease(t, 2.67, 3.68)
}

function flick(t, shift) {
  const u = t-shift
  return ease(u,0,.61)-ease(u,.68,1.31)
    + .38*(ease(u,1.16,1.52)-ease(u,1.55,2.03))
}

// Equal z intervals along the free end of the resting plume in sculpt.py.
const tailX = [945,944,942,939,937,937,937,937,937,937,936,933,929,917,884,840,765]
const tailY = [68,67,65,63,61,58,55,52,49,44,38,32,25,21,16,12,7]
function sweepTail(t, points) {
  const dz = 1445/16
  for (let i=1; i<=16; i++) {
    const u = i/16
    const weight = u*u*(3-2*u)
    const x = weight*(202-44*u)*flick(t,.12*u)
    const y = 177*weight*u*flick(t,.22*u)
    const dx = tailX[i]-tailX[i-1]
    const dy = tailY[i]-tailY[i-1]
    const previous = points[i-1]
    // Keep the length of each segment as it swings out and up.
    const length2 = dx*dx + dy*dy + dz*dz
    const depth = Math.sqrt(Math.max(0, length2-(dx+x-previous.x)**2-(dy+y-previous.y)**2))
    points[i].set(x,y,previous.z + (depth-dz))
  }
}

export function createMotion() {
  const tongue = makeTongue()
  const uniforms = {
    headPose: {value:new THREE.Matrix4()},
    neckPose: {value:new THREE.Matrix4()},
    bodyShift: {value:new THREE.Vector3()},
    hipShift: {value:new THREE.Vector3()},
    stride: {value:new THREE.Vector4()},
    limbTravel: {value:new THREE.Vector4()},
    scapula: {value:new THREE.Vector4()},
    neckBend: {value:new THREE.Vector3()},
    walking: {value:false},
    clockTime: {value:0},
    breeze: {value:0},
    tailOffsets: {value:Array.from({length:17}, () => new THREE.Vector3())},
    walkBeat: {value:0},
    follow: {value:0},
    breath: {value:0},
    lamp: {value:0},
    source: {value:new THREE.Vector3()}
  }
  const shoulder = new THREE.Vector3()
  const feet = Array.from({length:4}, () => new THREE.Vector4())
  const joints = Array.from({length:4}, () => new THREE.Vector4())
  const offset = new THREE.Vector3()
  const rotation = new THREE.Quaternion()
  const inversePortrait = portrait.clone().invert()
  const neckOrigin = new THREE.Matrix4().makeTranslation(0,-1760,-1580)
  const neckPosition = new THREE.Vector3()
  const toOrigin = new THREE.Matrix4().makeTranslation(-headOrigin.x, -headOrigin.y, -headOrigin.z)
  const unit = new THREE.Vector3(1,1,1)
  let previous

  function transition(blend) {
    previous = blend ? {
      offset: offset.clone(),
      rotation: rotation.clone(),
      follow: uniforms.follow.value,
      breath: uniforms.breath.value,
      tail: uniforms.tailOffsets.value.map(point => point.clone())
    } : null
  }

  function update(action, time, wind = 0, seconds = time) {
    const walk = action === 'walk'
    const phase = time / 1.24
    const beat = tau*phase
    const body = uniforms.bodyShift.value
    uniforms.clockTime.value = seconds
    uniforms.breeze.value = wind
    uniforms.walking.value = walk
    uniforms.walkBeat.value = beat % tau
    uniforms.follow.value = 0
    uniforms.breath.value = 0
    sweepTail(action === 'tail' ? time : 0, uniforms.tailOffsets.value)
    if (action === 'tail' || action === 'lick' || action === 'shake') {
      const cycle = action === 'tail' ? 2.3 : action === 'shake' ? 4.2 : .97
      const amplitude = action === 'lick' ? .22 : 1
      uniforms.breath.value = amplitude*Math.sin(Math.PI*time/cycle)**2
    }
    tongue.lick(action === 'lick' ? time : 0)
    body.set(0,0,0)
    rotation.identity()
    offset.copy(headOrigin)
    if (walk) {
      const hips = beat + .19*tau
      body.set(34*Math.sin(beat-.24), -27*Math.cos(2*beat-.4), 12*Math.sin(2*beat))
      uniforms.hipShift.value.set(40*Math.sin(hips-.24), -23*Math.cos(2*hips-.4), 8*Math.sin(2*hips))
      for (let i=0; i<4; i++) {
        const hind = i >= 2
        const side = i%2 === 0 ? -1 : 1
        step(phase, hind, side, feet[i])
        if (!hind) {
          // Mid-stance at .30, mid-swing at .80. Pass the same shoulder
          // excursion to the leg solver and the skin on either side.
          const lift = side*17*Math.cos(beat-.30*tau)
          const slide = .21*feet[i].z
          uniforms.scapula.value.setComponent(2*i, lift)
          uniforms.scapula.value.setComponent(2*i+1, slide)
          shoulder.copy(uniforms.hipShift.value).lerp(body,THREE.MathUtils.smoothstep(872,-940,900))
          shoulder.y += lift
          shoulder.z += slide
        }
        solveLeg(feet[i], hind ? uniforms.hipShift.value : shoulder, hind, side, joints[i])
        uniforms.limbTravel.value.setComponent(i,joints[i].w)
      }
      // Vertical motion and pitch repeat twice per stride. The head crests
      // late in each forelimb swing, then the nose tilts upwards.
      const nod = 2*beat - 1.26
      uniforms.neckBend.value.set(12*Math.sin(beat-.39), -12*Math.cos(2*beat-.8), 0)
      neckPosition.set(28*Math.sin(beat-.58), 1800-36*Math.cos(nod), 1665+23*Math.sin(2*beat-.35))
      offset.copy(neckPosition).multiplyScalar(scale)
      rotation.setFromEuler(new THREE.Euler(.139+.026*Math.cos(nod-1.05), .08+.047*Math.sin(beat-.4), .026*Math.sin(beat-.83), 'ZYX'))
      uniforms.neckPose.value.compose(neckPosition,rotation,unit).multiply(neckOrigin)
      rotation.multiply(inversePortrait)
      uniforms.follow.value = -.17*Math.cos(beat-.54)
    } else if (action === 'lick') {
      const dip = .059*ease(time,0,.29) - .082*ease(time,.29,.61) + .023*ease(time,.61,.97)
      rotation.setFromEuler(new THREE.Euler(dip, .38*dip, -.32*dip))
      offset.y -= 179*scale*dip
    } else if (action === 'shake') {
      const t = time % 4.2
      const yaw = glance(t)
      const tilt = .107*ease(t,.16,.85) - .236*ease(t,1.16,2.1) + .129*ease(t,2.86,3.87)
      const pitch = .087*ease(t,.06,.47) - .187*ease(t,.55,1.18)
        + .174*ease(t,1.87,2.54) - .074*ease(t,2.7,3.8)
      rotation.setFromEuler(new THREE.Euler(pitch, yaw, tilt, 'YXZ'))
      offset.x += 82*scale*yaw
      offset.y -= 154*scale*pitch
      uniforms.follow.value = (glance(t-.084)-yaw)*6.4
    }
    if (previous) {
      const weight = 1-ease(time,0,.36)
      offset.lerp(previous.offset,weight)
      rotation.slerp(previous.rotation,weight)
      uniforms.follow.value = THREE.MathUtils.lerp(uniforms.follow.value,previous.follow,weight)
      uniforms.breath.value = THREE.MathUtils.lerp(uniforms.breath.value,previous.breath,weight)
      uniforms.tailOffsets.value.forEach((point,i) => point.lerp(previous.tail[i],weight))
      if (!weight) previous = null
    }
    if (tongue.mesh.visible) {
      tongue.mesh.quaternion.copy(rotation).multiply(portrait)
      tongue.mesh.position.copy(offset)
    }
    uniforms.headPose.value.compose(offset, rotation, unit).multiply(toOrigin)
    return Boolean(previous)
  }
  function environment(type, angle, elevation = 38) {
    uniforms.lamp.value = type === 'sun' ? 1 : type === 'desk' ? 2 : 0
    uniforms.source.value.setFromSphericalCoords(1, (90-elevation)*tau/360, angle*tau/360)
  }
  attachSurface(tongue.mesh, 0, uniforms)
  return {uniforms, feet, joints, transition, update, environment, tongue:tongue.mesh}
}

export function attachSurface(mesh, part, uniforms) {
  const material = mesh.material
  const previous = material.onBeforeCompile
  const whiskers = mesh.name === 'Whiskers'
  // Each whisker is a tube of 25 rings, six vertices per ring.
  if (whiskers) {
    const length = mesh.geometry.attributes.position.count
    const tip = Float32Array.from({length}, (_, i) => (Math.floor(i/6)%25)/24)
    mesh.geometry.setAttribute('tip', new THREE.BufferAttribute(tip,1))
  }
  material.customProgramCacheKey = () => mesh.name
  material.onBeforeCompile = shader => {
    previous.call(material, shader)
    Object.assign(shader.uniforms, uniforms)
    const coat = 'varying vec3 exposure; varying float collar; varying float underJaw;\n'
    shader.vertexShader = poseShader + coat +
      (whiskers ? 'attribute float tip;\n' : '') + shader.vertexShader.replace(
      '#include <project_vertex>', `
        vec3 p = deform(transformed/.00016, ${part}.);
        ${whiskers ? 'p += tip*tip*(98.*gust(p)+follow*vec3(29.,-12.,-13.));' : ''}
        transformed = p*.00016;
        exposure = illuminate(p,normal,${part}.);
        collar = 0.;
        underJaw = 0.;
        if (walking && (${part}. == 1. || ${part}. == 3.)) {
          vec3 jaw = neckLocal(p);
          collar = collarWeight(jaw);
          float underside = 1.-smoothstep(-394.,-322.,jaw.y);
          underJaw = underside*smoothstep(-436.,22.,jaw.z)*(1.-smoothstep(477.,596.,jaw.z));
        }
        #include <project_vertex>
      `
    )
    shader.fragmentShader = coat + shader.fragmentShader.replace(
      '#include <opaque_fragment>', `
        outgoingLight = mix(outgoingLight,vec3(.598,.545,.493),.73*collar);
        outgoingLight = mix(outgoingLight,vec3(.403,.354,.316),underJaw*.94);
        outgoingLight *= pow(exposure,vec3(2.2));
        #include <opaque_fragment>`
    )
  }
  mesh.frustumCulled = false
}

export function standingRig(walk, buffer, motion, makeCoat, fraction = 1) {
  const coats = []
  for (const mesh of walk.children) {
    const {start, count, origin} = mesh.userData
    const end = start+22*count
    const roots = buffer.slice(end, end+4*count)
    const part = mesh.name === 'Saddle' ? 3 : mesh.name === 'Brush' ? 4 : 5
    const uniforms = {...motion.uniforms}
    if (part === 5) {
      const index = (mesh.name.startsWith('Hind') ? 2 : 0) + (mesh.name.includes('-') ? 0 : 1)
      uniforms.stride = {value:motion.feet[index]}
      uniforms.jointsYZ = {value:motion.joints[index]}
    }
    attachSurface(mesh, part, uniforms)
    const coat = makeCoat(buffer.slice(start,end), roots, uniforms, 2)
    coat.material.uniforms.origin.value.fromArray(origin)
    coat.material.uniforms.attachment.value = part
    mesh.add(coat)
    coats.push({coat, count, minimum:part === 3 ? .039 : 0})
  }
  return density => {
    for (const {coat, count, minimum} of coats) {
      const amount = Math.min(1, Math.max(minimum,density) / fraction)
      coat.geometry.instanceCount = Math.ceil(count*amount)
    }
  }
}
