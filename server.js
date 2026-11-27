const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const http = require('http')
const QRCode = require('qrcode')
const { Server } = require('socket.io')

const staticBasePath = path.join(__dirname, 'static')
const staticRootPath = path.resolve(staticBasePath)
const pageRoutes = {
  '/user': 'user.html',
  '/board': 'board.html',
  '/host': 'host.html'
}
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.mp3': 'audio/mpeg',
  '.ttf': 'font/ttf',
  '.aup3': 'application/octet-stream'
}
const getNetworkAddress = () => {
  const interfaces = os.networkInterfaces()

  // Récupère toutes les adresses IPv4 non internes avec le nom de leur interface
  const candidates = []
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (!addresses) continue
    for (const addr of addresses) {
      if (addr.family === 'IPv4' && !addr.internal && addr.address) {
        candidates.push({ name, address: addr.address })
      }
    }
  }

  // 1. Priorité absolue : interface Wi-Fi Direct (ex. p2p-wlan0-0, p2p0)
  const wifiDirect = candidates.find(({ name }) => /^p2p/i.test(name))
  if (wifiDirect) {
    return wifiDirect.address
  }

  // 2. Repli : Wi-Fi standard ou autre interface externe (ex. wlan0, swlan0, eth0)
  const fallback = candidates.find(({ name }) => !/^lo/i.test(name))
  if (fallback) {
    return fallback.address
  }

  return '127.0.0.1'
}
const getAvatarList = () => {
  const avatarPath = path.resolve(staticBasePath, 'avatar')

  return fs.readdirSync(avatarPath, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `/avatar/${encodeURIComponent(entry.name)}`)
    .sort()
}
const validAvatars = new Set(getAvatarList())
const isWithinStaticRoot = (filePath) => {
  const relativePath = path.relative(staticRootPath, filePath)
  return relativePath === '' || (
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  )
}
// Static file server
const staticServe = async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'same-origin')

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' })
    res.end()
    return
  }

  let requestPath
  let query
  try {
    const requestUrl = new URL(req.url, 'http://localhost')
    requestPath = decodeURIComponent(requestUrl.pathname)
    query = requestUrl.searchParams
  } catch {
    res.writeHead(400)
    res.end('Bad Request')
    return
  }

  if (requestPath === '/qrcode') {
    const target = query.keys().next().value || 'user'
    if (!['user', 'host'].includes(target)) {
      res.writeHead(400)
      res.end('Invalid QR code target')
      return
    }

    const forwardedProtocol = req.headers['x-forwarded-proto']
    const protocol = typeof forwardedProtocol === 'string' && forwardedProtocol.split(',')[0].trim() === 'https'
      ? 'https'
      : 'http'
    let requestPort = req.socket.localPort
    try {
      const requestHost = new URL(`${protocol}://${req.headers.host}`)
      if (requestHost.port) requestPort = Number(requestHost.port)
    } catch {}
    if (!Number.isInteger(requestPort) || requestPort < 1 || requestPort > 65535) {
      requestPort = req.socket.localPort
    }
    const connectionUrl = `${protocol}://${getNetworkAddress()}:${requestPort}/${target}`

    try {
      const qrCode = await QRCode.toBuffer(connectionUrl, { type: 'png', width: 400 })
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' })
      res.end(qrCode)
    } catch (error) {
      console.error('Unable to generate QR code', error)
      res.writeHead(500, 'Internal Server Error')
      res.end('Unable to generate QR code')
    }
    return
  }

  if (requestPath === '/avatar') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    })
    res.end(JSON.stringify(getAvatarList()))
    return
  }

  if (requestPath === '/' || requestPath === '') {
    res.writeHead(302, { Location: '/board' })
    res.end()
    return
  }

  const safePath = pageRoutes[requestPath] || requestPath.replace(/^\/+/, '')
  const fileLoc = path.resolve(staticRootPath, safePath)
  if (!isWithinStaticRoot(fileLoc)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  let resolvedFile
  let fileStats
  try {
    resolvedFile = await fs.promises.realpath(fileLoc)
    if (!isWithinStaticRoot(resolvedFile)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }
    fileStats = await fs.promises.stat(resolvedFile)
  } catch {
    res.writeHead(404, 'Not Found')
    res.end('404: File Not Found!')
    return
  }
  if (!fileStats.isFile()) {
    res.writeHead(404, 'Not Found')
    res.end('404: File Not Found!')
    return
  }

  res.writeHead(200, {
    'Content-Type': contentTypes[path.extname(resolvedFile).toLowerCase()] || 'application/octet-stream'
  })
  if (req.method === 'HEAD') {
    res.end()
  } else {
    const stream = fs.createReadStream(resolvedFile)
    stream.on('error', (error) => res.destroy(error))
    stream.pipe(res)
  }
}

