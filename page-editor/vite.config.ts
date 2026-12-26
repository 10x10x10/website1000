import { createHash, randomUUID } from 'crypto'
import fs from 'fs'
import { isIP } from 'net'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { basename, resolve, sep } from 'path'
import { z } from 'zod'

const rootDir = resolve(__dirname, '..')
const projectSrc = resolve(rootDir, 'src')
const contentDir = resolve(rootDir, 'content')

type ContentSchema = typeof import('../shared/src/lib/treeSchema')

// How to save. These fields come with the project in the same request, but are never written to the file.
const SaveOptionsSchema = z.object({
  sourceFileName: z.string().optional(),
  // Hash of the file the editor started from. Without it, the save may only create a new file.
  baseHash: z.string().optional(),
  // Set after the user agreed to replace whatever is on disk now.
  overwrite: z.boolean().optional(),
})

// Zod returns fields in schema order. Keep the order of the input, so saving does not reorder the file.
function keepFieldOrder(parsed: unknown, input: unknown): unknown {
  if (Array.isArray(parsed) && Array.isArray(input)) {
    return parsed.map((item, index) => keepFieldOrder(item, input[index]))
  }
  if (typeof parsed !== 'object' || parsed === null || typeof input !== 'object' || input === null) {
    return parsed
  }
  const fields = parsed as Record<string, unknown>
  const source = input as Record<string, unknown>
  return Object.fromEntries(Object.keys(source)
    .filter((key) => Object.hasOwn(fields, key))
    .map((key) => [key, keepFieldOrder(fields[key], source[key])]))
}

