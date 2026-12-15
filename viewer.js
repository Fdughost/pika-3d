const get = id => document.getElementById(id)
const stage = get('stage')
const nav = document.querySelector('nav')
const poster = get('poster')
const status = get('status')
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const home = {
  body: {yaw: .55, pitch: .31, center: [88, 443, 68]},
  face: {yaw: .492, pitch: .146, center: [85, 933, 1120]},
  fore: {yaw: .42, pitch: .113, center: [0, 240, 997]},
  hind: {yaw: 2.11, pitch: .105, center: [0, 240, -858]}
}
let mode = 'body'
let view = {...home.body}
let zoom = 1
let action = 'loaf'
const durations = {tail: 2.3, lick: .97}

function buttons(group, key, select) {
  const container = get(group)
  for (const button of container.children) {
    button.onclick = () => select(button.dataset[key])
  }
  container.hidden = false
  return value => {
    for (const button of container.children) {
      button.setAttribute('aria-pressed', String(button.dataset[key] === value))
    }
  }
}

function studio(pika, update) {
  const panel = get('settings')
  const toggle = get('studio')
  const azimuth = get('azimuth')
  const elevation = get('elevation')
  const wind = get('breeze')
  let source = 'base'
  function show(open) {
    panel.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
  }
  toggle.onclick = () => show(panel.hidden)
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      show(false)
      toggle.focus()
    }
  })
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !toggle.contains(event.target)) show(false)
  })
  function apply() {
    pika.environment(source, Number(azimuth.value), Number(elevation.value))
    update()
  }
  const mark = buttons('sources', 'source', value => {
    source = value
    mark(source)
    azimuth.disabled = elevation.disabled = source === 'base'
    apply()
  })
  for (const slider of [azimuth, elevation, wind]) {
    slider.oninput = () => {
      const value = Number(slider.value)
      slider.nextElementSibling.value = slider === wind ? (value ? value+'%' : '关') : value+'°'
      apply()
    }
  }
}

// Keep the full silhouette in frame, including on portrait displays.
function fit() {
  const aspect = stage.clientWidth / stage.clientHeight
  if (mode === 'face') return Math.max(1800, 1880/aspect)
  if (mode === 'fore' || mode === 'hind') return Math.max(1380, 1610/aspect)
  const side = Math.abs(Math.sin(view.yaw))
  const elevation = Math.max(0, Math.sin(view.pitch))
  if (action === 'walk') {
    // At high angles the raised tail projects past the back of the torso.
    const endOn = Math.abs(Math.cos(view.yaw))
    const height = 3920 + (890 + 1540*endOn)*elevation
    return Math.max(height, (3210 + 2110*side)/aspect)
  }
  const width = 2560 + 1260 * side
  const height = 2800 + 1720 * elevation ** 1.6
  return Math.max(height, width / aspect)
}

function minimumHeight() {
  if (mode === 'body') return 860
  if (mode !== 'face') return 700
  const behind = Math.max(0,-Math.cos(view.yaw-home.face.yaw)*Math.cos(view.pitch))
  return 560+610*behind
}

