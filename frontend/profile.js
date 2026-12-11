import { renderRouteList, segmentsAsData } from './route.js';

// 剖面分包：被 desk.js 动态 import。渲染结果保持为容器内的一张有序列表，三段路线按顺序列出。
export function renderProfile(container) {
  return renderRouteList(container, segmentsAsData());
}
