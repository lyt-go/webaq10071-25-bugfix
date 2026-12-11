import { ROUTE_TITLE, segmentsAsData, renderRouteList } from './route.js';
import {
  claimObservationRound,
  createObservationRound,
  noteObservationChunkReady,
  noteObservationFailure,
  noteObservationLoading,
  recordObservationResult,
  subscribeObservations,
  getObservationRound,
  observationStatusLabel,
} from './src/data/observations.ts';

const openButton = document.querySelector('#open');
const statusBox = document.querySelector('#observation-status');
const profileBox = document.querySelector('#profile');

/** 每个标签页一个稳定身份；?page= 可显式指定，便于值班人核对「实际由哪个可见页面接手」。 */
function pageIdFromLocation() {
  const named = new URLSearchParams(location.search).get('page');
  if (named) return named;
  // window.name 在同一标签页刷新后保持不变，而新开 / 复制出来的标签是空的，
  // 这样每个可见页面都有独立、可核对的标识，不会被误当成已接手的页面。
  if (window.name.startsWith('desk-page:')) {
    return window.name.slice('desk-page:'.length);
  }
  const generated = `desk-${Math.random().toString(36).slice(2, 8)}`;
  window.name = `desk-page:${generated}`;
  return generated;
}

const pageId = pageIdFromLocation();
const pageLabel =
  new URLSearchParams(location.search).get('label') ||
  new URLSearchParams(location.search).get('page') ||
  pageId;

let roundId = new URLSearchParams(location.search).get('observation');
const isHandoff = new URLSearchParams(location.search).get('continue') === '1';
let lastRenderedRound = null;
let renderAttempt = 0;

function persistRoundToUrl(id) {
  const params = new URLSearchParams(location.search);
  if (params.get('observation') === id) return;
  params.set('observation', id);
  history.replaceState(null, '', `${location.pathname}?${params.toString()}`);
}

function hasRequestedRound() {
  return Boolean(roundId && getObservationRound(roundId));
}

function currentResultForPage(round) {
  if (!round) return null;
  if (round.result && round.result.pageId === pageId) return round.result;
  return round.others.find((item) => item.pageId === pageId) ?? null;
}

function clearStatus() {
  statusBox.replaceChildren();
}

function showInterruptedNotice(round) {
  const existing = statusBox.querySelector('[data-testid="observation-failed"]');
  if (existing && existing.dataset.roundId === round.id) return;
  clearStatus();
  const notice = document.createElement('div');
  notice.className = 'notice error';
  notice.dataset.testid = 'observation-failed';
  notice.dataset.roundId = round.id;
  notice.dataset.receipt = round.receiptId;

  const title = document.createElement('strong');
  title.textContent = '沿线剖面的分包响应中断，本次测量还没有完成';
  notice.append(title);

  const text = document.createElement('div');
  text.textContent = `第 ${round.receiptId} 轮观察仍保留，可以从工作台打开同一轮的继续入口，或在此重试；原回执 ${round.receiptId} 不会重复占用。`;
  notice.append(text);

  const actions = document.createElement('div');
  actions.className = 'actions';

  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'primary';
  retry.id = 'retry-open';
  retry.dataset.testid = 'retry-profile';
  retry.textContent = '重试加载剖面';
  // 浏览器会缓存失败的动态 import，重试时用同一地址重新发起文档加载，确保分包请求真的重发。
  retry.addEventListener('click', () => location.reload());
  actions.append(retry);

  const workspace = document.createElement('a');
  workspace.href = `/timeline?observation=${encodeURIComponent(round.id)}`;
  workspace.dataset.testid = 'open-continue-in-workbench';
  workspace.textContent = '从工作台打开同一轮继续入口';
  actions.append(workspace);

  notice.append(actions);

  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = `页面 ${pageLabel} ｜ 分包中断 ｜ ${new Date(round.failureAt || Date.now()).toLocaleTimeString('zh-CN')}`;
  notice.append(meta);

  statusBox.append(notice);
}

function showClaimedNotice(round) {
  clearStatus();
  if (!round.ownerPageId || round.ownerPageId === pageId) return;
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.dataset.testid = 'observation-claimed-elsewhere';
  const title = document.createElement('strong');
  title.textContent = `第 ${round.receiptId} 轮已由另一个页面接手`;
  notice.append(title);
  const text = document.createElement('div');
  text.textContent = `接手页面：${round.ownerPageLabel}。本页只作查看，不会占用原回执。`;
  notice.append(text);

  // 已接手的原轮仍在进行中：本页的观察保持可恢复。
  if (round.status !== 'ended' && round.status !== 'confirmed') {
    const actions = document.createElement('div');
    actions.className = 'actions';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.dataset.testid = 'retry-profile';
    retry.textContent = '恢复本页观察';
    retry.addEventListener('click', () => runOpen({ retry: true }));
    actions.append(retry);
    notice.append(actions);
  }

  statusBox.append(notice);
}

