import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import type { AutoCloseSettings, Hotkey, PaletteKeyAction, Settings } from '../types/settings';
import { parseMacSlotCount, type MacHelperStatus } from '../types/mac';
import { sendRpc } from '../services/messaging';
import {
  defaultSettings,
  defaultWhitelistHotkey,
  getSettings,
  isValidHotkey,
  matchesHotkey,
  onSettingsChanged,
  parseDuplicateUrlWhitelistText,
  setSettings as saveSettings,
} from '../services/settings';
import { HotkeyRecorder } from './HotkeyRecorder';
import logoUrl from './logo.png';

type Status = 'idle' | 'saved' | 'invalid';

const PALETTE_ACTIONS: { id: PaletteKeyAction; label: string }[] = [
  { id: 'navigateDown', label: 'Move selection down' },
  { id: 'navigateUp', label: 'Move selection up' },
  { id: 'first', label: 'Jump to first result' },
  { id: 'last', label: 'Jump to last result' },
  { id: 'select', label: 'Switch to selected tab' },
  { id: 'selectAlt', label: 'Move selected tab to current window' },
  { id: 'close', label: 'Close palette' },
];

export function Options(): ReactElement {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [whitelistText, setWhitelistText] = useState('');
  const [whitelistFocused, setWhitelistFocused] = useState(false);
  const [status, setStatus] = useState<Status>('idle');
  const [macStatus, setMacStatus] = useState<MacHelperStatus>({
    connected: false,
    trusted: false,
    slots: [],
    displays: [],
  });

  useEffect(() => {
    getSettings()
      .then((loaded) => {
        setSettings(loaded);
        setWhitelistText(loaded.duplicateUrlWhitelist.join('\n'));
      })
      .catch((error: unknown) => {
        console.error('[Palette] failed to load settings', error);
      });
  }, []);

  useEffect(() => {
    return onSettingsChanged((next) => {
      setSettings((prev) => ({ ...prev, duplicateUrlWhitelist: next.duplicateUrlWhitelist }));
      if (!whitelistFocused) {
        setWhitelistText(next.duplicateUrlWhitelist.join('\n'));
      }
    });
  }, [whitelistFocused]);

  useEffect(() => {
    const whitelistHotkey = defaultWhitelistHotkey();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!matchesHotkey(event, whitelistHotkey) || event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      void sendRpc({ type: 'WHITELIST_CURRENT_TAB_URL' }).catch((error: unknown) => {
        console.error('[Palette] failed to whitelist current tab URL', error);
      });
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
    };
  }, []);

  const persistWhitelist = useCallback((text: string) => {
    const duplicateUrlWhitelist = parseDuplicateUrlWhitelistText(text);
    setWhitelistText(duplicateUrlWhitelist.join('\n'));
    void getSettings()
      .then((current) => saveSettings({ ...current, duplicateUrlWhitelist }))
      .then(() => {
        setSettings((prev) => ({ ...prev, duplicateUrlWhitelist }));
      })
      .catch((error: unknown) => {
        console.error('[Palette] failed to save URL whitelist', error);
      });
  }, []);

  useEffect(() => {
    const refresh = (): void => {
      void sendRpc({ type: 'GET_MAC_HELPER_STATUS' })
        .then(setMacStatus)
        .catch((error: unknown) => {
          console.error('[Palette] failed to read Mac helper status', error);
        });
    };
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  const updateToggle = useCallback((toggleHotkey: Hotkey) => {
    setSettings((prev) => ({ ...prev, toggleHotkey }));
    setStatus('idle');
  }, []);

  const updateKey = useCallback((action: PaletteKeyAction, hotkey: Hotkey) => {
    setSettings((prev) => ({ ...prev, keymap: { ...prev.keymap, [action]: hotkey } }));
    setStatus('idle');
  }, []);

  const updateNavigationHotkey = useCallback(
    (
      field: keyof Pick<
        Settings,
        'backHotkey' | 'forwardHotkey' | 'groupBackHotkey' | 'groupForwardHotkey'
      >,
      hotkey: Hotkey,
    ) => {
      setSettings((prev) => ({ ...prev, [field]: hotkey }));
      setStatus('idle');
    },
    [],
  );

  const updateAutoClose = (patch: Partial<AutoCloseSettings>): void => {
    setSettings((prev) => ({ ...prev, autoClose: { ...prev.autoClose, ...patch } }));
    setStatus('idle');
  };

  const save = useCallback(() => {
    const toggleOk = isValidHotkey(settings.toggleHotkey, { requireModifier: true });
    const groupToggleOk = isValidHotkey(settings.toggleGroupHotkey, { requireModifier: true });
    const backOk = isValidHotkey(settings.backHotkey, { requireModifier: true });
    const forwardOk = isValidHotkey(settings.forwardHotkey, { requireModifier: true });
    const groupBackOk = isValidHotkey(settings.groupBackHotkey, { requireModifier: true });
    const groupForwardOk = isValidHotkey(settings.groupForwardHotkey, { requireModifier: true });
    const keysOk = PALETTE_ACTIONS.every((action) => isValidHotkey(settings.keymap[action.id]));
    const durationOk =
      Number.isFinite(settings.autoClose.duration) &&
      settings.autoClose.duration >= 1 &&
      settings.autoClose.duration <= 365000;
    if (
      !durationOk ||
      !toggleOk ||
      !groupToggleOk ||
      !backOk ||
      !forwardOk ||
      !groupBackOk ||
      !groupForwardOk ||
      !keysOk
    ) {
      setStatus('invalid');
      return;
    }
    const duplicateUrlWhitelist = parseDuplicateUrlWhitelistText(whitelistText);
    saveSettings({ ...settings, duplicateUrlWhitelist })
      .then(() => {
        setSettings((prev) => ({ ...prev, duplicateUrlWhitelist }));
        setWhitelistText(duplicateUrlWhitelist.join('\n'));
        setStatus('saved');
      })
      .catch((error: unknown) => {
        console.error('[Palette] failed to save settings', error);
      });
  }, [settings, whitelistText]);

  const reset = useCallback(() => {
    const next = defaultSettings();
    setSettings(next);
    setWhitelistText('');
    setStatus('idle');
    saveSettings(next)
      .then(() => {
        setStatus('saved');
      })
      .catch((error: unknown) => {
        console.error('[Palette] failed to reset settings', error);
      });
  }, []);

  const openBrowserShortcuts = useCallback(() => {
    void chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  }, []);

  const toggleInvalid = !isValidHotkey(settings.toggleHotkey, { requireModifier: true });

  return (
    <main className="opt">
      <header className="opt__header">
        <img
          className="opt__logo"
          src={logoUrl}
          alt="Palette logo"
          width={56}
          height={56}
          decoding="async"
        />
        <div>
          <h1 className="opt__title">Palette</h1>
          <p className="opt__subtitle">Keyboard-first tab switching</p>
        </div>
      </header>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Mac window slots</h2>
            <p className="opt__help">
              Cmd+number moves the focused window into a slot on each desktop. In Chrome or Brave,
              Ctrl+number moves only the current tab group into that slot, and replaces the
              browser&apos;s tab-number shortcut while Palette Mac is running. Choose 1 slot for the
              full display, 2 for left and right, 3 for left, middle, and right, or 4 for the four
              corners. Chrome and Brave each keep at most one window per slot and merge with the
              same browser if needed.
            </p>
          </div>
          <span className="opt__toggle-label">
            {macStatus.connected
              ? macStatus.trusted
                ? 'Ready'
                : 'Needs Accessibility'
              : 'Not connected'}
          </span>
        </div>
        {macStatus.displays.length > 0 ? (
          <ul className="opt__list">
            {macStatus.displays.map((display) => (
              <li className="opt__list-row" key={display.id}>
                <span className="opt__list-label">{display.name}</span>
                <select
                  className="opt__select"
                  aria-label={`${display.name} slots`}
                  value={display.slotCount}
                  onChange={(event) => {
                    const slotCount = parseMacSlotCount(Number(event.target.value));
                    void sendRpc({
                      type: 'SET_MAC_DISPLAY_SLOTS',
                      displayId: display.id,
                      slotCount,
                    })
                      .then(setMacStatus)
                      .catch((error: unknown) => {
                        console.error('[Palette] failed to save display slots', error);
                      });
                  }}
                >
                  <option value={1}>1 slot</option>
                  <option value={2}>2 slots</option>
                  <option value={3}>3 slots</option>
                  <option value={4}>4 slots</option>
                </select>
              </li>
            ))}
          </ul>
        ) : null}
        {macStatus.slots.length > 0 ? (
          <ul className="opt__list">
            {macStatus.slots.map((slot) => (
              <li className="opt__list-row" key={slot.number}>
                <span className="opt__list-label">{slot.label}</span>
                <span className="opt__chord">
                  Cmd+{slot.number} · Ctrl+{slot.number}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="opt__help" style={{ marginTop: 16 }}>
            From the Palette repo, run <code>npm run install:mac</code>, allow Accessibility for
            Palette Mac, then reload this extension.
          </p>
        )}
      </section>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Open palette (in-page)</h2>
            <p className="opt__help">
              Opens the palette on web pages. Needs a modifier (Ctrl, Alt, or Cmd) so it can&apos;t
              fire while typing.
            </p>
          </div>
          <HotkeyRecorder
            value={settings.toggleHotkey}
            onChange={updateToggle}
            invalid={toggleInvalid}
          />
        </div>
      </section>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Open palette in current group</h2>
            <p className="opt__help">
              Opens the palette filtered to tabs in the same native Chrome tab group as the current
              tab. Default: Cmd/Ctrl + Shift + J.
            </p>
          </div>
          <HotkeyRecorder
            value={settings.toggleGroupHotkey}
            onChange={(toggleGroupHotkey) => {
              setSettings((prev) => ({ ...prev, toggleGroupHotkey }));
              setStatus('idle');
            }}
            invalid={!isValidHotkey(settings.toggleGroupHotkey, { requireModifier: true })}
          />
        </div>
      </section>

      <section className="opt__card">
        <p className="opt__help">
          Walk the tab timeline without opening the palette. Needs a modifier so it can&apos;t fire
          while typing. On restricted pages (e.g. <code>chrome://</code>) where the in-page
          interceptor can&apos;t run, rebind the matching command at Chrome&apos;s shortcuts page.
        </p>
        <ul className="opt__list">
          <li className="opt__list-row">
            <span className="opt__list-label">Previous tab (all tabs)</span>
            <HotkeyRecorder
              value={settings.backHotkey}
              onChange={(hotkey) => {
                updateNavigationHotkey('backHotkey', hotkey);
              }}
              invalid={!isValidHotkey(settings.backHotkey, { requireModifier: true })}
            />
          </li>
          <li className="opt__list-row">
            <span className="opt__list-label">Next tab (all tabs)</span>
            <HotkeyRecorder
              value={settings.forwardHotkey}
              onChange={(hotkey) => {
                updateNavigationHotkey('forwardHotkey', hotkey);
              }}
              invalid={!isValidHotkey(settings.forwardHotkey, { requireModifier: true })}
            />
          </li>
          <li className="opt__list-row">
            <span className="opt__list-label">Previous tab (current group)</span>
            <HotkeyRecorder
              value={settings.groupBackHotkey}
              onChange={(hotkey) => {
                updateNavigationHotkey('groupBackHotkey', hotkey);
              }}
              invalid={!isValidHotkey(settings.groupBackHotkey, { requireModifier: true })}
            />
          </li>
          <li className="opt__list-row">
            <span className="opt__list-label">Next tab (current group)</span>
            <HotkeyRecorder
              value={settings.groupForwardHotkey}
              onChange={(hotkey) => {
                updateNavigationHotkey('groupForwardHotkey', hotkey);
              }}
              invalid={!isValidHotkey(settings.groupForwardHotkey, { requireModifier: true })}
            />
          </li>
        </ul>
      </section>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Reuse open tabs</h2>
            <p className="opt__help">
              Opening or searching for a URL that is already open keeps the new tab and closes the
              earlier one. Query parameters are ignored, so <code>/search?q=one</code> and{' '}
              <code>/search?q=two</code> count as the same page. A different path, such as{' '}
              <code>/search</code> versus the homepage, stays separate. Press <code>Cmd+O</code> (
              <code>Ctrl+O</code> on Windows/Linux) to allow more than one tab of the current page.
              That URL is saved here automatically.
            </p>
          </div>
        </div>
        <label className="opt__whitelist-label" htmlFor="duplicate-url-whitelist">
          Allow multiple tabs for these URLs (one per line)
        </label>
        <textarea
          id="duplicate-url-whitelist"
          className="opt__whitelist"
          rows={4}
          placeholder="https://example.com/page"
          value={whitelistText}
          onFocus={() => {
            setWhitelistFocused(true);
          }}
          onChange={(event) => {
            setWhitelistText(event.target.value);
          }}
          onBlur={(event) => {
            setWhitelistFocused(false);
            persistWhitelist(event.target.value);
          }}
        />
      </section>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Group tabs by domain</h2>
            <p className="opt__help">
              When a tab navigates to a site, place it in a native Chrome tab group labeled and
              colored by domain. If other tabs share the domain, move it into that domain&apos;s
              window and group them together.
            </p>
          </div>
          <label className="opt__toggle">
            <input
              type="checkbox"
              checked={settings.groupByDomain}
              onChange={(event) => {
                setSettings((prev) => ({ ...prev, groupByDomain: event.target.checked }));
                setStatus('idle');
              }}
            />
            <span className="opt__toggle-label">{settings.groupByDomain ? 'On' : 'Off'}</span>
          </label>
        </div>
      </section>

      <section className="opt__card">
        <div className="opt__row">
          <div>
            <h2 className="opt__heading">Automatically close inactive tabs</h2>
            <p className="opt__help">
              Starts when you switch away and resets when you return. Active tabs in every window
              and browser pages stay open. Checks run about once a minute while Chrome is running;
              time asleep counts. Timers restart after a browser restart.
            </p>
          </div>
          <label className="opt__toggle">
            <input
              type="checkbox"
              aria-label="Automatically close inactive tabs"
              checked={settings.autoClose.enabled}
              onChange={(event) => {
                updateAutoClose({ enabled: event.target.checked });
              }}
            />
            <span className="opt__toggle-label">{settings.autoClose.enabled ? 'On' : 'Off'}</span>
          </label>
        </div>
        <fieldset className="opt__auto-close" disabled={!settings.autoClose.enabled}>
          <div className="opt__timeout">
            <label htmlFor="auto-close-duration">Close after</label>
            <input
              id="auto-close-duration"
              type="number"
              min="1"
              max="365000"
              step="any"
              value={Number.isNaN(settings.autoClose.duration) ? '' : settings.autoClose.duration}
              onChange={(event) => {
                updateAutoClose({ duration: event.target.valueAsNumber });
              }}
            />
            <select
              aria-label="Inactivity time unit"
              value={settings.autoClose.unit}
              onChange={(event) => {
                updateAutoClose({ unit: event.target.value as AutoCloseSettings['unit'] });
              }}
            >
              <option value="minutes">minutes</option>
              <option value="hours">hours</option>
              <option value="days">days</option>
            </select>
          </div>
          <label className="opt__toggle">
            <input
              type="checkbox"
              checked={settings.autoClose.excludePinned}
              onChange={(event) => {
                updateAutoClose({ excludePinned: event.target.checked });
              }}
            />
            <span className="opt__toggle-label">Keep pinned tabs</span>
          </label>
          <label className="opt__toggle">
            <input
              type="checkbox"
              checked={settings.autoClose.excludeAudible}
              onChange={(event) => {
                updateAutoClose({ excludeAudible: event.target.checked });
              }}
            />
            <span className="opt__toggle-label">Keep tabs playing audio</span>
          </label>
          <label htmlFor="auto-close-domains">Keep these websites (one domain per line)</label>
          <textarea
            id="auto-close-domains"
            rows={3}
            placeholder="example.com"
            value={settings.autoClose.excludedDomains.join('\n')}
            onChange={(event) => {
              updateAutoClose({ excludedDomains: event.target.value.split('\n') });
            }}
          />
          <p className="opt__help">
            Domain exclusions also cover subdomains. Automatically closing a tab may discard unsaved
            work.
          </p>
        </fieldset>
      </section>

      <section className="opt__card">
        <p className="opt__help">
          These keys work while the palette is open. Named keys (arrows, Enter, Esc…) can be used on
          their own; letters need a modifier.
        </p>
        <ul className="opt__list">
          {PALETTE_ACTIONS.map((action) => (
            <li className="opt__list-row" key={action.id}>
              <span className="opt__list-label">{action.label}</span>
              <HotkeyRecorder
                value={settings.keymap[action.id]}
                onChange={(hotkey) => {
                  updateKey(action.id, hotkey);
                }}
                invalid={!isValidHotkey(settings.keymap[action.id])}
              />
            </li>
          ))}
        </ul>
      </section>

      {status === 'invalid' ? (
        <p className="opt__status opt__status--error">
          Check the timeout (1–365000) and shortcuts. Letters and characters need a modifier; named
          keys are fine on their own.
        </p>
      ) : null}
      {status === 'saved' ? <p className="opt__status opt__status--ok">Saved.</p> : null}

      <div className="opt__actions">
        <button type="button" className="opt__btn opt__btn--primary" onClick={save}>
          Save
        </button>
        <button type="button" className="opt__btn opt__btn--ghost" onClick={reset}>
          Reset to defaults
        </button>
      </div>

      <section className="opt__card opt__card--muted">
        <h2 className="opt__heading">Restricted pages</h2>
        <p className="opt__help">
          Palette shortcuts that run in the page (toggle, tab back/forward) can&apos;t intercept
          keys on browser-internal pages. Use Chrome&apos;s extension shortcuts page to set
          fallbacks for those commands.
        </p>
        <button type="button" className="opt__btn opt__btn--ghost" onClick={openBrowserShortcuts}>
          Open Chrome shortcuts
        </button>
      </section>
    </main>
  );
}
