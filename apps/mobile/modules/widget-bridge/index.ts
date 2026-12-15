// The app's side of the widgets (plugins/widgets/README.md): hands the JSON
// snapshot to the native store the widgets read, then asks the system to redraw
// them. A no-op wherever the native module is missing — web, jest, Expo Go —
// so callers never need to check.
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

interface WidgetBridgeNative {
  setSnapshot(json: string): void;
  clear(): void;
}

const native =
  Platform.OS === 'web' ? null : requireOptionalNativeModule<WidgetBridgeNative>('WidgetBridge');

/** Store the snapshot where the widgets read it, and reload every widget. */
export function setSnapshot(json: string): void {
  native?.setSnapshot(json);
}

/** Remove the stored snapshot, and reload every widget. */
export function clear(): void {
  native?.clear();
}
