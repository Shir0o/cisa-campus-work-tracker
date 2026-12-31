import { useEffect, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Redirect, Stack, usePathname } from 'expo-router';
import { useQuickActionRouting } from 'expo-quick-actions/router';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import {
  Lexend_400Regular,
  Lexend_500Medium,
  Lexend_600SemiBold,
} from '@expo-google-fonts/lexend';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '../src/theme/ThemeProvider';
import { AuthProvider, useAuth } from '../src/lib/AuthProvider';
import { describeRoute, logPageView } from '../src/lib/accessLog';
import { LanguageProvider } from '../src/lib/LanguageProvider';
import { useRoomTint } from '../src/lib/roomTint';
import { V2RoomTintContext } from '../src/theme/v2';
import { usePushRegistration } from '../src/lib/usePushRegistration';
import { useWidgetSnapshot } from '../src/lib/useWidgetSnapshot';
import { useNotificationTapRouting } from '../src/lib/notificationRouting';
import { ImpersonateLayer } from '../src/components/impersonate/ImpersonateLayer';
import { AccessGate } from '../src/components/auth/AccessGate';
import { initSentry, wrapRootLayout } from '../src/lib/sentry';
import { MobileNotificationPermissionBanner } from '../src/components/notifications/MobileNotificationPermissionBanner';
import { WhatsNewSheet } from '../src/components/whatsNew/WhatsNewSheet';
import { WidgetTodoDoneHandler } from '../src/components/widgets/WidgetTodoDoneHandler';

// Fire error reporting up before anything else can throw (no-op without a DSN).
initSentry();

// Routes reachable while signed out — the public welcome form (a prospective
// student fills it out themselves, no account needed) plus login itself.
const PUBLIC_ROUTES = ['/signup', '/login'];

// Keep the native splash on-screen through auth/font loading instead of an
// instant auto-hide followed by the spinner below flashing separately.
SplashScreen.preventAutoHideAsync().catch(() => {});

function RootNavigator() {
  const { mode, colors } = useTheme();
  const { user, uid, role, isApproved, loading } = useAuth();
  const [tint] = useRoomTint(uid);
  const pathname = usePathname();
  const lastLoggedPath = useRef<string | null>(null);
  usePushRegistration();

  useEffect(() => {
    if (!user || !role || !isApproved || loading) return;
    if (!pathname || lastLoggedPath.current === pathname) return;
    lastLoggedPath.current = pathname;
    const desc = describeRoute(pathname);
    void logPageView({
      user,
      role,
      path: pathname,
      pageLabel: desc.pageLabel,
      resourceType: desc.resourceType,
      resourceId: desc.resourceId,
    });
  }, [user, role, isApproved, loading, pathname]);
  useWidgetSnapshot();
  const [fontsLoaded, fontError] = useFonts({
    // Bento — Lexend only: 400 body / 500 label / 600 structural.
    Lexend_400Regular,
    Lexend_500Medium,
    Lexend_600SemiBold,
  });

  // Only once the Stack below is mounted and someone is signed in — a tap
  // that cold-starts the app waits here rather than navigating into nothing.
  useNotificationTapRouting(!!user && !!role && isApproved && !loading && (fontsLoaded || !!fontError));

  useEffect(() => {
    if (fontError) {
      // Non-fatal — falls back to the system font below, but this should never
      // happen with bundled fonts, so surface it for debugging.
      console.error('Failed to load bundled fonts:', fontError);
    }
  }, [fontError]);

  useEffect(() => {
    if (!loading && (fontsLoaded || fontError)) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [loading, fontsLoaded, fontError]);

  useEffect(() => {
    // Safety fallback: ensure splash screen always hides even if network/auth stalls
    const timeout = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => {});
    }, 5000);
    return () => clearTimeout(timeout);
  }, []);

  if (loading || (!fontsLoaded && !fontError)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <V2RoomTintContext.Provider value={tint}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      {/* Wraps the Stack rather than sitting beside it, so the "See it as they
          do" strip sits above every route — including the trainee's tab-less
          queue — the way the design's impersonation layer covers every branch
          of its App. */}
      {/* A signed-in account with no role or no approval (a legacy Student or
          Community role reads as none) waits on the pending screen instead of
          landing in a shell. */}
      <AccessGate>
        <View style={{ flex: 1 }}>
          <ImpersonateLayer>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.background },
              }}
            >
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="login" />
              <Stack.Screen name="signup" />
            </Stack>
            <MobileNotificationPermissionBanner />
            {/* A shortcut can cold-start the app; this mounts only once the
                session has resolved and an approved teammate is signed in, so
                the action routes into the stack. A signed-out cold start still
                lands on login (the Redirect below). */}
            {user && role && isApproved && <QuickActionRouter />}
            {/* The Today widget's "Mark done" (app/todo-done.tsx): completes
                the to-do and confirms it, for a signed-in teammate only. */}
            {user && role && isApproved && <WidgetTodoDoneHandler />}
            {/* One-time release notes after an update; signed-in, approved only. */}
            {user && role && isApproved && <WhatsNewSheet />}
          </ImpersonateLayer>
        </View>
      </AccessGate>
      {!user && !PUBLIC_ROUTES.includes(pathname) && <Redirect href="/login" />}
    </V2RoomTintContext.Provider>
  );
}

// Routes a shortcut's `href` once the app shell exists. Mounted by
// RootNavigator only after auth resolves, so a cold start from the quick-action
// shortcut lands in the stack instead of navigating before it mounts.
function QuickActionRouter() {
  useQuickActionRouting();
  return null;
}

function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        {/* AuthProvider wraps ThemeProvider, not the other way round: the
            appearance preference is saved per person, so the theme needs a uid.
            AuthProvider itself reads no theme. */}
        <AuthProvider>
          <LanguageProvider>
            <ThemeProvider>
              <BottomSheetModalProvider>
                <RootNavigator />
              </BottomSheetModalProvider>
            </ThemeProvider>
          </LanguageProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export default wrapRootLayout(RootLayout);
