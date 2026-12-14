const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, session } = require('electron')
const { execFile } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createProjects } = require('./projects.cjs')
const { promisify } = require('node:util')
const { pathToFileURL } = require('node:url')
const run = promisify(execFile)
const devUrl = process.env.SAMPLER_DEV_URL
const dist = path.join(__dirname, '../dist')
const appUrl = 'sampler://app/'
const trustedUrl = devUrl || appUrl
protocol.registerSchemesAsPrivileged([{
  scheme: 'sampler', privileges: { standard: true, secure: true, supportFetchAPI: true }
}])

function handle(name, callback) {
  ipcMain.handle(name, (event, ...args) => {
    const url = event.senderFrame?.url
    if (event.senderFrame !== event.sender.mainFrame ||
        url !== trustedUrl) throw new Error('Unexpected sender')
    return callback(...args)
  })
}

app.whenReady().then(() => {
  protocol.handle('sampler', request => {
    const url = new URL(request.url)
    const pathname = decodeURIComponent(url.pathname)
    const filename = pathname === '/' ? 'index.html' : pathname.slice(1)
    if (url.hostname !== 'app' || !/^(index\.html|assets\/[\w.-]+)$/.test(filename)) {
      return new Response(null, { status: 404 })
    }
    return net.fetch(pathToFileURL(path.join(dist, filename)).href)
  })

  const allowPermission = (contents, permission) =>
    contents?.getURL() === trustedUrl && ['midi', 'midiSysex', 'fullscreen'].includes(permission)
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(allowPermission(contents, permission) ||
      (contents.getURL() === trustedUrl && permission === 'media' &&
        details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video'))
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    allowPermission(contents, permission) ||
    (contents?.getURL() === trustedUrl && permission === 'media' && details.mediaType === 'video'))

  const projects = createProjects(app, dialog)
  handle('project:save', projects.save)
  handle('project:open', projects.open)
  handle('project:clear', projects.clear)

  handle('media:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Video and HAP packs', extensions: ['happack', 'mov', 'mp4', 'm4v', 'webm', 'mkv', 'avi'] }]
    })
    if (canceled) return null
    const [input] = filePaths
    const name = path.basename(input)
    if (/\.happack$/i.test(input)) return projects.registerImport(input, name)
    const converter = app.isPackaged
      ? path.join(process.resourcesPath, 'sample-convert')
      : path.join(__dirname, '../native/target/release/sample-convert')
    const directory = path.dirname(input)
    const temporary = await fs.mkdtemp(path.join(directory, '.sampler-'))
    try {
      const converted = path.join(temporary, 'converted.happack')
      await run(converter, [input, converted], { maxBuffer: 16 * 1024 * 1024 })
      const stem = path.basename(input, path.extname(input))
      for (let suffix = 1; ; suffix++) {
        const output = path.join(directory, stem + (suffix === 1 ? '' : '-' + suffix) + '.happack')
        try {
          await fs.link(converted, output)
          return await projects.registerImport(output, name)
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        }
      }
    } catch (error) {
      throw new Error(error.stderr?.trim().split('\n').slice(-5).join('\n') || error.message)
    } finally {
      await fs.rm(temporary, { recursive: true, force: true })
    }
  })

  handle('media:size', async id => (await fs.stat(await projects.mediaPath(id))).size)
  handle('media:read', async (id, offset, length) => {
    if (!Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(length) || length < 0 || length > 128 * 1024 * 1024) {
      throw new Error('Invalid media read range')
    }
    const file = await fs.open(await projects.mediaPath(id), 'r')
    try {
      const bytes = new Uint8Array(length)
      let total = 0
      while (total < length) {
        const { bytesRead } = await file.read(bytes, total, length - total, offset + total)
        if (!bytesRead) throw new Error('Unexpected end of media')
        total += bytesRead
      }
      return bytes.buffer
    } finally {
      await file.close()
    }
  })

  function command(label, accelerator, action) {
    return { label, accelerator, click: (_item, window) => window?.webContents.send('project:command', action) }
  }

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [
      command('New Project', 'CmdOrCtrl+N', 'new'),
      command('Open Project…', 'CmdOrCtrl+O', 'open'),
      command('Save Project', 'CmdOrCtrl+S', 'save'),
      command('Save Project As…', 'CmdOrCtrl+Shift+S', 'saveAs'),
      { type: 'separator' }, { role: 'close' }
    ] },
    { label: 'Edit', submenu: [
      command('Undo', 'CmdOrCtrl+Z', 'undo'), command('Redo', 'CmdOrCtrl+Shift+Z', 'redo'),
      { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
    ] },
    { role: 'viewMenu' }, { role: 'windowMenu' }
  ]))

  function openWindow() {
    const win = new BrowserWindow({
      width: 1320, height: 850, minWidth: 900, minHeight: 580,
      backgroundColor: '#121416',
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), backgroundThrottling: false }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.loadURL(trustedUrl)
  }
  openWindow()
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow()
  })
})
app.on('window-all-closed', () => app.quit())
