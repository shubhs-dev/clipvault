import '@testing-library/jest-dom/vitest'

// jsdom has no matchMedia; the sidebar asks it whether this is a phone. A desktop width.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

// Nor pointer capture, which a toast takes when pressed.
Element.prototype.setPointerCapture ??= () => {}
