/**
 * Home and Lock Screen widgets, for iPhone and Android (plugins/widgets/README.md).
 *
 * The app is managed (CNG): `ios/` and `android/` are generated, so the widgets
 * have to be produced by `expo prebuild`. This plugin adds
 *
 *   - an iOS WidgetKit extension target (`QuickAddWidget` — the name predates
 *     the other widgets and stays, because its bundle id and signing hang off
 *     it) embedded into the app bundle's PlugIns directory. Every `.swift` file
 *     in `plugins/widgets/ios/` is copied into it and compiled; its
 *     `WidgetBundle.swift` lists the widgets. Both the app and the extension
 *     are entitled to the App Group the app's snapshot is written to.
 *   - Android `AppWidgetProvider`s: every `.kt` file in
 *     `plugins/widgets/android/java/` goes into the app's package, everything
 *     in `plugins/widgets/android/res/` into its resources, and each provider
 *     in `ANDROID_WIDGETS` below is registered in the manifest.
 *
 * In the copied sources `__URL_SCHEME__` becomes the app's URL scheme and
 * `__PACKAGE__` the Android package.
 *
 * No new native dependency is needed. The iOS target only imports WidgetKit and
 * SwiftUI (system frameworks), and the Android providers are plain
 * `AppWidgetProvider`s, so both are generated here rather than pulling in
 * `@bacons/apple-targets` or `react-native-android-widget` and their native
 * runtimes. The app's side — writing the snapshot — is the local Expo module
 * in modules/widget-bridge.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withDangerousMod,
  withXcodeProject,
} = require('@expo/config-plugins');
const { MIN_IOS } = require('./withPodsDeploymentTarget');

/** The widget sources: `ios/` and `android/` below this folder. */
const WIDGETS_DIR = path.join(__dirname, 'widgets');

/** Name of the generated iOS widget extension target (and its bundle suffix). */
const IOS_WIDGET_NAME = 'QuickAddWidget';
/** The App Group the app writes the snapshot to and the extension reads. Also
 *  in app.json (`ios.entitlements`, the extension's EAS entry),
 *  modules/widget-bridge and plugins/widgets/ios/SnapshotStore.swift. */
const APP_GROUP = 'group.com.cisa.campus';
const IOS_ENTITLEMENTS_FILE = `${IOS_WIDGET_NAME}.entitlements`;

/**
 * The Android widgets: one line per AppWidgetProvider. `info` is its
 * `res/xml` appwidget-provider file and `label` the string resource the
 * widget picker shows. `daily` marks a DayWidgetProvider (WidgetShared.kt),
 * which also hears clock and time zone changes.
 */
const ANDROID_WIDGETS = [
  { provider: 'QuickAddWidgetProvider', info: 'quick_add_widget_info', label: 'quick_add_widget_label' },
  { provider: 'OnYouWidgetProvider', info: 'on_you_widget_info', label: 'on_you_widget_label', daily: true },
  { provider: 'AroundWidgetProvider', info: 'around_widget_info', label: 'around_widget_label', daily: true },
  {
    provider: 'NotReachedWidgetProvider',
    info: 'not_reached_widget_info',
    label: 'not_reached_widget_label',
    daily: true,
  },
  { provider: 'TodayWidgetProvider', info: 'today_widget_info', label: 'today_widget_label', daily: true },
  { provider: 'PrayerWidgetProvider', info: 'prayer_widget_info', label: 'prayer_widget_label', daily: true },
];

/** System broadcasts a day-based widget redraws on: "today" may have moved,
 *  or the midnight alarm was lost to a reboot. They may still reach a manifest
 *  receiver from Android 8 on. */
const DAY_CHANGE_ACTIONS = [
  'android.intent.action.TIME_SET',
  'android.intent.action.TIMEZONE_CHANGED',
  'android.intent.action.BOOT_COMPLETED',
];

/** Needed to hear BOOT_COMPLETED and re-arm the midnight alarms. */
const RECEIVE_BOOT_COMPLETED = 'android.permission.RECEIVE_BOOT_COMPLETED';

