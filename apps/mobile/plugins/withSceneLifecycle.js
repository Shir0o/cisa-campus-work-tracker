const { withAppDelegate, withInfoPlist } = require('@expo/config-plugins');

/**
 * Move the iOS app onto the UIKit scene life cycle.
 *
 * Why this plugin exists
 * ----------------------
 * From the iOS 27 SDK, UIKit refuses to start an app that has not adopted the
 * scene life cycle: when the first scene connects it traps with
 *
 *   Application failed to launch: UIScene life cycle is required for apps
 *   built with this SDK.
 *
 * (EXC_BREAKPOINT in _UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption).
 * The release moved to Xcode 27 for ITMS-90725 (PR #2060), so every iOS build
 * from 1.17.1 on died on launch, and App Review rejected 1.18.5 for it.
 * 1.17.0, built with the iOS 26 SDK, was the last build that opened.
 *
 * Expo SDK 54's AppDelegate template still creates its window from
 * `UIScreen.main.bounds` and starts React Native in `didFinishLaunching`. This
 * plugin
 *
 *   - declares a single window scene in Info.plist (UIApplicationSceneManifest)
 *     whose delegate is the SceneDelegate below;
 *   - keeps the window in the AppDelegate (expo-dev-launcher looks for it in
 *     `didFinishLaunching` in debug builds) but starts React Native only when
 *     the scene connects, in that window, attached to the scene;
 *   - hands the scene's cold-launch URL, universal link and Home Screen quick
 *     action to React Native and expo-quick-actions as launch options, because
 *     with scenes UIKit no longer puts them in `launchOptions`;
 *   - forwards later URLs, user activities and quick actions from the scene to
 *     the AppDelegate methods that already route them (Linking, Google
 *     Sign-In, expo-quick-actions).
 *
 * The CI launch check (.github/workflows/ios-build-check.yml) builds Release
 * with Xcode 27 and opens it on a simulator, and fails if this regresses.
 */

const MARKER = '// withSceneLifecycle';

/** Info.plist key that opts the app into scenes. */
const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [
      {
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
      },
    ],
  },
};

// The SDK 54 template's window setup in didFinishLaunching (plugins/__fixtures__/
// AppDelegate.sdk54.swift). Whitespace-tolerant; anything else fails prebuild.
const START_IN_DID_FINISH = new RegExp(
  [
    String.raw`([ \t]*)window = UIWindow\(frame: UIScreen\.main\.bounds\)\s*\n`,
    String.raw`\s*factory\.startReactNative\(\s*`,
    String.raw`withModuleName: "([^"]+)",\s*`,
    String.raw`in: window,\s*`,
    String.raw`launchOptions: launchOptions\)\s*\n`,
  ].join(''),
);

const FACTORY_PROPERTY = /([ \t]*)var reactNativeFactory: RCTReactNativeFactory\?\n/;

function appDelegateMembers(indent, moduleName) {
  return [
    `${indent}${MARKER}: launch options held until the scene connects.`,
    `${indent}var pendingLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?`,
    `${indent}private var reactNativeStarted = false`,
    '',
    `${indent}/// Starts React Native once, in the window the scene owns.`,
    `${indent}func startReactNativeIfNeeded(in window: UIWindow, launchOptions: [UIApplication.LaunchOptionsKey: Any]?) {`,
    `${indent}  guard !reactNativeStarted, let factory = reactNativeFactory else { return }`,
    `${indent}  reactNativeStarted = true`,
    `${indent}  factory.startReactNative(`,
    `${indent}    withModuleName: "${moduleName}",`,
    `${indent}    in: window,`,
    `${indent}    launchOptions: launchOptions)`,
    `${indent}}`,
    '',
  ].join('\n');
}

