import IconVolume from "@tabler/icons-react-native/IconVolume";
import { speakableText } from "@t3tools/client-runtime/read-aloud";
import {
  SPEECHIFY_READER_URL,
  speechifyReaderScript,
} from "@t3tools/client-runtime/speechify-reader";
import { useGT } from "gt-react-native";
import { memo, useRef, useState } from "react";
import { Modal, Pressable, View, type ColorValue } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { AppText } from "../../components/ui/AppText";
import { BrowserChrome } from "../browser/BrowserBar";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export const SpeechifyReaderButton = memo(function SpeechifyReaderButton(props: {
  readonly text: string;
  readonly tintColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  const [text, setText] = useState<string | null>(null);
  const close = () => setText(null);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Read in Speechify")}
        hitSlop={8}
        onPress={() => {
          const plainText = speakableText(props.text);
          if (plainText) setText(plainText);
        }}
        className="items-center justify-center rounded-lg active:opacity-50"
        style={{ width: props.buttonSize, height: props.buttonSize }}
      >
        <IconVolume size={props.iconSize} color={props.tintColor} />
      </Pressable>
      {text !== null && <SpeechifyReader text={text} onClose={close} />}
    </>
  );
});

function SpeechifyReader({
  text,
  onClose,
}: {
  readonly text: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const reader = useRef<WebView<object>>(null);
  const { themeVariables } = useAppearancePreferences();
  const started = useRef(false);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [canGoBack, setCanGoBack] = useState(false);
  const [address, setAddress] = useState(SPEECHIFY_READER_URL);

  function openReply(url: string) {
    if (started.current) return;
    const page = new URL(url);
    if (
      page.origin !== new URL(SPEECHIFY_READER_URL).origin ||
      (page.pathname !== "/" && page.pathname !== "/library")
    ) {
      return;
    }
    started.current = true;
    reader.current?.injectJavaScript(`void ${speechifyReaderScript(text, true)}; true;`);
  }

  function retry() {
    if (status === "ready") {
      reader.current?.reload();
      return;
    }
    started.current = false;
    setStatus("loading");
    reader.current?.injectJavaScript(
      `window.location.assign(${JSON.stringify(SPEECHIFY_READER_URL)}); true;`,
    );
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView
        edges={["left", "right", "bottom"]}
        style={{ flex: 1, backgroundColor: themeVariables["--color-sheet-solid"] }}
      >
        <BrowserChrome
          scrollsUnderBar={false}
          bar={{
            url: address,
            editable: false,
            canReload: true,
            canGoBack,
            onClose,
            onBack: () => reader.current?.goBack(),
            onReload: retry,
            onSubmit: () => undefined,
          }}
        >
          {() => (
            <View className="flex-1">
              {status === "unavailable" && (
                <AppText className="px-4 py-2 text-foreground-secondary">
                  {gt("If Speechify asks you to sign in, sign in and reload the Reader.")}
                </AppText>
              )}
              <WebView<object>
                ref={reader}
                source={{ uri: SPEECHIFY_READER_URL }}
                allowsInlineMediaPlayback
                mediaPlaybackRequiresUserAction={false}
                setSupportMultipleWindows={false}
                onError={() => setStatus("unavailable")}
                onNavigationStateChange={(event) => {
                  const { origin } = new URL(event.url, SPEECHIFY_READER_URL);
                  if (origin !== "null") setAddress(origin);
                  setCanGoBack(event.canGoBack);
                  if (!event.loading) openReply(event.url);
                }}
                onLoad={({ nativeEvent }) => openReply(nativeEvent.url)}
                onMessage={({ nativeEvent }) => {
                  if (!nativeEvent.url.startsWith(SPEECHIFY_READER_URL)) return;
                  if (nativeEvent.data === "speechify-reader:ready") setStatus("ready");
                  if (nativeEvent.data === "speechify-reader:unavailable") {
                    setStatus("unavailable");
                  }
                }}
              />
            </View>
          )}
        </BrowserChrome>
      </SafeAreaView>
    </Modal>
  );
}
