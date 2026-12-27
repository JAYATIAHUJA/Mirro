import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'

function run(file: string, args: string[], timeout: number) {
  return new Promise<void>((resolve, reject) => {
    // On Windows the server launched by pg_ctl may keep inherited pipe handles.
    // Wait for the controller's exit, not for the last descendant's handles.
    const child = spawn(file, args, { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`${file} timed out`))
    }, timeout)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(`${file} exited with code ${code}`))
    })
  })
}

async function loopbackPort() {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', resolve)
  })
  const address = probe.address()
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  if (!address || typeof address === 'string') throw new Error('No loopback port')
  return address.port
}

export async function startPostgres() {
  const bin = process.env.MIRRO_PG_BIN
  if (!bin || !isAbsolute(bin)) throw new Error('Set MIRRO_PG_BIN to the absolute PostgreSQL bin directory')
  const executable = (name: string) => join(bin, process.platform === 'win32' ? `${name}.exe` : name)
  const port = await loopbackPort()
  const work = await mkdtemp(join(tmpdir(), 'mirro-pg-durability-'))
  const data = join(work, 'data')
  const pw = join(work, 'password')
  const log = join(work, 'postgres.log')
  const password = randomBytes(32).toString('hex')
  const timeout = 55_000
  let started = false
  const stop = () => run(executable('pg_ctl'), ['-D', data, '-m', 'fast', '-w', '-t', '10', 'stop'], timeout)
  const remove = () => rm(work, { recursive: true, force: true, maxRetries: 4 })
  try {
    await writeFile(pw, `${password}\n`, { mode: 0o600, flag: 'wx' })
    // Skip flushing the throwaway initial template; the running database below
    // still has fsync and full_page_writes on for every tested transaction.
    await run(executable('initdb'), [
      '-D', data, '-U', 'mirro_test', '--auth=scram-sha-256', `--pwfile=${pw}`, '--no-locale', '--encoding=UTF8', '--no-sync',
    ], timeout)
    await rm(pw)
    await run(executable('pg_ctl'), [
      '-D', data, '-l', log, '-o', `-h 127.0.0.1 -p ${port} -c unix_socket_directories= -c fsync=on -c full_page_writes=on`,
      '-w', '-t', '25', 'start',
    ], timeout)
    started = true
    return {
      env: { MIRRO_PG_PORT: String(port), MIRRO_PG_PASSWORD: password },
      async stop() {
        await stop()
        await remove()
      },
    }
  } catch (error) {
    const serverLog = await readFile(log, 'utf8').catch(() => '')
    if (started || serverLog) await stop().catch(() => {})
    await remove()
    throw new Error(`Disposable PostgreSQL startup failed: ${(error as Error).message}${serverLog ? `\n${serverLog}` : ''}`, { cause: error })
  }
}