/** The app's first configured URL scheme, which the widgets deep-link through. */
function getUrlScheme(config) {
  const scheme = Array.isArray(config.scheme) ? config.scheme[0] : config.scheme;
  if (!scheme) {
    throw new Error(
      'The widgets need an app URL scheme (expo.scheme in app.json) to deep-link into the app.',
    );
  }
  return scheme;
}

/** Copy a source file, filling in the placeholders. */
function copyWithTokens(from, to, tokens) {
  let contents = fs.readFileSync(from, 'utf8');
  for (const [token, value] of Object.entries(tokens)) {
    contents = contents.split(token).join(value);
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, contents);
}

/** The Swift files the extension compiles, in a stable order. */
function iosWidgetSources(sourceDir = path.join(WIDGETS_DIR, 'ios')) {
  return fs
    .readdirSync(sourceDir)
    .filter((name) => name.endsWith('.swift'))
    .sort();
}

// ---------------------------------------------------------------------------
// iOS
// ---------------------------------------------------------------------------

const COMMENT_KEY = /_comment$/;

function unquote(value) {
  if (typeof value !== 'string') return value;
  const match = /^"(.*)"$/.exec(value);
  return match ? match[1] : value;
}

function objectEntries(section) {
  return Object.entries(section || {}).filter(([key]) => !COMMENT_KEY.test(key));
}

/** The project's application target: the one the widget extension hangs off. */
function findApplicationTarget(objects) {
  for (const [uuid, target] of objectEntries(objects.PBXNativeTarget)) {
    if (target && String(target.productType).includes('com.apple.product-type.application')) {
      return { uuid, target };
    }
  }
  throw new Error('Cannot add the Quick add widget: the Xcode project has no application target.');
}

function findWidgetTarget(objects, widgetName) {
  for (const [uuid, target] of objectEntries(objects.PBXNativeTarget)) {
    if (target && unquote(target.name) === widgetName) return uuid;
  }
  return null;
}

/** Merge an app target's build settings so the extension matches the app. */
function readApplicationBuildSettings(objects, target) {
  const settings = {};
  const list = objects.XCConfigurationList?.[unquote(target.buildConfigurationList)];
  for (const configuration of list?.buildConfigurations ?? []) {
    const config = objects.XCBuildConfiguration?.[configuration.value];
    for (const [key, value] of Object.entries(config?.buildSettings ?? {})) {
      if (settings[key] === undefined) settings[key] = unquote(value);
    }
  }
  return settings;
}

function addCommentaryObject(objects, section, uuid, object, comment) {
  objects[section] = objects[section] || {};
  objects[section][uuid] = object;
  objects[section][`${uuid}_comment`] = comment;
}

/**
 * Add the WidgetKit extension target to a parsed Xcode project — the target,
 * its build configurations, the dependency edge from the app, and the "Embed
 * Foundation Extensions" copy phase that ships the .appex inside the app — then
 * make sure it compiles every widget source and is signed with the App Group
 * entitlement. Idempotent: re-running prebuild over an existing ios/ folder
 * does not duplicate the target, and does pick up a newly added widget source.
 */
function addIosWidgetTarget(project, options) {
  const objects = project.hash.project.objects;
  if (!findWidgetTarget(objects, options.widgetName)) createIosWidgetTarget(project, options);
  setIosWidgetEntitlements(project, options.widgetName);
  syncIosWidgetSources(project, options.widgetName, options.swiftFiles ?? iosWidgetSources());
  return project;
}

