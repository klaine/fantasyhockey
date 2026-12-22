// The few browser globals the game touches at construction time. Must be imported before any game module.
const g = globalThis as any;

const context2d = new Proxy(
  {},
  {
    get: (_t, key) => {
      if (key === 'getImageData' || key === 'createImageData') {
        return (_x: number, _y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      }
      if (key === 'measureText') return () => ({ width: 10 });
      return () => ({ addColorStop: () => undefined });
    },
    set: () => true,
  }
);

function element(): any {
  return {
    width: 1,
    height: 1,
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    getContext: () => context2d,
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    append() {},
    appendChild() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
  };
}

g.window = g;
g.self = g;
g.innerWidth = 1280;
g.innerHeight = 720;
g.addEventListener = () => undefined;
g.removeEventListener = () => undefined;
g.matchMedia = () => ({ matches: false, addEventListener() {} });
g.document = { ...element(), body: element(), createElement: element, createElementNS: element, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null };
g.localStorage = { getItem: () => null, setItem: () => undefined };
Object.defineProperty(g, 'navigator', { value: { maxTouchPoints: 0, getGamepads: () => [], userAgent: 'node' }, configurable: true });

export {};