function createProjectApiMiddleware(loadContentSchema: () => Promise<ContentSchema>) {
  const contentProjectsDir = resolve(rootDir, 'content/projects')
  const apiPrefix = '/api/projects'

  const normalizeProjectName = (value: string) => {
    const name = value.trim()
    if (!name || name !== basename(name)) {
      return null
    }

    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      return null
    }

    return name
  }

  const getProjectFilePath = (name: string) => resolve(contentProjectsDir, `${name}.json`)

  const hashContent = (content: string) => createHash('sha256').update(content).digest('hex')

  // Requests must come from the editor page itself. A foreign domain name here means DNS rebinding.
  const isTrustedRequest = (req: import('http').IncomingMessage) => {
    const parseUrl = (value: string) => {
      try {
        return new URL(value)
      } catch {
        return null
      }
    }

    const host = parseUrl(`http://${req.headers.host ?? ''}`)
    if (!host) return false

    const hostname = host.hostname.replace(/^\[|\]$/g, '')
    if (hostname !== 'localhost' && !hostname.endsWith('.localhost') && isIP(hostname) === 0) {
      return false
    }

    return req.headers.origin === undefined || parseUrl(req.headers.origin)?.host === host.host
  }

  // File names that differ only in case are the same file on macOS and Windows.
  const findProjectOnDisk = async (name: string) => {
    const entries = await fs.promises.readdir(contentProjectsDir)
    const files = entries.filter((entry) => entry.toLowerCase() === `${name}.json`.toLowerCase())
    const fileName = files.find((entry) => entry === `${name}.json`) ?? files[0]
    return fileName ? fileName.replace(/\.json$/i, '') : null
  }

  // Write to a temporary file first, so a failed save never leaves a half-written project.
  const writeProjectFile = async (filePath: string, content: string, mustBeNew: boolean) => {
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`
    try {
      await fs.promises.writeFile(temporaryPath, content, { encoding: 'utf-8', flag: 'wx' })
      if (mustBeNew) {
        // Unlike rename, link fails when the target exists.
        await fs.promises.link(temporaryPath, filePath)
      } else {
        await fs.promises.rename(temporaryPath, filePath)
      }
    } finally {
      await fs.promises.rm(temporaryPath, { force: true })
    }
  }

  const readRequestBody = async (req: import('http').IncomingMessage) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    }
    const text = Buffer.concat(chunks).toString('utf-8')
    if (!text) {
      throw new Error('Empty body')
    }
    return JSON.parse(text)
  }

  const sendJson = (res: import('http').ServerResponse, status: number, value: unknown) => {
    const body = JSON.stringify(value)
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Content-Length', Buffer.byteLength(body, 'utf-8'))
    res.end(body)
  }

  return async (req: import('http').IncomingMessage, res: import('http').ServerResponse, next: () => void) => {
    const requestUrl = req.url || ''
    const url = new URL(requestUrl, 'http://localhost')

    if (!url.pathname.startsWith(apiPrefix)) {
      return next()
    }

    const tail = url.pathname.slice(apiPrefix.length).replace(/^\/|\/$/g, '')
    const pathParts = tail ? tail.split('/') : []

    const sendError = (status: number, message: string, issues?: ReturnType<ContentSchema['getContentIssues']>) =>
      sendJson(res, status, { message, issues })

    if (!isTrustedRequest(req)) {
      return sendError(403, 'Requests are only accepted from the local page editor')
    }

    try {
      if (req.method === 'GET' && pathParts.length === 0) {
        const entries = await fs.promises.readdir(contentProjectsDir, { withFileTypes: true }).catch((error) => {
          if (error.code === 'ENOENT') {
            return [] as fs.Dirent[]
          }
          throw error
        })
        const files = entries
          .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
          .map((entry) => entry.name.replace(/\.json$/, ''))
          .sort()
        return sendJson(res, 200, files.map((name) => ({ name })))
      }

      if (pathParts.length !== 1) {
        return sendError(404, 'Not found')
      }

      const projectName = normalizeProjectName(pathParts[0])
      if (!projectName) {
        return sendError(400, 'Invalid project name')
      }

      const projectPath = getProjectFilePath(projectName)
      if (!projectPath.startsWith(`${contentProjectsDir}${sep}`)) {
        return sendError(403, 'Forbidden')
      }

      if (req.method === 'GET') {
        const file = await fs.promises.readFile(projectPath, 'utf-8').catch((error) => {
          if (error.code === 'ENOENT') {
            return null
          }
          throw error
        })

        if (file === null) {
          return sendError(404, 'Project not found')
        }

        let parsed: unknown
        try {
          parsed = JSON.parse(file)
        } catch {
          return sendError(500, 'Unable to parse project file')
        }

        const { safeParseProjectContent, getContentIssues } = await loadContentSchema()
        const validation = safeParseProjectContent(parsed)
        if (!validation.success) {
          return sendError(500, 'Invalid project content on disk', getContentIssues(validation.error))
        }
        return sendJson(res, 200, {
          ...keepFieldOrder(validation.data, parsed) as typeof validation.data,
          contentHash: hashContent(file),
        })
      }

      if (req.method === 'PUT') {
        let body: unknown
        try {
          body = await readRequestBody(req)
        } catch (error) {
          return sendError(400, error instanceof Error ? error.message : 'Invalid request body')
        }

        const { safeParseProjectContent, getContentIssues } = await loadContentSchema()
        const options = SaveOptionsSchema.safeParse(body)
        if (!options.success) {
          return sendError(400, 'Invalid project JSON', getContentIssues(options.error))
        }

        const { sourceFileName, baseHash, overwrite } = options.data
        const saveFileName = sourceFileName ? normalizeProjectName(sourceFileName) : projectName
        if (!saveFileName) {
          return sendError(400, 'Invalid source file name', [{
            path: 'sourceFileName',
            message: 'Only letters, numbers, hyphens, and underscores are allowed',
          }])
        }

        const validation = safeParseProjectContent(body)
        if (!validation.success) {
          return sendError(400, 'Invalid project JSON', getContentIssues(validation.error))
        }

        await fs.promises.mkdir(contentProjectsDir, { recursive: true })
        const existingName = await findProjectOnDisk(saveFileName)
        const savePath = getProjectFilePath(existingName ?? saveFileName)
        if (!savePath.startsWith(`${contentProjectsDir}${sep}`)) {
          return sendError(403, 'Forbidden')
        }

        if (!overwrite) {
          if (baseHash === undefined && existingName !== null) {
            return sendError(409, `${existingName}.json already exists.`)
          }
          if (baseHash !== undefined && existingName === null) {
            return sendError(409, `${saveFileName}.json was deleted or renamed on disk after it was opened here.`)
          }
          if (baseHash !== undefined && hashContent(await fs.promises.readFile(savePath, 'utf-8')) !== baseHash) {
            return sendError(409, `${existingName}.json was changed on disk after it was opened here.`)
          }
        }

        const content = `${JSON.stringify(keepFieldOrder(validation.data, body), null, 2)}\n`
        try {
          await writeProjectFile(savePath, content, existingName === null)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            return sendError(409, `${saveFileName}.json already exists.`)
          }
          throw error
        }
        return sendJson(res, 200, { message: 'Saved', contentHash: hashContent(content) })
      }

      return sendError(405, 'Method not allowed')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Internal server error'
      return sendError(500, message)
    }
  }
}

const projectApiPlugin: Plugin = {
  name: 'project-api-plugin',
  configureServer(server) {
    // Load the website's own schema through Vite. A normal import would make every shared component
    // a dependency of this config, and editing one would restart the server and reload the editor.
    const schemaPath = resolve(rootDir, 'shared/src/lib/treeSchema.ts')
    server.middlewares.use(createProjectApiMiddleware(() => server.ssrLoadModule(schemaPath) as Promise<ContentSchema>))
  },
}

export default defineConfig({
  plugins: [react(), projectApiPlugin],
  server: {
    host: 'localhost',
    port: 5175,
    fs: {
      allow: [rootDir, projectSrc, contentDir],
    },
  },
  resolve: {
    alias: [
      { find: '@shared', replacement: resolve(rootDir, 'shared/src') },
      { find: '@editor', replacement: resolve(__dirname, 'src') },
    ],
  },
})
