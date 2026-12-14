import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { defaults, Playback, type Cue, type Media, type Settings } from './playback'
import { blankProject, useProject, type Project } from './project'
import './style.css'

const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
const notes = Array.from({ length: 128 }, (_, i) => 127 - i)
const effects = [
  { name: 'Speed', key: 'speed', min: 0.25, max: 3, step: 0.01, suffix: '×' },
  { name: 'Zoom', key: 'zoom', min: 1, max: 3, step: 0.01, suffix: '×' },
  { name: 'Hue', key: 'hue', min: -Math.PI, max: Math.PI, step: 0.01, suffix: '' },
  { name: 'Contrast', key: 'contrast', min: 0, max: 2, step: 0.01, suffix: '×' }
] as const

const feedbackEffects = [
  { name: 'Input mix', key: 'inputMix', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Threshold', key: 'threshold', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Motion gain', key: 'motionGain', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Trail decay', key: 'trailDecay', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'RGB split', key: 'separation', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Bleed', key: 'bleed', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Invert', key: 'inversion', min: 0, max: 1, step: 0.01, suffix: '' },
  { name: 'Wobble', key: 'wobble', min: 0, max: 1, step: 0.01, suffix: '' }
] as const

function label(note: number) {
  return pitches[note % 12] + (Math.floor(note / 12) - 1)
}

function restore<T,>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}

type Parameter = typeof effects[number] | typeof feedbackEffects[number]

function ValueField({ parameter, cc, value, onChange, checkpoint }: {
  parameter: Parameter; cc: number; value: number
  onChange: (value: number, dragging?: boolean) => void
  checkpoint: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const drag = useRef<{ x: number; value: number }>(null)
  const canceled = useRef(false)
  const { name, min, max, step, suffix } = parameter
  const fill = (value - min) / (max - min) * 100

  function commit() {
    const number = Number(draft)
    if (!canceled.current && draft?.trim() && Number.isFinite(number)) {
      onChange(Math.min(max, Math.max(min, number)))
    }
    setDraft(null)
  }

  return <div className="parameter" title={'MIDI CC ' + cc}>
    <span>{name}</span>
    {draft !== null ? <input className="value-edit" aria-label={name + ' value'} inputMode="decimal"
      value={draft} onFocus={event => event.currentTarget.select()} autoFocus
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Escape') canceled.current = true
        if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur()
      }} /> :
      <div className="value-field" onDoubleClick={() => {
        canceled.current = false
        setDraft(value.toFixed(2))
      }} onPointerDown={event => {
        if (event.button !== 0) return
        event.currentTarget.querySelector('input')?.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        checkpoint()
        drag.current = { x: event.clientX, value }
      }} onPointerMove={event => {
        if (!drag.current) return
        const delta = event.clientX - drag.current.x
        if (Math.abs(delta) < 2) return
        const moved = drag.current.value + delta / event.currentTarget.clientWidth * (max - min)
        onChange(Math.min(max, Math.max(min, Number(moved.toFixed(2)))), true)
      }} onLostPointerCapture={() => {
        drag.current = null
        checkpoint()
      }}>
        <span className="value-fill" style={{ width: fill + '%' }} />
        <output>{value.toFixed(2)}{suffix}</output>
        <input type="range" aria-label={name} aria-valuetext={value.toFixed(2) + suffix}
          min={min} max={max} step={step} value={value}
          onChange={event => onChange(event.target.valueAsNumber)}
          onKeyDown={event => {
            if (event.key !== 'Enter') return
            canceled.current = false
            setDraft(value.toFixed(2))
          }} />
      </div>}
  </div>
}

function timecode(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return minutes + ':' + (seconds % 60).toFixed(3).padStart(6, '0')
}

type KeyRange = { low: number; high: number }

