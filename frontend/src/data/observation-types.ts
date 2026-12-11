export type ObservationStatus = 'loading' | 'failed' | 'claimed' | 'ready' | 'confirmed' | 'ended'

export type ChunkStatus = 'loading' | 'ok' | 'failed'

export type RouteSegment = {
  name: string
  start: number
  finish: number
  label: string
}

export type ObservationResult = {
  pageId: string
  pageLabel: string
  visible: boolean
  routeTitle: string
  segments: RouteSegment[]
  capturedAt: number
  /** 仅供查看的历史结果会带上归属说明。 */
  outcome?: string
}

export type ObservationRound = {
  id: string
  receiptId: string
  createdAt: number
  updatedAt: number
  status: ObservationStatus
  chunkStatus: ChunkStatus
  startedByPageId: string
  startedByPageLabel: string
  ownerPageId: string | null
  ownerPageLabel: string | null
  ownerClaimedAt: number | null
  failureAt?: number
  failureReason?: string
  /** 原回执上唯一的可比较结果。 */
  result: ObservationResult | null
  /** 仍可查看、但不占用原回执的其他结果。 */
  others: ObservationResult[]
  confirmedAt: number | null
  confirmedByPageId: string | null
  endedAt: number | null
  endedBy: string | null
}

export type ObservationStore = {
  version: number
  nextReceipt: number
  rounds: Record<string, ObservationRound>
}