const httpServer = http.createServer(staticServe)
const io = new Server(httpServer, {
  cors: { origin: false },
  allowRequest: (request, callback) => {
    const origin = request.headers.origin
    if (!origin) return callback(null, true)
    try {
      const originHost = new URL(origin).host.toLowerCase()
      const requestHost = request.headers.host?.toLowerCase()
      callback(null, Boolean(requestHost) && originHost === requestHost)
    } catch {
      callback(null, false)
    }
  }
})
const state = {
  active: false,
  buzzerLocked: false,
  users: [],
  buzzes: []
}
const userSessions = new Map()
const userSessionGracePeriod = 15 * 60 * 1000
const answerSettings = {
  points: 1,
  aggressive: false
}
let lastValidation = null
const answerSettingsLocked = () => {
  const hasPendingAnswer = state.buzzes.some(({ answer }) => answer === null)
  const hasCorrectAnswer = state.buzzes.some(({ answer }) => answer === 'ok')
  return hasPendingAnswer && !hasCorrectAnswer
}

// socket.io namespaces
const host = io.of('/host')
const user = io.of('/user')
const board = io.of('/board')
const broadcastAnswerSettings = () => {
  const settings = { ...answerSettings, locked: answerSettingsLocked() }
  host.emit('answer-settings-updated', settings)
  board.emit('answer-settings-updated', settings)
  user.emit('answer-settings-updated', settings)
}
const inactivityTimeout = 15 * 60 * 1000
const maxUsers = 100
let inactivityTimer

const restartEvent = (reason = 'manual') => {
  console.log(`Restarting event (${reason})`)
  state.active = false
  state.buzzerLocked = false
  state.users = []
  state.buzzes = []
  lastValidation = null
  for (const session of userSessions.values()) clearTimeout(session.timeout)
  userSessions.clear()
  broadcastAnswerSettings()
  user.emit('event-restarted')
  host.emit('event-restarted')
  host.emit('answer-target-updated', null)
  host.emit('undo-available', false)
  board.emit('event-restarted')
}

const markSocketActivity = () => {
  clearTimeout(inactivityTimer)
  inactivityTimer = setTimeout(() => {
    restartEvent('15 minutes of socket inactivity')
    markSocketActivity()
  }, inactivityTimeout)
}

const activateBuzzer = (override) => {
  if (!state.active || override) {
    state.buzzes = [] // reset
    state.buzzerLocked = false
    lastValidation = null
    host.emit('undo-available', false)
    broadcastAnswerSettings()
    state.active = true
    user.emit('buzzer-activated')
    host.emit('buzzer-activated')
    host.emit('answer-target-updated', null)
    board.emit('buzzer-activated')
    // io.emit('buzzer-activated')
  }
}

const deactivateBuzzer = (override) => {
  if (state.active || override) {
    state.active = false
    user.emit('buzzer-deactivated')
    host.emit('buzzer-deactivated')
    board.emit('buzzer-deactivated')
    // io.emit('buzzer-deactivated')
  }
}

const answerOk = () => {
  board.emit('answer-ok')
  calculateScores('ok')
  // io.emit('answer-ok')
}

const answerKo = () => {
  board.emit('answer-ko')
  calculateScores('ko')
  // io.emit('answer-ko')
}

const countPendingBuzzes = () => (
  state.buzzes.filter(({ answer }) => answer === null).length
)

const calculateScores = (answer) => {
  const buzz = state.buzzes.find(({ answer }) => answer === null)
  if (!buzz) {
    host.emit('answer-controls-disabled')
    return
  }

  const index = state.users.findIndex((user) => user.name === buzz.name)
  if (index !== -1) {
    const player = state.users[index]
    lastValidation = {
      answer,
      buzz,
      originalIndex: state.buzzes.indexOf(buzz),
      player,
      previousScore: Number(player.score) || 0,
      previousBuzzerLocked: state.buzzerLocked
    }
    if (!state.users[index].score) {
      state.users[index].score = 0
    }
    const addition = answer === 'ok'
      ? answerSettings.points
      : answerSettings.aggressive ? -answerSettings.points : 0
    state.users[index].score = Math.max(0, state.users[index].score + addition)
    buzz.answer = answer
    const userSocket = user.sockets.get(buzz.socketId)
    userSocket?.emit('answer', answer)
    userSocket?.emit('score-updated', state.users[index].score)
    if (answer === 'ok') {
      state.buzzerLocked = true
      for (const connectedUser of user.sockets.values()) {
        if (connectedUser.id !== buzz.socketId) connectedUser.emit('buzzer-locked')
      }
    }
    if (answer === 'ko') {
      state.buzzes.push(state.buzzes.splice(state.buzzes.indexOf(buzz), 1)[0])
    }
    
    broadcastUsers()
    broadcastBuzzes()
    broadcastAnswerTarget()
    broadcastAnswerSettings()
    host.emit('undo-available', true)
  }
  
  if (answer === 'ok' || countPendingBuzzes() === 0) {
    host.emit('answer-controls-disabled')
  }
}