function createIosWidgetTarget(project, options) {
  const { widgetName, bundleIdentifier } = options;
  const objects = project.hash.project.objects;

  const appTarget = findApplicationTarget(objects);
  const appSettings = readApplicationBuildSettings(objects, appTarget.target);

  const deploymentTarget = appSettings.IPHONEOS_DEPLOYMENT_TARGET || MIN_IOS;
  const deviceFamily = appSettings.TARGETED_DEVICE_FAMILY || '1';
  const swiftVersion = appSettings.SWIFT_VERSION || '5.0';
  // EAS and this repo derive both numbers from the release tag, so copying them
  // keeps CFBundleVersion/CFBundleShortVersionString equal to the app's — App
  // Store Connect rejects an extension whose version does not match.
  const marketingVersion = options.marketingVersion || appSettings.MARKETING_VERSION || '1.0';
  const buildNumber = String(
    options.buildNumber || appSettings.CURRENT_PROJECT_VERSION || '1',
  );

  const uuid = () => project.generateUuid();
  const targetUuid = uuid();
  const productUuid = uuid();
  const groupUuid = uuid();
  const plistRefUuid = uuid();
  const entitlementsRefUuid = uuid();
  const sourcesPhaseUuid = uuid();
  const frameworksPhaseUuid = uuid();
  const resourcesPhaseUuid = uuid();
  const embedPhaseUuid = uuid();
  const embedBuildFileUuid = uuid();
  const configListUuid = uuid();
  const debugConfigUuid = uuid();
  const releaseConfigUuid = uuid();
  const targetDependencyUuid = uuid();
  const containerProxyUuid = uuid();

  const appexName = `${widgetName}.appex`;

  // The extension bundle: WidgetKit appex, built into the products directory.
  addCommentaryObject(
    objects,
    'PBXFileReference',
    productUuid,
    {
      isa: 'PBXFileReference',
      explicitFileType: '"wrapper.app-extension"',
      includeInIndex: 0,
      path: appexName,
      sourceTree: 'BUILT_PRODUCTS_DIR',
    },
    appexName,
  );

  addCommentaryObject(
    objects,
    'PBXFileReference',
    plistRefUuid,
    {
      isa: 'PBXFileReference',
      lastKnownFileType: 'text.plist.xml',
      path: 'Info.plist',
      sourceTree: '"<group>"',
    },
    'Info.plist',
  );

  addCommentaryObject(
    objects,
    'PBXFileReference',
    entitlementsRefUuid,
    {
      isa: 'PBXFileReference',
      lastKnownFileType: 'text.plist.entitlements',
      path: IOS_ENTITLEMENTS_FILE,
      sourceTree: '"<group>"',
    },
    IOS_ENTITLEMENTS_FILE,
  );

  addCommentaryObject(
    objects,
    'PBXGroup',
    groupUuid,
    {
      isa: 'PBXGroup',
      children: [
        { value: plistRefUuid, comment: 'Info.plist' },
        { value: entitlementsRefUuid, comment: IOS_ENTITLEMENTS_FILE },
      ],
      path: widgetName,
      sourceTree: '"<group>"',
    },
    widgetName,
  );

  const projectUuid = project.hash.project.rootObject;
  const projectObject = objects.PBXProject[projectUuid];
  const mainGroup = objects.PBXGroup[unquote(projectObject.mainGroup)];
  if (mainGroup?.children) {
    // Keep the widget folder next to the app folder rather than last.
    mainGroup.children.splice(1, 0, { value: groupUuid, comment: widgetName });
  } else if (mainGroup) {
    mainGroup.children = [{ value: groupUuid, comment: widgetName }];
  }

  addCommentaryObject(
    objects,
    'PBXSourcesBuildPhase',
    sourcesPhaseUuid,
    {
      isa: 'PBXSourcesBuildPhase',
      buildActionMask: 2147483647,
      // Filled by syncIosWidgetSources.
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    },
    'Sources',
  );

  addCommentaryObject(
    objects,
    'PBXFrameworksBuildPhase',
    frameworksPhaseUuid,
    {
      isa: 'PBXFrameworksBuildPhase',
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    },
    'Frameworks',
  );

  addCommentaryObject(
    objects,
    'PBXResourcesBuildPhase',
    resourcesPhaseUuid,
    {
      isa: 'PBXResourcesBuildPhase',
      buildActionMask: 2147483647,
      files: [],
      runOnlyForDeploymentPostprocessing: 0,
    },
    'Resources',
  );

  const buildSettings = {
    APPLICATION_EXTENSION_API_ONLY: 'YES',
    CODE_SIGN_STYLE: 'Automatic',
    CURRENT_PROJECT_VERSION: buildNumber,
    INFOPLIST_FILE: `${widgetName}/Info.plist`,
    IPHONEOS_DEPLOYMENT_TARGET: deploymentTarget,
    LD_RUNPATH_SEARCH_PATHS: [
      '"$(inherited)"',
      '"@executable_path/Frameworks"',
      '"@executable_path/../../Frameworks"',
    ],
    MARKETING_VERSION: marketingVersion,
    PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
    PRODUCT_NAME: '"$(TARGET_NAME)"',
    SKIP_INSTALL: 'YES',
    SWIFT_VERSION: swiftVersion,
    TARGETED_DEVICE_FAMILY: `"${deviceFamily}"`,
  };

  addCommentaryObject(
    objects,
    'XCBuildConfiguration',
    debugConfigUuid,
    { isa: 'XCBuildConfiguration', buildSettings: { ...buildSettings }, name: 'Debug' },
    'Debug',
  );
  addCommentaryObject(
    objects,
    'XCBuildConfiguration',
    releaseConfigUuid,
    { isa: 'XCBuildConfiguration', buildSettings: { ...buildSettings }, name: 'Release' },
    'Release',
  );

  addCommentaryObject(
    objects,
    'XCConfigurationList',
    configListUuid,
    {
      isa: 'XCConfigurationList',
      buildConfigurations: [
        { value: debugConfigUuid, comment: 'Debug' },
        { value: releaseConfigUuid, comment: 'Release' },
      ],
      defaultConfigurationIsVisible: 0,
      defaultConfigurationName: 'Release',
    },
    `Build configuration list for PBXNativeTarget "${widgetName}"`,
  );

  addCommentaryObject(
    objects,
    'PBXNativeTarget',
    targetUuid,
    {
      isa: 'PBXNativeTarget',
      buildConfigurationList: configListUuid,
      buildConfigurationList_comment: `Build configuration list for PBXNativeTarget "${widgetName}"`,
      buildPhases: [
        { value: sourcesPhaseUuid, comment: 'Sources' },
        { value: frameworksPhaseUuid, comment: 'Frameworks' },
        { value: resourcesPhaseUuid, comment: 'Resources' },
      ],
      buildRules: [],
      dependencies: [],
      name: widgetName,
      productName: widgetName,
      productReference: productUuid,
      productReference_comment: appexName,
      productType: '"com.apple.product-type.app-extension"',
    },
    widgetName,
  );

  if (projectObject.targets) {
    projectObject.targets.push({ value: targetUuid, comment: widgetName });
  } else {
    projectObject.targets = [{ value: targetUuid, comment: widgetName }];
  }

  // Xcode records the tool version each target was created with. Copy the app
  // target's so the generated extension looks like the rest of the project.
  const appToolsVersion = unquote(
    projectObject.attributes?.TargetAttributes?.[appTarget.uuid]?.CreatedOnToolsVersion,
  );
  projectObject.attributes = projectObject.attributes || {};
  projectObject.attributes.TargetAttributes = projectObject.attributes.TargetAttributes || {};
  projectObject.attributes.TargetAttributes[targetUuid] = {
    CreatedOnToolsVersion: appToolsVersion || '15.0',
  };

  const productsGroup = objects.PBXGroup[unquote(projectObject.productRefGroup)];
  if (productsGroup) {
    productsGroup.children = productsGroup.children || [];
    productsGroup.children.push({ value: productUuid, comment: appexName });
  }

  // The app depends on the extension, and copies it into PlugIns (spec 13).
  addCommentaryObject(
    objects,
    'PBXTargetDependency',
    targetDependencyUuid,
    {
      isa: 'PBXTargetDependency',
      target: targetUuid,
      target_comment: widgetName,
      targetProxy: containerProxyUuid,
      targetProxy_comment: 'PBXContainerItemProxy',
    },
    'PBXTargetDependency',
  );

  addCommentaryObject(
    objects,
    'PBXContainerItemProxy',
    containerProxyUuid,
    {
      isa: 'PBXContainerItemProxy',
      containerPortal: projectUuid,
      containerPortal_comment: 'Project object',
      proxyType: 1,
      remoteGlobalIDString: targetUuid,
      remoteInfo: widgetName,
    },
    'PBXContainerItemProxy',
  );

  addCommentaryObject(
    objects,
    'PBXBuildFile',
    embedBuildFileUuid,
    {
      isa: 'PBXBuildFile',
      fileRef: productUuid,
      fileRef_comment: appexName,
      settings: { ATTRIBUTES: ['RemoveHeadersOnCopy'] },
    },
    `${appexName} in Embed Foundation Extensions`,
  );

  addCommentaryObject(
    objects,
    'PBXCopyFilesBuildPhase',
    embedPhaseUuid,
    {
      isa: 'PBXCopyFilesBuildPhase',
      buildActionMask: 2147483647,
      dstPath: '""',
      dstSubfolderSpec: 13,
      files: [
        { value: embedBuildFileUuid, comment: `${appexName} in Embed Foundation Extensions` },
      ],
      name: '"Embed Foundation Extensions"',
      runOnlyForDeploymentPostprocessing: 0,
    },
    'Embed Foundation Extensions',
  );

  appTarget.target.buildPhases = appTarget.target.buildPhases || [];
  // Xcode 15+ reports a build cycle when "Embed Foundation Extensions" comes
  // after the app's script phases ("Embed Pods Frameworks", "Bundle React
  // Native code..."), which prebuild appends to the end. Put it directly after
  // the app's Resources phase instead.
  const resourcesIndex = appTarget.target.buildPhases.findIndex(
    (phase) => objects.PBXResourcesBuildPhase?.[phase.value],
  );
  appTarget.target.buildPhases.splice(
    resourcesIndex === -1 ? appTarget.target.buildPhases.length : resourcesIndex + 1,
    0,
    { value: embedPhaseUuid, comment: 'Embed Foundation Extensions' },
  );
  appTarget.target.dependencies = appTarget.target.dependencies || [];
  appTarget.target.dependencies.push({
    value: targetDependencyUuid,
    comment: 'PBXTargetDependency',
  });
}