function showEndedNotice(round, lateResult) {
  clearStatus();
  const notice = document.createElement('div');
  notice.className = 'notice error';
  notice.dataset.testid = 'observation-ended';
  const title = document.createElement('strong');
  title.textContent = `第 ${round.receiptId} 轮已经结束`;
  notice.append(title);
  const text = document.createElement('div');
  text.textContent = lateResult
    ? '迟到的剖面只作查看，不会让本轮再次成为成功实测。'
    : '本轮已结束，不能再次接手。';
  notice.append(text);
  statusBox.append(notice);
}

function showConfirmedNotice(round) {
  clearStatus();
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.dataset.testid = 'observation-confirmed';
  const title = document.createElement('strong');
  title.textContent = `第 ${round.receiptId} 轮已确认完成`;
  notice.append(title);
  const text = document.createElement('div');
  text.textContent = `完成继续的页面：${round.result?.pageLabel ?? round.confirmedByPageId}。`;
  notice.append(text);
  statusBox.append(notice);
}

function renderRoute(round, result, source) {
  if (!result) {
    profileBox.replaceChildren();
    return;
  }
  // 正常呈现：直接是容器里的一张有序列表，三段路线按顺序列出，不额外包一层。
  const list = renderRouteList(profileBox, result.segments);
  list.dataset.testid = 'route-profile';
  list.dataset.roundId = round.id;
  list.dataset.receipt = round.receiptId;
  list.dataset.page = result.pageLabel;

  if (round.status === 'ended' || round.status === 'confirmed') {
    const tag = document.createElement('p');
    tag.className = 'meta';
    tag.dataset.testid = 'route-outcome';
    tag.textContent =
      source === 'others'
        ? '本页结果仍可核对，但不占用原回执。'
        : '原回执上的可比较结果。';
    profileBox.append(tag);
  }
}

function renderCurrentRound(round) {
  lastRenderedRound = round;
  if (!round) {
    clearStatus();
    profileBox.replaceChildren();
    return;
  }
  const claimedElsewhere = !!round.ownerPageId && round.ownerPageId !== pageId;
  if (round.status === 'ended') {
    const lateResult = currentResultForPage(round);
    showEndedNotice(round, Boolean(lateResult));
    renderRoute(round, lateResult, 'others');
    return;
  }
  if (round.status === 'confirmed') {
    const own = currentResultForPage(round);
    showConfirmedNotice(round);
    // 优先核对本页自己画过的那份；原回执的归属由确认信息说明。
    if (own) {
      renderRoute(round, own, own.pageId === round.result?.pageId ? 'result' : 'others');
    } else if (round.result) {
      renderRoute(round, round.result, 'others');
    }
    return;
  }
  if (round.status === 'failed' && !round.result && !claimedElsewhere) {
    showInterruptedNotice(round);
    profileBox.replaceChildren();
    return;
  }
  if (round.status === 'failed' && !round.result && claimedElsewhere) {
    showClaimedNotice(round);
    profileBox.replaceChildren();
    return;
  }
  if (claimedElsewhere) {
    showClaimedNotice(round);
  }
  // 只显示本页真实画过的三段路线；看不到别人的结果时保持空白，避免误导。
  const own = currentResultForPage(round);
  if (own) {
    const isReceipt = round.result?.pageId === pageId;
    renderRoute(round, own, isReceipt ? 'result' : 'others');
  } else {
    profileBox.replaceChildren();
  }
}

function makeRoundId() {
  const random = Math.random().toString(36).slice(2, 8);
  return `obs-${Date.now().toString(36)}-${random}`;
}

function captureResult(staging) {
  // 记录分包真正画出来的路线，而不是另抄一份常量：
  // 值班人核对到的就是这次观察实际画过的内容。
  const drawn = [...staging.querySelectorAll('li')].map((row) => ({
    name: row.dataset.segment || row.textContent || '',
    label: row.textContent || '',
  }));
  return {
    pageId,
    pageLabel,
    visible: document.visibilityState !== 'hidden',
    routeTitle: ROUTE_TITLE,
    segments: drawn.length ? drawn : segmentsAsData(),
    capturedAt: Date.now(),
    outcome: 'owner-result',
  };
}

async function loadProfileChunk(round) {
  noteObservationLoading(round.id);
  // 分包：第一次请求可能被网络中断（动态 import 的 chunk 响应中断）。
  return import('./profile.js');
}

function publishResult(round, staging) {
  const result = captureResult(staging);
  const response = recordObservationResult(round.id, result);
  if (!response.round) return;
  // 接手页面「开始显示路线」时，旧图册可能同时重新拿到分包；
  // 原回执只保留一个可比较结果，另一份仍可查但不占用回执。
  if (response.round.status === 'ended') {
    renderCurrentRound(response.round);
    return;
  }
  const owned = response.round.result?.pageId === pageId
  renderRoute(response.round, result, owned ? 'result' : 'others')
  if (response.accepted && owned) {
    clearStatus();
  } else {
    const notice = document.createElement('div');
    notice.className = 'notice';
    notice.dataset.testid = 'observation-secondary';
    notice.textContent = `第 ${round.receiptId} 轮的原回执已由 ${response.round.result?.pageLabel ?? '其他页面'} 占用，本页结果仍可核对。`;
    statusBox.replaceChildren(notice);
  }
}

