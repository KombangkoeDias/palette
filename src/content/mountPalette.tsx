import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App, type AppProps } from './App';
import { createShadowMount } from '../utils/dom';

/** The first React commit replaces the opening input in the same shadow root. */
export function mountPalette(props: AppProps = {}, container = createShadowMount().container): void {
  const root = createRoot(container);
  flushSync(() => {
    root.render(
      <StrictMode>
        <App {...props} />
      </StrictMode>,
    );
  });
}
