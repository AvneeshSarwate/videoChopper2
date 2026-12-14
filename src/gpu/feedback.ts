import code from './feedback.wgsl?raw'
import type { Settings } from '../settings'

export async function validateFeedbackShader(device: GPUDevice) {
  const info = await device.createShaderModule({ code }).getCompilationInfo()
  const errors = info.messages.filter(message => message.type === 'error')
  if (errors.length) throw new Error(errors.map(message => message.message).join('\n'))
}

function sampledCopy(device: GPUDevice, source: GPUTexture) {
  return device.createTexture({
    size: [source.width, source.height], format: source.format,
    usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING
  })
}

export class FeedbackPass {
  private readonly uniform: GPUBuffer
  private readonly feedback: GPURenderPipeline
  private readonly present: GPURenderPipeline
  private readonly sampler: GPUSampler
  private targets?: [GPUTexture, GPUTexture]
  private snapshotA?: GPUTexture
  private snapshotB?: GPUTexture
  private secondary?: GPUTexture
  private lastSnapshot = -Infinity
  private startedAt = performance.now()
  private back = 0
  private reset = true

  constructor(private readonly device: GPUDevice, presentation: GPUTextureFormat) {
    const module = device.createShaderModule({ code })
    const create = (entryPoint: string, format: GPUTextureFormat) => device.createRenderPipeline({
      layout: 'auto', vertex: { module, entryPoint: 'vertex' }, fragment: { module, entryPoint, targets: [{ format }] }
    })
    this.feedback = create('feedback', 'rgba8unorm')
    this.present = create('present', presentation)
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
    this.uniform = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  }

  private input(width: number, height: number, format: GPUTextureFormat) {
    if (this.secondary?.width === width && this.secondary.height === height && this.secondary.format === format) {
      return this.secondary
    }
    this.clearSecondary()
    this.secondary = this.device.createTexture({
      size: [width, height], format,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.TEXTURE_BINDING |
        (format === 'rgba8unorm' ? GPUTextureUsage.RENDER_ATTACHMENT : 0)
    })
    return this.secondary
  }

  uploadClip(bytes: Uint8Array<ArrayBuffer>, width: number, height: number) {
    const texture = this.input(width, height, 'bc3-rgba-unorm')
    this.device.queue.writeTexture({ texture }, bytes, {
      bytesPerRow: Math.ceil(width / 4) * 16, rowsPerImage: Math.ceil(height / 4)
    }, [width, height])
  }

  uploadCamera(camera: HTMLVideoElement) {
    if (camera.readyState < 2 || !camera.videoWidth || !camera.videoHeight) return
    const size = [camera.videoWidth, camera.videoHeight]
    const texture = this.input(size[0], size[1], 'rgba8unorm')
    this.device.queue.copyExternalImageToTexture({ source: camera }, { texture }, size)
  }

  clearSecondary() {
    this.secondary?.destroy()
    this.snapshotB?.destroy()
    this.secondary = undefined
    this.snapshotB = undefined
    this.reset = true
  }

  draw(primary: GPUTexture, surface: GPUTexture, settings: Settings, width: number, height: number) {
    const now = performance.now()
    if (!this.targets || this.targets[0].width !== width || this.targets[0].height !== height) {
      this.targets?.forEach(target => target.destroy())
      const create = () => this.device.createTexture({
        size: [width, height], format: 'rgba8unorm',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
      })
      this.targets = [create(), create()]
      this.reset = true
    }
    if (!this.snapshotA) this.snapshotA = sampledCopy(this.device, primary)
    if (this.secondary && !this.snapshotB) this.snapshotB = sampledCopy(this.device, this.secondary)
    const secondary = this.secondary ?? primary
    const snapshotB = this.snapshotB ?? this.snapshotA
    const back = this.targets[this.back]
    const next = this.targets[1 - this.back]
    const sampler = { binding: 5, resource: this.sampler }
    const uniforms = { binding: 6, resource: { buffer: this.uniform } }
    this.device.queue.writeBuffer(this.uniform, 0, new Float32Array([
      settings.inputMix, settings.threshold, settings.motionGain, settings.trailDecay,
      settings.separation, settings.bleed, settings.inversion, (now - this.startedAt) / 1000,
      Number(secondary.format === 'rgba8unorm'), settings.wobble, 0, 0,
      settings.zoom, settings.hue, settings.contrast, Number(settings.mirror)
    ]))
    const encoder = this.device.createCommandEncoder()
    const begin = (texture: GPUTexture) => encoder.beginRenderPass({
      colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }]
    })
    const capture = () => {
      encoder.copyTextureToTexture({ texture: primary }, { texture: this.snapshotA! }, [primary.width, primary.height])
      if (this.secondary) encoder.copyTextureToTexture({ texture: secondary }, { texture: snapshotB }, [secondary.width, secondary.height])
      this.lastSnapshot = now
    }
    if (this.reset) {
      begin(back).end()
      capture()
      this.reset = false
    }
    const effect = begin(next)
    effect.setPipeline(this.feedback)
    effect.setBindGroup(0, this.device.createBindGroup({
      layout: this.feedback.getBindGroupLayout(0), entries: [
        ...[primary, this.snapshotA, secondary, snapshotB, back].map((texture, binding) => ({ binding, resource: texture.createView() })),
        sampler, uniforms
      ]
    }))
    effect.draw(3)
    effect.end()
    if (now - this.lastSnapshot >= 80) capture()

    const output = begin(surface)
    output.setViewport((surface.width - width) / 2, (surface.height - height) / 2, width, height, 0, 1)
    output.setPipeline(this.present)
    output.setBindGroup(0, this.device.createBindGroup({
      layout: this.present.getBindGroupLayout(0),
      entries: [{ binding: 4, resource: next.createView() }, sampler, uniforms]
    }))
    output.draw(3)
    output.end()
    this.device.queue.submit([encoder.finish()])
    this.back = 1 - this.back
  }

  destroy() {
    this.clearSecondary()
    this.snapshotA?.destroy()
    this.targets?.forEach(target => target.destroy())
    this.uniform.destroy()
  }
}
