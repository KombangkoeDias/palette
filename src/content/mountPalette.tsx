import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App, type BootstrapEvent } from './App';
import { createShadowMount } from '../utils/dom';
import paletteCss from '../styles/palette.css?inline';

/** Mounts the palette overlay (shadow root + content-script App). */
export function mountPalette(initialEvents?: readonly BootstrapEvent[]): void {
  const { container } = createShadowMount(paletteCss);
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <StrictMode>
        <App initialEvents={initialEvents} />
      </StrictMode>,
    );
  });
}
