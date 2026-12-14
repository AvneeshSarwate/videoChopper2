import { HapPackReader } from './happack/reader'
import { createHapDevice, HapWebGpuRenderer, validateHapShader } from './gpu/renderer'
import { validateFeedbackShader } from './gpu/feedback'
import { expectedBc3ByteLength } from './hap/decoder'

export type Media = { id: string; name: string }
export type Cue = { media: Media; seconds: number }

declare global {
  interface Window {
    media: {
      import(): Promise<Media | null>
      size(id: string): Promise<number>
      read(id: string, offset: number, length: number): Promise<ArrayBuffer>
    }
  }
}

export { defaults, type Settings } from './settings'
import { defaults, type Settings } from './settings'
type Frame = Uint8Array<ArrayBuffer>

function frameAt(reader: HapPackReader, microseconds: number) {
  let first = 0
  let last = reader.index.length - 1
  while (first < last) {
    const middle = Math.ceil((first + last) / 2)
    if (reader.index[middle].timestampUs <= microseconds) first = middle
    else last = middle - 1
  }
  return first
}

export class Playback {
  settings = { ...defaults }
  private device?: GPUDevice
  private renderer?: HapWebGpuRenderer
  private dimensions = ''
  private auxiliary?: { media: Media; start: number; frame: number; pending: boolean }
  private camera?: HTMLVideoElement
  private readers = new Map<string, Promise<HapPackReader>>()
  private cues = new Map<string, Frame>()
  private cueBytes = 0
  private worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' })
  private requests = new Map<number, { resolve: (frame: Frame) => void; reject: (error: Error) => void }>()
  private requestId = 0
  private generation = 0
  private raf = 0
  private disposed = false
  private resize: ResizeObserver

  constructor(private canvas: HTMLCanvasElement, private report: (error: string) => void) {
    this.worker.onmessage = ({ data }) => {
      const request = this.requests.get(data.id)
      this.requests.delete(data.id)
      if (data.error) request?.reject(new Error(data.error))
      else request?.resolve(data.bytes)
    }
    this.worker.onerror = event => {
      for (const request of this.requests.values()) request.reject(new Error(event.message))
      this.requests.clear()
      this.report(event.message)
    }
    this.resize = new ResizeObserver(() => {
      this.renderer?.resize()
      this.renderer?.draw()
    })
    this.resize.observe(canvas)
  }

  async initialize() {
    const device = await createHapDevice()
    try {
      await Promise.all([validateHapShader(device), validateFeedbackShader(device)])
    } catch (error) {
      device.destroy()
      throw error
    }
    if (this.disposed) {
      device.destroy()
      return
    }
    this.device = device
    device.lost.then(info => {
      if (info.reason === 'destroyed') return
      this.stop()
      this.report('WebGPU device lost. ' + info.message)
    })
    device.addEventListener('uncapturederror', event => {
      this.stop()
      this.report(event.error.message)
    })
  }

  async reader(media: Media) {
    let reader = this.readers.get(media.id)
    if (!reader) {
      reader = window.media.size(media.id).then(size => HapPackReader.openSource({
        size, readRange: (offset, length) => window.media.read(media.id, offset, length)
      }))
      this.readers.set(media.id, reader)
      reader.catch(() => this.readers.delete(media.id))
    }
    return reader
  }

  private async decode(reader: HapPackReader, index: number): Promise<Frame> {
    const encoded = await reader.readFrame(index)
    if (this.disposed) throw new Error('Playback closed')
    const { width, height, decodeIndex } = reader.metadata
    const id = ++this.requestId
    return new Promise((resolve, reject) => {
      this.requests.set(id, { resolve, reject })
      this.worker.postMessage({ id, encoded, info: decodeIndex[index],
        length: expectedBc3ByteLength(width, height) }, [encoded])
    })
  }

  private cueFrame(reader: HapPackReader, seconds: number) {
    return frameAt(reader, Math.min(seconds * 1e6, reader.metadata.durationUs - 1))
  }

  async warm(cue: Cue) {
    const reader = await this.reader(cue.media)
    const index = this.cueFrame(reader, cue.seconds)
    const key = cue.media.id + '/' + index
    if (this.cues.has(key)) return
    const frame = await this.decode(reader, index)
    if (this.cues.has(key) || frame.byteLength > 96 * 1024 * 1024) return
    while (this.cueBytes + frame.byteLength > 96 * 1024 * 1024) {
      const oldest = this.cues.keys().next().value!
      this.cueBytes -= this.cues.get(oldest)!.byteLength
      this.cues.delete(oldest)
    }
    this.cues.set(key, frame)
    this.cueBytes += frame.byteLength
  }

