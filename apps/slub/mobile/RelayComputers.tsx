import { useAuth } from "@clerk/expo";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { AppText as Text } from "../components/ui/AppText";
import { CloudEnvironmentRows } from "../features/connection/CloudEnvironmentRows";
import { useConnectionController } from "../features/connection/useConnectionController";
import { useRemoteConnections } from "../state/use-remote-environment-registry";

export function RelayAutoConnect() {
  const { userId } = useAuth();
  const controller = useConnectionController();
  const attempted = useRef(new Set<string>());
  // Relay discovery is external account state. Register each discovered computer once; the
  // connection runtime owns subsequent reconnection and the rows retain their manual retry.
  useEffect(() => {
    for (const entry of controller.availableRelayEnvironments) {
      const key = `${userId}:${entry.environment.environmentId}`;
      if (attempted.current.has(key)) continue;
      attempted.current.add(key);
      void controller.connectRelayEnvironment(entry.environment);
    }
  }, [userId, controller]);
  return null;
}

export function RelayComputers() {
  const navigation = useNavigation();
  const { connectedEnvironments, onSetEnvironmentEnabled, onRemoveEnvironmentPress } =
    useRemoteConnections();
  return (
    <View collapsable={false} className="gap-3">
      <CloudEnvironmentRows
        showHeader={false}
        connectedCloudEnvironments={connectedEnvironments.filter((entry) => entry.isRelayManaged)}
        onOpenEnvironment={(environmentId) =>
          navigation.navigate("SettingsEnvironmentDetail", { environmentId })
        }
        onSetEnvironmentEnabled={onSetEnvironmentEnabled}
        onRemoveEnvironment={onRemoveEnvironmentPress}
      />
      <Text className="px-4 text-sm leading-normal text-foreground-muted">
        Computers signed in to your Slub account show up here by themselves. If yours is missing,
        open Slub Code on it, go to Settings → Connections and turn on Slub account for This Mac.
      </Text>
    </View>
  );
}
