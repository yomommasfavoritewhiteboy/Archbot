import { useEffect, useState } from 'react';
import { BotShellView } from './components/BotShellView';
import { BridgeSensorsView } from './components/BridgeSensorsView';
import { CommandMatrixView } from './components/CommandMatrixView';
import { DropBotView } from './components/DropBotView';
import { SudoPermissionDialog } from './components/SudoPermissionDialog';
import { TopNav, type AppTab } from './components/TopNav';
import { useBridgeClient } from './hooks/useBridgeClient';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { initAndroidChrome } from './lib/nativeAndroid';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('bot');
  const [stagedCommand, setStagedCommand] = useState('checkupdates && sensors -j');
  const isOnline = useOnlineStatus();

  useEffect(() => {
    void initAndroidChrome();
  }, []);

  const bridge = useBridgeClient();

  const handleStageCommand = (command: string) => {
    setStagedCommand(command);
    setActiveTab('bot');
  };

  const handleStageAndRun = (command: string) => {
    setStagedCommand(command);
    setActiveTab('bot');
    void bridge.executeCommand(command);
  };

  const connectionLabel =
    bridge.connectionState === 'connected'
      ? bridge.transportMode === 'ssh-tunnel'
        ? 'SSH Tunnel Live'
        : 'WSS Bridge Live'
      : 'Bridge Setup';

  return (
    <div className="min-h-screen bg-[#090B0E] text-slate-100 pb-20 md:pb-8">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        dropRunning={bridge.sensors.dropRunning}
        needleMode={bridge.sensors.needleMode}
        onEmergencyStop={() =>
          void bridge.setDropState(false, bridge.sensors.needleMode, 'loot-drop-cycle', 180)
        }
        connectionLabel={connectionLabel}
      />

      {!isOnline && (
        <div className="bg-amber-500/15 border-b border-amber-500/40 px-4 py-2 text-center text-xs text-amber-200">
          Offline mode active — local command encyclopedia and cached controls remain available.
        </div>
      )}

      <main className="mx-auto max-w-7xl px-4 sm:px-6 pt-5 sm:pt-6">
        {activeTab === 'bot' && (
          <BotShellView
            chatHistory={bridge.chatHistory}
            shellLogs={bridge.shellLogs}
            stagedCommand={stagedCommand}
            onChangeStagedCommand={setStagedCommand}
            onExecuteCommand={bridge.executeCommand}
            onSendBotPrompt={bridge.sendBotPrompt}
            ollamaModel={bridge.ollamaModel}
            needleMode={bridge.sensors.needleMode}
            transportLabel={
              bridge.connectionState === 'connected' ? bridge.transportMode : 'sandbox'
            }
          />
        )}

        {activeTab === 'drop' && (
          <DropBotView
            dropRunning={bridge.sensors.dropRunning}
            needleMode={bridge.sensors.needleMode}
            dropCycles={bridge.sensors.dropCycles}
            ollamaModel={bridge.ollamaModel}
            onUpdateDropState={bridge.setDropState}
            onRunOllamaDropDecision={bridge.runOllamaDropDecision}
            onStageAndRunCommand={handleStageAndRun}
          />
        )}

        {activeTab === 'commands' && (
          <CommandMatrixView
            onStageCommand={handleStageCommand}
            onStageAndRunCommand={handleStageAndRun}
          />
        )}

        {activeTab === 'bridge' && (
          <BridgeSensorsView
            sensors={bridge.sensors}
            transportMode={bridge.transportMode}
            endpointUrl={bridge.endpointUrl}
            onChangeEndpointUrl={bridge.setEndpointUrl}
            pairingToken={bridge.pairingToken}
            onChangePairingToken={bridge.setPairingToken}
            onRegenerateToken={bridge.regenerateToken}
            compactProtocol={bridge.compactProtocol}
            onChangeCompactProtocol={bridge.setCompactProtocol}
            ollamaModel={bridge.ollamaModel}
            onChangeOllamaModel={bridge.setOllamaModel}
            customModels={bridge.customModels}
            onAddCustomModel={bridge.addCustomModel}
            onRemoveCustomModel={bridge.removeCustomModel}
            onRegisterCustomModel={bridge.registerCustomModelInOllama}
            connectionState={bridge.connectionState}
            connectionError={bridge.connectionError}
            onConnectBridge={bridge.connectBridge}
            onDisconnectBridge={bridge.disconnectBridge}
            onSetPowerProfile={bridge.setPowerProfile}
          />
        )}
      </main>

      <SudoPermissionDialog
        pending={bridge.pendingApproval}
        onApprove={() => void bridge.approvePendingCommand()}
        onDeny={bridge.denyPendingCommand}
      />
    </div>
  );
}