// Keep one set of pointer handlers across the preview-to-WebGL handoff.
let redraw3D
function interact() {
  const points = new Map()
  function setZoom(value) {
    const max = redraw3D ? fit() / minimumHeight() : 3
    zoom = clamp(value, .66, max)
    get('minus').disabled = zoom <= .66
    get('plus').disabled = zoom >= max
    if (redraw3D) redraw3D()
    else preview.play('loaf')
  }
  function select(next) {
    mode = next
    view = {...home[mode]}
    if (action === 'walk' && mode === 'body') {
      view.yaw = 1.02
      view.pitch = .18
    }
    for (const key of Object.keys(home)) get(key).setAttribute('aria-pressed', String(mode === key))
    setZoom(1)
  }
  function turn(dx, dy) {
    if (!redraw3D && mode === 'face' && dx) {
      select('body')
      view.yaw = home.face.yaw
    }
    view.yaw -= dx
    view.pitch = clamp(view.pitch + dy, -.045, 1.51)
    setZoom(zoom)
  }
  function gap() {
    const [a,b] = [...points.values()]
    return Math.max(1, Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY))
  }
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || points.size >= 2) return
    stage.setPointerCapture(e.pointerId)
    points.set(e.pointerId, e)
  })
  stage.addEventListener('pointermove', e => {
    const last = points.get(e.pointerId)
    if (!last) return
    if (points.size === 2) {
      const oldGap = gap()
      points.set(e.pointerId, e)
      setZoom(zoom * gap()/oldGap)
    } else {
      points.set(e.pointerId, e)
      const speed = 4 / Math.min(stage.clientWidth,stage.clientHeight) / Math.max(1,zoom)
      turn((e.clientX-last.clientX)*speed, (e.clientY-last.clientY)*speed)
    }
  })
  for (const event of ['pointerup','pointercancel','lostpointercapture']) {
    stage.addEventListener(event, e => points.delete(e.pointerId))
  }
  stage.addEventListener('wheel', e => {
    e.preventDefault()
    const step = e.deltaMode === 1 ? 16 : 1
    setZoom(zoom * Math.exp(-clamp(e.deltaY*step,-200,200)*.0014))
  }, {passive:false})
  get('reset').onclick = () => select('body')
  for (const key of Object.keys(home)) get(key).onclick = () => select(key)
  get('plus').onclick = () => setZoom(zoom * 1.22)
  get('minus').onclick = () => setZoom(zoom / 1.22)
  stage.ondblclick = () => select(mode === 'face' ? 'body' : 'face')
  const keys = {
    ArrowLeft: () => turn(-.18,0), ArrowRight: () => turn(.18,0),
    ArrowUp: () => turn(0,.12), ArrowDown: () => turn(0,-.12),
    '+': get('plus').onclick, '=': get('plus').onclick,
    '-': get('minus').onclick, Home: get('reset').onclick
  }
  stage.addEventListener('keydown', e => {
    if (keys[e.key]) {
      e.preventDefault()
      keys[e.key]()
    }
  })
  window.addEventListener('resize', () => {
    if (redraw3D && poster.hidden) setZoom(zoom)
  })
  return select
}

