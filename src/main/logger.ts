import * as fs from 'node:fs'
import * as path from 'node:path'

export class Logger {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
    } catch {
      // ignore
    }
  }

  private write(level: string, message: string, meta?: unknown): void {
    const ts = new Date().toISOString()
    let line = `[${ts}] [${level}] ${message}`
    if (meta !== undefined) {
      try {
        line += ` ${typeof meta === 'string' ? meta : JSON.stringify(meta)}`
      } catch {
        line += ' [unserializable meta]'
      }
    }
    console.log(line)
    try {
      fs.appendFileSync(this.filePath, line + '\n')
    } catch {
      // ignore
    }
  }

  info(message: string, meta?: unknown): void {
    this.write('INFO', message, meta)
  }

  warn(message: string, meta?: unknown): void {
    this.write('WARN', message, meta)
  }

  error(message: string, meta?: unknown): void {
    this.write('ERROR', message, meta)
  }
}
