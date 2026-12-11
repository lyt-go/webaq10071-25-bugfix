// 北岭步道的三段观察路线。剖面分包（profile.js）和现场图册共用这一份真实数据。
export const ROUTE_TITLE = '北岭步道 · 三段观察路线';
export const SEGMENTS = [
  ['北坡', 116, 238],
  ['山脊', 238, 351],
  ['东谷', 351, 127],
];

export function segmentLabel([name, start, finish]) {
  return `${name}：${start} 至 ${finish} 米`;
}

export function segmentsAsData() {
  return SEGMENTS.map(([name, start, finish]) => ({
    name,
    start,
    finish,
    label: segmentLabel([name, start, finish]),
  }));
}

/** 原始呈现：容器里直接是一张有序列表，三段路线按顺序列出。 */
export function renderRouteList(container, segments) {
  const list = document.createElement('ol');
  for (const segment of segments) {
    const row = document.createElement('li');
    row.dataset.segment = segment.name;
    row.textContent = segment.label ?? segmentLabel([segment.name, segment.start, segment.finish]);
    list.append(row);
  }
  container.replaceChildren(list);
  return list;
}
