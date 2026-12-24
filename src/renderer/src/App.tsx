import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  OVERHEAD_SPEAKER_IDS,
  SPEAKER_IDS,
  SPEAKER_MAP,
  type SpeakerId
} from '@shared/speakers';
import {
  assignSpeakerOutput,
  buildChannelMapFromPreset,
  type AudioBackendId,
  type AudioDeviceInfo,
  type BackendCapabilityReport,
  type ChannelMap,
  type ChannelMapPresetId
} from '@shared/routing';
import type { MeterSnapshot, SpeakerTrimState, TestSignalType } from '@shared/dsp';
import type { SpatialSceneId } from '@shared/scenes';
import { vbapPanner, type SpeakerGainMap } from '@shared/vbap';
import { AtmosAudioController } from './audio/audioController';
import { TopBar, type AppTab } from './components/TopBar';
import { SpatialBanner } from './components/SpatialBanner';
import { SpeakerIdView } from './components/SpeakerIdView';
import { Visualizer3DView } from './components/Visualizer3DView';
import { OutputRoutingView } from './components/OutputRoutingView';
import { BusMeterStrip } from './components/BusMeterStrip';

function createInitialMeters(): MeterSnapshot {
  return Object.fromEntries(
    SPEAKER_IDS.map((id) => [id, { rmsDb: -96, peakDb: -96 }])
  ) as MeterSnapshot;
}

function createInitialTrims(): Record<SpeakerId, SpeakerTrimState> {
  return Object.fromEntries(
    SPEAKER_IDS.map((id) => [id, { gainDb: 0, invertPolarity: false, muted: false }])
  ) as Record<SpeakerId, SpeakerTrimState>;
}