/** The extension target's configurations (Debug, Release). */
function widgetBuildConfigurations(objects, widgetName) {
  const target = objects.PBXNativeTarget[findWidgetTarget(objects, widgetName)];
  const list = objects.XCConfigurationList?.[unquote(target.buildConfigurationList)];
  return (list?.buildConfigurations ?? [])
    .map((configuration) => objects.XCBuildConfiguration?.[configuration.value])
    .filter(Boolean);
}

/** Sign the extension with its entitlements file (the App Group). */
function setIosWidgetEntitlements(project, widgetName) {
  const objects = project.hash.project.objects;
  for (const config of widgetBuildConfigurations(objects, widgetName)) {
    config.buildSettings.CODE_SIGN_ENTITLEMENTS = `${widgetName}/${IOS_ENTITLEMENTS_FILE}`;
  }
}

/** Put every widget Swift file in the extension's group and Sources phase,
 *  skipping the ones already there. */
function syncIosWidgetSources(project, widgetName, swiftFiles) {
  const objects = project.hash.project.objects;
  const target = objects.PBXNativeTarget[findWidgetTarget(objects, widgetName)];
  const sourcesPhase = target.buildPhases
    .map((phase) => objects.PBXSourcesBuildPhase?.[phase.value])
    .find(Boolean);
  const group = objectEntries(objects.PBXGroup)
    .map(([, value]) => value)
    .find((value) => value && unquote(value.path) === widgetName);
  if (!sourcesPhase || !group) {
    throw new Error(`Cannot add the widget sources: the ${widgetName} target has no group or Sources phase.`);
  }

  const present = new Set(
    group.children.map((child) => unquote(objects.PBXFileReference?.[child.value]?.path)),
  );
  for (const file of swiftFiles) {
    if (present.has(file)) continue;
    const refUuid = project.generateUuid();
    const buildFileUuid = project.generateUuid();
    addCommentaryObject(
      objects,
      'PBXFileReference',
      refUuid,
      {
        isa: 'PBXFileReference',
        lastKnownFileType: 'sourcecode.swift',
        path: file,
        sourceTree: '"<group>"',
      },
      file,
    );
    addCommentaryObject(
      objects,
      'PBXBuildFile',
      buildFileUuid,
      { isa: 'PBXBuildFile', fileRef: refUuid, fileRef_comment: file },
      `${file} in Sources`,
    );
    group.children.push({ value: refUuid, comment: file });
    sourcesPhase.files.push({ value: buildFileUuid, comment: `${file} in Sources` });
  }
}

