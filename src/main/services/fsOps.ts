import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import type { ErrorInfo } from '@shared/types'

export interface PathHash {
  size: number
  hash: string
}

export interface TreeEntry {
  name: string
  type: 'file' | 'dir' | 'symlink'
  size?: number
  hash?: string
  target?: string
  entries?: TreeEntry[]
}

export interface TreeHashResult extends PathHash {
  manifest: TreeEntry
}

export type ProgressFn = (copied: number, total: number) => void

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.lstat(p)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw err
  }
}

export async function parentDevice(p: string): Promise<number> {
  let dir = p
  // 找到最近的已存在父目录并返回其所在设备号
  for (;;) {
    try {
      const st = await fsp.stat(dir)
      if (st.isDirectory()) return st.dev
      dir = path.dirname(dir)
    } catch {
      const parent = path.dirname(dir)
      if (parent === dir) throw new Error(`Cannot stat parent of ${p}`)
      dir = parent
    }
  }
}

export async function isSameDevice(a: string, b: string): Promise<boolean> {
  const devA = await parentDevice(path.dirname(a))
  const devB = await parentDevice(path.dirname(b))
  return devA === devB
}

export async function freeBytes(dir: string): Promise<number> {
  try {
    const st = await fsp.statfs(dir)
    return Number(st.bavail) * Number(st.bsize)
  } catch {
    return Number.MAX_SAFE_INTEGER
  }
}

export async function computePathSize(target: string): Promise<number> {
  let total = 0
  async function walk(p: string): Promise<void> {
    const st = await fsp.lstat(p)
    if (st.isSymbolicLink()) return
    if (st.isFile()) {
      total += st.size
      return
    }
    if (st.isDirectory()) {
      const names = await fsp.readdir(p)
      for (const name of names) await walk(path.join(p, name))
    }
  }
  await walk(target)
  return total
}