function VideoLibrary({ media, durations, selected, keyRange, initialCue, assign, assignRange, close }: {
  media: Media[]
  durations: Record<string, number>
  selected: number
  keyRange: KeyRange | null
  initialCue?: Cue
  assign: (cue: Cue) => void
  assignRange: (video: Media, start: number, end: number, range: KeyRange) => void
  close: () => void
}) {
  const [video, setVideo] = useState(initialCue?.media ?? media[0])
  const [seconds, setSeconds] = useState(initialCue?.seconds ?? 0)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [message, setMessage] = useState('')
  const [markIn, setMarkIn] = useState<number>()
  const [markOut, setMarkOut] = useState<number>()
  const dialog = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const player = useRef<Playback>(null)
  const duration = video ? durations[video.id] ?? 0 : 0
  const marked = markIn !== undefined && markOut !== undefined
    ? { start: Math.min(markIn, markOut), end: Math.max(markIn, markOut) }
    : null

  useEffect(() => {
    if (video && media.some(item => item.id === video.id)) return
    setVideo(media[0])
    setSeconds(0)
    setMarkIn(undefined)
    setMarkOut(undefined)
  }, [media, video])

  useEffect(() => {
    // A nonmodal dialog leaves MIDI and the key map usable while cueing.
    dialog.current?.show()
    const playback = new Playback(canvas.current!, setError)
    let mounted = true
    player.current = playback
    playback.initialize().then(() => {
      if (mounted) setReady(true)
    }, reason => { if (mounted) setError(String(reason)) })
    return () => { mounted = false; playback.dispose() }
  }, [])

  useEffect(() => {
    if (!ready || !video) return
    const playback = player.current!
    playback.stop()
    const frame = requestAnimationFrame(() => void playback.trigger({ media: video, seconds }, false))
    return () => cancelAnimationFrame(frame)
  }, [video, seconds, ready])

  return <dialog ref={dialog} className="video-library" aria-labelledby="library-title"
    onKeyDown={event => { if (event.key === 'Escape') close() }}>
    <div className="panel-bar"><h2 id="library-title">Video library</h2>
      <button onClick={close} aria-label="Close video library">Close</button>
    </div>
    <div className="library-content">
      <div className="library-clips" role="group" aria-label="Imported videos">
        {media.map(item => <button key={item.id} aria-pressed={video?.id === item.id} title={item.name}
          onClick={() => { setVideo(item); setSeconds(0); setMessage(''); setError(''); setMarkIn(undefined); setMarkOut(undefined) }}>{item.name}</button>)}
      </div>
      <div className="library-view">
        <div className="library-screen"><canvas ref={canvas} aria-label="Library video preview" /></div>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="scrub-bar">
          <div className="library-timeline">
            <div className="timeline-scale" aria-hidden="true">
              {[0, 0.25, 0.5, 0.75, 1].map(fraction => <span key={fraction}>
                {duration ? timecode(duration * fraction).slice(0, -2) : '—'}
              </span>)}
            </div>
            <div className="timeline-track">
              <div className="timeline-ruler" aria-hidden="true" />
              {marked && duration > 0 && <span className="timeline-region" aria-hidden="true" style={{
                left: marked.start / duration * 100 + '%',
                width: (marked.end - marked.start) / duration * 100 + '%'
              }} />}
              {duration > 0 && [markIn, markOut].map((mark, index) => mark !== undefined &&
                <span key={index} className="timeline-marker" aria-hidden="true"
                  style={{ left: mark / duration * 100 + '%' }} />)}
              <span className="timeline-playhead" aria-hidden="true"
                style={{ left: (duration ? Math.min(100, seconds / duration * 100) : 0) + '%' }} />
              <input type="range" aria-label="Video playhead" aria-valuetext={timecode(seconds)}
                min={0} max={duration || 0.001} step={0.001} value={seconds} disabled={!duration}
                onChange={event => { setSeconds(event.target.valueAsNumber); setMessage('') }} />
            </div>
          </div>
          <output>{timecode(seconds)} / {timecode(duration)}</output>
          <button disabled={!video || !duration} onClick={() => {
            if (!video) return
            assign({ media: video, seconds })
            setMessage('Set ' + label(selected))
          }}>Send playhead to {label(selected)}</button>
          <div className="range-tools">
            <button disabled={!duration} onClick={() => { setMarkIn(seconds); setMessage('') }}>Set In</button>
            <output>{markIn === undefined ? '—' : timecode(markIn)}</output>
            <button disabled={!duration} onClick={() => { setMarkOut(seconds); setMessage('') }}>Set Out</button>
            <output>{markOut === undefined ? '—' : timecode(markOut)}</output>
            <button className="map-range" disabled={!video || !keyRange || !marked || marked.start === marked.end}
              onClick={() => {
                if (!video || !keyRange || !marked) return
                assignRange(video, marked.start, marked.end, keyRange)
                setMessage('Mapped ' + (keyRange.high - keyRange.low + 1) + ' keys')
              }}>Map video range to MIDI range</button>
          </div>
          <span className="range-target">{keyRange ? label(keyRange.low) + '–' + label(keyRange.high) : 'Shift-click two keys to select a MIDI range'}</span>
          <span role="status">{message}</span>
        </div>
      </div>
    </div>
  </dialog>
}

