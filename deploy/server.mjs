import { createServer } from 'node:http'
import handler from '../api/ai-interpret.js'

createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  if (path === '/health') return res.end('ok')
  if (path !== '/api/ai-interpret') return res.writeHead(404).end()
  res.status = code => {
    res.statusCode = code
    return res
  }
  res.json = value => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(value))
  }
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 1024 * 1024) return res.status(413).json({ error: 'Body too large' })
      chunks.push(chunk)
    }
    req.body = Buffer.concat(chunks).toString()
    await handler(req, res)
  } catch {
    if (!res.headersSent) res.status(500).json({ error: 'Request failed' })
    else res.destroy()
  }
}).listen(3000)