/** 生成不覆盖已有文件的唯一路径：name (1).ext / name (2).ext */
export async function uniquePath(dir: string, name: string, isDir: boolean): Promise<string> {
  const first = path.join(dir, name)
  if (!(await pathExists(first))) return first
  const parsed = isDir ? { name, ext: '' } : { name: path.basename(name, path.extname(name)), ext: path.extname(name) }
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${parsed.name} (${i})${parsed.ext}`)
    if (!(await pathExists(candidate))) return candidate
  }
  throw Object.assign(new Error('无法生成唯一文件名'), { code: 'ENAME_CONFLICT' })
}

function makeHash(): ReturnType<typeof createHash> {
  return createHash('sha256')
}

export async function hashFile(filePath: string, onProgress?: ProgressFn): Promise<PathHash> {
  const st = await fsp.stat(filePath)
  const hash = makeHash()
  const rs = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })
  let read = 0
  try {
    for await (const chunk of rs) {
      const buf = chunk as Buffer
      hash.update(buf)
      read += buf.length
      onProgress?.(read, st.size)
    }
  } finally {
    rs.destroy()
  }
  if (read !== st.size) {
    throw Object.assign(new Error(`读取字节数与文件大小不一致: ${filePath}`), { code: 'SHORT_READ' })
  }
  return { size: read, hash: hash.digest('hex') }
}

export async function copyFileWithHash(src: string, dst: string, onProgress?: ProgressFn): Promise<PathHash> {
  const st = await fsp.stat(src)
  await fsp.mkdir(path.dirname(dst), { recursive: true })
  const hash = makeHash()
  const rs = fs.createReadStream(src, { highWaterMark: 1024 * 1024 })
  const ws = fs.createWriteStream(dst, { flags: 'wx' })
  let copied = 0
  const closeWs = (): Promise<void> =>
    new Promise((resolve, reject) => {
      if (ws.closed) return resolve()
      ws.once('close', () => resolve())
      ws.once('error', reject)
      ws.destroy()
    })
  try {
    for await (const chunk of rs) {
      const buf = chunk as Buffer
      hash.update(buf)
      copied += buf.length
      if (!ws.write(buf)) {
        await new Promise<void>((resolve, reject) => {
          ws.once('drain', resolve)
          ws.once('error', reject)
        })
      }
      onProgress?.(copied, st.size)
    }
    await new Promise<void>((resolve, reject) => {
      ws.end((err?: Error | null) => (err ? reject(err) : resolve()))
    })
  } catch (err) {
    rs.destroy()
    ws.destroy()
    await closeWs().catch(() => undefined)
    throw err
  }
  if (copied !== st.size) {
    throw Object.assign(new Error(`复制字节数与源文件大小不一致: ${src}`), { code: 'SHORT_COPY' })
  }
  // 保留权限与修改时间（失败不致命）
  await fsp.chmod(dst, st.mode).catch(() => undefined)
  await fsp.utimes(dst, st.atime, st.mtime).catch(() => undefined)
  return { size: copied, hash: hash.digest('hex') }
}

function manifestDigest(manifest: Omit<TreeEntry, 'name'>): string {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
}

async function hashTreeInternal(p: string, onProgress?: ProgressFn): Promise<TreeHashResult> {
  const st = await fsp.lstat(p)
  if (st.isSymbolicLink()) {
    const target = await fsp.readlink(p)
    const manifest: TreeEntry = { name: path.basename(p), type: 'symlink', target }
    return { size: 0, hash: manifestDigest(manifest), manifest }
  }
  if (st.isFile()) {
    const { size, hash } = await hashFile(p, onProgress)
    const manifest: TreeEntry = { name: path.basename(p), type: 'file', size, hash }
    return { size, hash: manifestDigest(manifest), manifest }
  }
  if (st.isDirectory()) {
    const names = (await fsp.readdir(p)).sort()
    const entries: TreeEntry[] = []
    let size = 0
    for (const name of names) {
      const child = await hashTreeInternal(path.join(p, name), onProgress)
      entries.push(child.manifest)
      size += child.size
    }
    const manifest: TreeEntry = { name: path.basename(p), type: 'dir', entries }
    return { size, hash: manifestDigest(manifest), manifest }
  }
  throw Object.assign(new Error(`不支持的文件类型: ${p}`), { code: 'UNSUPPORTED_TYPE' })
}

export async function copyTreeWithHash(src: string, dst: string, onProgress?: ProgressFn): Promise<TreeHashResult> {
  const st = await fsp.lstat(src)
  if (st.isSymbolicLink()) {
    const target = await fsp.readlink(src)
    await fsp.symlink(target, dst)
    const manifest: TreeEntry = { name: path.basename(src), type: 'symlink', target }
    return { size: 0, hash: manifestDigest(manifest), manifest }
  }
  if (st.isFile()) {
    const { size, hash } = await copyFileWithHash(src, dst, onProgress)
    const manifest: TreeEntry = { name: path.basename(src), type: 'file', size, hash }
    return { size, hash: manifestDigest(manifest), manifest }
  }
  if (st.isDirectory()) {
    await fsp.mkdir(dst, { recursive: true })
    const names = (await fsp.readdir(src)).sort()
    const entries: TreeEntry[] = []
    let size = 0
    for (const name of names) {
      const child = await copyTreeWithHash(path.join(src, name), path.join(dst, name), onProgress)
      entries.push(child.manifest)
      size += child.size
    }
    const manifest: TreeEntry = { name: path.basename(src), type: 'dir', entries }
    await fsp.chmod(dst, st.mode).catch(() => undefined)
    return { size, hash: manifestDigest(manifest), manifest }
  }
  throw Object.assign(new Error(`不支持的文件类型: ${src}`), { code: 'UNSUPPORTED_TYPE' })
}

export async function verifyTree(source: string, target: string): Promise<boolean> {
  try {
    const [a, b] = await Promise.all([hashTreeInternal(source), hashTreeInternal(target)])
    // 根名称可能不同（归档重命名），比较结构与内容而非根名
    const strip = (e: TreeEntry): Omit<TreeEntry, 'name'> => {
      const { name: _name, ...rest } = e
      return rest
    }
    return manifestDigest(strip(a.manifest)) === manifestDigest(strip(b.manifest))
  } catch {
    return false
  }
}

export async function removePath(p: string): Promise<void> {
  await fsp.rm(p, { recursive: true, force: true, maxRetries: 3 })
}

export function mapFileError(err: unknown, contextPath?: string): ErrorInfo {
  const e = err as NodeJS.ErrnoException
  const code = e?.code ?? 'UNKNOWN'
  const suffix = contextPath ? `：${contextPath}` : ''
  switch (code) {
    case 'ENOSPC':
      return { code: 'DISK_FULL', message: `目标磁盘空间不足${suffix}` }
    case 'EACCES':
    case 'EPERM':
      return { code: 'PERMISSION_DENIED', message: `权限不足或文件被占用${suffix}` }
    case 'EBUSY':
      return { code: 'FILE_BUSY', message: `文件正在被占用${suffix}` }
    case 'ENOENT':
      return { code: 'NOT_FOUND', message: `文件不存在${suffix}` }
    case 'EROFS':
      return { code: 'READ_ONLY', message: `目标为只读磁盘${suffix}` }
    case 'ENAMETOOLONG':
      return { code: 'NAME_TOO_LONG', message: `文件路径过长${suffix}` }
    case 'SHORT_COPY':
    case 'SHORT_READ':
      return { code: 'IO_ERROR', message: `读取/写入不完整${suffix}` }
    default:
      return { code: 'IO_ERROR', message: `${e?.message ?? '文件操作失败'}${suffix}` }
  }
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}
