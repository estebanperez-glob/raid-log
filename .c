◇ injected env (0) from .env // tip: ⌘ override existing { override: true }
◇ injected env (5) from .env.local // tip: ◈ encrypted .env [www.dotenvx.com]
node:events:487
      throw er; // Unhandled 'error' event
      ^

Error: listen EADDRINUSE: address already in use :::3000
    at Server.setupListenHandle [as _listen2] (node:net:2009:16)
    at listenInCluster (node:net:2066:12)
    at Server.listen (node:net:2171:7)
    at app.listen (C:\Users\esteban.perez\raid-log\node_modules\express\lib\application.js:635:24)
    at C:\Users\esteban.perez\raid-log\src\server.js:61:9
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
Emitted 'error' event on Server instance at:
    at emitErrorNT (node:net:2045:8)
    at process.processTicksAndRejections (node:internal/process/task_queues:90:21) {
  code: 'EADDRINUSE',
  errno: -4091,
  syscall: 'listen',
  address: '::',
  port: 3000
}

Node.js v24.18.0
