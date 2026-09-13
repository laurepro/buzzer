const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const QRCode = require('qrcode')
const { Server } = require('socket.io')

const staticBasePath = './static'
const pageRoutes = {
  '/user': 'user.html',
  '/board': 'board.html',
  '/host': 'host.html'
}
const getNetworkAddress = () => {
  const interfaces = os.networkInterfaces()

  for (const addresses of Object.values(interfaces)) {
    const address = addresses.find(({ family, internal }) => family === 'IPv4' && !internal)
    if (address) {
      return address.address
    }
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
// Static file server
const staticServe = async (req, res) => {
  const requestPath = req.url.split('?')[0]

  if (requestPath === '/qrcode') {
    const protocol = req.headers['x-forwarded-proto'] || 'http'
    const requestPort = req.headers.host && req.headers.host.includes(':')
      ? req.headers.host.split(':').pop()
      : req.socket.localPort
    
    const connectionUrl = `${protocol}://${getNetworkAddress()}:${requestPort}/${ req.url.split('?')[1] || 'user'  }`

    try {
      const qrCode = await QRCode.toBuffer(connectionUrl, { type: 'png' })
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
  const fileLoc = path.resolve(staticBasePath, safePath)
  const stream = fs.createReadStream(fileLoc)

  // Handle non-existent file
  stream.on('error', (error) => {
    res.writeHead(404, 'Not Found')
    res.write('404: File Not Found!')
    res.end()
  })

  // File exists, stream it to user
  res.statusCode = 200
  stream.pipe(res)
}

const httpServer = http.createServer(staticServe)
const io = new Server(httpServer, {
  cors: {
    origin: '*'
  }
})
const state = {
  active: false,
  users: [],
  buzzes: []
}

// socket.io namespaces
const host = io.of('/host')
const user = io.of('/user')
const board = io.of('/board')
const inactivityTimeout = 15 * 60 * 1000
let inactivityTimer

const restartEvent = (reason = 'manual') => {
  console.log(`Restarting event (${reason})`)
  state.active = false
  state.users = []
  state.buzzes = []
  user.emit('event-restarted')
  host.emit('event-restarted')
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
    console.log('Activating buzzer')
    state.buzzes = [] // reset
    state.active = true
    user.emit('buzzer-activated')
    host.emit('buzzer-activated')
    board.emit('buzzer-activated')
    // io.emit('buzzer-activated')
  }
}

const deactivateBuzzer = (override) => {
  if (state.active || override) {
    console.log('Deactivating buzzer')
    state.active = false
    user.emit('buzzer-deactivated')
    host.emit('buzzer-deactivated')
    board.emit('buzzer-deactivated')
    // io.emit('buzzer-deactivated')
  }
}

const answerOk = () => {
  console.log('Answer OK')
  board.emit('answer-ok')
  calculateScores(1)
  // io.emit('answer-ok')
}

const answerKo = () => {
  console.log('Answer KO')
  board.emit('answer-ko')
  calculateScores(-1)
  // io.emit('answer-ko')
}

const countPendingBuzzes = () => (
  state.buzzes.filter(({ answer }) => answer === null).length
)

const calculateScores = (addition) => {
  const index = state.users.findIndex((user) => user.name ===  state.buzzes[0]?.name)
  if (index !== -1) {
    if (!state.users[index].score) {
      state.users[index].score = 0
    }
    state.users[index].score += addition
    if (state.users[index].score < 0) {
      state.users[index].score = 0
    } 
    const answer = addition == 1 ? 'ok' : 'ko'
    state.buzzes[0].answer = answer
    const userSocket = user.sockets.get(state.buzzes[0].socketId)
    userSocket?.emit('answer', answer)
    if( addition === - 1) {
      state.buzzes.push(state.buzzes.splice(0, 1)[0])
    }
    
    broadcastUsers()
    broadcastBuzzes()
  }
  
  if (addition === 1 || countPendingBuzzes() === 0) {
    host.emit('answer-controls-disabled')
  }
}

const broadcastUsers = () => {
  board.emit('users-updated', [...state.users])
}

const broadcastBuzzes = () => {
  board.emit('buzzes-updated', [...state.buzzes])
}

board.on('connection', (socket) => {
  console.log('Board connected', socket.id)
  board.emit('current-state', state)

  socket.on('activate-buzzer', activateBuzzer)
  socket.on('deactivate-buzzer', deactivateBuzzer)
})

host.on('connection', (socket) => {
  markSocketActivity()
  console.log('Host connected', socket.id)
  socket.emit('current-state', state)

  socket.on('activate-buzzer', activateBuzzer)
  socket.on('deactivate-buzzer', deactivateBuzzer)

  socket.on('answer-ok', answerOk)
  socket.on('answer-ko', answerKo )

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
  markSocketActivity()
  socket.on('user-connected', ({ name, avatar }) => {
    markSocketActivity()
    console.log(`User ${name} connected with avatar ${avatar}`, socket.id)
    state.users.push({"name": name, "avatar": avatar})
    broadcastUsers()
    host.emit('user-joined', {"name": name, "avatar": avatar})
    socket.uname = name
    socket.uavatar = avatar
  })

  socket.on('buzz', () => {
    markSocketActivity()
    if (state.active) {
      state.buzzes.push({name: socket.uname, socketId: socket.id, answer: null})
      console.log(`Buzz from ${socket.uname}`)
      broadcastBuzzes()
      host.emit('user-buzzed', socket.uname)
      // io.emit('user-buzzed', socket.uname)
    } else {
      console.log(`Inactive buzz from ${socket.uname}`)
    }
  })

  socket.on('disconnect', () => {
    markSocketActivity()
    if (socket.uname) {
      const index = state.users.findIndex((user) => (
        user.name === socket.uname && user.avatar === socket.uavatar
      ))
      if (index !== -1) {
        state.users.splice(index, 1)
        broadcastUsers()
      }
    }
    host.emit('current-state', state)
  })
})

markSocketActivity()

httpServer.listen(4000, '0.0.0.0', function() {
  console.log('Listening at: http://localhost:4000')
})