const undoLastAnswer = () => {
  if (!lastValidation) return

  const { answer, buzz, originalIndex, player, previousScore, previousBuzzerLocked } = lastValidation
  if (!state.buzzes.includes(buzz) || !state.users.includes(player) || buzz.answer !== answer) {
    lastValidation = null
    host.emit('undo-available', false)
    return
  }

  player.score = previousScore
  buzz.answer = null
  state.buzzerLocked = previousBuzzerLocked
  if (answer === 'ko') {
    state.buzzes.splice(state.buzzes.indexOf(buzz), 1)
    state.buzzes.splice(Math.min(originalIndex, state.buzzes.length), 0, buzz)
  }
  lastValidation = null
  board.emit('answer-undone')

  if (answer === 'ok') {
    for (const connectedUser of user.sockets.values()) {
      const queuedBuzz = state.buzzes.find(({ socketId }) => socketId === connectedUser.id)
      if (queuedBuzz) {
        connectedUser.emit('answer-undone', queuedBuzz.answer)
      } else if (state.active) {
        connectedUser.emit('buzzer-activated')
      } else {
        connectedUser.emit('buzzer-deactivated')
      }
    }
  } else {
    user.sockets.get(buzz.socketId)?.emit('answer-undone', null)
  }

  if (countPendingBuzzes() > 0) host.emit('answer-controls-enabled')
  else host.emit('answer-controls-disabled')
  host.emit('undo-available', false)
  broadcastUsers()
  broadcastBuzzes()
  broadcastAnswerTarget()
  broadcastAnswerSettings()
}

const broadcastUsers = () => {
  board.emit('users-updated', [...state.users])
}

const expireUserSession = (sessionId, session) => {
  if (userSessions.get(sessionId) !== session || session.socketId) return
  userSessions.delete(sessionId)
  const index = state.users.indexOf(session.user)
  if (index !== -1) {
    state.users.splice(index, 1)
    broadcastUsers()
    host.emit('current-state', state)
  }
}

const broadcastBuzzes = () => {
  board.emit('buzzes-updated', [...state.buzzes])
}

const getAnswerTarget = () => {
  if (state.buzzes.some(({ answer }) => answer === 'ok')) return null
  const nextBuzz = state.buzzes.find(({ answer }) => answer === null)
  if (!nextBuzz) return null

  const targetUser = state.users.find(({ name }) => name === nextBuzz.name)
  return targetUser ? { name: targetUser.name, avatar: targetUser.avatar } : null
}

const broadcastAnswerTarget = () => {
  host.emit('answer-target-updated', getAnswerTarget())
}

board.on('connection', (socket) => {
  console.log('Board connected', socket.id)
  board.emit('current-state', state)
  socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
})

host.on('connection', (socket) => {
  markSocketActivity()
  console.log('Host connected', socket.id)
  socket.emit('current-state', state)
  socket.emit('undo-available', Boolean(lastValidation))
  socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
  socket.emit('answer-target-updated', getAnswerTarget())

  socket.on('set-answer-points', (points) => {
    if (answerSettingsLocked() || ![1, 3, 5].includes(points)) return
    answerSettings.points = points
    broadcastAnswerSettings()
  })

  socket.on('set-aggressive-mode', (aggressive) => {
    if (answerSettingsLocked() || typeof aggressive !== 'boolean') return
    answerSettings.aggressive = aggressive
    broadcastAnswerSettings()
  })

  socket.on('activate-buzzer', activateBuzzer)
  socket.on('deactivate-buzzer', deactivateBuzzer)

  socket.on('answer-ok', answerOk)
  socket.on('answer-ko', answerKo )
  socket.on('undo-answer', () => {
    markSocketActivity()
    undoLastAnswer()
  })

  socket.on('restart-event', () => {
    markSocketActivity()
    restartEvent()
  })

  socket.on('activate-buzzer', () => markSocketActivity())
  socket.on('deactivate-buzzer', () => markSocketActivity())
  socket.on('answer-ok', () => markSocketActivity())
  socket.on('answer-ko', () => markSocketActivity())
})