  async trigger(cue: Cue, play = true) {
    const generation = ++this.generation
    cancelAnimationFrame(this.raf)
    try {
      const reader = await this.reader(cue.media)
      if (generation !== this.generation) return
      if (!this.device) throw new Error('WebGPU is unavailable')
      const { width, height, durationUs } = reader.metadata
      const cueIndex = this.cueFrame(reader, cue.seconds)
      const first = this.cues.get(cue.media.id + '/' + cueIndex) ?? await this.decode(reader, cueIndex)
      if (generation !== this.generation) return
      const dimensions = width + 'x' + height
      if (this.dimensions !== dimensions || !this.renderer) {
        const next = new HapWebGpuRenderer(this.canvas, this.device, width, height)
        this.renderer?.destroy()
        this.renderer = next
        this.dimensions = dimensions
        this.renderer.setCamera(this.camera)
        if (this.auxiliary) this.auxiliary.frame = -1
        this.renderer.resize()
      }
      const renderer = this.renderer
      renderer.uploadFrame(first)
      renderer.draw(this.settings)
      if (!play) return

      let position = Math.min(cue.seconds * 1e6, durationUs - 1)
      let lastTime = performance.now()
      let lastIndex = cueIndex
      const tick = async (time: number) => {
        if (generation !== this.generation) return
        position += Math.max(0, time - lastTime) * this.settings.speed * 1000
        lastTime = time
        if (position >= durationUs && this.settings.loop) position %= durationUs
        const index = frameAt(reader, Math.min(position, durationUs - 1))
        try {
          if (index !== lastIndex) {
            const frame = await this.decode(reader, index)
            if (generation !== this.generation) return
            renderer.uploadFrame(frame)
            lastIndex = index
          }
          this.advanceAuxiliary(time)
          renderer.draw(this.settings)
          if (position < durationUs || this.settings.loop || this.settings.feedback) this.raf = requestAnimationFrame(tick)
        } catch (error) {
          if (generation === this.generation) this.report(String(error))
        }
      }
      this.raf = requestAnimationFrame(tick)
    } catch (error) {
      if (generation === this.generation) this.report(String(error))
    }
  }

  setAuxiliary(media?: Media) {
    if (this.auxiliary?.media.id === media?.id) return
    this.auxiliary = media ? { media, start: performance.now(), frame: -1, pending: false } : undefined
    this.renderer?.setCamera(this.camera)
    this.advanceAuxiliary(performance.now())
  }

  setCamera(camera?: HTMLVideoElement) {
    this.camera = camera
    this.renderer?.setCamera(camera)
    if (this.auxiliary) this.auxiliary.frame = -1
    this.advanceAuxiliary(performance.now())
  }

  private advanceAuxiliary(time: number) {
    const source = this.auxiliary
    const renderer = this.renderer
    if (!source || !renderer || !this.settings.feedback || this.camera || source.pending) return
    source.pending = true
    void (async () => {
      try {
        const reader = await this.reader(source.media)
        const index = frameAt(reader, Math.max(0, time - source.start) * 1000 % reader.metadata.durationUs)
        if (index === source.frame) return
        const frame = await this.decode(reader, index)
        if (this.auxiliary !== source || this.camera || this.renderer !== renderer || this.disposed) return
        renderer.uploadAuxiliary(frame, reader.metadata.width, reader.metadata.height)
        source.frame = index
      } catch (error) {
        if (this.auxiliary === source && !this.disposed) {
          this.report(String(error))
          this.setAuxiliary(undefined)
        }
      } finally {
        source.pending = false
      }
    })()
  }

  update(settings: Settings) {
    this.settings = settings
    this.advanceAuxiliary(performance.now())
    this.renderer?.draw(settings)
  }

  stop() {
    ++this.generation
    cancelAnimationFrame(this.raf)
  }

  dispose() {
    this.disposed = true
    this.stop()
    this.resize.disconnect()
    for (const request of this.requests.values()) request.reject(new Error('Playback closed'))
    this.requests.clear()
    this.worker.terminate()
    this.renderer?.destroy()
    this.device?.destroy()
  }
}
