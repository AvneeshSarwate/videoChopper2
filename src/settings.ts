export const defaults = {
  speed: 1, zoom: 1, hue: 0, contrast: 1, mirror: false, loop: true,
  feedback: false, proxyId: '', inputMix: 0, threshold: 0.1, motionGain: 1,
  trailDecay: 0.97, separation: 0.1, bleed: 0.5, inversion: 0.5, wobble: 1
}
export type Settings = typeof defaults