function Sampler() {
  const history = useProject({
    media: restore('media', []),
    cues: restore('cues', {}),
    settings: { ...defaults, ...restore('settings', {}) }
  })
  const { media, cues, settings } = history.current
  const [saved, setSaved] = useState<Project | null>(() => media.length ? null : history.current)
  const [projectName, setProjectName] = useState('Untitled')
  const [projectBusy, setProjectBusy] = useState(false)
  const dirty = saved !== history.current
  const setCues = (apply: (previous: Project['cues']) => Project['cues'], key?: string) =>
    history.edit(project => ({ ...project, cues: apply(project.cues) }), key)
  const setSettings = (apply: (previous: Settings) => Settings, key?: string) =>
    history.edit(project => ({ ...project, settings: apply(project.settings) }), key)
  const [selected, setSelected] = useState(60)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [videoPicker, setVideoPicker] = useState<{ note: number; left: number; top: number } | null>(null)
  const picker = useRef<HTMLDivElement>(null)
  const [keyRange, setKeyRange] = useState<KeyRange | null>(null)
  const keyAnchor = useRef(60)
  const keyDrag = useRef<{ pointer: number; note: number; x: number; moved: boolean }>(null)
  const suppressKeyClick = useRef(false)
  const [active, setActive] = useState<number>()
  const [input, setInput] = useState('')
  const [inputs, setInputs] = useState<MIDIInput[]>([])
  const [midiError, setMidiError] = useState('')
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [cameraLive, setCameraLive] = useState(false)
  const [cameraBusy, setCameraBusy] = useState(false)
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([])
  const [preferredCamera, setPreferredCamera] = useState(() => restore('cameraDevice', ''))
  const cameraRequest = useRef(0)
  const camera = useRef<HTMLVideoElement>(null)
  const [importing, setImporting] = useState(false)
  const [durations, setDurations] = useState<Record<string, number>>({})
  const canvas = useRef<HTMLCanvasElement>(null)
  const screen = useRef<HTMLDivElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const player = useRef<Playback>(null)
  const liveCues = useRef(cues)
  const triggerRef = useRef<(note: number) => void>(() => {})
  const projectActions = useRef<(action: string) => void>(() => {})
  const activeCue = active === undefined ? undefined : cues[active]
  const inputId = inputs.find(port => port.id === input)?.id ?? inputs[0]?.id ?? ''

  function reveal(note: number) {
    document.getElementById('note-' + note)?.scrollIntoView({ block: 'nearest' })
  }

  function trigger(note: number) {
    setSelected(note)
    reveal(note)
    const cue = liveCues.current[note]
    if (!cue || !player.current) return
    setError('')
    setActive(note)
    void player.current.trigger(cue)
  }
  triggerRef.current = trigger

  useEffect(() => {
    const playback = new Playback(canvas.current!, setError)
    player.current = playback
    playback.initialize().then(() => setReady(true), reason => setError(String(reason)))
    document.getElementById('note-60')?.scrollIntoView({ block: 'center' })
    return () => { playback.dispose(); player.current = null }
  }, [])

  useEffect(() => {
    const playback = player.current!
    liveCues.current = cues
    localStorage.setItem('cues', JSON.stringify(cues))
    let current = true
    void (async () => {
      for (const cue of Object.values(cues)) {
        if (!current) break
        try {
          await playback.warm(cue)
        } catch (reason) {
          if (current) setError(String(reason))
        }
      }
    })()
    return () => { current = false }
  }, [cues])

  useEffect(() => {
    localStorage.setItem('media', JSON.stringify(media))
    if (!media.length) setLibraryOpen(false)
    if (active !== undefined && !liveCues.current[active]) {
      player.current?.stop()
      setActive(undefined)
    }
    for (const item of media) {
      player.current?.reader(item).then(reader => {
        setDurations(values => ({ ...values, [item.id]: reader.metadata.durationUs / 1e6 }))
      }, reason => setError(String(reason)))
    }
  }, [media])

  useEffect(() => {
    localStorage.setItem('settings', JSON.stringify(settings))
    player.current?.update(settings)
  }, [settings])

  useEffect(() => {
    let midi: MIDIAccess | undefined
    let disposed = false
    const refresh = () => setInputs(Array.from(midi!.inputs.values()).filter(port => port.state === 'connected'))
    navigator.requestMIDIAccess().then(access => {
      if (disposed) return
      midi = access
      midi.addEventListener('statechange', refresh)
      refresh()
    }, reason => setMidiError(String(reason)))
    return () => { disposed = true; midi?.removeEventListener('statechange', refresh) }
  }, [])

  useEffect(() => {
    const port = inputs.find(device => device.id === inputId)
    if (!port) return
    const handle = ({ data }: MIDIMessageEvent) => {
      if (!data || data.length < 3) return
      const [status, number, value] = data
      if ((status & 0xf0) === 0x90 && value > 0) triggerRef.current(number)
      if ((status & 0xf0) === 0xb0) {
        const parameter = settings.feedback
          ? (number === 11 ? feedbackEffects[7] : number < 7 ? feedbackEffects[number] : effects[number - 7])
          : effects[number - 1]
        if (!parameter) return
        setSettings(previous => ({ ...previous,
          [parameter.key]: parameter.min + value / 127 * (parameter.max - parameter.min)
        }), 'parameter-' + parameter.key)
      }
    }
    port.addEventListener('midimessage', handle)
    return () => port.removeEventListener('midimessage', handle)
  }, [inputs, inputId, settings.feedback])

  useEffect(() => {
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === screen.current)
    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await screen.current?.requestFullscreen()
    } catch (reason) {
      setError(String(reason))
    }
  }

  function selectKey(note: number, extend: boolean) {
    if (extend) {
      const low = Math.min(keyAnchor.current, note)
      const high = Math.max(keyAnchor.current, note)
      setKeyRange(low === high ? null : { low, high })
      setSelected(note)
      return
    }
    keyAnchor.current = note
    setKeyRange(null)
    trigger(note)
  }

  function mapRange(video: Media, start: number, end: number, range: KeyRange) {
    setCues(previous => {
      const next = { ...previous }
      for (let note = range.low; note <= range.high; note++) {
        const fraction = (note - range.low) / (range.high - range.low)
        next[note] = { media: video, seconds: start + fraction * (end - start) }
      }
      return next
    })
  }

  async function importMedia(note: number) {
    if (importing) return
    setImporting(true)
    setError('')
    try {
      const item = await window.media.import()
      if (!item) return
      await player.current!.reader(item)
      history.edit(project => ({
        ...project,
        media: project.media.some(entry => entry.id === item.id) ? project.media : [...project.media, item],
        cues: { ...project.cues, [note]: { media: item, seconds: 0 } }
      }))
    } catch (reason) {
      setError(String(reason))
    } finally {
      setImporting(false)
    }
  }

  function assign(note: number, value: string) {
    if (value === 'import') {
      setSelected(note)
      void importMedia(note)
      return
    }
    const item = media.find(entry => entry.id === value)
    setCues(previous => {
      const next = { ...previous }
      if (item) next[note] = { media: item, seconds: 0 }
      else delete next[note]
      return next
    })
  }

  useEffect(() => {
    player.current?.setAuxiliary(media.find(item => item.id === settings.proxyId))
  }, [media, settings.proxyId])

  const cameraId = cameraDevices.some(device => device.deviceId === preferredCamera) ? preferredCamera : ''

  function rememberCamera(deviceId: string) {
    setPreferredCamera(deviceId)
    localStorage.setItem('cameraDevice', JSON.stringify(deviceId))
  }

  async function listCameras() {
    const devices = await navigator.mediaDevices.enumerateDevices()
    setCameraDevices(devices.filter(device => device.kind === 'videoinput' && device.deviceId && device.deviceId !== 'default'))
  }

  useEffect(() => {
    const devices = navigator.mediaDevices
    if (!devices) return
    const refresh = () => { void listCameras().catch(() => {}) }
    refresh()
    devices.addEventListener('devicechange', refresh)
    return () => devices.removeEventListener('devicechange', refresh)
  }, [])

  function stopCamera() {
    cameraRequest.current++
    const video = camera.current
    camera.current = null
    const stream = video?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop())
    player.current?.setCamera()
    setCameraLive(false)
    setCameraBusy(false)
  }

  useEffect(() => {
    if (!settings.feedback && cameraLive) stopCamera()
  }, [settings.feedback, cameraLive])

  useEffect(() => () => {
    cameraRequest.current++
    const stream = camera.current?.srcObject
    if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop())
  }, [])

  async function startCamera(deviceId: string) {
    const request = ++cameraRequest.current
    setCameraBusy(true)
    setError('')
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId } } : true,
        audio: false
      })
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream
      await video.play()
      if (request !== cameraRequest.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      const previous = camera.current?.srcObject
      camera.current = video
      if (previous instanceof MediaStream) previous.getTracks().forEach(track => track.stop())
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (camera.current !== video) return
        stopCamera()
        setError('Camera disconnected. Input B has returned to the selected video source.')
      }, { once: true })
      player.current?.setCamera(video)
      setCameraLive(true)
      if (deviceId || !preferredCamera) rememberCamera(deviceId)
      setSettings(current => current.feedback ? current : { ...current, feedback: true })
      void listCameras().catch(() => {})
    } catch (reason) {
      stream?.getTracks().forEach(track => track.stop())
      if (request === cameraRequest.current) setError(String(reason))
    } finally {
      if (request === cameraRequest.current) setCameraBusy(false)
    }
  }

  async function saveProject(saveAs = false) {
    if (projectBusy || importing) return
    setProjectBusy(true)
    setError('')
    history.checkpoint()
    try {
      const snapshot = history.current
      const name = await window.projectFiles.save(snapshot, saveAs)
      if (name) { setProjectName(name); setSaved(snapshot) }
    } catch (reason) {
      setError(String(reason))
    } finally {
      setProjectBusy(false)
    }
  }

  async function replaceProject(open: boolean) {
    if (projectBusy || importing) return
    if (dirty && !window.confirm('Discard unsaved project changes?')) return
    setProjectBusy(true)
    setError('')
    try {
      const next = open ? await window.projectFiles.open() : null
      if (open && !next) return
      if (!open) await window.projectFiles.clear()
      const project = next
        ? { ...next.project, settings: { ...defaults, ...next.project.settings } }
        : blankProject()
      player.current?.stop()
      stopCamera()
      setActive(undefined)
      setLibraryOpen(false)
      setKeyRange(null)
      history.replace(project)
      setSaved(project)
      setProjectName(next?.name ?? 'Untitled')
    } catch (reason) {
      setError(String(reason))
    } finally {
      setProjectBusy(false)
    }
  }

  projectActions.current = action => {
    if (action === 'undo') history.undo()
    if (action === 'redo') history.redo()
    if (action === 'save') void saveProject()
    if (action === 'saveAs') void saveProject(true)
    if (action === 'open') void replaceProject(true)
    if (action === 'new') void replaceProject(false)
  }

  useEffect(() => {
    return window.projectFiles.onCommand(action => {
      const focused = document.activeElement
      if ((action === 'undo' || action === 'redo') && focused?.classList.contains('value-edit')) {
        document.execCommand(action)
        return
      }
      projectActions.current(action)
    })
  }, [])

  useEffect(() => {
    if (!videoPicker) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element &&
          !picker.current?.contains(event.target) && !event.target.closest('.video-slot')) setVideoPicker(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setVideoPicker(null)
    }
    const resize = () => setVideoPicker(null)
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', escape)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('resize', resize)
    }
  }, [videoPicker])

  function renderParameter(parameter: Parameter, cc: number) {
    return <ValueField key={parameter.key} parameter={parameter} cc={cc} value={settings[parameter.key]}
      checkpoint={history.checkpoint}
      onChange={(value, dragging) => setSettings(previous => ({ ...previous, [parameter.key]: value }),
        (dragging ? 'drag-' : 'parameter-') + parameter.key)} />
  }

  return <>
    <header>
      <h1>MIDI Video Sampler</h1>
      <div className="project-actions">
        <span className="project-name" title={projectName}>{projectName}{dirty ? ' •' : ''}</span>
        <button disabled={projectBusy || importing} onClick={() => void replaceProject(false)}>New</button>
        <button disabled={projectBusy || importing} onClick={() => void replaceProject(true)}>Open…</button>
        <button disabled={projectBusy || importing} onClick={() => void saveProject()}>Save</button>
        <button disabled={projectBusy || importing} onClick={() => void saveProject(true)}>Save As…</button>
        <button disabled={!history.past.length} onClick={history.undo} title="Undo (⌘Z)">Undo</button>
        <button disabled={!history.future.length} onClick={history.redo} title="Redo (⇧⌘Z)">Redo</button>
      </div>
      <div className="connections">
        <label>MIDI input <select value={inputId} onChange={event => setInput(event.target.value)} title={midiError}>
          {!inputs.length && <option value="">{midiError ? 'MIDI unavailable' : 'No MIDI input'}</option>}
          {inputs.map(port => <option key={port.id} value={port.id}>{port.name ?? port.id}</option>)}
        </select></label>
      </div>
    </header>
    <main>
      <aside className="mapping">
        <div className="panel-bar"><h2>Key map</h2><span className="secondary" title="Shift-click a second key to select a range">{keyRange
          ? label(keyRange.low) + '–' + label(keyRange.high) : Object.keys(cues).length + ' / 128'}</span>
          <button disabled={importing} onClick={() => void importMedia(selected)}>{importing ? 'Importing…' : 'Import to ' + label(selected)}</button></div>
        <div className="columns"><span>Note</span><span>Video</span><span>Cue (s)</span></div>
        <div className="keys" onScroll={() => setVideoPicker(null)}
          onPointerMove={event => {
            const drag = keyDrag.current
            if (!drag || drag.pointer !== event.pointerId) return
            const target = document.elementFromPoint(drag.x, event.clientY)?.closest<HTMLElement>('[data-note]')
            if (!target || !event.currentTarget.contains(target)) return
            const note = Number(target.dataset.note)
            if (!drag.moved && note === drag.note) return
            drag.moved = true
            suppressKeyClick.current = true
            selectKey(note, true)
          }}
          onLostPointerCapture={event => {
            if (keyDrag.current?.pointer === event.pointerId) keyDrag.current = null
          }}>
          {notes.map(note => {
            const cue = cues[note]
            const accidental = label(note).includes('♯')
            const inRange = keyRange !== null && note >= keyRange.low && note <= keyRange.high
            return <div key={note} id={'note-' + note} data-note={note} className={['key-row', note === selected ? 'selected' : '', note === active ? 'active' : '', cue ? 'mapped' : '', inRange ? 'in-range' : '', note % 12 === 0 ? 'octave' : ''].join(' ')}>
              <div className="key-bed"><button type="button" className={'piano-key ' + (accidental ? 'black' : '')}
                onPointerDown={event => {
                  if (event.button !== 0 || keyDrag.current) return
                  suppressKeyClick.current = false
                  if (!event.shiftKey) keyAnchor.current = note
                  keyDrag.current = { pointer: event.pointerId, note, x: event.clientX, moved: false }
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onClick={event => {
                  if (event.detail > 0 && suppressKeyClick.current) return
                  selectKey(note, event.shiftKey)
                }} aria-pressed={inRange} title={label(note) + ' · MIDI ' + note + ' · Drag or Shift-click to select a range'}><strong>{label(note)}</strong></button></div>
              <button className="video-slot" aria-label={label(note) + ' video' + (cue ? ': ' + cue.media.name : '')}
                aria-expanded={videoPicker?.note === note} disabled={importing}
                onClick={event => {
                  const slot = event.currentTarget
                  const bar = slot.closest('.mapping')!.getBoundingClientRect()
                  const { top } = slot.getBoundingClientRect()
                  setSelected(note)
                  setVideoPicker(current => current?.note === note ? null : { note, left: bar.right + 6, top })
                }}><span>{cue?.media.name ?? '—'}</span><span aria-hidden="true">›</span></button>
              <input aria-label={label(note) + ' cue seconds'} type="number" min="0" max={cue ? durations[cue.media.id] : undefined}
                step="0.01" disabled={!cue} value={cue?.seconds ?? ''} placeholder="—" onChange={event => {
                  if (!cue) return
                  const seconds = Math.max(0, Math.min(event.target.valueAsNumber || 0, durations[cue.media.id] ?? Infinity))
                  setCues(previous => ({ ...previous, [note]: { ...cue, seconds } }), 'cue-' + note)
                }} />
            </div>
          })}
        </div>
      </aside>
      <section className="workspace">
        <div className="panel-bar preview-title"><h2>Video</h2><span className="clip-name">{activeCue?.media.name ?? 'No cue playing'}</span>
          <div className="preview-actions">
            <button disabled={!media.length} onClick={() => setLibraryOpen(open => !open)} aria-expanded={libraryOpen}>Video library</button>
            <button onClick={() => { player.current?.stop(); setActive(undefined) }} disabled={active === undefined}>Stop</button>
            <button onClick={() => void toggleFullscreen()}>Fullscreen</button>
          </div></div>
        <div className="screen" ref={screen}><canvas ref={canvas} aria-label="Video output" />
          {fullscreen && <button className="exit-fullscreen" onClick={() => void toggleFullscreen()}>Exit fullscreen</button>}

        </div>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="feedback-dock">
          <div className="panel-bar">
            <h2>Motion feedback</h2>
            <label className="toggle"><input type="checkbox" checked={settings.feedback}
              onChange={() => setSettings(previous => ({ ...previous, feedback: !previous.feedback }))} /> Enable</label>
            <label className="proxy-select">Input B <select value={settings.proxyId} disabled={cameraLive}
              onChange={event => {
                const proxyId = event.target.value
                setSettings(previous => ({ ...previous, proxyId, feedback: Boolean(proxyId) || previous.feedback }))
              }}>
              <option value="">Use input A</option>
              {media.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <label className="proxy-select camera-select">Camera <select value={cameraId} disabled={cameraBusy}
              onChange={event => {
                const deviceId = event.target.value
                if (cameraLive) {
                  if (!deviceId) rememberCamera('')
                  void startCamera(deviceId)
                } else {
                  rememberCamera(deviceId)
                }
              }}>
              <option value="">System default</option>
              {cameraDevices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>
                {device.label || 'Camera ' + (index + 1)}
              </option>)}
            </select></label>
            <button disabled={cameraBusy} aria-pressed={cameraLive}
              onClick={() => cameraLive ? stopCamera() : void startCamera(cameraId)}>
              {cameraBusy ? 'Opening…' : cameraLive ? 'Stop camera' : 'Use camera'}
            </button>
          </div>
          {settings.feedback && <div className="feedback-parameters">
            {feedbackEffects.map((parameter, index) => renderParameter(parameter, index === 7 ? 11 : index))}
          </div>}
        </div>
        <div className="dock">
          <section className="module transport">
            <div className="panel-bar"><h2>Playback</h2>
              <label className="toggle"><input type="checkbox" checked={settings.loop} onChange={event => setSettings(previous => ({ ...previous, loop: !previous.loop }))} /> Loop</label>
            </div>
            <div className="parameters">{renderParameter(effects[0], settings.feedback ? 7 : 1)}</div>
          </section>
          <section className="module shader">
            <div className="panel-bar"><h2>Shader</h2>
              <label className="toggle"><input type="checkbox" checked={settings.mirror} onChange={event => setSettings(previous => ({ ...previous, mirror: !previous.mirror }))} /> Mirror</label>
              <button onClick={() => setSettings(previous => ({ ...previous, zoom: defaults.zoom, hue: defaults.hue, contrast: defaults.contrast, mirror: defaults.mirror }))}>Reset</button>
            </div>
            <div className="parameters">{effects.slice(1).map((parameter, index) => renderParameter(parameter, index + (settings.feedback ? 8 : 2)))}</div>
          </section>
        </div>
        {libraryOpen && <VideoLibrary media={media} durations={durations} selected={selected} keyRange={keyRange} initialCue={cues[selected]} assignRange={mapRange}
          assign={cue => setCues(previous => ({ ...previous, [selected]: cue }))} close={() => setLibraryOpen(false)} />}
      </section>
    </main>
    {videoPicker && <div ref={picker} className="video-picker" role="dialog" aria-label={'Assign video to ' + label(videoPicker.note)}
      style={{ left: videoPicker.left, top: Math.max(34, Math.min(videoPicker.top, window.innerHeight - 212)) }}>
      <div className="panel-bar"><h2>Assign video to {label(videoPicker.note)}</h2></div>
      <div className="video-picker-list">
        {media.map(item => <button key={item.id} title={item.name}
          aria-pressed={cues[videoPicker.note]?.media.id === item.id} onClick={() => {
            if (cues[videoPicker.note]?.media.id !== item.id) assign(videoPicker.note, item.id)
            setVideoPicker(null)
          }}>{item.name}</button>)}
      </div>
      <div className="video-picker-actions">
        <button onClick={() => { assign(videoPicker.note, 'import'); setVideoPicker(null) }}>Import video…</button>
        {cues[videoPicker.note] && <button onClick={() => { assign(videoPicker.note, ''); setVideoPicker(null) }}>Clear</button>}
      </div>
    </div>}

    <footer><span className={'status ' + (ready ? 'online' : '')}>{ready ? 'WebGPU' : error ? 'WebGPU unavailable' : 'Starting WebGPU'}</span>
      <span>{label(selected)} <span className="secondary">MIDI {selected}</span></span></footer>
  </>
}

createRoot(document.getElementById('root')!).render(<Sampler />)
