<template>
  <section v-if="available" class="observation-panel" data-testid="observation-panel">
    <header class="observation-head">
      <div>
        <h3>沿线剖面观察交接</h3>
        <p>同一份原回执只保留一个可比较结果；其他结果仍可核对，记录在案。</p>
      </div>
      <button class="btn ghost" type="button" data-testid="observation-refresh" @click="reload">
        刷新交接状态
      </button>
    </header>

    <p v-if="!rounds.length" class="observation-empty" data-testid="observation-empty">
      暂无观察轮次。可在图册点击「查看沿线剖面」开始观察。
    </p>

    <article
      v-for="round in rounds"
      :key="round.id"
      class="observation-card"
      :data-testid="`observation-round-${round.id}`"
      :data-status="round.status"
      :data-owner="round.ownerPageId || ''"
    >
      <div class="observation-line">
        <strong>{{ round.receiptId }}</strong>
        <span class="observation-badge">{{ statusLabel(round.status) }}</span>
        <span class="observation-meta">发起页面：{{ round.startedByPageLabel }}</span>
        <span class="observation-meta">分包：{{ chunkLabel(round.chunkStatus) }}</span>
        <span class="observation-meta" data-testid="observation-owner">
          接手页面：{{ round.ownerPageLabel || '尚未接手' }}
        </span>
      </div>

      <div class="observation-actions">
        <a
          v-if="canContinue(round)"
          class="btn primary observation-link"
          :data-testid="`observation-continue-${round.id}`"
          :href="continueHref(round)"
          target="_blank"
          rel="noopener"
        >
          {{ round.ownerPageId ? '打开同一轮继续入口' : '接手并继续观察' }}
        </a>
        <a
          v-if="!round.ownerPageId && canContinue(round)"
          class="btn ghost observation-link"
          data-testid="observation-open-round"
          :href="`/desk.html?observation=${encodeURIComponent(round.id)}`"
          target="_blank"
          rel="noopener"
        >
          打开本轮图册
        </a>
        <button
          v-if="canConfirm(round)"
          class="btn"
          type="button"
          :data-testid="`observation-confirm-${round.id}`"
          @click="confirmRound(round)"
        >
          确认原回执
        </button>
        <button
          v-if="canEnd(round)"
          class="btn"
          type="button"
          :data-testid="`observation-end-${round.id}`"
          @click="endRound(round)"
        >
          结束本轮
        </button>
      </div>

      <p v-if="round.status === 'confirmed' && round.result" class="observation-result" data-testid="observation-winner">
        实际由页面 <b>{{ round.result.pageLabel }}</b>（{{ round.result.visible ? '可见页面' : '后台页面' }}）完成了继续，
        原回执 {{ round.receiptId }} 归属该页面的剖面结果。
      </p>
      <p v-else-if="round.status === 'ended'" class="observation-result" data-testid="observation-winner">
        本轮已结束，迟到的剖面只作查看，不会成为成功实测。
      </p>
      <p v-else-if="round.result" class="observation-result" data-testid="observation-winner">
        当前可比较结果来自页面 <b>{{ round.result.pageLabel }}</b>（{{ round.result.visible ? '可见页面' : '后台页面' }}）。
      </p>

      <details
        v-if="round.result || round.others.length"
        class="observation-results"
        :data-testid="`observation-results-${round.id}`"
      >
        <summary>可核对结果（{{ (round.result ? 1 : 0) + round.others.length }} 份）</summary>
        <ul>
          <li v-if="round.result" :data-testid="`observation-result-${round.id}-${round.result.pageId}`">
            <b>{{ round.result.pageLabel }}</b> ｜ {{ round.result.segments.length }} 段路线 ｜ 占用原回执
          </li>
          <li v-for="item in round.others" :key="`${item.pageId}-${item.capturedAt}`" :data-testid="`observation-other-${round.id}-${item.pageId}`">
            <b>{{ item.pageLabel }}</b> ｜ {{ item.segments.length }} 段路线 ｜ {{ outcomeLabel(item.outcome) }}
          </li>
        </ul>
      </details>

      <p v-if="messageFor(round.id)" class="observation-message" :data-testid="`observation-message-${round.id}`">
        {{ messageFor(round.id) }}
      </p>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import {
  chunkStatusLabel,
  confirmObservationRound,
  endObservationRound,
  listObservationRounds,
  observationStatusLabel,
  resultOutcomeLabel,
  subscribeObservations,
  type ObservationRound,
} from '@/data/observations'

const props = defineProps<{ moduleKey: string }>()
const available = computed(() => props.moduleKey === 'timeline')
const rounds = ref<ObservationRound[]>([])
const messages = ref<Record<string, string>>({})

function reload() {
  rounds.value = listObservationRounds()
}

function statusLabel(status: ObservationRound['status']) {
  return observationStatusLabel(status)
}

function chunkLabel(status: ObservationRound['chunkStatus']) {
  return chunkStatusLabel(status)
}

function outcomeLabel(outcome?: string) {
  return resultOutcomeLabel(outcome)
}

function canContinue(round: ObservationRound) {
  return round.status !== 'ended' && round.status !== 'confirmed'
}

function canConfirm(round: ObservationRound) {
  return round.status !== 'ended' && round.status !== 'confirmed' && !!round.result
}

function canEnd(round: ObservationRound) {
  return round.status !== 'ended' && round.status !== 'confirmed'
}

function continueHref(round: ObservationRound) {
  return `/desk.html?observation=${encodeURIComponent(round.id)}&continue=1`
}

function messageFor(id: string) {
  return messages.value[id] ?? ''
}

function confirmRound(round: ObservationRound) {
  const result = confirmObservationRound(round.id)
  messages.value = { ...messages.value, [round.id]: result.message }
  reload()
}

function endRound(round: ObservationRound) {
  const result = endObservationRound(round.id)
  messages.value = { ...messages.value, [round.id]: result.message }
  reload()
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  reload()
  unsubscribe = subscribeObservations(reload)
})

onBeforeUnmount(() => {
  unsubscribe?.()
})
</script>

<style scoped>
.observation-panel {
  margin: 0 0 16px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
}
.observation-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
}
.observation-head h3 {
  margin: 0;
  font-size: 15px;
}
.observation-head p,
.observation-empty {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
}
.observation-card {
  margin-top: 12px;
  border-top: 1px solid #eef1f5;
  padding-top: 10px;
}
.observation-line {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  font-size: 13px;
}
.observation-badge {
  background: #eef4ff;
  color: #1f6feb;
  border-radius: 999px;
  padding: 1px 8px;
  font-size: 12px;
}
.observation-meta {
  color: var(--muted);
  font-size: 12px;
}
.observation-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
  align-items: center;
}
.observation-link {
  text-decoration: none;
  display: inline-block;
}
.observation-result {
  margin: 8px 0 0;
  font-size: 13px;
}
.observation-results {
  margin-top: 8px;
  font-size: 12px;
  color: var(--muted);
}
.observation-results ul {
  margin: 6px 0 0;
  padding-left: 18px;
}
.observation-message {
  margin: 6px 0 0;
  font-size: 12px;
  color: #b42318;
}
</style>