export const App: React.FC = () => {
  const controllerRef = useRef<AtmosAudioController | null>(null);
  const seqTimerRef = useRef<number | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('speaker-id');
  const [selectedSpeaker, setSelectedSpeaker] = useState<SpeakerId>('FL');
  const [activeSpeakers, setActiveSpeakers] = useState<SpeakerId[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playingLabel, setPlayingLabel] = useState<string>('');
  const [idSignalType, setIdSignalType] = useState<TestSignalType>('pink');
  const [sequenceRunning, setSequenceRunning] = useState<boolean>(false);

  // 3D Visualizer state
  const [activeScene, setActiveScene] = useState<SpatialSceneId>('manual');
  const [manualSpatialSignal, setManualSpatialSignal] = useState<TestSignalType>('pink');
  const [liveGains, setLiveGains] = useState<SpeakerGainMap>(() => vbapPanner.createZeroGains());

  // Output, Routing, Calibration & Meters
  const [channelMap, setChannelMap] = useState<ChannelMap>(() =>
    buildChannelMapFromPreset('windows-mask', 8)
  );
  const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
  const [report, setReport] = useState<BackendCapabilityReport>({
    backend: 'web-audio',
    deviceId: 'default',
    deviceName: 'Initializing audio subsystem...',
    channels: 8,
    sampleRate: 48000,
    channelLayoutLabel: 'Detecting...',
    spatialAudioAvailable: false,
    spatialIncludesHeights: false,
    spatialMaxDynamicObjects: 0,
    isNativeHelperConnected: false
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [switchingSpatial, setSwitchingSpatial] = useState<boolean>(false);

  const [masterVolume, setMasterVolume] = useState<number>(0.72);
  const [masterMuted, setMasterMuted] = useState<boolean>(false);
  const [lfeCutoffHz, setLfeCutoffHz] = useState<number>(120);
  const [trims, setTrims] = useState<Record<SpeakerId, SpeakerTrimState>>(createInitialTrims);
  const [meters, setMeters] = useState<MeterSnapshot>(createInitialMeters);

  // Initialize unified audio controller once
  useEffect(() => {
    const ctrl = new AtmosAudioController({
      onMeters: (snapshot) => setMeters(snapshot),
      onReportChange: (nextReport) => {
        setReport(nextReport);
        setChannelMap(ctrl.getChannelMap());
      },
      onDevicesChange: (devs) => setDevices(devs),
      onError: (msg) => setErrorMessage(msg)
    });
    controllerRef.current = ctrl;
    void ctrl.initialize();

    return () => {
      if (seqTimerRef.current) window.clearInterval(seqTimerRef.current);
      ctrl.dispose();
    };
  }, []);

  const stopSequenceOnly = useCallback(() => {
    if (seqTimerRef.current !== null) {
      window.clearInterval(seqTimerRef.current);
      seqTimerRef.current = null;
    }
    setSequenceRunning(false);
  }, []);

  const handleStopAll = useCallback(() => {
    stopSequenceOnly();
    setIsPlaying(false);
    setActiveSpeakers([]);
    setPlayingLabel('');
    setLiveGains(vbapPanner.createZeroGains());
    void controllerRef.current?.stopImmediate();
  }, [stopSequenceOnly]);

  // Global Space / Escape STOP shortcut
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      if (ev.code === 'Space' || ev.code === 'Escape') {
        ev.preventDefault();
        handleStopAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStopAll]);

  // Section 1: Click single speaker (strict isolation — stops previous immediately)
  const handleClickSpeaker = useCallback(
    (id: SpeakerId) => {
      stopSequenceOnly();
      setSelectedSpeaker(id);
      if (channelMap[id] === null) {
        handleStopAll();
        return;
      }
      const gains = vbapPanner.createZeroGains();
      gains[id] = 1.0;
      setLiveGains(gains);
      setActiveSpeakers([id]);
      setIsPlaying(true);
      setPlayingLabel(`${id} (${SPEAKER_MAP[id].name})`);
      void controllerRef.current?.playSingleSpeaker(id, idSignalType);
    },
    [channelMap, handleStopAll, idSignalType, stopSequenceOnly]
  );

  const handleSelectIdSignal = useCallback(
    (sig: TestSignalType) => {
      setIdSignalType(sig);
      if (isPlaying && activeSpeakers.length === 1 && activeTab === 'speaker-id') {
        void controllerRef.current?.playSingleSpeaker(activeSpeakers[0], sig);
      }
    },
    [activeSpeakers, activeTab, isPlaying]
  );

  const handleToggleSequence = useCallback(() => {
    if (sequenceRunning) {
      handleStopAll();
      return;
    }
    const routed = SPEAKER_IDS.filter((id) => channelMap[id] !== null);
    if (routed.length === 0) return;

    setSequenceRunning(true);
    let idx = 0;

    const triggerStep = (speaker: SpeakerId) => {
      setSelectedSpeaker(speaker);
      const gains = vbapPanner.createZeroGains();
      gains[speaker] = 1.0;
      setLiveGains(gains);
      setActiveSpeakers([speaker]);
      setIsPlaying(true);
      setPlayingLabel(`SEQ • ${speaker}`);
      void controllerRef.current?.playSingleSpeaker(speaker, idSignalType);
    };

    triggerStep(routed[0]);
    seqTimerRef.current = window.setInterval(() => {
      idx++;
      if (idx >= routed.length) {
        handleStopAll();
      } else {
        triggerStep(routed[idx]);
      }
    }, 2400);
  }, [channelMap, handleStopAll, idSignalType, sequenceRunning]);

  const handlePlayPair = useCallback(
    (pair: [SpeakerId, SpeakerId]) => {
      stopSequenceOnly();
      setSelectedSpeaker(pair[0]);
      const gains = vbapPanner.createZeroGains();
      gains[pair[0]] = 0.7071;
      gains[pair[1]] = 0.7071;
      setLiveGains(gains);
      setActiveSpeakers([pair[0], pair[1]]);
      setIsPlaying(true);
      setPlayingLabel(`PAIR • ${pair[0]} + ${pair[1]}`);
      void controllerRef.current?.playPairSpeakers(pair, idSignalType);
    },
    [idSignalType, stopSequenceOnly]
  );

  // Section 2: 3D Spatial Visualizer callbacks
  const handleStartSpatial = useCallback(
    (gains: SpeakerGainMap, signal: TestSignalType, scene: SpatialSceneId) => {
      stopSequenceOnly();
      setLiveGains(gains);
      setActiveSpeakers(SPEAKER_IDS.filter((id) => gains[id] > 0.05));
      setIsPlaying(true);
      setPlayingLabel(scene === 'manual' ? '3D VBAP EMITTER' : `SCENE • ${scene.toUpperCase()}`);
      void controllerRef.current?.setSpatialPlayback(true, gains, signal, scene);
    },
    [stopSequenceOnly]
  );

  const handleUpdateSpatialGains = useCallback((gains: SpeakerGainMap) => {
    setLiveGains(gains);
    setActiveSpeakers(SPEAKER_IDS.filter((id) => gains[id] > 0.05));
    controllerRef.current?.updateSpatialGains(gains);
  }, []);

  const handleSelectScene = useCallback(
    (scene: SpatialSceneId, initialGains: SpeakerGainMap) => {
      setActiveScene(scene);
      if (isPlaying && activeTab === 'visualizer-3d') {
        const sig = scene === 'manual' ? manualSpatialSignal : 'scene';
        setLiveGains(initialGains);
        setPlayingLabel(scene === 'manual' ? '3D VBAP EMITTER' : `SCENE • ${scene.toUpperCase()}`);
        void controllerRef.current?.setSpatialPlayback(true, initialGains, sig, scene);
      }
    },
    [activeTab, isPlaying, manualSpatialSignal]
  );

  const handleChangeManualSpatialSignal = useCallback(
    (sig: TestSignalType) => {
      setManualSpatialSignal(sig);
      if (isPlaying && activeTab === 'visualizer-3d' && activeScene === 'manual') {
        void controllerRef.current?.setSpatialPlayback(true, liveGains, sig, 'manual');
      }
    },
    [activeScene, activeTab, isPlaying, liveGains]
  );

  // Section 3: Output, Routing, Calibration & Diagnostics
  const handleSelectBackendDevice = useCallback(
    async (backend: AudioBackendId, deviceId: string) => {
      handleStopAll();
      await controllerRef.current?.selectOutput(backend, deviceId, undefined, true);
    },
    [handleStopAll]
  );

  const handleSwitchToSpatialSound = useCallback(async () => {
    setSwitchingSpatial(true);
    try {
      handleStopAll();
      const targetDev =
        devices.find((d) => d.spatialAudioSupported && d.isDefault) ??
        devices.find((d) => d.spatialAudioSupported);
      await controllerRef.current?.selectOutput(
        'windows-spatial-sound',
        targetDev?.id ?? report.deviceId,
        buildChannelMapFromPreset('windows-mask', 12),
        true
      );
    } finally {
      setSwitchingSpatial(false);
    }
  }, [devices, handleStopAll, report.deviceId]);

  const handleAssignSpeaker = useCallback((speaker: SpeakerId, outputIdx: number | null) => {
    setChannelMap((prev) => {
      const next = assignSpeakerOutput(prev, speaker, outputIdx);
      void controllerRef.current?.setChannelMap(next);
      return next;
    });
  }, []);

  const handleApplyPreset = useCallback(async (preset: ChannelMapPresetId) => {
    if (!controllerRef.current) return;
    const next = await controllerRef.current.applyPreset(preset);
    setChannelMap(next);
  }, []);

  const handleChangeMasterVolume = useCallback(
    (vol: number) => {
      setMasterVolume(vol);
      void controllerRef.current?.setMasterVolume(vol, masterMuted);
    },
    [masterMuted]
  );

  const handleToggleMasterMute = useCallback(() => {
    setMasterMuted((prev) => {
      const next = !prev;
      void controllerRef.current?.setMasterVolume(masterVolume, next);
      return next;
    });
  }, [masterVolume]);

  const handleChangeLfeCutoff = useCallback((hz: number) => {
    setLfeCutoffHz(hz);
    void controllerRef.current?.setLfeCutoff(hz);
  }, []);

  const handleUpdateTrim = useCallback((id: SpeakerId, trim: Partial<SpeakerTrimState>) => {
    setTrims((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...trim }
    }));
    void controllerRef.current?.setSpeakerTrim(id, trim);
  }, []);

  const handleCopyDiagnostics = useCallback(async () => {
    const diag = {
      app: 'Atmos Spatial Audio Tester',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      platform: window.atmosBridge?.getPlatform() ?? navigator.platform,
      activeOutput: report,
      channelMap,
      lfeCutoffHz,
      masterVolume,
      masterMuted,
      detectedDevices: devices,
      lastError: errorMessage
    };
    await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
  }, [channelMap, devices, errorMessage, lfeCutoffHz, masterMuted, masterVolume, report]);

  const unroutedHeightCount = OVERHEAD_SPEAKER_IDS.filter((id) => channelMap[id] === null).length;

  return (
    <div className="app-shell">
      <TopBar
        activeTab={activeTab}
        onSelectTab={(tab) => {
          if (tab !== activeTab) {
            stopSequenceOnly();
          }
          setActiveTab(tab);
        }}
        isPlaying={isPlaying}
        playingLabel={playingLabel}
        onStop={handleStopAll}
        report={report}
      />

      <SpatialBanner
        report={report}
        unroutedHeightCount={unroutedHeightCount}
        onSwitchToSpatialSound={() => void handleSwitchToSpatialSound()}
        onOpenRouting={() => setActiveTab('routing')}
        switching={switchingSpatial}
      />

      {activeTab === 'speaker-id' && (
        <SpeakerIdView
          selectedSpeaker={selectedSpeaker}
          activeSpeakers={activeSpeakers}
          isPlaying={isPlaying}
          signalType={idSignalType}
          sequenceRunning={sequenceRunning}
          channelMap={channelMap}
          report={report}
          trims={trims}
          lfeCutoffHz={lfeCutoffHz}
          meters={meters}
          onClickSpeaker={handleClickSpeaker}
          onSelectSignal={handleSelectIdSignal}
          onToggleSequence={handleToggleSequence}
          onPlayPair={handlePlayPair}
          onUpdateTrim={handleUpdateTrim}
          onChangeLfeCutoff={handleChangeLfeCutoff}
          onStop={handleStopAll}
        />
      )}

      {activeTab === 'visualizer-3d' && (
        <Visualizer3DView
          isPlaying={isPlaying}
          activeScene={activeScene}
          manualSignal={manualSpatialSignal}
          channelMap={channelMap}
          liveGains={liveGains}
          onStartSpatial={handleStartSpatial}
          onUpdateGains={handleUpdateSpatialGains}
          onSelectScene={handleSelectScene}
          onChangeManualSignal={handleChangeManualSpatialSignal}
          onStop={handleStopAll}
        />
      )}

      {activeTab === 'routing' && (
        <OutputRoutingView
          report={report}
          devices={devices}
          channelMap={channelMap}
          masterVolume={masterVolume}
          masterMuted={masterMuted}
          errorMessage={errorMessage}
          activeSpeakers={activeSpeakers}
          isPlaying={isPlaying}
          onSelectBackendDevice={(b, d) => void handleSelectBackendDevice(b, d)}
          onRescanDevices={() => void controllerRef.current?.rescanDevices()}
          onAssignSpeaker={handleAssignSpeaker}
          onApplyPreset={(p) => void handleApplyPreset(p)}
          onTestSpeaker={handleClickSpeaker}
          onChangeMasterVolume={handleChangeMasterVolume}
          onToggleMasterMute={handleToggleMasterMute}
          onCopyDiagnostics={handleCopyDiagnostics}
        />
      )}

      <BusMeterStrip
        meters={meters}
        channelMap={channelMap}
        activeSpeakers={activeSpeakers}
        isPlaying={isPlaying}
        masterVolume={masterVolume}
        masterMuted={masterMuted}
        onChangeMasterVolume={handleChangeMasterVolume}
        onToggleMasterMute={handleToggleMasterMute}
        onClickChannel={handleClickSpeaker}
      />
    </div>
  );
};
