export const observationViews = new Map([
  ['front', { label: '正视图', position: [0, 0, 220] }],
  ['left', { label: '左视图', position: [-220, 0, 0] }],
  ['right', { label: '右视图', position: [220, 0, 0] }],
  ['top', { label: '俯视图', position: [0, 220, .01] }],
  ['back', { label: '后视图', position: [0, 0, -220] }],
]);

export function normalizeObservationView(view) {
  if (observationViews.has(view)) return view;
  const isPoint = point => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite);
  if (isPoint(view?.position) && isPoint(view.target) && Number.isFinite(view.zoom) && view.zoom > 0) {
    const distance = Math.hypot(...view.position.map((coordinate, axis) => coordinate - view.target[axis]));
    if (Number.isFinite(distance) && distance > 0) return view;
  }
  return 'front';
}
