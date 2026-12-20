import { createShadowMount, setOverlayVisible } from '../utils/dom';
import { PALETTE_OPEN_ATTR } from './constants';

export interface OpeningPalette {
  container: HTMLElement;
  input: HTMLInputElement;
  dismiss: () => void;
}

/** A native input can accept typing and paste before the first dynamic import resolves. */
export function showOpeningPalette(onClose: () => void): OpeningPalette {
  const { container, shadowRoot } = createShadowMount();
  const backdrop = document.createElement('div');
  backdrop.className = 'palette-backdrop';
  backdrop.addEventListener('mousedown', (event) => {
    if (event.target === backdrop) onClose();
  });

  const panel = document.createElement('div');
  panel.className = 'palette-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', 'Palette');

  const search = document.createElement('div');
  search.className = 'palette-search';
  const input = document.createElement('input');
  input.className = 'palette-search__input';
  input.placeholder = 'Search tabs…';
  input.setAttribute('aria-label', input.placeholder);
  input.autocomplete = 'off';
  input.spellcheck = false;
  search.append(input);

  const loading = document.createElement('div');
  loading.className = 'palette-empty';
  loading.textContent = 'Loading tabs…';
  panel.append(search, loading);
  backdrop.append(panel);
  container.append(backdrop);
  document.documentElement.setAttribute(PALETTE_OPEN_ATTR, '');
  setOverlayVisible(true);
  input.focus({ preventScroll: true });

  return {
    container,
    input,
    dismiss(): void {
      document.documentElement.removeAttribute(PALETTE_OPEN_ATTR);
      setOverlayVisible(false);
      shadowRoot.host.remove();
    },
  };
}
