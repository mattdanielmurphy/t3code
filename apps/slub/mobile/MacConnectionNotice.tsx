import { useNavigation } from "@react-navigation/native";
import { View } from "react-native";

import { EmptyState } from "../components/ui/EmptyState";
import { openSettings } from "../features/settings/settings-navigation";
import { threadNotice } from "./macStatus";
import { useMacConnections } from "./useMacConnections";

export function useMacConnectionNotice(selectedId: string | null, hasThreads: boolean) {
  const navigation = useNavigation();
  const { computers, loading, network } = useMacConnections();
  const notice = loading ? null : threadNotice(computers, network, selectedId, hasThreads);
  if (!notice) return null;
  return (
    <View className="mx-2 my-3">
      <EmptyState
        {...notice}
        actionLabel="Environments"
        onAction={() => openSettings(navigation, "SettingsEnvironments")}
      />
    </View>
  );
}
