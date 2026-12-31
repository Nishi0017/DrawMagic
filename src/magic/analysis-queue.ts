import type { Sheet } from '../parchment/sheet.ts'
import type { AnalysisRequest, AnalysisResult } from '../recognition/protocol.ts'

interface Job {
  request: AnalysisRequest
  result?: AnalysisResult
  castId?: number
  sentSheet?: Sheet
}

export interface Cast {
  id: number
  sheet: Sheet
  status: 'pending' | 'ready' | 'error'
  analysis?: AnalysisResult
}

export function createAnalysisQueue(
  submit: (request: AnalysisRequest) => void,
  onUpdate: () => void,
  onCast: (cast: Cast, sentSheet: Sheet) => void,
) {
  let revision = 0
  let castId = 0
  let draft: Job | undefined
  let source: Sheet | undefined
  let active: Job | undefined
  let latest: Cast | undefined
  let failed = false
  let scheduled: ReturnType<typeof setTimeout> | undefined
  const pendingCasts: Job[] = []

  function schedule() {
    if (scheduled || active || failed) return
    scheduled = setTimeout(() => {
      scheduled = undefined
      if (active || failed) return
      active = pendingCasts.shift() ?? (draft?.result ? undefined : draft)
      if (active) submit(active.request)
    }, 0)
  }

  function makeJob(sheet: Sheet): Job {
    // Committed Stroke objects never change. Copy the list because edits can
    // push and pop strokes on the same Sheet before the worker is available.
    return { request: { revision: ++revision, sheet: { ...sheet, strokes: [...sheet.strokes] } } }
  }

  function finishCast(job: Job, result: AnalysisResult) {
    const id = job.castId!
    const analysis = {
      ...result,
      magic: {
        ...result.magic,
        spells: result.magic.spells.map(spell => ({ ...spell, id: `cast-${id}:${spell.id}` })),
      },
    }
    const cast: Cast = { id, sheet: job.request.sheet, status: 'ready', analysis }
    if (latest?.id === cast.id) latest = cast
    onCast(cast, job.sentSheet!)
  }

  return {
    get draft() { return draft?.result },
    get latestCast() { return latest },
    get state() {
      return failed ? 'error' as const : draft && !draft.result ? 'pending' as const : 'ready' as const
    },
    update(sheet?: Sheet) {
      source = sheet
      draft = sheet?.strokes.length ? makeJob(sheet) : undefined
      if (draft) schedule()
      onUpdate()
    },
    release(sheet: Sheet) {
      if (!sheet.strokes.length) return
      const matchingDraft = source === sheet && draft && draft.request.sheet.strokes.length === sheet.strokes.length
        && draft.request.sheet.strokes.every((stroke, i) => stroke === sheet.strokes[i])
      const job = matchingDraft && draft ? draft : makeJob(sheet)
      draft = undefined
      source = undefined
      job.castId = ++castId
      job.sentSheet = sheet
      latest = { id: castId, sheet: job.request.sheet, status: failed ? 'error' : 'pending' }
      if (!failed) {
        if (job.result) finishCast(job, job.result)
        else if (job !== active) pendingCasts.push(job)
        schedule()
      }
      onUpdate()
    },
    receive(result: AnalysisResult) {
      // A result from a stale or unrelated worker request cannot finalize a cast.
      if (active?.request.revision !== result.revision) return
      const job = active
      active = undefined
      if (job.castId !== undefined) finishCast(job, result)
      else if (job === draft) job.result = result
      schedule()
      onUpdate()
    },
    reset() {
      clearTimeout(scheduled)
      scheduled = undefined
      active = draft = undefined
      source = latest = undefined
      pendingCasts.length = 0
      castId = 0
      failed = false
      onUpdate()
    },
    fail() {
      failed = true
      active = undefined
      pendingCasts.length = 0
      if (latest?.status === 'pending') latest = { ...latest, status: 'error' }
      onUpdate()
    },
  }
}