user.on('connection', (socket) => {
  if (user.sockets.size > maxUsers + 10) {
    socket.disconnect(true)
    return
  }
  socket.on('user-connected', (payload) => {
    const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
    const avatar = payload?.avatar
    if (socket.uname || name.length < 1 || name.length > 32 ||
        /[\u0000-\u001f\u007f<>]/.test(name) || !validAvatars.has(avatar)) {
      socket.emit('user-join-error', 'Nom ou avatar invalide.')
      return
    }
    const requestedSessionId = typeof payload.sessionId === 'string' &&
      /^[A-Za-z0-9_-]{20,128}$/.test(payload.sessionId)
      ? payload.sessionId
      : null
    const sessionId = requestedSessionId || crypto.randomBytes(24).toString('base64url')
    let session = userSessions.get(sessionId)
    if (session && !state.users.includes(session.user)) {
      clearTimeout(session.timeout)
      userSessions.delete(sessionId)
      session = null
    }
    let player = session?.user || null

    if (state.users.some((existingUser) => (
      existingUser !== player && existingUser.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    ))) {
      socket.emit('user-join-error', 'Ce nom est déjà utilisé.')
      return
    }
    if (!player && state.users.length >= maxUsers) {
      socket.emit('user-join-error', 'La partie a atteint sa limite de joueurs.')
      return
    }
    markSocketActivity()
    console.log(`User ${name} connected with avatar ${avatar}`, socket.id)
    if (!session) {
      const newPlayer = { name, avatar, score: 0 }
      player = newPlayer
      session = { user: player, socketId: null, timeout: null }
      state.users.push(player)
      userSessions.set(sessionId, session)
      host.emit('user-joined', { name, avatar })
    } else {
      clearTimeout(session.timeout)
      session.timeout = null
      const previousSocketId = session.socketId
      session.socketId = socket.id
      player.name = name
      player.avatar = avatar
      if (previousSocketId && previousSocketId !== socket.id) {
        user.sockets.get(previousSocketId)?.disconnect(true)
      }
    }
    session.socketId = socket.id
    socket.sessionId = sessionId
    broadcastUsers()
    host.emit('current-state', state)
    socket.uname = name
    socket.uavatar = avatar
    socket.emit('user-session', sessionId)
    socket.emit('score-updated', player.score)
    socket.emit('answer-settings-updated', { ...answerSettings, locked: answerSettingsLocked() })
    if (!state.active) {
      socket.emit('buzzer-deactivated')
    } else if (state.buzzerLocked) {
      socket.emit('buzzer-locked')
    } else {
      socket.emit('buzzer-activated')
    }
  })

  socket.on('user-leave', () => {
    if (!socket.uname || !socket.sessionId) return
    const session = userSessions.get(socket.sessionId)
    if (session) {
      clearTimeout(session.timeout)
      userSessions.delete(socket.sessionId)
      const userIndex = state.users.indexOf(session.user)
      if (userIndex !== -1) state.users.splice(userIndex, 1)
      if (lastValidation?.player === session.user) {
        lastValidation = null
        host.emit('undo-available', false)
      }
    }

    const previousBuzzCount = state.buzzes.length
    state.buzzes = state.buzzes.filter(({ socketId }) => socketId !== socket.id)
    if (state.buzzes.length !== previousBuzzCount) broadcastBuzzes()
    markSocketActivity()
    broadcastUsers()
    host.emit('current-state', state)
    broadcastAnswerTarget()
    broadcastAnswerSettings()
    socket.emit('user-left')
  })

  socket.on('buzz', () => {
    if (socket.uname && state.active && !state.buzzes.some(({ socketId }) => socketId === socket.id)) {
      markSocketActivity()
      const newBuzz = { name: socket.uname, socketId: socket.id, answer: null }
      const firstRejectedBuzz = state.buzzes.findIndex(({ answer }) => answer === 'ko')
      if (firstRejectedBuzz === -1) {
        state.buzzes.push(newBuzz)
      } else {
        state.buzzes.splice(firstRejectedBuzz, 0, newBuzz)
      }
      broadcastBuzzes()
      host.emit('user-buzzed', socket.uname)
      board.emit('user-buzzed', socket.uname)
      broadcastAnswerTarget()
      broadcastAnswerSettings()
      // io.emit('user-buzzed', socket.uname)
    }
  })

  socket.on('disconnect', () => {
    const session = socket.sessionId && userSessions.get(socket.sessionId)
    if (session && session.socketId === socket.id) {
      session.socketId = null
      clearTimeout(session.timeout)
      session.timeout = setTimeout(
        () => expireUserSession(socket.sessionId, session),
        userSessionGracePeriod
      )
    }
    const remainingBuzzes = state.buzzes.filter(({ socketId }) => socketId !== socket.id)
    if (remainingBuzzes.length !== state.buzzes.length) {
      state.buzzes = remainingBuzzes
      broadcastBuzzes()
    }
    host.emit('current-state', state)
    broadcastAnswerTarget()
    broadcastAnswerSettings()
  })
})

markSocketActivity()

httpServer.listen(4000, '0.0.0.0', function() {
  console.log('Listening at: http://0.0.0.0:4000')
})
