import { decodeHapYFrame } from './hap/decoder'
import type { FrameDecodeInfo } from './happack/types'

self.onmessage = ({ data }: MessageEvent<{
  id: number; encoded: ArrayBuffer; info: FrameDecodeInfo; length: number
}>) => {
  const { id, encoded, info, length } = data
  try {
    const bytes = decodeHapYFrame(new Uint8Array(encoded), info, length)
    self.postMessage({ id, bytes }, { transfer: [bytes.buffer] })
  } catch (error) {
    self.postMessage({ id, error: String(error) })
  }
}