async function start() {
  if (!window.WebGL2RenderingContext) return orbitPreview()
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', {antialias:true, alpha:true, preserveDrawingBuffer:true})
  if (!context) return orbitPreview()
  // Fetch the startup mesh while the browser resolves the Three.js module graph.
  const preload = document.createElement('link')
  preload.rel = 'preload'
  preload.as = 'fetch'
  preload.crossOrigin = 'anonymous'
  preload.href = './quick/base.glb'
  document.head.append(preload)
  const [THREE, { loadPika, loadWalk }] = await Promise.all([import('three'), import('./pika.js?v=12')])
  const renderer = new THREE.WebGLRenderer({canvas, context, alpha:true, antialias:true})
  const extension = context.getExtension('WEBGL_debug_renderer_info')
  const device = extension ? context.getParameter(extension.UNMASKED_RENDERER_WEBGL) : ''
  const software = /SwiftShader|llvmpipe|software/i.test(device)
  // Only a walk deep link needs the standing mesh in parallel with the head.
  let walkReady = false
  let walkRequest
  function fetchWalk() {
    if (!walkRequest) {
      walkRequest = loadWalk().catch(error => {
        console.warn('Walking assets unavailable', error)
        return null
      })
    }
    return walkRequest
  }
  if (preview.selected === 'walk') fetchWalk()
  const pika = await loadPika(update, renderer)
  stage.append(canvas)
  const density = software ? .016 : matchMedia('(pointer:coarse)').matches ? .22 : .44
  const idle = get('idle')
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) idle.checked = false
  let frame, timer, idleTimer, lastFrame, automatic = false
  let elapsed = 0
  let nextGesture = 'tail'
  let lost = false
  let pendingWalk
  const mark = buttons('behaviors', 'action', requestAction)
  async function requestAction(value, focus) {
    if (value === 'walk' && !walkReady) {
      clearTimeout(timer)
      clearTimeout(idleTimer)
      if (preview.selected !== 'walk') preview.play('walk')
      poster.hidden = false
      status.textContent = '正在加载走路模型…'
      status.hidden = false
      get('guide').hidden = nav.hidden = true
      get('lighting').hidden = get('studio').hidden = true
      // Ignore a late response if the user switched actions during the download.
      const request = Symbol()
      pendingWalk = request
      const assets = await fetchWalk()
      if (pendingWalk !== request) return
      walkRequest = null
      try {
        if (assets) pika.attachWalk(assets)
        walkReady = Boolean(assets)
      } catch (error) {
        console.warn('Walking rig unavailable', error)
      }
      if (!walkReady) {
        status.textContent = '走路预览 · 点「走路」重试三维加载'
        return
      }
    }
    pendingWalk = null
    choose(value)
    if (value === 'walk' && (focus === 'fore' || focus === 'hind')) selectView(focus)
  }
  function scheduleGesture() {
    clearTimeout(idleTimer)
    if (!idle.checked || action !== 'loaf' || document.hidden || lost || pendingWalk) return
    idleTimer = setTimeout(() => {
      choose(nextGesture, true)
      nextGesture = nextGesture === 'tail' ? 'lick' : 'tail'
    }, 9500 + Math.random()*6700)
  }
  function choose(value, spontaneous = false) {
    if (action === value && poster.hidden && (value === 'walk' || value === 'shake')) return
    const changedPose = (value === 'walk') !== (action === 'walk')
    pika.transition(!changedPose && action !== 'loaf' && elapsed > 0 &&
      (!durations[action] || elapsed < durations[action]))
    action = value
    get('fore').hidden = get('hind').hidden = action !== 'walk'
    automatic = spontaneous
    lastFrame = undefined
    elapsed = 0
    mark(automatic ? 'loaf' : action)
    scheduleGesture()
    if (changedPose) selectView('body')
    else update()
  }
  idle.onchange = () => {
    if (automatic && !idle.checked) choose('loaf')
    else scheduleGesture()
  }
  function draw(moving) {
    const w = stage.clientWidth
    const h = stage.clientHeight
    const movingLimit = software && action === 'walk' ? 544 : 640
    const limit = moving ? (software ? movingLimit : 1550) : (software ? 1600 : 2480)
    const ratio = Math.min(moving ? 1 : Math.max(1.35,devicePixelRatio), limit / Math.max(w,h))
    const width = Math.round(w*ratio)
    const height = Math.round(h*ratio)
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false)
    const heightInScene = fit()/zoom
    // Prevent crossing the back of the body when orbiting a close-up.
    const camera = {...view, height:Math.max(minimumHeight(),heightInScene)}
    if (action === 'walk' && (mode === 'body' || mode === 'face')) {
      camera.center = mode === 'body' ? [0,1170,-110] : [0,1745,1690]
    }
    try {
      pika.render(renderer, camera, moving ? density : 1, software && !moving)
    } catch (error) {
      console.error(error)
      lost = true
      clearTimeout(idleTimer)
      orbitPreview()
      preview.play(action)
      return
    }
    if (!poster.hidden && !lost) {
      poster.hidden = status.hidden = true
      get('guide').hidden = nav.hidden = false
      get('lighting').hidden = get('studio').hidden = false
    }
  }
  function tick(now) {
    frame = null
    if (lost || document.hidden || pendingWalk) return
    // A compilation stall must not skip the whole tongue curl or a paw lift.
    const delta = (now - (lastFrame ?? now))/1000
    lastFrame = now
    const curling = action === 'lick' && elapsed >= .18 && elapsed < .55
    const next = elapsed + Math.min(delta, curling ? .044 : .095)
    elapsed = action === 'lick' && elapsed < .18 ? Math.min(next,.18) : next
    if (durations[action] && elapsed >= durations[action]) {
      choose('loaf')
      return
    }
    const wind = Number(get('breeze').value)/100
    const blending = pika.animate(action, elapsed, wind, now/1000)
    draw(true)
    if (lost) return
    if (action !== 'loaf' || wind > 0 || blending) frame = requestAnimationFrame(tick)
    else timer = setTimeout(() => draw(false), software ? 400 : 180)
  }
  function update() {
    clearTimeout(timer)
    if (!frame && !lost) frame = requestAnimationFrame(tick)
  }
  document.addEventListener('visibilitychange', () => {
    lastFrame = undefined
    scheduleGesture()
    if (!document.hidden) update()
  })
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault()
    lost = true
    clearTimeout(timer)
    clearTimeout(idleTimer)
    poster.hidden = false
    status.hidden = false
    status.textContent = '正在恢复三维画面…'
    get('guide').hidden = true
    canvas.hidden = true
  })
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false
    scheduleGesture()
    canvas.hidden = false
    update()
  })
  pika.setLight(get('eyes').value)
  get('eyes').onchange = event => {
    pika.setLight(event.target.value)
    update()
  }
  redraw3D = () => {
    if (pendingWalk) requestAction('loaf')
    else update()
  }
  studio(pika, update)
  const selected = preview.release()
  // Render the interactive frame first, then refine while idle.
  await requestAction(selected, new URLSearchParams(window.location.search).get('view'))
}

