// widgetPrefs tests — the device-local opt-in for free text on the widgets.
// Locks the default (off), per-uid persistence, hydration, and the signed-out
// no-op contract of the hook.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook } from '@testing-library/react-native';
import { WidgetPrefsStore, WIDGET_PREFS_DEFAULTS, useWidgetPrefs } from './widgetPrefs';

const prefsKey = (uid: string) => `cisa.widgets.prefs.${uid}`;
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
});

describe('WidgetPrefsStore.for', () => {
  it('defaults to hiding widget text for a uid with nothing stored', () => {
    expect(WIDGET_PREFS_DEFAULTS).toEqual({ showText: false });
    expect(WidgetPrefsStore.for('u1')).toEqual({ showText: false });
  });

  it('hydrates a stored opt-in and emits to subscribers', async () => {
    const sub = jest.fn();
    await AsyncStorage.setItem(prefsKey('u2'), JSON.stringify({ showText: true }));

    const unsubscribe = WidgetPrefsStore.subscribe(sub);
    WidgetPrefsStore.for('u2');
    await flush();

    expect(WidgetPrefsStore.for('u2')).toEqual({ showText: true });
    expect(sub).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('treats malformed or non-boolean values as off', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await AsyncStorage.setItem(prefsKey('u3'), '{not json');
    expect(WidgetPrefsStore.for('u3')).toEqual({ showText: false });
    await flush();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    await AsyncStorage.setItem(prefsKey('u4'), JSON.stringify({ showText: 'yes' }));
    expect(WidgetPrefsStore.for('u4')).toEqual({ showText: false });
  });
});

describe('WidgetPrefsStore.set', () => {
  it('persists the opt-in and emits', async () => {
    const sub = jest.fn();
    const unsubscribe = WidgetPrefsStore.subscribe(sub);

    WidgetPrefsStore.set('u5', { showText: true });
    await flush();

    expect(WidgetPrefsStore.for('u5')).toEqual({ showText: true });
    expect(await AsyncStorage.getItem(prefsKey('u5'))).toBe(JSON.stringify({ showText: true }));
    expect(sub).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});

describe('useWidgetPrefs', () => {
  it('signed out: reads the default and setShowText is a no-op', async () => {
    const { result } = await renderHook(() => useWidgetPrefs(null));

    expect(result.current.prefs).toEqual({ showText: false });
    await act(() => result.current.setShowText(true));

    expect(result.current.prefs).toEqual({ showText: false });
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  });

  it('signed in: flipping the preference is reflected live', async () => {
    const { result } = await renderHook(() => useWidgetPrefs('me'));

    await act(() => result.current.setShowText(true));
    expect(result.current.prefs.showText).toBe(true);

    await act(() => result.current.setShowText(false));
    expect(result.current.prefs.showText).toBe(false);
  });
});
