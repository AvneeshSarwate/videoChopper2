const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

async function atomicWrite(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
    await fs.rename(temporary, file)
  } finally {
    await fs.rm(temporary, { force: true })
  }
}

function createProjects(app, dialog) {
  const indexFile = path.join(app.getPath('userData'), 'media-index.json')
  let indexWrite = Promise.resolve()
  let projectFile
  const index = fs.readFile(indexFile, 'utf8').then(raw => new Map(Object.entries(JSON.parse(raw))), error => {
    if (error.code === 'ENOENT') return new Map()
    throw error
  })

  async function mediaPath(id) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('Invalid media ID')
    return (await index).get(id) ?? path.join(app.getPath('userData'), 'media', id + '.happack')
  }

  async function register(items) {
    const files = await index
    for (const { id, file } of items) files.set(id, file)
    const snapshot = Object.fromEntries(files)
    indexWrite = indexWrite.catch(() => {}).then(() => atomicWrite(indexFile, snapshot))
    await indexWrite
  }

  async function registerImport(file, name) {
    const files = await index
    const id = [...files].find(([, known]) => known === file)?.[0] ?? randomUUID()
    await register([{ id, file }])
    return { id, name }
  }

  async function save(project, saveAs) {
    let file = projectFile
    if (!file || saveAs) {
      const result = await dialog.showSaveDialog({
        defaultPath: file ?? 'Untitled.vsampler',
        filters: [{ name: 'MIDI Video Sampler project', extensions: ['vsampler'] }]
      })
      if (result.canceled || !result.filePath) return null
      file = result.filePath
    }
    const base = path.dirname(file)
    const media = await Promise.all(project.media.map(async item => ({
      id: item.id, name: item.name, path: path.relative(base, await mediaPath(item.id))
    })))
    const cues = Object.fromEntries(Object.entries(project.cues).map(([note, cue]) =>
      [note, { mediaId: cue.media.id, seconds: cue.seconds }]))
    await atomicWrite(file, { version: 1, media, cues, settings: project.settings })
    projectFile = file
    return path.basename(file)
  }

  async function open() {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'MIDI Video Sampler project', extensions: ['vsampler'] }]
    })
    if (result.canceled) return null
    const [file] = result.filePaths
    const data = JSON.parse(await fs.readFile(file, 'utf8'))
    if (data?.version !== 1 || !Array.isArray(data.media) || !data.cues || !data.settings) {
      throw new Error('Unsupported MIDI Video Sampler project')
    }
    const entries = new Map()
    for (const item of data.media) {
      if (typeof item?.id !== 'string' || typeof item.name !== 'string' ||
          typeof item.path !== 'string' || path.extname(item.path).toLowerCase() !== '.happack' ||
          entries.has(item.id)) throw new Error('Invalid project media entry')
      const media = { id: randomUUID(), name: item.name }
      entries.set(item.id, { media, file: path.resolve(path.dirname(file), item.path) })
    }
    const cues = {}
    for (const [note, cue] of Object.entries(data.cues)) {
      const media = entries.get(cue?.mediaId)?.media
      if (!/^\d{1,3}$/.test(note) || Number(note) > 127 || !media ||
          !Number.isFinite(cue.seconds) || cue.seconds < 0) throw new Error('Invalid MIDI cue in project')
      cues[Number(note)] = { media, seconds: cue.seconds }
    }
    await register([...entries.values()].map(({ media, file }) => ({ id: media.id, file })))
    projectFile = file
    return { name: path.basename(file), project: { media: [...entries.values()].map(entry => entry.media), cues, settings: { ...data.settings, proxyId: entries.get(data.settings.proxyId)?.media.id ?? '' } } }
  }

  return { mediaPath, registerImport, save, open, clear: () => { projectFile = undefined } }
}

module.exports = { createProjects }
