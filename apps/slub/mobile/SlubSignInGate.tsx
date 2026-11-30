import { useAuth } from "@clerk/expo";
import { useSignIn } from "@clerk/expo/legacy";
import { AuthView } from "@clerk/expo/native-components";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Linking from "expo-linking";
import * as SplashScreen from "expo-splash-screen";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, useColorScheme, View } from "react-native";
import {
  EXPIRED_CODE_MESSAGE,
  INVALID_CODE_MESSAGE,
  signInTicket,
  ticketErrorMessage,
} from "./signIn";

export function SlubSignInGate({ children }: { readonly children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  if (isLoaded && isSignedIn) return children;
  return <SignedOutGate />;
}

function SignedOutGate() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const clerk = useSignIn();
  const [mode, setMode] = useState<"welcome" | "scan" | "email">("welcome");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const initialLinkTaken = useRef(false);
  const [permission, requestPermission] = useCameraPermissions();
  const dark = useColorScheme() === "dark";
  const foreground = dark ? "#e9dc99" : "#173d37";
  const background = dark ? "#102c28" : "#f7f6ed";

  const acceptCode = async (value: string) => {
    if (isSignedIn || pending.current) return;
    const ticket = signInTicket(value);
    if (!ticket) {
      setError(INVALID_CODE_MESSAGE);
      return;
    }
    if (!clerk.isLoaded) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await clerk.signIn.create({ strategy: "ticket", ticket });
      if (result.status !== "complete" || !result.createdSessionId) {
        setError(EXPIRED_CODE_MESSAGE);
        return;
      }
      await clerk.setActive({ session: result.createdSessionId });
    } catch (cause) {
      setError(ticketErrorMessage(cause));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  // The gate replaces AppContent, whose coordinator normally dismisses the native launch splash.
  useEffect(() => {
    if (isLoaded && !isSignedIn) void SplashScreen.hideAsync();
  }, [isLoaded, isSignedIn]);

  // Clerk must finish loading before a cold-start ticket can be consumed.
  useEffect(() => {
    if (!clerk.isLoaded || isSignedIn) return;
    if (!initialLinkTaken.current) {
      initialLinkTaken.current = true;
      void Linking.getInitialURL().then((url) => {
        if (url?.startsWith("slubcode://sign-in")) void acceptCode(url);
      });
    }
    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (url.startsWith("slubcode://sign-in")) void acceptCode(url);
    });
    return () => subscription.remove();
  }, [clerk.isLoaded, isSignedIn, acceptCode]);

  if (mode === "email" && isLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: background }}>
        <AuthView isDismissible={false} onHostBack={() => setMode("welcome")} />
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: background }]}>
      <Text style={[styles.brand, { color: foreground }]}>Slub Code</Text>
      <Text accessibilityRole="header" style={[styles.title, { color: foreground }]}>
        Sign in to your Slub account
      </Text>
      {!isLoaded ? (
        <ActivityIndicator color={foreground} />
      ) : mode === "scan" ? (
        <>
          <Text style={[styles.detail, { color: foreground }]}>
            Show the sign-in code in Slub Code on your Mac, then scan it here.
          </Text>
          {permission?.granted ? (
            <CameraView
              style={styles.camera}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={busy || error ? undefined : ({ data }) => void acceptCode(data)}
            />
          ) : (
            <>
              <Text style={[styles.detail, { color: foreground }]}>
                Allow camera access to scan your Mac’s sign-in code.
              </Text>
              <Pressable
                accessibilityRole="button"
                style={styles.button}
                onPress={() => {
                  if (permission?.canAskAgain === false) void Linking.openSettings();
                  else void requestPermission();
                }}
              >
                <Text style={styles.buttonText}>
                  {permission?.canAskAgain === false ? "Open camera settings" : "Allow camera"}
                </Text>
              </Pressable>
            </>
          )}
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              setMode("welcome");
              setError(null);
            }}
          >
            <Text style={[styles.link, { color: foreground }]}>Back</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            style={styles.button}
            onPress={() => {
              setMode("scan");
              setError(null);
            }}
          >
            <Text style={styles.buttonText}>Scan code from your Mac</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              setMode("email");
              setError(null);
            }}
          >
            <Text style={[styles.link, { color: foreground }]}>Sign in with email instead</Text>
          </Pressable>
        </>
      )}
      {busy ? <ActivityIndicator accessibilityLabel="Signing in" color={foreground} /> : null}
      {error ? (
        <>
          <Text accessibilityRole="alert" style={[styles.detail, { color: foreground }]}>
            {error}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => setError(null)}>
            <Text style={[styles.link, { color: foreground }]}>Try another code</Text>
          </Pressable>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 60,
    gap: 20,
  },
  brand: { fontSize: 20, fontWeight: "700" },
  title: { fontSize: 30, fontWeight: "700", textAlign: "center" },
  detail: { fontSize: 16, textAlign: "center" },
  button: {
    backgroundColor: "#173d37",
    borderRadius: 16,
    paddingHorizontal: 22,
    paddingVertical: 17,
  },
  buttonText: { color: "#e9dc99", fontSize: 17, fontWeight: "600", textAlign: "center" },
  link: { fontSize: 15, padding: 12, textDecorationLine: "underline" },
  camera: { width: "100%", maxWidth: 340, height: 300, borderRadius: 16, overflow: "hidden" },
});
