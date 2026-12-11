import type { ObservationResult, ObservationRound, ObservationStatus, ObservationStore } from './observation-types'

export type {
  ObservationResult,
  ObservationRound,
  ObservationStatus,
  ObservationStore,
} from './observation-types'

const STORAGE_KEY = 'load-timeline:observations'
const CHANNEL_NAME = 'load-timeline:observations'
const STORE_VERSION = 1

function emptyStore(): ObservationStore {
  return { version: STORE_VERSION, nextReceipt: 1, rounds: {} }
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readStore(): ObservationStore {
  if (!hasStorage()) return emptyStore()
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return emptyStore()
  try {
    const parsed = JSON.parse(raw) as Partial<ObservationStore>
    if (!parsed || typeof parsed !== 'object' || !parsed.rounds) return emptyStore()
    return {
      version: STORE_VERSION,
      nextReceipt: Number(parsed.nextReceipt) || 1,
      rounds: parsed.rounds,
    }
  } catch {
    return emptyStore()
  }
}

let channel: BroadcastChannel | null = null
function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (!channel) channel = new BroadcastChannel(CHANNEL_NAME)
  return channel
}

function writeStore(store: ObservationStore): void {
  if (!hasStorage()) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
  // 同一浏览器的其他标签页通过 BroadcastChannel 立即看到交接变化。
  try {
    getChannel()?.postMessage({ type: 'observations-changed', at: Date.now() })
  } catch {
    /* noop */
  }
}

function touch(round: ObservationRound): void {
  round.updatedAt = Date.now()
}

function newRoundId(): string {
  const random = Math.random().toString(36).slice(2, 8)
  return `obs-${Date.now().toString(36)}-${random}`
}

function receiptFor(store: ObservationStore): string {
  const number = Math.max(1, Number(store.nextReceipt) || 1)
  store.nextReceipt = number + 1
  return `OBS-${String(number).padStart(4, '0')}`
}

export function observationStorageKey(): string {
  return STORAGE_KEY
}

export function listObservationRounds(): ObservationRound[] {
  const store = readStore()
  return Object.values(store.rounds).sort((a, b) => b.createdAt - a.createdAt)
}

export function getObservationRound(roundId: string): ObservationRound | null {
  const store = readStore()
  return store.rounds[roundId] ?? null
}

export function createObservationRound(options: {
  pageId: string
  pageLabel: string
  roundId?: string
}): ObservationRound {
  const store = readStore()
  if (options.roundId && store.rounds[options.roundId]) {
    return store.rounds[options.roundId]
  }
  const now = Date.now()
  const round: ObservationRound = {
    id: options.roundId || newRoundId(),
    receiptId: receiptFor(store),
    createdAt: now,
    updatedAt: now,
    status: 'loading',
    chunkStatus: 'loading',
    startedByPageId: options.pageId,
    startedByPageLabel: options.pageLabel,
    ownerPageId: null,
    ownerPageLabel: null,
    ownerClaimedAt: null,
    result: null,
    others: [],
    confirmedAt: null,
    confirmedByPageId: null,
    endedAt: null,
    endedBy: null,
  }
  store.rounds[round.id] = round
  writeStore(store)
  return round
}

export function noteObservationFailure(roundId: string, reason: string): ObservationRound | null {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) return null
  round.chunkStatus = 'failed'
  round.failureAt = Date.now()
  round.failureReason = reason
  if (round.status !== 'ended' && round.status !== 'confirmed' && !round.result) {
    round.status = 'failed'
  }
  touch(round)
  writeStore(store)
  return round
}

export function noteObservationLoading(roundId: string): ObservationRound | null {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) return null
  round.chunkStatus = 'loading'
  touch(round)
  writeStore(store)
  return round
}

export function noteObservationChunkReady(roundId: string): ObservationRound | null {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) return null
  round.chunkStatus = 'ok'
  if (round.status === 'failed' && !round.result) {
    round.status = round.ownerPageId ? 'claimed' : 'ready'
  }
  touch(round)
  writeStore(store)
  return round
}