const SCENE_DELEGATE = `
${MARKER}: the window scene that UIKit requires from the iOS 27 SDK on.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene, let appDelegate = appDelegate else { return }

    // With scenes, a cold launch from a link, a universal link or a Home
    // Screen quick action arrives here instead of in didFinishLaunching's
    // launchOptions. Put them back where React Native and expo-quick-actions
    // read them.
    var launchOptions = appDelegate.pendingLaunchOptions ?? [:]
    if let url = connectionOptions.urlContexts.first?.url {
      launchOptions[.url] = url
    }
    if let activity = connectionOptions.userActivities.first {
      let activityLaunch: [String: Any] = [
        "UIApplicationLaunchOptionsUserActivityKey": activity,
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
      ]
      launchOptions[.userActivityDictionary] = activityLaunch
    }
#if canImport(ExpoQuickActions)
    if let item = connectionOptions.shortcutItem {
      launchOptions[.shortcutItem] = item
      _ = ExpoQuickActionsAppDelegate().application(
        UIApplication.shared, didFinishLaunchingWithOptions: [.shortcutItem: item])
    }
#endif

    let window = appDelegate.window ?? UIWindow(windowScene: windowScene)
    window.windowScene = windowScene
    appDelegate.window = window
    self.window = window

    appDelegate.startReactNativeIfNeeded(in: window, launchOptions: launchOptions)
    window.makeKeyAndVisible()
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let appDelegate = appDelegate else { return }
    for context in URLContexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [:]
      if let source = context.options.sourceApplication {
        options[.sourceApplication] = source
      }
      if let annotation = context.options.annotation {
        options[.annotation] = annotation
      }
      options[.openInPlace] = context.options.openInPlace
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: userActivity) { _ in }
  }

  func windowScene(
    _ windowScene: UIWindowScene,
    performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    guard let appDelegate = appDelegate else {
      completionHandler(false)
      return
    }
    appDelegate.application(UIApplication.shared, performActionFor: shortcutItem, completionHandler: completionHandler)
  }
}
`;

/**
 * Rewrites the SDK 54 AppDelegate.swift for the scene life cycle. Idempotent;
 * throws if the template no longer matches, so an Expo upgrade that changes it
 * fails prebuild instead of shipping an app that cannot launch.
 */
function adoptSceneLifecycle(src) {
  if (src.includes(MARKER)) return src;

  const start = src.match(START_IN_DID_FINISH);
  if (!start) {
    throw new Error(
      'withSceneLifecycle: AppDelegate.swift no longer creates its window and starts React Native the way the Expo SDK 54 template did. Update the plugin (or drop it if the template now adopts UIScene).',
    );
  }
  const factory = src.match(FACTORY_PROPERTY);
  if (!factory) {
    throw new Error('withSceneLifecycle: no `var reactNativeFactory: RCTReactNativeFactory?` in AppDelegate.swift.');
  }

  const [, indent, moduleName] = start;
  let out = src.replace(
    START_IN_DID_FINISH,
    [
      `${indent}${MARKER}: React Native starts when the scene connects (SceneDelegate).`,
      `${indent}pendingLaunchOptions = launchOptions`,
      `${indent}window = UIWindow(frame: UIScreen.main.bounds)`,
      '',
    ].join('\n'),
  );
  out = out.replace(FACTORY_PROPERTY, (m, propIndent) => m + '\n' + appDelegateMembers(propIndent, moduleName));

  if (!out.includes('import ExpoQuickActions')) {
    out = out.replace(
      /^import React\n/m,
      'import React\n#if canImport(ExpoQuickActions)\nimport ExpoQuickActions\n#endif\n',
    );
  }
  return out.trimEnd() + '\n' + SCENE_DELEGATE;
}

function withSceneLifecycle(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = SCENE_MANIFEST;
    return cfg;
  });
  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') {
      throw new Error('withSceneLifecycle: expected a Swift AppDelegate.');
    }
    cfg.modResults.contents = adoptSceneLifecycle(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withSceneLifecycle;
module.exports.adoptSceneLifecycle = adoptSceneLifecycle;
module.exports.SCENE_MANIFEST = SCENE_MANIFEST;
