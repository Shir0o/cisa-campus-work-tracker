/**
 * From the iOS 27 SDK, UIKit kills an app that has not adopted the scene life
 * cycle the moment its first scene connects. 1.18.5 was rejected by App Review
 * for exactly that crash. The plugin moves Expo SDK 54's AppDelegate onto a
 * SceneDelegate; these tests pin the rewrite to the template it was written
 * against.
 */
const fs = require('node:fs');
const path = require('node:path');
const { adoptSceneLifecycle, SCENE_MANIFEST } = require('./withSceneLifecycle');

const TEMPLATE = fs.readFileSync(path.join(__dirname, '__fixtures__', 'AppDelegate.sdk54.swift'), 'utf8');

describe('withSceneLifecycle', () => {
  const out = adoptSceneLifecycle(TEMPLATE);
  const [appDelegate, sceneDelegate] = out.split('class SceneDelegate');

  it('declares one window scene whose delegate is the SceneDelegate', () => {
    const [config] = SCENE_MANIFEST.UISceneConfigurations.UIWindowSceneSessionRoleApplication;
    expect(SCENE_MANIFEST.UIApplicationSupportsMultipleScenes).toBe(false);
    expect(config.UISceneDelegateClassName).toBe('$(PRODUCT_MODULE_NAME).SceneDelegate');
  });

  it('no longer starts React Native in didFinishLaunching', () => {
    const didFinish = appDelegate.slice(appDelegate.indexOf('didFinishLaunchingWithOptions launchOptions'));
    const body = didFinish.slice(0, didFinish.indexOf('return super.application'));
    expect(body).not.toContain('startReactNative(');
    expect(body).toContain('pendingLaunchOptions = launchOptions');
    // expo-dev-launcher (debug builds) still finds a window here.
    expect(body).toContain('window = UIWindow(frame: UIScreen.main.bounds)');
  });

  it('starts React Native from the scene, in the window attached to it', () => {
    expect(sceneDelegate).toBeDefined();
    expect(sceneDelegate).toContain('UIWindowSceneDelegate');
    expect(sceneDelegate).toContain('window.windowScene = windowScene');
    expect(sceneDelegate).toContain('appDelegate.startReactNativeIfNeeded(in: window, launchOptions: launchOptions)');
    expect(appDelegate).toContain('withModuleName: "main"');
  });

  it('carries cold-launch links and quick actions into the launch options', () => {
    expect(sceneDelegate).toContain('launchOptions[.url] = url');
    expect(sceneDelegate).toContain('launchOptions[.userActivityDictionary]');
    expect(sceneDelegate).toContain('launchOptions[.shortcutItem] = item');
  });

  it('forwards later links, user activities and quick actions to the AppDelegate', () => {
    expect(sceneDelegate).toContain('openURLContexts');
    expect(sceneDelegate).toContain('continue userActivity: NSUserActivity');
    expect(sceneDelegate).toContain('performActionFor shortcutItem');
  });

  it('is idempotent', () => {
    expect(adoptSceneLifecycle(out)).toBe(out);
  });

  it('fails prebuild when the template changes under it', () => {
    const changed = TEMPLATE.replace('window = UIWindow(frame: UIScreen.main.bounds)', 'window = makeWindow()');
    expect(() => adoptSceneLifecycle(changed)).toThrow(/withSceneLifecycle/);
  });
});