export type ClaimResult = {
  ok: boolean
  message: string
  round: ObservationRound | null
}

export function claimObservationRound(
  roundId: string,
  pageId: string,
  pageLabel: string,
): ClaimResult {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) {
    return { ok: false, message: `没有找到编号为 ${roundId} 的观察轮次`, round: null }
  }
  if (round.status === 'ended') {
    return { ok: false, message: `第 ${round.receiptId} 轮已结束，不能再次接手`, round }
  }
  if (round.status === 'confirmed') {
    return { ok: false, message: `第 ${round.receiptId} 轮已确认完成，不能再次接手`, round }
  }
  if (round.ownerPageId && round.ownerPageId !== pageId) {
    // 同一轮只能有一处「接手」；其他页面可以继续查看，但不能抢占原回执的归属。
    return {
      ok: false,
      message: `第 ${round.receiptId} 轮已由页面 ${round.ownerPageLabel} 接手，本页结果仍可核对但不占用原回执`,
      round,
    }
  }
  round.ownerPageId = pageId
  round.ownerPageLabel = pageLabel
  round.ownerClaimedAt = Date.now()
  if (round.status === 'failed' || round.status === 'loading') {
    round.status = 'claimed'
  }
  touch(round)
  writeStore(store)
  return { ok: true, message: `已接手 ${round.receiptId} 的观察`, round }
}

function sameResult(a: ObservationResult, b: ObservationResult): boolean {
  return a.pageId === b.pageId
}

/** 同一页面的结果只留最新一份，避免重复展示同一份回执的多次快照。 */
function keepAside(round: ObservationRound, result: ObservationResult, outcome: string): void {
  round.others = round.others.filter((item) => item.pageId !== result.pageId)
  round.others.push({ ...result, outcome })
}

/**
 * 只保留一个「可比较结果」挂在原回执上。
 * 已经接手的页面优先；页面可见的结果优先于后台结果；其余落入仅供查看的 others。
 */
export function recordObservationResult(
  roundId: string,
  result: ObservationResult,
): { ok: boolean; accepted: boolean; outcome: string; round: ObservationRound | null } {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) {
    return { ok: false, accepted: false, outcome: 'missing', round: null }
  }

  if (round.status === 'ended' || round.status === 'confirmed') {
    const outcome = round.status === 'ended' ? 'late-after-end' : 'late-after-confirm'
    keepAside(round, result, outcome)
    touch(round)
    writeStore(store)
    return {
      ok: false,
      accepted: false,
      outcome,
      round,
    }
  }

  const current = round.result

  if (!current) {
    // 原回执还没有结果：先到的一份成为唯一可比较结果。
    round.result = { ...result }
    round.status = 'ready'
    touch(round)
    writeStore(store)
    return { ok: true, accepted: true, outcome: 'first-result', round }
  }

  const isOwner = round.ownerPageId === result.pageId
  const currentIsOwner = round.ownerPageId === current.pageId
  if (isOwner && !currentIsOwner) {
    // 接手页面开始显示路线，原回执归属转到它名下；旧结果保留可查。
    keepAside(round, current, 'superseded')
    round.result = { ...result }
    round.status = 'ready'
    touch(round)
    writeStore(store)
    return { ok: true, accepted: true, outcome: 'owner-result', round }
  }

  if (!currentIsOwner && result.visible && !current.visible) {
    // 没有接手页面时，可见页面的结果优先于后台结果。
    keepAside(round, current, 'superseded')
    round.result = { ...result }
    round.status = 'ready'
    touch(round)
    writeStore(store)
    return { ok: true, accepted: true, outcome: 'visible-result', round }
  }

  if (sameResult(current, result)) {
    // 同一页面重复显示：刷新这份可比较结果，不额外留存快照。
    round.result = { ...result }
    round.status = 'ready'
    touch(round)
    writeStore(store)
    return { ok: true, accepted: true, outcome: 'refreshed', round }
  }

  keepAside(round, result, 'duplicate')
  touch(round)
  writeStore(store)
  return { ok: true, accepted: false, outcome: 'duplicate', round }
}