async function runOpen({ retry = false } = {}) {
  if (!hasRequestedRound()) {
    const round = createObservationRound({
      pageId,
      pageLabel,
      roundId: roundId || makeRoundId(),
    });
    roundId = round.id;
    persistRoundToUrl(round.id);
  } else if (retry) {
    const round = getObservationRound(roundId);
    if (round && round.status !== 'ended' && round.status !== 'confirmed') {
      claimObservationRound(round.id, pageId, pageLabel);
    }
  }

  const round = getObservationRound(roundId);
  if (!round) {
    clearStatus();
    profileBox.replaceChildren();
    return;
  }
  if (round.status === 'ended') {
    // 不再加载分包：本轮已结束，迟到的剖面只作查看。
    renderCurrentRound(round);
    return;
  }
  if (round.status === 'confirmed') {
    renderCurrentRound(round);
    return;
  }

  renderAttempt += 1;
  const attempt = renderAttempt;

  if (!retry && round.status === 'failed' && round.result) {
    // 分包重新可用，且原回执已有结果：直接恢复显示，不重复加载。
    renderCurrentRound(round);
    return;
  }
  if (!retry && round.status === 'failed' && round.ownerPageId && round.ownerPageId !== pageId) {
    // 本页没有接手这一轮；已接手的原轮由其他可见页面继续，本页只作查看。
    renderCurrentRound(round);
    return;
  }
  if (!retry && round.status === 'failed' && round.others.some((item) => item.pageId === pageId)) {
    // 本页之前已经画过路线：重新打开时直接恢复那份结果。
    renderCurrentRound(round);
    return;
  }

  noteObservationLoading(round.id);

  try {
    const module = await loadProfileChunk(round);
    if (attempt !== renderAttempt) return;
    noteObservationChunkReady(round.id);

    const latest = getObservationRound(round.id);
    if (!latest || latest.status === 'ended') {
      if (latest) renderCurrentRound(latest);
      return;
    }
    if (latest.status === 'confirmed') {
      renderCurrentRound(latest);
      return;
    }

    const { renderProfile } = module;
    const staging = document.createElement('div');
    if (typeof renderProfile === 'function') {
      renderProfile(staging);
    }
    if (!staging.querySelector('li')) {
      throw new Error('剖面分包没有返回路线内容');
    }

    publishResult(latest, staging);

    // 若本页不是原回执的归属页面，仍显示自己画出的路线以供核对，但明确说明不占用回执。
    const after = getObservationRound(round.id);
    if (after && after.ownerPageId && after.ownerPageId !== pageId && after.result?.pageId !== pageId) {
      showClaimedNotice(after);
    }
  } catch (error) {
    if (attempt !== renderAttempt) return;
    const reason = error instanceof Error ? error.message : String(error);
    const failed = noteObservationFailure(round.id, reason);
    if (failed) {
      // 只有本轮尚无可比较结果时才提示中断；已有结果的迟到失败不覆盖原观察。
      if (!failed.result) {
        showInterruptedNotice(failed);
        profileBox.replaceChildren();
      } else {
        renderCurrentRound(failed);
      }
    }
  }
}

openButton?.addEventListener('click', () => {
  void runOpen();
});

// 同一轮观察被其它标签页接手 / 结束 / 确认时，本页及时收敛。
subscribeObservations(() => {
  if (!roundId) return;
  const round = getObservationRound(roundId);
  if (!round) return;
  const statusChanged =
    !lastRenderedRound ||
    lastRenderedRound.status !== round.status ||
    lastRenderedRound.ownerPageId !== round.ownerPageId ||
    lastRenderedRound.result !== round.result;
  if (statusChanged) {
    renderCurrentRound(round);
  }
});

// 深链：从工作台打开同一轮继续入口时，本页直接开始接手观察。
// 只有工作台签发的 ?continue=1 链接才算「接手」；普通打开（含旧标签刷新）只恢复本页观察。
if (hasRequestedRound()) {
  if (isHandoff) {
    // 工作台签发的继续入口：本页接手这一轮，成为「实际完成继续」的可见页面。
    claimObservationRound(roundId, pageId, pageLabel);
  }
  void runOpen({ retry: false });
} else if (roundId) {
  const round = getObservationRound(roundId);
  if (round) {
    renderCurrentRound(round);
  }
}

// 值班人只关闭未接手的标签时，不影响已接手的原轮；
// 已接手的标签关闭也保留已经取得的结果。这里不需要做任何写操作。
export { observationStatusLabel };
