import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const LEDGER_API = '/api/stock-ledger'

function defaultLedgerPath(): string {
  for (const name of ['OneDriveCommercial', 'OneDrive', 'OneDriveConsumer']) {
    const root = process.env[name]
    if (root && fs.existsSync(root)) {
      return path.join(root, 'LightForms', 'team-stock-ledger.json')
    }
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
  return path.join(base, 'LightForms', 'team-stock-ledger.json')
}

function resolveLedgerPath(requestUrl: string): string {
  const url = new URL(requestUrl, 'http://localhost')
  const requested = url.searchParams.get('path')
  let resolved: string
  if (!requested) {
    resolved = defaultLedgerPath()
  } else if (path.isAbsolute(requested)) {
    resolved = requested
  } else {
    resolved = path.resolve(process.cwd(), requested)
  }
  if (!resolved.toLowerCase().endsWith('.json')) {
    throw new Error('Ledger path must end with .json')
  }
  return resolved
}

function readLedgerFile(filePath: string): { revision: number; body: string } {
  try {
    const text = fs.readFileSync(filePath, 'utf8')
    const newline = text.indexOf('\n')
    if (newline < 0) {
      const revision = Number.parseInt(text.trim(), 10)
      return { revision: Number.isFinite(revision) ? revision : 0, body: '' }
    }
    const revision = Number.parseInt(text.slice(0, newline).trim(), 10)
    return {
      revision: Number.isFinite(revision) ? revision : 0,
      body: text.slice(newline + 1),
    }
  } catch {
    return { revision: 0, body: '' }
  }
}

function writeLedgerFile(filePath: string, revision: number, body: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.tmp`
  fs.writeFileSync(tempPath, `${revision}\n${body}`, 'utf8')
  fs.renameSync(tempPath, filePath)
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function applyCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-Match, Accept')
  res.setHeader('Access-Control-Expose-Headers', 'X-Ledger-Revision')
  res.setHeader('Cache-Control', 'no-store')
}

function teamStockLedgerPlugin(): Plugin {
  const middleware = async (req: IncomingMessage, res: ServerResponse) => {
    applyCors(res)
    try {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204
        res.end()
        return
      }

      let filePath: string
      try {
        filePath = resolveLedgerPath(req.url || LEDGER_API)
      } catch (error) {
        res.statusCode = 400
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Bad path' }))
        return
      }

      if (req.method === 'GET') {
        const current = readLedgerFile(filePath)
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('X-Ledger-Revision', String(current.revision))
        res.end(current.body)
        return
      }

      if (req.method === 'POST') {
        const body = await readRequestBody(req)
        const current = readLedgerFile(filePath)
        const expectedHeader = req.headers['if-match']
        const expected = Number.parseInt(String(expectedHeader ?? '0').trim(), 10) || 0
        if (expected !== current.revision) {
          res.statusCode = 409
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('X-Ledger-Revision', String(current.revision))
          res.end(current.body)
          return
        }
        const next = current.revision + 1
        writeLedgerFile(filePath, next, body)
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('X-Ledger-Revision', String(next))
        res.end(body)
        return
      }

      res.statusCode = 405
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'Use GET or POST.' }))
    } catch (error) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Ledger error' }))
    }
  }

  return {
    name: 'team-stock-ledger',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith(LEDGER_API)) return next()
        void middleware(req, res)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url || !req.url.startsWith(LEDGER_API)) return next()
        void middleware(req, res)
      })
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    teamStockLedgerPlugin(),
  ],
  server: {
    watch: {
      // Build/deployment outputs live inside the project. Watching them made
      // the dev server reload the page while a new EXE was being packaged.
      ignored: ['**/dist/**', '**/LED_Calculator_Offline/**', '**/*.exe'],
    },
  },
})