if (document.fullscreenEnabled) {
  get('full').hidden = false
  get('full').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? '退出全屏' : '全屏'
    get('full').title = label
    get('full').setAttribute('aria-label',label)
  })
}

// Embedded browsers with WebGL disabled use cloud renders of the same mesh.
function orbitPreview() {
  stage.querySelector('canvas')?.remove()
  redraw3D = null
  poster.hidden = false
  status.hidden = false
  status.textContent = '兼容模式 · 拖拽返回趴卧环绕视角'
  get('guide').hidden = true
  get('fore').hidden = get('hind').hidden = true
  get('lighting').hidden = get('studio').hidden = get('settings').hidden = true
  buttons('behaviors', 'action', preview.play)
  nav.hidden = false
}

// Keep actions usable while the 3D assets load, including slow connections.
// The same player remains active if WebGL is unavailable.
function clipPlayer() {
  function restPose() {
    const index = Math.round((view.yaw-home.body.yaw)*18/Math.PI)
    const image = mode === 'face' ? './face.jpg' : './orbit/' + (index%36+36)%36 + '.webp'
    if (poster.getAttribute('src') !== image) poster.src = image
    poster.style.transform = 'scale('+zoom+')'
  }
  let selected = 'loaf'
  const clips = {
    walk:'./walk.webp?v=12', shake:'./shake.webp?v=8', tail:'./tail.webp?v=8', lick:'./lick.webp?v=8'
  }
  let timer
  const mark = buttons('behaviors', 'action', play)
  function play(value) {
    clearTimeout(timer)
    poster.onload = null
    selected = value
    mark(value)
    if (value === 'loaf') {
      restPose()
      return
    }
    if (durations[value]) {
      poster.onload = () => {
        timer = setTimeout(() => play('loaf'), durations[value]*1000)
      }
    }
    poster.src = clips[value]
    poster.style.transform = ''
  }
  const requested = new URLSearchParams(window.location.search).get('action')
  if (Object.prototype.hasOwnProperty.call(clips, requested)) play(requested)
  return {
    play,
    get selected() { return selected },
    release() {
      clearTimeout(timer)
      poster.onload = null
      return selected
    }
  }
}

const preview = clipPlayer()
const selectView = interact()
nav.hidden = false
status.textContent = '三维加载中 · 可拖拽预览或切换动作'
start().catch(error => {
  console.error(error)
  orbitPreview()
})
