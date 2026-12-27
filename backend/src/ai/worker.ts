import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type { Pool } from 'pg'
import { allows, boardAccess } from '../boards/access.ts'
import { type Context, type JobKind, validateClusters, validateSummary } from './contracts.ts'
import { validateDiagram } from './diagram-contract.ts'
import { briefSections, validateBrief } from './brief-contract.ts'
import { type AiProvider, ProviderFailure } from './provider.ts'
import { validateCritique } from './critique.ts'

const timeoutMs = 90_000
const leaseSeconds = 105
type Claim = { id: string; board_id: string; requester_id: string; context: Context; attempt: number; lease_id: string; kind: JobKind }

export async function maintainAiJobs(db: Pool) {
  await db.query(`
    UPDATE ai_jobs SET status = 'failed', context = NULL, finished_at = clock_timestamp(),
      lease_id = NULL, lease_until = NULL,
      error_code = CASE WHEN status = 'running' THEN 'worker_interrupted' ELSE 'queue_expired' END
    WHERE (status = 'running' AND lease_until <= clock_timestamp() AND
      (attempt = 3 OR created_at <= clock_timestamp() - INTERVAL '10 minutes'))
      OR (status = 'queued' AND created_at <= clock_timestamp() - INTERVAL '10 minutes')
  `)
  await db.query(`
    UPDATE ai_jobs SET status = 'queued', lease_id = NULL, lease_until = NULL,
      next_run_at = clock_timestamp(), error_code = 'worker_interrupted'
    WHERE status = 'running' AND lease_until <= clock_timestamp()
      AND attempt < 3 AND created_at > clock_timestamp() - INTERVAL '10 minutes'
  `)
  await db.query(`
    DELETE FROM ai_jobs WHERE id IN (
      SELECT id FROM ai_jobs WHERE finished_at <= clock_timestamp() - INTERVAL '7 days' LIMIT 200
    )
  `)
}

export async function claimAiJob(db: Pool) {
  const { rows: [job] } = await db.query<Claim>(`
    WITH candidate AS (
      SELECT id FROM ai_jobs WHERE status = 'queued' AND attempt < 3
        AND next_run_at <= clock_timestamp() AND created_at > clock_timestamp() - INTERVAL '10 minutes'
      ORDER BY next_run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE ai_jobs AS j SET status = 'running', attempt = j.attempt + 1, error_code = NULL,
      lease_id = $1, lease_until = clock_timestamp() + $2 * INTERVAL '1 second'
    FROM candidate WHERE j.id = candidate.id
    RETURNING j.id, j.board_id, j.requester_id, j.context, j.attempt, j.lease_id, j.kind
  `, [randomUUID(), leaseSeconds])
  return job
}

async function fail(db: Pool, job: Claim, code: string, retry = false) {
  const requeue = retry && job.attempt < 3
  await db.query(`
    UPDATE ai_jobs SET lease_id = NULL, lease_until = NULL, error_code = $3,
      status = CASE WHEN $4 THEN 'queued' ELSE 'failed' END,
      context = CASE WHEN $4 THEN context ELSE NULL END,
      finished_at = CASE WHEN $4 THEN NULL ELSE clock_timestamp() END,
      next_run_at = clock_timestamp() + $5 * INTERVAL '1 second'
    WHERE id = $1 AND lease_id = $2 AND lease_until > clock_timestamp()
  `, [job.id, job.lease_id, code, requeue, 2 ** job.attempt])
}

export async function runAiJob(db: Pool, provider: AiProvider, job: Claim, shutdown: AbortSignal, limitMs = timeoutMs) {
  const mayRun = async () => allows((await boardAccess(db, job.requester_id, job.board_id))?.role, 'editCanvas')
  if (shutdown.aborted) return
  if (!await mayRun()) return fail(db, job, 'access_changed')
  if (shutdown.aborted) return
  const timeout = AbortSignal.timeout(limitMs)
  const signal = AbortSignal.any([shutdown, timeout])
  let raw: unknown
  try {
    // Enforce the deadline even if a future provider implementation ignores its signal.
    raw = await new Promise((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      Promise.resolve().then(() => {
        signal.throwIfAborted()
        return provider.summarize(job.context, signal, job.kind)
      }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    })
  } catch (error) {
    if (shutdown.aborted) return
    const code = timeout.aborted ? 'timed_out' : error instanceof ProviderFailure ? error.code : 'provider_unavailable'
    return fail(db, job, code, code === 'timed_out' || code === 'provider_unavailable')
  }
  if (shutdown.aborted) return
  const brief = job.kind === 'summary' && job.context.brief_sources ? validateBrief(raw, job.context) : undefined
  const critique = job.kind === 'critique' ? validateCritique(raw, job.context) : undefined
  const result = brief !== undefined ? brief : job.kind === 'diagram' ? validateDiagram(raw)
    : job.kind === 'cluster' ? validateClusters(raw, job.context.objects.map(note => note.id))
      : critique !== undefined ? critique : validateSummary(raw, job.context)
  if (!result) return fail(db, job, 'invalid_output')
  if (!await mayRun()) return fail(db, job, 'access_changed')
  if (shutdown.aborted) return
  const cited = brief ? new Set(briefSections.flatMap(section => brief[section].flatMap(row => row.evidence.map(cite => cite.object_id))))
    : critique ? new Set(critique.findings.map(item => item.object_id)) : undefined
  const versions = cited ? JSON.stringify(Object.fromEntries([...cited].map(id => [id, job.context.brief_sources![id]]))) : null
  await db.query(`
    UPDATE ai_jobs SET status = 'completed', result = $3, context = NULL,
      finished_at = clock_timestamp(), lease_id = NULL, lease_until = NULL, source_version = COALESCE($4, source_version)
    WHERE id = $1 AND lease_id = $2 AND lease_until > clock_timestamp()
  `, [job.id, job.lease_id, job.kind !== 'summary' ? result : { ...result, scope: job.context.scope,
    included: job.context.objects.length, omitted: job.context.omitted, shortened: job.context.shortened }, versions])
}

export function startAiWorker(db: Pool, provider: AiProvider, onError: () => void) {
  const stop = new AbortController()
  let maintenanceAt = 0
  const done = (async () => {
    while (!stop.signal.aborted) {
      try {
        if (Date.now() >= maintenanceAt) {
          await maintainAiJobs(db)
          maintenanceAt = Date.now() + 5000
        }
        const job = stop.signal.aborted ? undefined : await claimAiJob(db)
        if (job) {
          await runAiJob(db, provider, job, stop.signal)
          continue
        }
      } catch { onError() }
      await delay(1000, undefined, { signal: stop.signal }).catch(() => {})
    }
  })()
  return async () => { stop.abort(); await done }
}
