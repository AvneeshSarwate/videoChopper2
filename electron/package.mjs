import { packager } from '@electron/packager'
import { readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const staging = resolve(process.env.SAMPLER_FFMPEG_STAGING || '.ffmpeg-stage')
if (!process.env.SAMPLER_FFMPEG_STAGING) {
  execFileSync('bash', ['electron/stage-ffmpeg.sh'], { stdio: 'inherit' })
}
const sidecars = (await readdir(staging)).filter(name => /^(ffmpeg|ffprobe)$|\.dylib$/.test(name))
if (!sidecars.includes('ffmpeg') || !sidecars.includes('ffprobe')) {
  throw new Error('FFmpeg staging must contain ffmpeg and ffprobe.')
}

for (const tool of ['ffmpeg', 'ffprobe']) {
  execFileSync(resolve(staging, tool), ['-version'], {
    env: { ...process.env, DYLD_LIBRARY_PATH: staging }
  })
}

console.log(await packager({
  dir: '.', download: { cacheRoot: process.env.electron_config_cache }, platform: 'darwin', arch: process.arch, out: 'out', overwrite: true,
  appBundleId: 'com.avneesh.midivideosampler',
  extendInfo: { NSCameraUsageDescription: 'Use a live camera as the second video input for motion feedback.' },
  extraResource: [resolve('native/target/release/sample-convert'), ...sidecars.map(name => resolve(staging, name))],
  ignore: [/^\/\.ffmpeg-stage($|\/)/, /^\/native($|\/)/, /^\/src($|\/)/, /^\/out($|\/)/, /^\/\.git($|\/)/]
}))