function iosWidgetEntitlements() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>com.apple.security.application-groups</key>
	<array>
		<string>${APP_GROUP}</string>
	</array>
</dict>
</plist>
`;
}

/** Copy the widget sources and Info.plist into `<ios>/<widgetName>`, and write
 *  the extension's entitlements. */
function writeIosWidgetFiles(iosRoot, options) {
  const { widgetName, urlScheme, sourceDir = path.join(WIDGETS_DIR, 'ios') } = options;
  const directory = path.join(iosRoot, widgetName);
  const tokens = { __URL_SCHEME__: urlScheme };
  for (const file of [...iosWidgetSources(sourceDir), 'Info.plist']) {
    copyWithTokens(path.join(sourceDir, file), path.join(directory, file), tokens);
  }
  fs.writeFileSync(path.join(directory, IOS_ENTITLEMENTS_FILE), iosWidgetEntitlements());
}

// ---------------------------------------------------------------------------
// Android
// ---------------------------------------------------------------------------

/**
 * Register each widget's AppWidgetProvider in AndroidManifest.xml. A provider
 * is not exported: only the system's broadcasts (APPWIDGET_UPDATE, and a clock
 * or time zone change for a daily one), and the app's own
 * (modules/widget-bridge), reach it. Idempotent for a re-run over an
 * existing android/ folder.
 */
function addAndroidWidgetReceivers(androidManifest, widgets = ANDROID_WIDGETS) {
  const application = androidManifest?.manifest?.application?.[0];
  if (!application) {
    throw new Error('Cannot add the widgets: AndroidManifest.xml has no <application> element.');
  }

  // The daily widgets re-arm their midnight alarm after a reboot.
  const permissions = Array.isArray(androidManifest.manifest['uses-permission'])
    ? androidManifest.manifest['uses-permission']
    : [];
  if (!permissions.some((entry) => entry.$?.['android:name'] === RECEIVE_BOOT_COMPLETED)) {
    androidManifest.manifest['uses-permission'] = [
      ...permissions,
      { $: { 'android:name': RECEIVE_BOOT_COMPLETED } },
    ];
  }

  application.receiver = application.receiver || [];
  for (const widget of widgets) {
    const receiverName = `.${widget.provider}`;
    if (application.receiver.some((receiver) => receiver.$?.['android:name'] === receiverName)) {
      continue;
    }
    application.receiver.push({
      $: {
        'android:name': receiverName,
        'android:exported': 'false',
        'android:label': `@string/${widget.label}`,
      },
      'intent-filter': [
        {
          action: [
            'android.appwidget.action.APPWIDGET_UPDATE',
            ...(widget.daily ? DAY_CHANGE_ACTIONS : []),
          ].map((name) => ({ $: { 'android:name': name } })),
        },
      ],
      'meta-data': [
        {
          $: {
            'android:name': 'android.appwidget.provider',
            'android:resource': `@xml/${widget.info}`,
          },
        },
      ],
    });
  }

  // Android Auto Backup copies SharedPreferences and databases by default. The
  // widget snapshot and AsyncStorage (device-local prefs + Firebase Auth
  // session) are excluded from cloud backup and device transfer
  // (res/xml/widget_backup_rules.xml and widget_data_extraction_rules.xml ship
  // beside the widget resources).
  application.$ = application.$ || {};
  application.$['android:fullBackupContent'] = '@xml/widget_backup_rules';
  application.$['android:dataExtractionRules'] = '@xml/widget_data_extraction_rules';

  return androidManifest;
}

/** Every file below `dir`, as paths relative to it. */
function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(path.join(dir, entry.name)).map((child) => path.join(entry.name, child))
      : [entry.name],
  );
}

/** Copy the Kotlin sources into the app's package and the resources into its
 *  res/, under `<android>/app/src/main`. */
function writeAndroidWidgetFiles(androidRoot, options) {
  const { packageName, urlScheme, sourceDir = path.join(WIDGETS_DIR, 'android') } = options;
  const mainRoot = path.join(androidRoot, 'app', 'src', 'main');
  const packageDir = path.join(mainRoot, 'java', ...packageName.split('.'));
  const tokens = { __PACKAGE__: packageName, __URL_SCHEME__: urlScheme };

  const javaDir = path.join(sourceDir, 'java');
  for (const file of fs.readdirSync(javaDir).filter((name) => name.endsWith('.kt'))) {
    copyWithTokens(path.join(javaDir, file), path.join(packageDir, file), tokens);
  }
  const resDir = path.join(sourceDir, 'res');
  for (const file of listFiles(resDir)) {
    copyWithTokens(path.join(resDir, file), path.join(mainRoot, 'res', file), tokens);
  }
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

function withWidgets(config) {
  const urlScheme = getUrlScheme(config);

  config = withXcodeProject(config, (cfg) => {
    const bundleIdentifier = cfg.ios?.bundleIdentifier;
    if (!bundleIdentifier) {
      throw new Error(
        'The widgets need ios.bundleIdentifier in the app config to name their extension.',
      );
    }
    cfg.modResults = addIosWidgetTarget(cfg.modResults, {
      widgetName: IOS_WIDGET_NAME,
      bundleIdentifier: `${bundleIdentifier}.${IOS_WIDGET_NAME}`,
      marketingVersion: cfg.version,
      buildNumber: cfg.ios?.buildNumber,
    });
    return cfg;
  });

  config = withDangerousMod(config, [
    'ios',
    async (cfg) => {
      writeIosWidgetFiles(cfg.modRequest.platformProjectRoot, {
        widgetName: IOS_WIDGET_NAME,
        urlScheme,
      });
      return cfg;
    },
  ]);

  config = withAndroidManifest(config, (cfg) => {
    cfg.modResults = addAndroidWidgetReceivers(cfg.modResults);
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const packageName = cfg.android?.package;
      if (!packageName) {
        throw new Error('The widgets need android.package in the app config to place their providers.');
      }
      writeAndroidWidgetFiles(cfg.modRequest.platformProjectRoot, { packageName, urlScheme });
      return cfg;
    },
  ]);

  return config;
}

module.exports = withWidgets;
module.exports.ANDROID_WIDGETS = ANDROID_WIDGETS;
module.exports.APP_GROUP = APP_GROUP;
module.exports.IOS_WIDGET_NAME = IOS_WIDGET_NAME;
module.exports.WIDGETS_DIR = WIDGETS_DIR;
module.exports.getUrlScheme = getUrlScheme;
module.exports.iosWidgetSources = iosWidgetSources;
module.exports.addIosWidgetTarget = addIosWidgetTarget;
module.exports.writeIosWidgetFiles = writeIosWidgetFiles;
module.exports.addAndroidWidgetReceivers = addAndroidWidgetReceivers;
module.exports.writeAndroidWidgetFiles = writeAndroidWidgetFiles;