export type ConfirmObservationResult = {
  ok: boolean
  message: string
  round: ObservationRound | null
  winner: ObservationResult | null
}

export function confirmObservationRound(roundId: string): ConfirmObservationResult {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) {
    return { ok: false, message: `没有找到编号为 ${roundId} 的观察轮次`, round: null, winner: null }
  }
  if (round.status === 'ended') {
    return { ok: false, message: `第 ${round.receiptId} 轮已结束，没有可确认的成功结果`, round, winner: null }
  }
  if (round.status === 'confirmed') {
    return {
      ok: true,
      message: `原回执 ${round.receiptId} 已确认，由页面 ${round.result?.pageLabel ?? round.confirmedByPageId} 完成继续`,
      round,
      winner: round.result,
    }
  }
  if (!round.result) {
    return { ok: false, message: `第 ${round.receiptId} 轮还没有可比较的剖面结果`, round, winner: null }
  }
  const winner = round.result
  round.status = 'confirmed'
  round.confirmedAt = Date.now()
  round.confirmedByPageId = winner.pageId
  touch(round)
  writeStore(store)
  const visibility = winner.visible ? '可见页面' : '后台页面'
  return {
    ok: true,
    message: `原回执 ${round.receiptId} 已确认，由${visibility} ${winner.pageLabel} 完成继续，路线共 ${winner.segments.length} 段`,
    round,
    winner,
  }
}

export function endObservationRound(roundId: string): ConfirmObservationResult {
  const store = readStore()
  const round = store.rounds[roundId]
  if (!round) {
    return { ok: false, message: `没有找到编号为 ${roundId} 的观察轮次`, round: null, winner: null }
  }
  if (round.status === 'ended') {
    return { ok: true, message: `第 ${round.receiptId} 轮已经结束`, round, winner: null }
  }
  if (round.status === 'confirmed') {
    return { ok: false, message: `第 ${round.receiptId} 轮已确认完成，不能再结束`, round, winner: null }
  }
  if (round.result) {
    keepAside(round, round.result, 'ended')
    round.result = null
  }
  round.status = 'ended'
  round.endedAt = Date.now()
  round.endedBy = 'workbench'
  touch(round)
  writeStore(store)
  return {
    ok: true,
    message: `第 ${round.receiptId} 轮已结束，迟到的剖面只作查看，不会成为成功实测`,
    round,
    winner: null,
  }
}

export function observationStatusLabel(status: ObservationStatus): string {
  switch (status) {
    case 'loading':
      return '观察中'
    case 'failed':
      return '分包中断 · 可继续'
    case 'claimed':
      return '已接手 · 观察中'
    case 'ready':
      return '待确认'
    case 'confirmed':
      return '已确认'
    case 'ended':
      return '已结束'
    default:
      return status
  }
}

export function chunkStatusLabel(status: ObservationRound['chunkStatus']): string {
  if (status === 'failed') return '分包中断'
  if (status === 'ok') return '分包已就绪'
  return '分包加载中'
}

export function resultOutcomeLabel(outcome: string | undefined): string {
  switch (outcome) {
    case 'superseded':
      return '已被接手页面替换'
    case 'duplicate':
      return '重复结果，仅供查看'
    case 'late-after-end':
      return '本轮已结束，仅供查看'
    case 'late-after-confirm':
      return '本轮已确认，仅供查看'
    case 'ended':
      return '随本轮结束留存，仅供查看'
    default:
      return '仅供查看'
  }
}

export function subscribeObservations(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener()
  }
  window.addEventListener('storage', onStorage)

  let bc: BroadcastChannel | null = null
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(CHANNEL_NAME)
      bc.onmessage = () => listener()
    }
  } catch {
    bc = null
  }

  // 兜底：某些浏览器不会把同一窗口内其它标签的写入派发成 storage 事件。
  const timer = window.setInterval(listener, 400)
  return () => {
    window.removeEventListener('storage', onStorage)
    window.clearInterval(timer)
    try {
      bc?.close()
    } catch {
      /* noop */
    }
  }
}
