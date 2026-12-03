import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { ChunkItem, LessonDoc, LanguageMode, CohortAudioSettings, LessonPart, LessonTopicInfo, LessonGrammar } from '../types';
import { getLessonById as getFirestoreLessonById } from '../services/firestoreService';
import { syncLessonCachedAudioToCloud } from '../services/cloudAudioStorageService';
import { curriculumRegistry } from '../services/curriculumRegistry';
import { playTopicTransitionChime, playLessonCompletionFanfare, playPartTransitionChime } from '../utils/audioChimes';
import { audioPlayer, GOOGLE_TTS_VOICES, ALL_VOICES, AudioProvider, VoiceOption, AudioBatchTarget, PreferredAudioSource, isPhantomLevelAEn } from '../services/googleTtsService';
import { DEEPGRAM_AURA_VOICES } from '../services/deepgramTtsService';
import { modelRegistryService } from '../services/modelRegistryService';
import { usePresenterClicker } from '../hooks/usePresenterClicker';
import { shortcutConfigService } from '../services/shortcutConfigService';
import { PartsDrawer, groupChunksIntoParts } from './PartsDrawer';
import { ChunkListPreviewDrawer } from './ChunkListPreviewDrawer';
import { PresentationProgressBar } from './PresentationProgressBar';
import { AudioDiagnosticModal } from './AudioDiagnosticModal';
import { GrammarSlideView } from './GrammarSlideView';
import { playPartIntro } from '../services/partAudioService';
import { AudioSourceType } from '../services/googleTtsService';
import confetti from 'canvas-confetti';
import { 
  Volume2, 
  ChevronLeft, 
  ChevronRight, 
  Layers,
  Moon, 
  SunMedium,
  Maximize2, 
  Minimize2, 
  Keyboard, 
  Eye, 
  EyeOff,
  GraduationCap,
  Sparkles,
  RefreshCw,
  Radio,
  Activity,
  Cloud,
  Laptop,
  Signal,
  SignalHigh,
  SignalMedium,
  SignalLow,
  Wifi,
  WifiOff,
  BookOpen,
  TrendingUp,
  Zap,
  CheckCircle2,
  X,
  Sliders,
  Search,
  Play,
  Check,
  ChevronDown
} from 'lucide-react';

interface ClassroomPresentationProps {
  lesson?: LessonDoc | null;
  initialLessonId?: string;
  sessionNumber?: number;
  onExit?: () => void;
  audioSettings?: CohortAudioSettings;
  courseLevel?: string;
  onSelectLesson?: (lessonId: string, sessionNumber?: number) => void;
  onUpdateAudioSettings?: (settings: CohortAudioSettings) => void;
}

export const ClassroomPresentation: React.FC<ClassroomPresentationProps> = ({
  lesson: providedLesson,
  initialLessonId = "level_b_day_1",
  sessionNumber = 1,
  onExit,
  audioSettings,
  courseLevel = 'LEVEL_B',
  onSelectLesson,
  onUpdateAudioSettings
}) => {
  const [currentLessonId, setCurrentLessonId] = useState<string>(() => {
    const candidate = providedLesson?.id ? providedLesson : curriculumRegistry.getLessonById(initialLessonId);
    if (candidate && candidate.is_active === false) {
      const firstActive = curriculumRegistry.getLessons(courseLevel).find(l => l.is_active !== false) ||
        curriculumRegistry.getAllLessons().find(l => l.is_active !== false);
      if (firstActive) return firstActive.id;
    }
    if (providedLesson?.id) return providedLesson.id;
    return initialLessonId || 'level_b_day_1';
  });
  const [fetchedLessonDoc, setFetchedLessonDoc] = useState<LessonDoc | null>(providedLesson || null);
  const [currentChunkIndex, setCurrentChunkIndex] = useState<number>(0);
  const [showSubtitle, setShowSubtitle] = useState<boolean>(true);
  const [isBlackout, setIsBlackout] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isPartsDrawerOpen, setIsPartsDrawerOpen] = useState<boolean>(false);
  const [isChunkListOpen, setIsChunkListOpen] = useState<boolean>(false);
  const [isTopicCompleteGate, setIsTopicCompleteGate] = useState<boolean>(false);
  const [isLessonCompleteGate, setIsLessonCompleteGate] = useState<boolean>(false);
  const [isGrammarSlide, setIsGrammarSlide] = useState<boolean>(true);
  const [isPartAnnounceEnabled, setIsPartAnnounceEnabled] = useState<boolean>(() => {
    if (audioSettings?.part_announce_enabled !== undefined) {
      return audioSettings.part_announce_enabled;
    }
    const saved = localStorage.getItem('chunks_part_announce_enabled');
    return saved !== null ? saved === 'true' : true;
  });
  const [isPartAutoplayChunk, setIsPartAutoplayChunk] = useState<boolean>(() => {
    if (audioSettings?.part_intro_autoplay_chunk !== undefined) {
      return audioSettings.part_intro_autoplay_chunk;
    }
    const saved = localStorage.getItem('chunks_part_autoplay_chunk');
    return saved !== null ? saved === 'true' : false;
  });
  const [isPartChimeEnabled, setIsPartChimeEnabled] = useState<boolean>(() => {
    if (audioSettings?.part_transition_chime_enabled !== undefined) {
      return audioSettings.part_transition_chime_enabled;
    }
    const saved = localStorage.getItem('chunks_part_chime_enabled');
    return saved !== null ? saved === 'true' : true;
  });
  const [isAwaitingFirstChunkPlay, setIsAwaitingFirstChunkPlay] = useState<boolean>(false);
  const [partAnnounceBanner, setPartAnnounceBanner] = useState<{ title: string; partNumber?: number } | null>(null);
  const partAnnounceSeqRef = useRef<number>(0);
  const [partOverridesRev, setPartOverridesRev] = useState(0);

  useEffect(() => {
    const handlePartOverridesUpdated = () => {
      setPartOverridesRev(v => v + 1);
    };
    window.addEventListener('chunks:part-overrides-updated', handlePartOverridesUpdated);
    return () => {
      window.removeEventListener('chunks:part-overrides-updated', handlePartOverridesUpdated);
    };
  }, []);

  // Redesign Popover States
  const [isLessonSwitcherOpen, setIsLessonSwitcherOpen] = useState<boolean>(false);
  const [isSoundSettingsOpen, setIsSoundSettingsOpen] = useState<boolean>(false);
  const [lessonSearchQuery, setLessonSearchQuery] = useState<string>('');
  const [switcherScopeTab, setSwitcherScopeTab] = useState<'CURRENT' | 'ALL'>('CURRENT');
  const [isAuditioningEn, setIsAuditioningEn] = useState<boolean>(false);
  const [isAuditioningVi, setIsAuditioningVi] = useState<boolean>(false);

  const lessonSwitcherRef = useRef<HTMLDivElement>(null);
  const soundSettingsRef = useRef<HTMLDivElement>(null);

  // Audio parameters & Real Google Cloud TTS Models
  const [selectedVoice, setSelectedVoice] = useState<string>(() => {
    const v = audioSettings?.voice_profile_en;
    return v || 'flux-cliff-en';
  });
  const [selectedVoiceVi, setSelectedVoiceVi] = useState<string>(
    audioSettings?.voice_profile_vi || 'vi-VN-Neural2-A'
  );
  const [speed, setSpeed] = useState<number>(audioSettings?.default_speed || 1.0);
  const [repeatCount, setRepeatCount] = useState<number>(1);
  // Seconds between repeats (session-only, not persisted; resets to 1s each time Focus Mode opens)
  const [repeatDelaySec, setRepeatDelaySec] = useState<number>(1);
  const [languageMode, setLanguageMode] = useState<LanguageMode>(
    audioSettings?.language_mode || 'EN_ONLY'
  );
  const [audioError, setAudioError] = useState<string | null>(null);
  const playbackSequenceRef = useRef(0);
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [isAudioLoading, setIsAudioLoading] = useState<boolean>(false);
  const [gcsConnectionStatus, setGcsConnectionStatus] = useState<'Connected' | 'Reconnecting'>('Connected');
  const [signalStrength, setSignalStrength] = useState<'high' | 'medium' | 'low'>('high');
  const [isCheckingGcs, setIsCheckingGcs] = useState<boolean>(false);
  const [activeSpeechStep, setActiveSpeechStep] = useState<'en' | 'vi' | 'idle'>('idle');
  const [highContrastDark, setHighContrastDark] = useState<boolean>(false);
  const [showKeyboardGuide, setShowKeyboardGuide] = useState<boolean>(false);
  const [mainTextMode, setMainTextMode] = useState<'normal' | 'compact' | 'hidden'>('normal');

  const cycleMainTextMode = useCallback(() => {
    setMainTextMode(prev => {
      if (prev === 'normal') return 'compact';
      if (prev === 'compact') return 'hidden';
      return 'normal';
    });
  }, []);
  const [isDiagnosticOpen, setIsDiagnosticOpen] = useState<boolean>(false);
  const [activeAudioSource, setActiveAudioSource] = useState<AudioSourceType>(audioPlayer.getLastSource());
  
  // Dual-Layer Voice Mode Switcher (Human Studio vs AI Voice)
  const [preferredAudioSource, setPreferredAudioSourceState] = useState<PreferredAudioSource>(audioPlayer.getPreferredAudioSource());
  const [audioSwitchToast, setAudioSwitchToast] = useState<string | null>(null);
  const audioSwitchToastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsub = audioPlayer.onPreferredAudioSourceChange((source) => {
      setPreferredAudioSourceState(source);
    });
    return () => {
      unsub();
      if (audioSwitchToastTimeoutRef.current) {
        clearTimeout(audioSwitchToastTimeoutRef.current);
      }
    };
  }, []);

  const handleToggleAudioSource = useCallback(() => {
    const nextSource: PreferredAudioSource = preferredAudioSource === 'human' ? 'tts' : 'human';
    audioPlayer.setPreferredAudioSource(nextSource);
    setPreferredAudioSourceState(nextSource);

    if (audioSwitchToastTimeoutRef.current) {
      clearTimeout(audioSwitchToastTimeoutRef.current);
    }
    const message = nextSource === 'human' 
      ? '🎙️ Active: Human Studio Audio' 
      : '🤖 Active: AI Voice TTS';
    setAudioSwitchToast(message);
    audioSwitchToastTimeoutRef.current = setTimeout(() => {
      setAudioSwitchToast(null);
    }, 2400);
  }, [preferredAudioSource]);
  
  // Audio Provider & Batch Pre-generation Engine
  const [audioProvider, setAudioProvider] = useState<AudioProvider>(audioPlayer.getAudioProvider());
  const [, setRegistryRevision] = useState<number>(0);

  useEffect(() => {
    return modelRegistryService.subscribe(() => {
      setRegistryRevision(r => r + 1);
    });
  }, []);

  const [shortcutConfig, setShortcutConfig] = useState(() => shortcutConfigService.getConfig());
  useEffect(() => {
    return shortcutConfigService.subscribe(() => {
      setShortcutConfig(shortcutConfigService.getConfig());
    });
  }, []);
  const [prepTarget, setPrepTarget] = useState<AudioBatchTarget>('BOTH');
  const [isPreparingAudio, setIsPreparingAudio] = useState<boolean>(false);
  const [prepProgress, setPrepProgress] = useState<{ current: number; total: number; text: string } | null>(null);
  const [isPrepModalOpen, setIsPrepModalOpen] = useState<boolean>(false);
  const [prepSummary, setPrepSummary] = useState<{ prepared: number; failed: number } | null>(null);

  // Outside click listeners for popovers
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (lessonSwitcherRef.current && !lessonSwitcherRef.current.contains(event.target as Node)) {
        setIsLessonSwitcherOpen(false);
      }
      if (soundSettingsRef.current && !soundSettingsRef.current.contains(event.target as Node)) {
        setIsSoundSettingsOpen(false);
      }
    };

    if (isLessonSwitcherOpen || isSoundSettingsOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [isLessonSwitcherOpen, isSoundSettingsOpen]);

  const handleSwitchLesson = useCallback((newLessonId: string) => {
    const cleanId = newLessonId;
    audioPlayer.stop();
    setIsTopicCompleteGate(false);
    setIsLessonCompleteGate(false);
    setIsGrammarSlide(true);
    setCurrentLessonId(cleanId);
    setCurrentChunkIndex(0);
    const localDoc = curriculumRegistry.getLessonById(cleanId);
    if (localDoc) {
      setFetchedLessonDoc(localDoc);
    }
    onSelectLesson?.(cleanId);
    setIsLessonSwitcherOpen(false);
    setLessonSearchQuery('');
  }, [onSelectLesson]);

  // Synchronize when initialLessonId changes
  useEffect(() => {
    if (initialLessonId && initialLessonId !== currentLessonId) {
      const candidate = curriculumRegistry.getLessonById(initialLessonId);
      if (candidate && candidate.is_active === false) {
        const firstActive = curriculumRegistry.getLessons(courseLevel).find(l => l.is_active !== false) ||
          curriculumRegistry.getAllLessons().find(l => l.is_active !== false);
        if (firstActive && firstActive.id !== currentLessonId) {
          handleSwitchLesson(firstActive.id);
          return;
        }
      }
      handleSwitchLesson(initialLessonId);
    }
  }, [initialLessonId, currentLessonId, handleSwitchLesson, courseLevel]);

  // Synchronize when currentLessonId points to an inactive lesson
  useEffect(() => {
    const candidate = fetchedLessonDoc || curriculumRegistry.getLessonById(currentLessonId);
    if (candidate && candidate.is_active === false) {
      const firstActive = curriculumRegistry.getLessons(courseLevel).find(l => l.is_active !== false) ||
        curriculumRegistry.getAllLessons().find(l => l.is_active !== false);
      if (firstActive && firstActive.id !== currentLessonId) {
        handleSwitchLesson(firstActive.id);
      }
    }
  }, [currentLessonId, courseLevel, fetchedLessonDoc, handleSwitchLesson]);

  // Synchronize when providedLesson changes
  useEffect(() => {
    if (providedLesson) {
      if (providedLesson.is_active === false) {
        const firstActive = curriculumRegistry.getLessons(courseLevel).find(l => l.is_active !== false) ||
          curriculumRegistry.getAllLessons().find(l => l.is_active !== false);
        if (firstActive) {
          handleSwitchLesson(firstActive.id);
          return;
        }
      }
      setIsTopicCompleteGate(false);
      setIsLessonCompleteGate(false);
      setIsGrammarSlide(true);
      setFetchedLessonDoc(providedLesson);
      setCurrentLessonId(providedLesson.id);
      setCurrentChunkIndex(0);
    }
  }, [providedLesson, courseLevel, handleSwitchLesson]);
  // Sync when audioSettings prop updates externally
  useEffect(() => {
    if (audioSettings) {
      if (audioSettings.voice_profile_en && audioSettings.voice_profile_en !== selectedVoice) {
        const cleanEn = audioSettings.voice_profile_en;
        setSelectedVoice(cleanEn);
      }
      if (audioSettings.voice_profile_vi && audioSettings.voice_profile_vi !== selectedVoiceVi) {
        setSelectedVoiceVi(audioSettings.voice_profile_vi);
      }
      if (audioSettings.language_mode && audioSettings.language_mode !== languageMode) {
        setLanguageMode(audioSettings.language_mode);
      }
      if (audioSettings.default_speed && audioSettings.default_speed !== speed) {
        setSpeed(audioSettings.default_speed);
      }
      if (audioSettings.part_announce_enabled !== undefined && audioSettings.part_announce_enabled !== isPartAnnounceEnabled) {
        setIsPartAnnounceEnabled(audioSettings.part_announce_enabled);
      }
      if (audioSettings.part_intro_autoplay_chunk !== undefined && audioSettings.part_intro_autoplay_chunk !== isPartAutoplayChunk) {
        setIsPartAutoplayChunk(audioSettings.part_intro_autoplay_chunk);
      }
      if (audioSettings.part_transition_chime_enabled !== undefined && audioSettings.part_transition_chime_enabled !== isPartChimeEnabled) {
        setIsPartChimeEnabled(audioSettings.part_transition_chime_enabled);
      }
    }
  }, [audioSettings]);

  // Notify parent whenever audio parameters change
  const isInitialAudioSettingsMount = useRef(true);
  useEffect(() => {
    if (isInitialAudioSettingsMount.current) {
      isInitialAudioSettingsMount.current = false;
      return;
    }
    const hasChanged =
      !audioSettings ||
      audioSettings.voice_profile_en !== selectedVoice ||
      audioSettings.voice_profile_vi !== selectedVoiceVi ||
      audioSettings.language_mode !== languageMode ||
      audioSettings.default_speed !== speed ||
      audioSettings.part_announce_enabled !== isPartAnnounceEnabled ||
      audioSettings.part_intro_autoplay_chunk !== isPartAutoplayChunk ||
      audioSettings.part_transition_chime_enabled !== isPartChimeEnabled;

    if (hasChanged) {
      onUpdateAudioSettings?.({
        ...(audioSettings || {
          voice_profile_en: selectedVoice,
          voice_profile_vi: selectedVoiceVi,
          language_mode: languageMode,
          auto_advance_delay_sec: 0,
          default_speed: speed,
          repeat_count: 1
        }),
        voice_profile_en: selectedVoice,
        voice_profile_vi: selectedVoiceVi,
        language_mode: languageMode,
        default_speed: speed,
        repeat_count: 1,
        part_announce_enabled: isPartAnnounceEnabled,
        part_intro_autoplay_chunk: isPartAutoplayChunk,
        part_transition_chime_enabled: isPartChimeEnabled
      });
    }
  }, [selectedVoice, selectedVoiceVi, speed, languageMode, isPartAnnounceEnabled, isPartAutoplayChunk, isPartChimeEnabled]);

  const handleStartPrepareAudio = async () => {
    if (chunks.length === 0) return;
    setAudioError(null);
    setIsPreparingAudio(true);
    setPrepSummary(null);
    setPrepProgress({ current: 0, total: chunks.length, text: 'Starting synthesis...' });

    try {
      const result = await audioPlayer.prepareChunksAudio(chunks, {
        voiceEn: selectedVoice,
        voiceVi: selectedVoiceVi,
        provider: audioProvider,
        target: prepTarget,
        forceRegenerate: false,
        concurrency: 4,
        onProgress: (curr, tot, text) => {
          setPrepProgress({ current: curr, total: tot, text });
        }
      });
      setPrepSummary(result);

      // If audio was generated, sync to Cloud Storage so it becomes permanent
      if (activeLesson && result.prepared > 0) {
        try {
          const syncRes = await syncLessonCachedAudioToCloud(activeLesson, {
            voiceEn: selectedVoice,
            voiceVi: selectedVoiceVi
          });
          if (syncRes.updatedChunks && syncRes.updatedChunks.length > 0) {
            setFetchedLessonDoc(prev => prev ? { ...prev, chunks: syncRes.updatedChunks } : prev);
          }
        } catch (syncErr) {
          console.warn('[Presenter] Cloud Storage sync failed after batch prepare:', syncErr);
        }
      }
    } catch (e: any) {
      setAudioError(e instanceof Error ? e.message : 'Audio preparation failed.');
    } finally {
      setIsPreparingAudio(false);
    }
  };

  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const unsubSource = audioPlayer.onSourceChange((source) => {
      setActiveAudioSource(source);
      if (source === 'GCS_MASTER') {
        setGcsConnectionStatus('Connected');
        setSignalStrength('high');
      }
    });

    const unsubLoading = audioPlayer.onLoadingChange((loading) => {
      setIsAudioLoading(loading);
      if (loading) {
        setSignalStrength('medium');
      }
    });

    return () => {
      unsubSource();
      unsubLoading();
    };
  }, []);

  // Load lesson if not provided directly
  useEffect(() => {
    if (providedLesson && providedLesson.id === currentLessonId) {
      setFetchedLessonDoc(providedLesson);
      curriculumRegistry.updateLesson(providedLesson);
      return;
    }

    let isMounted = true;
    const targetId = currentLessonId;

    getFirestoreLessonById(targetId)
      .then(doc => {
        if (isMounted) {
          if (doc) {
            setFetchedLessonDoc(doc);
            curriculumRegistry.updateLesson(doc);
          } else {
            const fallbackDoc = curriculumRegistry.getLessonById(targetId);
            if (fallbackDoc) setFetchedLessonDoc(fallbackDoc);
          }
        }
      })
      .catch(err => {
        console.warn("[Presenter] Fallback to local catalog:", err);
        if (isMounted) {
          const fallbackDoc = curriculumRegistry.getLessonById(targetId);
          if (fallbackDoc) setFetchedLessonDoc(fallbackDoc);
        }
      });

    return () => { isMounted = false; };
  }, [currentLessonId, providedLesson]);

  const rawActiveLesson: LessonDoc = fetchedLessonDoc || 
    curriculumRegistry.getLessonById(currentLessonId) || 
    curriculumRegistry.getAllLessons()[0];

  const activeLesson: LessonDoc = useMemo(() => {
    if (rawActiveLesson && rawActiveLesson.is_active === false) {
      const firstActive = curriculumRegistry.getLessons(courseLevel).find(l => l.is_active !== false) ||
        curriculumRegistry.getAllLessons().find(l => l.is_active !== false);
      if (firstActive) return firstActive;
    }
    return rawActiveLesson;
  }, [rawActiveLesson, courseLevel]);
  const currentGrammar: LessonGrammar | null = useMemo(() => {
    if (activeLesson?.grammar) return activeLesson.grammar;
    if (activeLesson?.id) {
      const fromRegistry = curriculumRegistry.getGrammarByLessonId(activeLesson.id);
      if (fromRegistry) return fromRegistry;
    }
    return null;
  }, [activeLesson]);

  const [isCurrentLessonFullyCached, setIsCurrentLessonFullyCached] = useState(false);
  const requiredAudio = (chunk: ChunkItem, mode: LanguageMode = languageMode): [string, string][] => {
    if (mode === 'VI_ONLY') return [[chunk.vietnamese || '', selectedVoiceVi]];
    if (mode === 'EN_ONLY') return [[chunk.english || '', selectedVoice]];
    return [[chunk.english || '', selectedVoice], [chunk.vietnamese || '', selectedVoiceVi]];
  };
  useEffect(() => {
    let cancelled = false;
    setIsCurrentLessonFullyCached(false);
    ++playbackSequenceRef.current;
    audioPlayer.stop();
    setIsPlayingAudio(false);
    setAudioError(null);
    const scan = async () => {
      if (!activeLesson?.chunks?.length) return;
      for (const chunk of activeLesson.chunks) {
        const hasGcsEn = Boolean(chunk.audio_url && chunk.audio_url.startsWith('http') && !chunk.audio_url.includes('placeholder'));
        if (hasGcsEn) continue;
        const text = chunk.english?.trim();
        if (!text) continue;
        if (audioPlayer.hasCachedAudio(text, selectedVoice)) continue;
        const cached = await audioPlayer.getCachedAudioAsync(text, selectedVoice);
        if (!cached) return;
      }
      if (!cancelled) setIsCurrentLessonFullyCached(true);
    };
    scan().catch(() => {});
    return () => { cancelled = true; ++playbackSequenceRef.current; audioPlayer.stop(); };
  }, [activeLesson, selectedVoice, isPreparingAudio]);
  const isCurrentLessonAudioReady = isCurrentLessonFullyCached;

  const rawChunks: ChunkItem[] = activeLesson?.chunks || [];
  const chunks: ChunkItem[] = rawChunks.length > 0 
    ? rawChunks 
    : (curriculumRegistry.getAllLessons()[0]?.chunks || []);

  const currentChunk: ChunkItem = chunks[currentChunkIndex] || chunks[0];

  const checkAudioReady = useCallback((chunk: ChunkItem) => {
    const hasGcsEn = Boolean(chunk.audio_url && chunk.audio_url.startsWith('http') && !chunk.audio_url.includes('placeholder'));
    if (hasGcsEn) return true;
    if (isCurrentLessonFullyCached) return true;
    return Boolean(chunk.english?.trim()) && audioPlayer.hasCachedAudio(chunk.english, selectedVoice);
  }, [selectedVoice, isCurrentLessonFullyCached]);

  const effectiveLevel = activeLesson?.level_code || courseLevel;
  const parts: LessonPart[] = useMemo(() => {
    return groupChunksIntoParts(chunks, activeLesson?.lesson_title, checkAudioReady, effectiveLevel);
  }, [chunks, activeLesson?.lesson_title, checkAudioReady, effectiveLevel, partOverridesRev]);

  const currentPart = parts.find(p => currentChunkIndex >= p.start_index && currentChunkIndex <= p.end_index) || parts[0] || null;

  // 2-Topics Model
  const topic1Parts = useMemo(() => parts.filter(p => p.topic_number === 1), [parts]);
  const topic2Parts = useMemo(() => parts.filter(p => p.topic_number === 2), [parts]);
  const hasMultipleTopics = topic1Parts.length > 0 && topic2Parts.length > 0;

  const topic1Title = topic1Parts[0]?.topic_title || 'Topic 1';
  const topic2Title = topic2Parts[0]?.topic_title || 'Topic 2';

  const topic1StartIndex = topic1Parts[0]?.start_index ?? 0;
  const topic1EndIndex = topic1Parts[topic1Parts.length - 1]?.end_index ?? (chunks.length - 1);
  const topic2StartIndex = topic2Parts[0]?.start_index ?? chunks.length;
  const topic2EndIndex = topic2Parts[topic2Parts.length - 1]?.end_index ?? (chunks.length - 1);

  const currentTopicNumber: 1 | 2 = (hasMultipleTopics && currentChunkIndex >= topic2StartIndex) ? 2 : 1;

  const lessonTopics: LessonTopicInfo[] = useMemo(() => {
    if (!hasMultipleTopics) {
      return [{
        topic_number: 1,
        title: activeLesson?.lesson_title || 'Lesson',
        part_count: parts.length,
        start_chunk_index: 0,
        end_chunk_index: chunks.length - 1,
        total_chunks: chunks.length,
        audio_ready_chunks: chunks.filter(c => checkAudioReady(c)).length
      }];
    }
    const readyT1 = chunks.slice(topic1StartIndex, topic1EndIndex + 1).filter(c => checkAudioReady(c)).length;
    const readyT2 = chunks.slice(topic2StartIndex, topic2EndIndex + 1).filter(c => checkAudioReady(c)).length;
    return [
      {
        topic_number: 1,
        title: topic1Title,
        part_count: topic1Parts.length,
        start_chunk_index: topic1StartIndex,
        end_chunk_index: topic1EndIndex,
        total_chunks: topic1EndIndex - topic1StartIndex + 1,
        audio_ready_chunks: readyT1
      },
      {
        topic_number: 2,
        title: topic2Title,
        part_count: topic2Parts.length,
        start_chunk_index: topic2StartIndex,
        end_chunk_index: topic2EndIndex,
        total_chunks: topic2EndIndex - topic2StartIndex + 1,
        audio_ready_chunks: readyT2
      }
    ];
  }, [hasMultipleTopics, activeLesson?.lesson_title, parts.length, chunks, checkAudioReady, topic1Title, topic2Title, topic1Parts.length, topic2Parts.length, topic1StartIndex, topic1EndIndex, topic2StartIndex, topic2EndIndex]);

  const readyChunksCount = useMemo(() => {
    return chunks.filter(c => checkAudioReady(c)).length;
  }, [chunks, checkAudioReady]);

  const audioReadyPercent = chunks.length > 0 ? Math.round((readyChunksCount / chunks.length) * 100) : 0;

  // Grouped courses for the quick lesson switcher.
  // Re-evaluated when isLessonSwitcherOpen toggles so newly saved changes from CourseLessonManagerModal reflect immediately.
  // Auto-prioritizes active course at the TOP of the catalog.
  const groupedCourses = useMemo(() => {
    const targetCourseId = activeLesson?.course_id;
    const targetLevelCode = activeLesson?.level_code || courseLevel;
    const isActiveAuxiliary = 
      targetCourseId === 'course_level_b_erel' || 
      targetCourseId === 'course_level_b_eres' || 
      targetLevelCode === 'LEVEL_B_EREL' || 
      targetLevelCode === 'LEVEL_B_ERES';

    const rawGroups = curriculumRegistry.getGroupedCoursesWithLessons(isActiveAuxiliary);
    return [...rawGroups].sort((a, b) => {
      const aIsCurrent = Boolean(
        (targetCourseId && a.course.id === targetCourseId) ||
        (targetLevelCode && a.course.level_code === targetLevelCode) ||
        (targetLevelCode && a.course.id.toUpperCase().includes(targetLevelCode.toUpperCase()))
      );
      const bIsCurrent = Boolean(
        (targetCourseId && b.course.id === targetCourseId) ||
        (targetLevelCode && b.course.level_code === targetLevelCode) ||
        (targetLevelCode && b.course.id.toUpperCase().includes(targetLevelCode.toUpperCase()))
      );
      if (aIsCurrent && !bIsCurrent) return -1;
      if (!aIsCurrent && bIsCurrent) return 1;
      return 0;
    });
  }, [isLessonSwitcherOpen, activeLesson?.course_id, activeLesson?.level_code, courseLevel]);

  // Course label for current active course
  const currentCourseLabel = useMemo(() => {
    const targetLevelCode = activeLesson?.level_code || courseLevel;
    if (targetLevelCode === 'LEVEL_A') return 'Level A';
    if (targetLevelCode === 'LEVEL_B_EREL') return 'Level B (EREL)';
    if (targetLevelCode === 'LEVEL_B_ERES') return 'Level B (ERES)';
    if (targetLevelCode === 'LEVEL_B') return 'Level B';
    return targetLevelCode || 'Khóa hiện tại';
  }, [activeLesson?.level_code, courseLevel]);

  // Filtered courses for searchable lesson switcher popover & scope tab
  const filteredGroupedCourses = useMemo(() => {
    const targetCourseId = activeLesson?.course_id;
    const targetLevelCode = activeLesson?.level_code || courseLevel;

    // 1. Filter by scope tab: "Chỉ [Current Course]" vs "Tất Cả Khóa Học"
    let scopedGroups = groupedCourses;
    if (switcherScopeTab === 'CURRENT') {
      scopedGroups = groupedCourses.filter(group => {
        return Boolean(
          (targetCourseId && group.course.id === targetCourseId) ||
          (targetLevelCode && group.course.level_code === targetLevelCode) ||
          (targetLevelCode && group.course.id.toUpperCase().includes(targetLevelCode.toUpperCase()))
        );
      });
      // Fallback if filter leaves empty (e.g. unknown course id), show first group
      if (scopedGroups.length === 0 && groupedCourses.length > 0) {
        scopedGroups = [groupedCourses[0]];
      }
    }

    const query = lessonSearchQuery.trim().toLowerCase();

    return scopedGroups
      .map(group => ({
        ...group,
        lessons: group.lessons.filter(l => {
          if (l.is_active === false) return false;
          if (!query) return true;
          const title = (l.display_title || l.lesson_title || '').toLowerCase();
          return (
            title.includes(query) ||
            `day ${l.day_number}`.toLowerCase().includes(query) ||
            l.id.toLowerCase().includes(query) ||
            group.course.title.toLowerCase().includes(query)
          );
        })
      }))
      .filter(group => group.lessons.length > 0);
  }, [groupedCourses, switcherScopeTab, activeLesson?.course_id, activeLesson?.level_code, courseLevel, lessonSearchQuery]);

  const [lessonReadyMap, setLessonReadyMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let cancelled = false;
    setLessonReadyMap({});
    const scan = async () => {
      const result: Record<string, boolean> = {};
      for (const lesson of groupedCourses.flatMap(g => g.lessons)) {
        if (!lesson.chunks?.length) {
          result[lesson.id] = false;
          continue;
        }
        let ready = true;
        for (const chunk of lesson.chunks) {
          const hasGcsEn = Boolean(chunk.audio_url && chunk.audio_url.startsWith('http') && !chunk.audio_url.includes('placeholder'));
          if (hasGcsEn || audioPlayer.hasCachedAudio(chunk.english, selectedVoice)) {
            continue;
          }
          ready = false;
          break;
        }
        result[lesson.id] = ready;
      }
      if (!cancelled) setLessonReadyMap(result);
    };
    scan().catch(() => {});
    return () => { cancelled = true; };
  }, [groupedCourses, selectedVoice, isPreparingAudio]);


  // Dual Progress % Computations
  const partChunkTotal = currentPart ? currentPart.chunk_count : 0;
  const partChunkCurrent = currentPart ? Math.max(0, Math.min(partChunkTotal, currentChunkIndex - currentPart.start_index + 1)) : 0;
  const partProgressPercent = partChunkTotal > 0 ? Math.round((partChunkCurrent / partChunkTotal) * 100) : 0;
  const classProgressPercent = chunks.length > 0 ? Math.round(((currentChunkIndex + 1) / chunks.length) * 100) : 0;

  // Verify GCS resource availability on chunk or lesson changes
  const verifyGcsAvailability = async (chunkItem?: ChunkItem) => {
    const target = chunkItem || currentChunk;
    if (!target) return;
    setIsCheckingGcs(true);
    try {
      // If chunk uses Cloud TTS / lacks permanent audio or has phantom URL, signal remains Connected/high
      if (target.audio_url && !isPhantomLevelAEn(target.audio_url)) {
        const isAvailable = await audioPlayer.checkGcsResource(target.audio_url);
        if (isAvailable) {
          setGcsConnectionStatus('Connected');
          setSignalStrength('high');
        } else {
          // If lesson relies on Cloud TTS, keep signal connected instead of false alarm
          setGcsConnectionStatus('Connected');
          setSignalStrength('high');
        }
      } else {
        setGcsConnectionStatus('Connected');
        setSignalStrength('high');
      }
    } catch {
      setGcsConnectionStatus('Reconnecting');
      setSignalStrength('low');
    } finally {
      setIsCheckingGcs(false);
    }
  };

  useEffect(() => {
    let isCancelled = false;
    if (!currentChunk) return;

    if (currentChunk.audio_url && !isPhantomLevelAEn(currentChunk.audio_url)) {
      setIsCheckingGcs(true);
      audioPlayer.checkGcsResource(currentChunk.audio_url).then((isAvailable) => {
        if (isCancelled) return;
        setIsCheckingGcs(false);
        setGcsConnectionStatus('Connected');
        setSignalStrength('high');
      }).catch(() => {
        if (isCancelled) return;
        setIsCheckingGcs(false);
        setGcsConnectionStatus('Connected');
        setSignalStrength('high');
      });
    } else {
      setGcsConnectionStatus('Connected');
      setSignalStrength('high');
    }

    return () => {
      isCancelled = true;
    };
  }, [currentChunk]);

  // Play current chunk audio using Real Google Cloud TTS (Journey / Studio) & GCS permanent URL
  const playCurrentChunkAudio = async (
    targetChunk: ChunkItem = currentChunk,
    overrideSpeed?: number,
    overrideMode?: LanguageMode,
    overrideRepeat?: number
  ) => {
    if (!targetChunk) return;
    const seqId = ++playbackSequenceRef.current;
    audioPlayer.stop();
    setAudioError(null);
    setIsPlayingAudio(true);

    const s = overrideSpeed !== undefined ? overrideSpeed : speed;
    const m = overrideMode || languageMode;
    const r = overrideRepeat !== undefined ? overrideRepeat : repeatCount;

    try {
      if (playbackSequenceRef.current !== seqId) return;
      await audioPlayer.playBilingualSequence(
        targetChunk.english,
        targetChunk.vietnamese,
        m,
        targetChunk.audio_url || null,
        selectedVoice || 'flux-cliff-en',
        selectedVoiceVi,
        s,
        r,
        (step) => {
          if (playbackSequenceRef.current === seqId) {
            setActiveSpeechStep(step);
          }
        },
        targetChunk.audio_url_human_vi || targetChunk.audio_url_vi || null,
        targetChunk,
        repeatDelaySec * 1000
      );
    } catch (err) {
      console.warn('[ClassroomPresentation] Audio playback error:', err);
      if (playbackSequenceRef.current === seqId) {
        setAudioError(err instanceof Error ? err.message : 'Audio playback notice. Click to retry.');
      }
    } finally {
      if (playbackSequenceRef.current === seqId) {
        setIsPlayingAudio(false);
        setActiveSpeechStep('idle');
      }
    }
  };

  // Play chunk audio with optional Part Transition announcement
  const playChunkWithPartTransition = async (
    targetIndex: number,
    forceAnnounce: boolean = false
  ) => {
    const targetChunk = chunks[targetIndex];
    if (!targetChunk) return;

    const targetPart = parts.find(p => targetIndex >= p.start_index && targetIndex <= p.end_index);
    const isNewPart = forceAnnounce || !currentPart || (targetPart && targetPart.part_index !== currentPart?.part_index);

    if (isPartAnnounceEnabled && isNewPart && targetPart) {
      const seqId = ++playbackSequenceRef.current;
      audioPlayer.stop();
      setIsPlayingAudio(true);
      const effectivePartNum = targetPart.part_in_topic || targetPart.part_index;
      setPartAnnounceBanner({
        title: targetPart.title,
        partNumber: effectivePartNum
      });

      try {
        if (playbackSequenceRef.current === seqId) {
          if (isPartChimeEnabled) {
            await playPartTransitionChime();
            // brief ~120ms pause after chime before speech announcement
            await new Promise(resolve => setTimeout(resolve, 120));
          }
          if (playbackSequenceRef.current === seqId) {
            await playPartIntro(targetPart.raw_part || targetPart.title, effectivePartNum, selectedVoice, effectiveLevel);
          }
        }
      } catch (err) {
        console.warn('[ClassroomPresentation] Part intro playback error:', err);
      } finally {
        setTimeout(() => {
          setPartAnnounceBanner(prev => (prev?.partNumber === effectivePartNum ? null : prev));
        }, 1500);
      }

      if (playbackSequenceRef.current === seqId) {
        if (isPartAutoplayChunk) {
          setIsAwaitingFirstChunkPlay(false);
          await playCurrentChunkAudio(targetChunk);
        } else {
          // Manual mode: stop audio and wait for teacher to trigger Chunk 1 playback
          setIsPlayingAudio(false);
          setActiveSpeechStep('idle');
          setIsAwaitingFirstChunkPlay(true);
        }
      }
    } else {
      setIsAwaitingFirstChunkPlay(false);
      await playCurrentChunkAudio(targetChunk);
    }
  };

  // Step Forward (Clicker Next / PageDown / Space)
  const handleNext = () => {
    if (isBlackout) {
      setIsBlackout(false);
      return;
    }

    // Manual mode: if teacher was waiting to play the first chunk after Part intro
    if (isAwaitingFirstChunkPlay) {
      setIsAwaitingFirstChunkPlay(false);
      if (chunks[currentChunkIndex]) {
        playCurrentChunkAudio(chunks[currentChunkIndex]);
      }
      return;
    }

    // 0. If currently on Grammar Slide, exit to Chunk 0!
    if (isGrammarSlide) {
      setIsGrammarSlide(false);
      setCurrentChunkIndex(0);
      playChunkWithPartTransition(0, true);
      return;
    }

    // 1. Topic 1 completion transition gate (modeled after Improv stage)
    if (hasMultipleTopics && currentChunkIndex === topic1EndIndex) {
      if (!isTopicCompleteGate) {
        setIsTopicCompleteGate(true);
        playTopicTransitionChime();
        confetti({
          particleCount: 50,
          spread: 60,
          origin: { y: 0.6 }
        });
        audioPlayer.stop();
        return;
      } else {
        setIsTopicCompleteGate(false);
        setCurrentChunkIndex(topic2StartIndex);
        playChunkWithPartTransition(topic2StartIndex, true);
        return;
      }
    }

    // 2. Lesson completion gate (last chunk of lesson)
    if (currentChunkIndex === chunks.length - 1) {
      if (!isLessonCompleteGate) {
        setIsLessonCompleteGate(true);
        playLessonCompletionFanfare();
        confetti({
          particleCount: 150,
          spread: 100,
          origin: { y: 0.5 }
        });
        audioPlayer.stop();
        return;
      } else {
        setIsLessonCompleteGate(false);
        return;
      }
    }

    if (isTopicCompleteGate) setIsTopicCompleteGate(false);
    if (isLessonCompleteGate) setIsLessonCompleteGate(false);

    if (currentChunkIndex < chunks.length - 1) {
      const nextIdx = currentChunkIndex + 1;
      setCurrentChunkIndex(nextIdx);
      playChunkWithPartTransition(nextIdx);
    }
  };

  // Step Back (Clicker Prev / PageUp)
  const handlePrev = (opts?: { playAudio?: boolean }) => {
    setIsAwaitingFirstChunkPlay(false);
    if (isBlackout) {
      setIsBlackout(false);
      return;
    }
    if (isTopicCompleteGate) {
      setIsTopicCompleteGate(false);
      return;
    }
    if (isLessonCompleteGate) {
      setIsLessonCompleteGate(false);
      return;
    }
    if (isGrammarSlide) {
      return;
    }
    if (currentChunkIndex === 0) {
      // Return to Grammar Slide (Slide 0)
      setIsGrammarSlide(true);
      audioPlayer.stop();
      return;
    }
    if (currentChunkIndex > 0) {
      const prevIdx = currentChunkIndex - 1;
      setCurrentChunkIndex(prevIdx);
      const shouldPlay = opts?.playAudio ?? shortcutConfigService.getConfig().focusMode.playAudioOnPrev;
      if (shouldPlay) {
        playChunkWithPartTransition(prevIdx);
      } else {
        audioPlayer.stop();
      }
    }
  };

  // Replay Audio (Key R)
  const handleReplay = () => {
    if (isBlackout) setIsBlackout(false);
    if (isGrammarSlide) return;
    setIsAwaitingFirstChunkPlay(false);
    playCurrentChunkAudio(currentChunk);
  };

  // Toggle Grammar Slide (Key G)
  const handleToggleGrammar = () => {
    setIsAwaitingFirstChunkPlay(false);
    if (isGrammarSlide) {
      setIsGrammarSlide(false);
      if (chunks[currentChunkIndex]) {
        playCurrentChunkAudio(chunks[currentChunkIndex]);
      }
    } else {
      setIsGrammarSlide(true);
      audioPlayer.stop();
    }
  };

  // Toggle Blackout Screen (Key B / Period)
  const handleToggleBlackout = () => {
    setIsBlackout(prev => !prev);
    audioPlayer.stop();
  };

  // Toggle Subtitle (Key V)
  const handleToggleSubtitle = () => {
    setShowSubtitle(prev => !prev);
  };

  // Toggle Parts Drawer (Key P)
  const handleTogglePartsDrawer = () => {
    setIsPartsDrawerOpen(prev => !prev);
  };

  // Toggle Fullscreen (Key F / F5)
  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Quick Playback Speed Presets (Keys 1, 2, 3 -> 1.0x, 2.0x, 3.0x)
  const handleSetLoop = (presetSpeed: number) => {
    setSpeed(presetSpeed);
  };

  // Repeat count & repeat delay controls (blur after change so the presenter clicker keeps working)
  const handleRepeatCountChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setRepeatCount(Number(e.target.value));
    e.currentTarget.blur();
  };

  const handleRepeatDelayPresetChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const value = e.target.value;
    if (value === 'custom') {
      if (repeatDelaySec === 1 || repeatDelaySec === 2) setRepeatDelaySec(1.5);
    } else {
      setRepeatDelaySec(Number(value));
    }
    e.currentTarget.blur();
  };

  const commitRepeatDelayInput = (input: HTMLInputElement) => {
    const parsed = parseFloat(input.value);
    if (isNaN(parsed)) {
      input.value = String(repeatDelaySec);
      return;
    }
    const next = Math.min(10, Math.max(0.5, Math.round(parsed * 2) / 2));
    input.value = String(next);
    setRepeatDelaySec(next);
  };

  const repeatDelayPresetValue = repeatDelaySec === 1 || repeatDelaySec === 2 ? String(repeatDelaySec) : 'custom';

  // Hook Wireless Hardware Clicker
  usePresenterClicker({
    mode: 'focus',
    onNext: handleNext,
    onPrev: handlePrev,
    onToggleBlackout: handleToggleBlackout,
    onToggleSubtitle: handleToggleSubtitle,
    onReplayAudio: handleReplay,
    onTogglePartsDrawer: handleTogglePartsDrawer,
    onToggleChunkList: () => setIsChunkListOpen(prev => !prev),
    onToggleFullscreen: handleToggleFullscreen,
    onToggleGrammar: handleToggleGrammar,
    onSetLoop: handleSetLoop,
    isModalOpen: isLessonSwitcherOpen || isSoundSettingsOpen || isPrepModalOpen || isDiagnosticOpen || showKeyboardGuide || isPartsDrawerOpen || isChunkListOpen
  }, true);

  // Keybinding listener for Main Text Focus Mode (Key M or Key H)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const activeTag = document.activeElement?.tagName.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') return;
      if (isLessonSwitcherOpen || isSoundSettingsOpen || isPrepModalOpen || isDiagnosticOpen || showKeyboardGuide || isPartsDrawerOpen || isChunkListOpen) return;

      if (e.code === 'KeyM' || e.code === 'KeyH') {
        e.preventDefault();
        cycleMainTextMode();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cycleMainTextMode, isLessonSwitcherOpen, isSoundSettingsOpen, isPrepModalOpen, isDiagnosticOpen, showKeyboardGuide, isPartsDrawerOpen, isChunkListOpen]);

  // Play audio when lesson changes or first mounts
  useEffect(() => {
    audioPlayer.stop();
    if (!isGrammarSlide && !isBlackout && currentChunk) {
      playCurrentChunkAudio(currentChunk);
    }
  }, [currentLessonId]);

  if (!chunks || chunks.length === 0) {
    return (
      <div className="h-[500px] flex flex-col items-center justify-center bg-white rounded-2xl border border-[#E8E8EC] p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-red-50 text-[#DC2626] flex items-center justify-center mx-auto">
          <BookOpen className="w-6 h-6" />
        </div>
        <div className="text-lg font-bold text-[#DC2626]">No Chunks Found for this Lesson</div>
        <p className="text-xs text-[#6B6B6B] max-w-md">
          The current lesson has no chunk data. Please select another lesson from the catalog below:
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <select
            onChange={(e) => {
              if (e.target.value) handleSwitchLesson(e.target.value);
            }}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-zinc-300 bg-zinc-50 hover:bg-white cursor-pointer"
          >
            <option value="">-- Select another lesson --</option>
            {groupedCourses.map(({ course, lessons }) => (
              <optgroup key={course.id} label={course.title}>
                {lessons.map(l => (
                  <option key={l.id} value={l.id}>
                    Day {l.day_number}: {l.lesson_title} ({l.total_chunks || l.chunks?.length || 0} chunks)
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {onExit && (
            <button
              onClick={onExit}
              className="px-4 py-2 rounded-xl bg-zinc-900 text-white text-xs font-bold hover:bg-zinc-800 transition-all cursor-pointer"
            >
              Back to Schedule
            </button>
          )}
        </div>
      </div>
    );
  }

  const getCategoryColor = (cat: string) => {
    switch (cat) {
      case 'vocab': return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'phrase': return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'sentence': return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'dialogue': return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'monologue': return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'slang': return 'bg-rose-50 text-[#DC2626] border-rose-200';
      case 'idiom': return 'bg-orange-50 text-orange-700 border-orange-200';
      case 'grammar': return 'bg-teal-50 text-teal-700 border-teal-200';
      default: return 'bg-zinc-100 text-zinc-700 border-zinc-200';
    }
  };

  return (
    <div
      ref={containerRef}
      id="classroom-presentation-container"
      className={`relative min-h-[86vh] rounded-2xl border transition-colors flex flex-col justify-between overflow-hidden select-none font-sans ${
        highContrastDark 
          ? 'bg-[#09090B] text-white border-zinc-800' 
          : 'bg-white text-[#0A0A0A] border-[#E8E8EC]'
      }`}
    >
      {audioError && (
        <div role="alert" className="z-30 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200 px-4 py-2.5 flex flex-wrap gap-3 items-center text-xs border-b border-amber-200 dark:border-amber-800">
          <span className="flex-1">{audioError}</span>
          <button onClick={() => { setPrepTarget(languageMode === 'EN_ONLY' ? 'ENGLISH' : languageMode === 'VI_ONLY' ? 'VIETNAMESE' : 'BOTH'); setIsSoundSettingsOpen(true); }} className="text-xs underline text-amber-900 dark:text-amber-100 cursor-pointer">Audio Settings</button>
          <button onClick={() => playCurrentChunkAudio()} className="text-xs underline font-semibold text-amber-900 dark:text-amber-100 cursor-pointer">Retry Audio</button>
          <button onClick={() => setAudioError(null)} className="p-1 text-amber-700 hover:text-amber-900 dark:text-amber-300 cursor-pointer" title="Close"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {/* 1. PROGRESS BAR AT THE TOP OF PRESENTATION */}
      <PresentationProgressBar
        currentIndex={currentChunkIndex}
        totalChunks={chunks.length}
        parts={parts}
        highContrastDark={highContrastDark}
        isGrammarSlide={isGrammarSlide}
        onSeek={(targetIndex) => {
          setIsTopicCompleteGate(false);
          setIsLessonCompleteGate(false);
          setIsGrammarSlide(false);
          setCurrentChunkIndex(targetIndex);
          playChunkWithPartTransition(targetIndex);
        }}
      />

      {/* 2. BLACKOUT OVERLAY (Triggered via Clicker 'Key B' or button) */}
      {isBlackout && (
        <div
          onClick={() => setIsBlackout(false)}
          className="absolute inset-0 bg-black z-50 flex flex-col items-center justify-center text-center p-8 cursor-pointer animate-fade-in"
        >
          <div className="w-16 h-16 rounded-2xl bg-zinc-900 flex items-center justify-center text-zinc-500 mb-4 border border-zinc-800">
            <Moon className="w-8 h-8 text-zinc-400" />
          </div>
          <h2 className="text-2xl font-bold font-display text-zinc-300">
            Blackout Active (Screen Blanked)
          </h2>
          <p className="text-zinc-500 text-sm mt-2 font-mono">
            Press <span className="px-2 py-0.5 rounded bg-zinc-800 text-white font-bold">B</span> or click anywhere to resume drill
          </p>
        </div>
      )}

      {/* Floating Part Announcement Banner (Toast) */}
      {partAnnounceBanner && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-40 animate-in fade-in zoom-in-95 duration-200 pointer-events-none">
          <div className="flex items-center gap-3 px-6 py-3 rounded-2xl bg-zinc-950/95 text-white border border-zinc-700/80 shadow-2xl backdrop-blur-md">
            <div className="p-2 rounded-xl bg-[#DC2626] text-white">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-rose-400">
                Part Announcement
              </div>
              <div className="text-sm sm:text-base font-extrabold font-display text-white">
                Part {partAnnounceBanner.partNumber} · {partAnnounceBanner.title}
              </div>
            </div>
            <Volume2 className="w-4 h-4 text-emerald-400 animate-pulse ml-1" />
          </div>
        </div>
      )}

      {/* Floating Audio Mode Switch Toast */}
      {audioSwitchToast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 animate-in fade-in zoom-in-95 slide-in-from-top-3 duration-200 pointer-events-none">
          <div className="flex items-center gap-3 px-6 py-3 rounded-2xl bg-zinc-950/95 text-white border border-zinc-700/80 shadow-2xl backdrop-blur-md">
            <span className="text-sm sm:text-base font-extrabold font-display text-white tracking-tight">
              {audioSwitchToast}
            </span>
          </div>
        </div>
      )}

      {/* 3. SLIM HIGH-SIGNAL TOP BAR */}
      <div className={`px-4 sm:px-6 py-3 border-b flex items-center justify-between gap-3 transition-colors z-20 ${
        highContrastDark ? 'border-zinc-800 bg-[#0F0F12]' : 'border-[#E8E8EC] bg-white/95 backdrop-blur-xs'
      }`}>
        {/* Left: Lesson Context, Compact Lesson Switcher & Dynamic Progress */}
        <div className="flex items-center gap-2 min-w-0 flex-wrap sm:flex-nowrap">
          {/* Day pill + Level badge */}
          <div className="flex items-center gap-1.5 shrink-0">
            {isGrammarSlide ? (
              <span 
                className="font-mono font-bold text-xs px-2.5 py-1.5 rounded-xl bg-purple-600 text-white shrink-0 shadow-2xs flex items-center gap-1.5 animate-pulse"
                title="Slide 0: Grammar & Sentence Structures"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>Grammar / Slide 0</span>
              </span>
            ) : (
              <span 
                className="font-mono font-bold text-xs px-2.5 py-1.5 rounded-xl bg-[#DC2626] text-white shrink-0 shadow-2xs"
                title={`Day ${activeLesson?.day_number ?? 1}`}
              >
                Day {activeLesson?.day_number ?? 1}
              </span>
            )}
            <span 
              className={`hidden sm:inline-block text-xs font-mono font-bold px-2.5 py-1.5 rounded-xl border shrink-0 ${
                highContrastDark ? 'bg-zinc-800 text-zinc-300 border-zinc-700' : 'bg-zinc-100 text-zinc-700 border-zinc-200'
              }`}
              title={`Course Level: ${courseLevel}`}
            >
              {courseLevel === 'LEVEL_A'
                ? 'Level A'
                : courseLevel === 'LEVEL_B_EREL'
                ? 'Level B (EREL)'
                : courseLevel === 'LEVEL_B_ERES'
                ? 'Level B (ERES)'
                : courseLevel?.replace(/_/g, ' ') || 'Level B'}
            </span>
          </div>

          {/* 1. COMPACT LESSON SWITCHER BUTTON & POPOVER (Feature 1) */}
          <div className="relative" ref={lessonSwitcherRef}>
            <button
              type="button"
              onClick={() => {
                setIsLessonSwitcherOpen(prev => !prev);
                setIsSoundSettingsOpen(false);
              }}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-2xs max-w-[170px] sm:max-w-[240px] md:max-w-[280px] truncate ${
                isLessonSwitcherOpen
                  ? 'border-[#DC2626] ring-2 ring-[#DC2626]/20 bg-red-50/50 dark:bg-red-950/20 text-[#DC2626]'
                  : highContrastDark
                  ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-zinc-500'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-900 hover:bg-white hover:border-zinc-300'
              }`}
              title="Switch Lesson"
            >
              <BookOpen className="w-4 h-4 text-[#DC2626] shrink-0" />
              <span className="truncate font-semibold text-left">
                {activeLesson?.day_number === 0 ? 'Day 0: Word List' : `Day ${activeLesson?.day_number ?? 1}`}: {activeLesson?.display_title || activeLesson?.lesson_title || 'Select Lesson'}
              </span>
              {isCurrentLessonAudioReady && (
                <Volume2 className="w-4 h-4 text-emerald-500 shrink-0 animate-in fade-in" title="Lesson audio ready" />
              )}
              <ChevronDown className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${isLessonSwitcherOpen ? 'rotate-180' : ''}`} />
            </button>

            {/* Floating Lesson Switcher Popover (z-50) */}
            {isLessonSwitcherOpen && (
              <div className={`absolute top-full left-0 mt-2 w-[320px] sm:w-[420px] max-h-[75vh] rounded-2xl border shadow-2xl z-50 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 ${
                highContrastDark ? 'bg-[#121216] border-zinc-700 text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'
              }`}>
                {/* Popover Header */}
                <div className={`p-3.5 border-b flex items-center justify-between gap-2 ${
                  highContrastDark ? 'border-zinc-800 bg-zinc-900/80' : 'border-zinc-100 bg-zinc-50/80'
                }`}>
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-red-100 text-[#DC2626] dark:bg-red-950/50">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold leading-tight">Lesson Catalog</h4>
                      <p className="text-[10px] text-zinc-500">Quickly switch lessons during class</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsLessonSwitcherOpen(false)}
                    className="p-1 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-700 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Scope Filter Tabs */}
                <div className={`p-2 border-b flex items-center gap-1.5 ${highContrastDark ? 'border-zinc-800 bg-zinc-900/50' : 'border-zinc-100 bg-zinc-50/50'}`}>
                  <button
                    type="button"
                    onClick={() => setSwitcherScopeTab('CURRENT')}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      switcherScopeTab === 'CURRENT'
                        ? 'bg-[#DC2626] text-white shadow-2xs'
                        : highContrastDark
                        ? 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
                        : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/60'
                    }`}
                  >
                    <span>Chỉ {currentCourseLabel}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSwitcherScopeTab('ALL')}
                    className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      switcherScopeTab === 'ALL'
                        ? 'bg-[#DC2626] text-white shadow-2xs'
                        : highContrastDark
                        ? 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60'
                        : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-200/60'
                    }`}
                  >
                    <span>Tất Cả Khóa Học</span>
                  </button>
                </div>

                {/* Search Bar */}
                <div className={`p-2.5 border-b ${highContrastDark ? 'border-zinc-800' : 'border-zinc-100'}`}>
                  <div className="relative flex items-center">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 pointer-events-none" />
                    <input
                      type="text"
                      value={lessonSearchQuery}
                      onChange={(e) => setLessonSearchQuery(e.target.value)}
                      placeholder={`Search in ${switcherScopeTab === 'CURRENT' ? currentCourseLabel : 'all courses'}...`}
                      className={`w-full text-xs pl-8.5 pr-8 py-2 rounded-xl border transition-all outline-none ${
                        highContrastDark
                          ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-[#DC2626]'
                          : 'bg-zinc-50 border-zinc-200 text-zinc-900 focus:bg-white focus:border-[#DC2626]'
                      }`}
                      autoFocus
                    />
                    {lessonSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setLessonSearchQuery('')}
                        className="absolute right-2.5 text-zinc-400 hover:text-zinc-600 p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Grouped Courses & Lessons List */}
                <div className="overflow-y-auto p-2 space-y-3 divide-y divide-zinc-100 dark:divide-zinc-800/60 max-h-[50vh]">
                  {filteredGroupedCourses.length === 0 ? (
                    <div className="p-6 text-center text-xs text-zinc-400">
                      No lessons found matching "{lessonSearchQuery}".
                    </div>
                  ) : (
                    filteredGroupedCourses.map(({ course, lessons }, gIdx) => (
                      <div key={course.id} className={gIdx > 0 ? 'pt-2.5' : ''}>
                        {/* Course Group Header */}
                        <div className="px-2 py-1 flex items-center justify-between text-[11px] font-bold text-zinc-500 uppercase tracking-wider">
                          <span>
                            {course.level_code === 'LEVEL_A' ? '📗 Level A - Foundation' :
                             course.level_code === 'LEVEL_B_EREL' ? '🎧 Level B - EREL (Listening)' :
                             course.level_code === 'LEVEL_B_ERES' ? '🗣️ Level B - ERES (Speaking)' :
                             course.title}
                          </span>
                          <span className="font-mono text-[10px] lowercase font-normal bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">
                            {lessons.length} lessons
                          </span>
                        </div>

                        {/* Lesson Items */}
                        <div className="mt-1 space-y-1">
                          {lessons.map(l => {
                            const isCurrent = l.id === currentLessonId || 
                              (l.id.startsWith('level_b_day_') && currentLessonId === l.id.replace('level_b_day_', 'level_b_ere_day_')) ||
                              (l.id.startsWith('level_b_ere_day_') && currentLessonId === l.id.replace('level_b_ere_day_', 'level_b_day_'));
                            const isLessonReady = Boolean(
                              lessonReadyMap[l.id] ||
                              audioPlayer.isLessonAudioReady(l) ||
                              (l.chunks && l.chunks.length > 0 && l.chunks.every(c => Boolean(c.audio_url && c.audio_url.startsWith('http'))))
                            );
                            return (
                              <button
                                key={l.id}
                                type="button"
                                onClick={() => handleSwitchLesson(l.id)}
                                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-left text-xs transition-all cursor-pointer ${
                                  isCurrent
                                    ? 'bg-red-50 dark:bg-red-950/40 text-[#DC2626] font-bold border border-red-200 dark:border-red-900/60'
                                    : highContrastDark
                                    ? 'hover:bg-zinc-800/80 text-zinc-200'
                                    : 'hover:bg-zinc-100 text-zinc-800'
                                } ${l.is_active === false ? 'opacity-60 bg-zinc-100/50 dark:bg-zinc-900/50' : ''}`}
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                    isCurrent
                                      ? 'bg-[#DC2626] text-white'
                                      : highContrastDark ? 'bg-zinc-800 text-zinc-400' : 'bg-zinc-200 text-zinc-700'
                                  }`}>
                                    {l.day_number === 0 ? 'Day 0' : `Day ${l.day_number}`}
                                  </span>
                                  <span className="truncate">{l.display_title || l.lesson_title}</span>
                                  {l.is_active === false && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.2 rounded bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400 border border-red-300 dark:border-red-800 shrink-0">
                                      🔴 [ĐÃ TẮT]
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isLessonReady && (
                                    <Volume2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" title="Audio ready" />
                                  )}
                                  <span className="font-mono text-[10px] text-zinc-400">
                                    {l.total_chunks || l.chunks?.length || 0} chunks
                                  </span>
                                  {isCurrent && (
                                    <Check className="w-3.5 h-3.5 text-[#DC2626]" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Part & Class Progress Pills with Tooltips */}
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            {/* 2-Topic Navigation Pill */}
            {hasMultipleTopics && (
              <button
                type="button"
                onClick={() => {
                  setIsTopicCompleteGate(false);
                  setIsLessonCompleteGate(false);
                  if (currentTopicNumber === 1) {
                    setCurrentChunkIndex(topic2StartIndex);
                    playCurrentChunkAudio(chunks[topic2StartIndex]);
                  } else {
                    setCurrentChunkIndex(topic1StartIndex);
                    playCurrentChunkAudio(chunks[topic1StartIndex]);
                  }
                }}
                className={`text-xs font-mono font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs ${
                  currentTopicNumber === 1
                    ? 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                }`}
                title={`Click to switch between Topic 1 (${topic1Title}) and Topic 2 (${topic2Title})`}
              >
                <span>{currentTopicNumber === 1 ? '📘 Topic 1' : '📗 Topic 2'}: {currentTopicNumber === 1 ? topic1Title : topic2Title}</span>
              </button>
            )}

            {currentPart && (
              <button
                type="button"
                onClick={() => setIsPartsDrawerOpen(true)}
                className={`text-xs font-mono font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs ${
                  highContrastDark
                    ? 'bg-zinc-800 text-zinc-300 border-zinc-700 hover:bg-zinc-700'
                    : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                }`}
                title={`Part ${currentPart.part_in_topic || currentPart.part_index}: ${currentPart.category.toUpperCase()} (${partChunkCurrent}/${partChunkTotal} chunks, ${partProgressPercent}%)`}
              >
                <Layers className="w-3.5 h-3.5 text-[#DC2626]" />
                <span>Part {currentPart.part_in_topic || currentPart.part_index}: {partProgressPercent}%</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsChunkListOpen(true)}
              className={`text-xs font-mono font-bold px-2.5 py-1.5 rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs ${
                highContrastDark
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800 hover:bg-emerald-900/60'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              }`}
              title={`Lesson progression: ${currentChunkIndex + 1}/${chunks.length} chunks (${classProgressPercent}%)`}
            >
              <span>{currentChunkIndex + 1}/{chunks.length}</span>
            </button>
          </div>
        </div>

        {/* Right Action Cluster: Audio Settings Popover, Fullscreen toggle, Theme toggle, Exit */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Dual-Layer Voice Mode Switcher Badge / Button */}
          <button
            type="button"
            onClick={handleToggleAudioSource}
            className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer shadow-2xs flex items-center gap-1.5 shrink-0 select-none ${
              preferredAudioSource === 'human'
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 ring-1 ring-amber-400/20'
                : 'bg-blue-50 dark:bg-blue-950/40 border-blue-300 dark:border-blue-700/60 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 ring-1 ring-blue-400/20'
            }`}
            title={`Current playback mode: ${preferredAudioSource === 'human' ? 'Human Studio Audio' : 'AI TTS'}. Click to switch.`}
          >
            <span>{preferredAudioSource === 'human' ? '🎙️ Human Studio' : '🤖 AI Voice'}</span>
          </button>

          {/* 2. AUDIO & SOUND SETTINGS ICON BUTTON & POPOVER (Feature 2) */}
          <div className="relative" ref={soundSettingsRef}>
            <button
              type="button"
              onClick={() => {
                setIsSoundSettingsOpen(prev => !prev);
                setIsLessonSwitcherOpen(false);
              }}
              className={`p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border transition-all cursor-pointer shadow-2xs flex items-center gap-1.5 ${
                isSoundSettingsOpen
                  ? 'border-[#DC2626] ring-2 ring-[#DC2626]/20 bg-red-50 text-[#DC2626] dark:bg-red-950/30'
                  : highContrastDark
                  ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                  : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700'
              }`}
              title="Audio Setup"
            >
              {isCurrentLessonAudioReady ? (
                <Volume2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <Sliders className="w-4 h-4 text-[#DC2626]" />
              )}
              <span className="hidden sm:inline text-xs font-bold font-mono">
                {preferredAudioSource === 'human' ? 'Human Studio' : (audioProvider === 'DEEPGRAM_AURA' ? 'Aura AI' : 'Google TTS')}
              </span>
            </button>

            {/* Floating Audio & Sound Settings Popover (z-50) */}
            {isSoundSettingsOpen && (
              <div className={`absolute top-full right-0 mt-2 w-[320px] sm:w-[390px] max-h-[85vh] rounded-2xl border shadow-2xl z-50 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 ${
                highContrastDark ? 'bg-[#121216] border-zinc-700 text-zinc-100' : 'bg-white border-zinc-200 text-zinc-900'
              }`}>
                {/* Popover Header */}
                <div className={`p-4 border-b flex items-center justify-between ${
                  highContrastDark ? 'border-zinc-800 bg-zinc-900/80' : 'border-zinc-100 bg-zinc-50/80'
                }`}>
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-red-100 text-[#DC2626] dark:bg-red-950/50">
                      <Sliders className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-extrabold tracking-tight">Audio Synthesis Engine Settings</h3>
                      <p className="text-[10px] text-zinc-500">Human Studio & AI TTS Dual Engine</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsSoundSettingsOpen(false)}
                    className="p-1 rounded-lg hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Popover Body */}
                <div className="p-4 space-y-4 overflow-y-auto text-xs">
                  {/* Dual-Layer Audio Source Selector: Human Studio vs AI Voice */}
                  <div className={`p-3 rounded-xl border flex flex-col gap-2 ${
                    highContrastDark ? 'bg-zinc-900/90 border-zinc-800' : 'bg-zinc-50 border-zinc-200'
                  }`}>
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-[11px] uppercase tracking-wider text-zinc-500">
                        Voice Playback Mode
                      </span>
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
                        preferredAudioSource === 'human'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
                          : 'bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200'
                      }`}>
                        {preferredAudioSource === 'human' ? '🎙️ Studio Active' : '🤖 AI Active'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 p-1 bg-zinc-200/60 dark:bg-zinc-800/80 rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          if (preferredAudioSource !== 'human') handleToggleAudioSource();
                        }}
                        className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          preferredAudioSource === 'human'
                            ? 'bg-white dark:bg-zinc-900 text-amber-700 dark:text-amber-300 shadow-xs border border-amber-200 dark:border-amber-800/60'
                            : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <span>🎙️ Human Studio</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (preferredAudioSource !== 'tts') handleToggleAudioSource();
                        }}
                        className={`py-2 px-2.5 text-xs font-bold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                          preferredAudioSource === 'tts'
                            ? 'bg-white dark:bg-zinc-900 text-blue-700 dark:text-blue-300 shadow-xs border border-blue-200 dark:border-blue-800/60'
                            : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                        }`}
                      >
                        <span>🤖 AI Voice</span>
                      </button>
                    </div>
                    <p className="text-[10px] text-zinc-500 leading-tight">
                      {preferredAudioSource === 'human'
                        ? 'Playing human studio recordings (3,150 chunks). Automatically falls back to TTS if needed.'
                        : 'Playing via AI synthesizer (Deepgram Aura & Google Cloud TTS).'}
                    </p>
                  </div>

                  {preferredAudioSource === 'human' && isCurrentLessonAudioReady ? (
                    /* High-contrast readiness banner */
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-900/60 flex items-center justify-center shrink-0">
                        <Volume2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                          <span>Studio Audio Ready</span>
                          <span className="text-[10px] px-1.5 py-0.2 rounded font-mono bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200">Human Studio</span>
                        </div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 leading-snug mt-0.5">
                          Lesson is playing from high-quality human studio audio.
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* 1. Audio Engine Provider Switcher */}
                      <div>
                        <label className="block font-bold text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
                          1. Select Speech Synthesis Engine (Provider)
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setAudioProvider('DEEPGRAM_AURA');
                              audioPlayer.setAudioProvider('DEEPGRAM_AURA');
                              setSelectedVoice('flux-cliff-en');
                            }}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              audioProvider === 'DEEPGRAM_AURA'
                                ? 'border-purple-500 bg-purple-50/70 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 font-bold ring-2 ring-purple-500/20'
                                : highContrastDark ? 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:bg-zinc-800' : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-extrabold text-xs">Deepgram Flux & Aura</span>
                              <Zap className="w-3.5 h-3.5 text-purple-600 fill-purple-500" />
                            </div>
                            <p className="text-[10px] text-zinc-500 leading-tight">Neural Natural Voice AI (Recommended)</p>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setAudioProvider('GOOGLE_TTS');
                              audioPlayer.setAudioProvider('GOOGLE_TTS');
                              setSelectedVoice('en-US-Journey-F');
                            }}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                              audioProvider === 'GOOGLE_TTS'
                                ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 font-bold ring-2 ring-blue-500/20'
                                : highContrastDark ? 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:bg-zinc-800' : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span className="font-extrabold text-xs">Google Cloud TTS</span>
                              <Cloud className="w-3.5 h-3.5 text-blue-600" />
                            </div>
                            <p className="text-[10px] text-zinc-500 leading-tight">Journey & Studio Models</p>
                          </button>
                        </div>
                      </div>

                      {/* 2. English Voice Model */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="font-bold text-[10px] uppercase tracking-wider text-zinc-500">
                            2. English Voice Model
                          </label>
                          <button
                            type="button"
                            disabled={isAuditioningEn}
                            onClick={async () => {
                              setIsAuditioningEn(true);
                              try {
                                await audioPlayer.playChunk(
                                  "Master English chunk by chunk with natural rhythm.",
                                  null,
                                  selectedVoice,
                                  speed,
                                  true
                                );
                              } finally {
                                setIsAuditioningEn(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-[#DC2626] hover:text-red-700 cursor-pointer disabled:opacity-50"
                            title="Audition selected English voice"
                          >
                            <Play className={`w-3 h-3 fill-current ${isAuditioningEn ? 'animate-pulse' : ''}`} />
                            <span>{isAuditioningEn ? 'Playing...' : 'Audition EN'}</span>
                          </button>
                        </div>

                        <select
                          value={selectedVoice}
                          onChange={(e) => setSelectedVoice(e.target.value)}
                          className={`w-full text-xs font-medium rounded-xl p-2.5 border transition-all cursor-pointer outline-none ${
                            highContrastDark
                              ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-[#DC2626]'
                              : 'bg-zinc-50 border-zinc-200 text-zinc-900 focus:bg-white focus:border-[#DC2626]'
                          }`}
                        >
                          {(() => {
                            const focusEn = modelRegistryService.getFocusModels('en');
                            const displayed = focusEn.some(m => m.id === selectedVoice)
                              ? focusEn
                              : (modelRegistryService.getModelById(selectedVoice)
                                  ? [modelRegistryService.getModelById(selectedVoice)!, ...focusEn]
                                  : focusEn);
                            return displayed.map(v => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ));
                          })()}
                        </select>
                      </div>

                      {/* 3. Vietnamese Voice Model */}
                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="font-bold text-[10px] uppercase tracking-wider text-zinc-500">
                            3. Vietnamese Voice Model
                          </label>
                          <button
                            type="button"
                            disabled={isAuditioningVi}
                            onClick={async () => {
                              setIsAuditioningVi(true);
                              try {
                                await audioPlayer.playChunk(
                                  "Luyện tập phản xạ tiếng Anh tự nhiên theo cụm từ.",
                                  null,
                                  selectedVoiceVi,
                                  speed,
                                  true
                                );
                              } finally {
                                setIsAuditioningVi(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 hover:text-emerald-700 cursor-pointer disabled:opacity-50"
                            title="Audition selected Vietnamese voice"
                          >
                            <Play className={`w-3 h-3 fill-current ${isAuditioningVi ? 'animate-pulse' : ''}`} />
                            <span>{isAuditioningVi ? 'Playing...' : 'Audition VI'}</span>
                          </button>
                        </div>

                        <select
                          value={selectedVoiceVi}
                          onChange={(e) => setSelectedVoiceVi(e.target.value)}
                          className={`w-full text-xs font-medium rounded-xl p-2.5 border transition-all cursor-pointer outline-none ${
                            highContrastDark
                              ? 'bg-zinc-800 border-zinc-700 text-zinc-100 focus:border-emerald-600'
                              : 'bg-zinc-50 border-zinc-200 text-zinc-900 focus:bg-white focus:border-emerald-600'
                          }`}
                        >
                          {(() => {
                            const focusVi = modelRegistryService.getFocusModels('vi');
                            const displayed = focusVi.some(m => m.id === selectedVoiceVi)
                              ? focusVi
                              : (modelRegistryService.getModelById(selectedVoiceVi)
                                  ? [modelRegistryService.getModelById(selectedVoiceVi)!, ...focusVi]
                                  : focusVi);
                            return displayed.map(v => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ));
                          })()}
                        </select>
                      </div>
                    </>
                  )}

                  {/* Speed & Repeat Controls - Always Accessible */}
                  <div className={`pt-3 border-t space-y-3 ${
                    highContrastDark ? 'border-zinc-800' : 'border-zinc-100'
                  }`}>
                    {/* Language Mode Selector */}
                    <div>
                      <label className="block font-bold text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
                        Language Mode
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setLanguageMode('EN_ONLY')}
                          className={`py-1.5 px-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                            languageMode === 'EN_ONLY'
                              ? 'bg-white dark:bg-zinc-800 text-[#DC2626] shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          English Only (EN)
                        </button>
                        <button
                          type="button"
                          onClick={() => setLanguageMode('VI_ONLY')}
                          className={`py-1.5 px-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                            languageMode === 'VI_ONLY'
                              ? 'bg-white dark:bg-zinc-800 text-emerald-600 shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          Vietnamese Only (VI)
                        </button>
                        <button
                          type="button"
                          onClick={() => setLanguageMode('EN_THEN_VI')}
                          className={`py-1.5 px-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                            languageMode === 'EN_THEN_VI'
                              ? 'bg-white dark:bg-zinc-800 text-[#DC2626] shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          Bilingual (EN ➔ VI)
                        </button>
                        <button
                          type="button"
                          onClick={() => setLanguageMode('VI_THEN_EN')}
                          className={`py-1.5 px-2 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                            languageMode === 'VI_THEN_EN'
                              ? 'bg-white dark:bg-zinc-800 text-[#DC2626] shadow-xs'
                              : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                          }`}
                        >
                          Bilingual (VI ➔ EN)
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="font-bold text-[10px] uppercase tracking-wider text-zinc-500">
                          Playback Speed
                        </label>
                        <span className="font-mono text-xs font-extrabold text-[#DC2626]">
                          {speed.toFixed(1)}x
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0.8"
                        max="3.0"
                        step="0.1"
                        value={speed}
                        onChange={(e) => setSpeed(parseFloat(e.target.value))}
                        className="w-full accent-[#DC2626] cursor-pointer h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-lg"
                      />
                    </div>

                    <div>
                      <label className="block font-bold text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
                        Repeat Count
                      </label>
                      <div className="grid grid-cols-3 gap-1.5">
                        {[1, 2, 3].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={(e) => { setRepeatCount(r); e.currentTarget.blur(); }}
                            className={`py-1.5 px-3 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer text-center ${
                              repeatCount === r
                                ? 'bg-amber-500 text-white border-amber-600 shadow-xs'
                                : highContrastDark
                                ? 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:bg-zinc-800'
                                : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                            }`}
                          >
                            {r === 1 ? '1 time' : `${r} times`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className={repeatCount === 1 ? 'opacity-50' : ''}>
                      <label className="block font-bold text-[10px] uppercase tracking-wider text-zinc-500 mb-1.5">
                        Repeat Delay
                      </label>
                      <div className="flex items-center gap-1.5">
                        <select
                          value={repeatDelayPresetValue}
                          onChange={handleRepeatDelayPresetChange}
                          disabled={repeatCount === 1}
                          aria-label="Repeat delay preset"
                          title="Delay between repeats"
                          className={`flex-1 py-1.5 px-2 rounded-xl border text-xs font-mono font-bold cursor-pointer disabled:cursor-not-allowed ${
                            highContrastDark ? 'border-zinc-800 bg-zinc-900 text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'
                          }`}
                        >
                          <option value="1">1s</option>
                          <option value="2">2s</option>
                          <option value="custom">Custom</option>
                        </select>
                        <input
                          key={`popover-delay-${repeatDelaySec}`}
                          type="number"
                          min="0.5"
                          max="10"
                          step="0.5"
                          defaultValue={repeatDelaySec}
                          disabled={repeatCount === 1}
                          onBlur={(e) => commitRepeatDelayInput(e.currentTarget)}
                          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                          aria-label="Repeat delay in seconds"
                          className={`w-16 py-1.5 px-2 rounded-xl border text-xs font-mono font-bold text-right disabled:cursor-not-allowed ${
                            highContrastDark ? 'border-zinc-800 bg-zinc-900 text-zinc-300' : 'border-zinc-200 bg-zinc-50 text-zinc-700'
                          }`}
                          title="Delay between repeats (0.5–10s)"
                        />
                        <span className="text-xs font-mono font-bold text-zinc-500">s</span>
                      </div>
                    </div>

                    {/* Part Intro Transition Audio Toggle & Autoplay Mode */}
                    <div className="p-2.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/60 border border-zinc-200 dark:border-zinc-700 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div className="pr-2">
                          <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                            Part Intro Audio
                          </div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-tight mt-0.5">
                            Automatically announce part transitions (e.g. "Part 1: Vietnamese slangs")
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const nextVal = !isPartAnnounceEnabled;
                            setIsPartAnnounceEnabled(nextVal);
                            localStorage.setItem('chunks_part_announce_enabled', String(nextVal));
                          }}
                          className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                            isPartAnnounceEnabled ? 'bg-[#DC2626]' : 'bg-zinc-300 dark:bg-zinc-600'
                          }`}
                          title="Toggle part transition audio"
                        >
                          <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                            isPartAnnounceEnabled ? 'translate-x-4' : 'translate-x-0'
                          }`} />
                        </button>
                      </div>

                      {isPartAnnounceEnabled && (
                        <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-700/80 space-y-1.5 animate-fade-in">
                          <div className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 flex items-center justify-between">
                            <span>Playback mode after Part intro</span>
                            <span className="text-[10px] font-mono font-medium text-[#DC2626]">
                              {isPartAutoplayChunk ? 'Automatic' : 'Manual'}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-zinc-200/60 dark:bg-zinc-900/60">
                            <button
                              type="button"
                              onClick={() => {
                                setIsPartAutoplayChunk(true);
                                localStorage.setItem('chunks_part_autoplay_chunk', 'true');
                              }}
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center ${
                                isPartAutoplayChunk
                                  ? 'bg-[#DC2626] text-white shadow-xs'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                              }`}
                              title="Automatically play first chunk audio right after Part intro"
                            >
                              Automatic (Auto-play)
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setIsPartAutoplayChunk(false);
                                localStorage.setItem('chunks_part_autoplay_chunk', 'false');
                              }}
                              className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer text-center ${
                                !isPartAutoplayChunk
                                  ? 'bg-[#DC2626] text-white shadow-xs'
                                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                              }`}
                              title="Pause for teacher explanation, press Next/Space to play"
                            >
                              Manual (Wait)
                            </button>
                          </div>
                          <div className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-snug">
                            {isPartAutoplayChunk
                              ? '⚡ Automatically plays first chunk audio after Part intro'
                              : '⏸️ Pauses for teacher explanation, press Next/Space to play'}
                          </div>

                          {/* Transition chime before announcement switch */}
                          <div className="pt-2 border-t border-zinc-200/60 dark:border-zinc-700/60 flex items-center justify-between">
                            <div className="pr-2">
                              <div className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300">
                                Transition chime before Part announcement
                              </div>
                              <div className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-tight mt-0.5">
                                Play a soft 3-note chime right before the part speech announcement
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const nextVal = !isPartChimeEnabled;
                                setIsPartChimeEnabled(nextVal);
                                localStorage.setItem('chunks_part_chime_enabled', String(nextVal));
                              }}
                              className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
                                isPartChimeEnabled ? 'bg-[#DC2626]' : 'bg-zinc-300 dark:bg-zinc-600'
                              }`}
                              title="Toggle transition chime before Part announcement"
                            >
                              <div className={`bg-white w-4 h-4 rounded-full shadow-md transform transition-transform ${
                                isPartChimeEnabled ? 'translate-x-4' : 'translate-x-0'
                              }`} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Quick Actions Footer */}
                  <div className={`pt-3 border-t flex items-center justify-between gap-2 ${
                    highContrastDark ? 'border-zinc-800' : 'border-zinc-100'
                  }`}>
                    <button
                      type="button"
                      onClick={() => {
                        setIsDiagnosticOpen(true);
                        setIsSoundSettingsOpen(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-bold text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800 transition-colors"
                    >
                      <Activity className="w-3.5 h-3.5 text-red-500" />
                      <span>Diagnostics</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsPrepModalOpen(true);
                        setIsSoundSettingsOpen(false);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#DC2626] text-white text-[11px] font-bold hover:bg-red-700 transition-colors shadow-2xs"
                    >
                      <Zap className="w-3.5 h-3.5 fill-white" />
                      <span>Batch Prepare</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Fullscreen Toggle */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            className={`p-1.5 rounded-xl border transition-all cursor-pointer shadow-2xs ${
              highContrastDark ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200' : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700'
            }`}
            title="Fullscreen (F / F5)"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          {/* Theme Toggle */}
          <button
            type="button"
            onClick={() => setHighContrastDark(prev => !prev)}
            className={`p-1.5 rounded-xl border transition-all cursor-pointer shadow-2xs ${
              highContrastDark ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-amber-400' : 'border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-600'
            }`}
            title="Toggle High Contrast Theme"
          >
            {highContrastDark ? <SunMedium className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* Exit Presentation */}
          {onExit && (
            <button
              type="button"
              onClick={onExit}
              className="p-1.5 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-[#DC2626] hover:text-red-700 transition-colors cursor-pointer shadow-2xs"
              title="Exit Presentation (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* 4. PRIMARY DRILL STAGE (DYNAMIC LANGUAGE INVERSION & ENLARGED TYPOGRAPHY - Feature 4) */}
      <div className={`flex-1 flex flex-col items-center justify-center text-center w-full relative ${
        isGrammarSlide 
          ? 'w-full h-full max-w-7xl mx-auto px-3 sm:px-6 py-2 overflow-hidden' 
          : 'max-w-5xl mx-auto p-8 md:p-14'
      }`}>
        {isTopicCompleteGate ? (
          <div className="my-auto py-8 w-full max-w-3xl mx-auto p-8 sm:p-10 rounded-3xl border-2 shadow-2xl transition-all animate-fade-in text-center flex flex-col items-center bg-white dark:bg-zinc-900 border-[#DC2626]/40 shadow-red-500/10">
            <div className="w-16 h-16 rounded-2xl bg-red-100 dark:bg-red-950/60 text-[#DC2626] flex items-center justify-center text-4xl mb-4 shadow-xs">
              🎉
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 text-xs font-mono font-bold uppercase tracking-wider mb-2">
              <span>📘 TOPIC GATEWAY</span>
            </div>
            <h2 className="font-display font-black text-2xl md:text-3xl text-zinc-950 dark:text-white tracking-tight mb-2">
              TOPIC 1 COMPLETED: {topic1Title.toUpperCase()}!
            </h2>
            <p className="text-sm md:text-base text-zinc-600 dark:text-zinc-300 max-w-lg mb-8">
              Press <span className="font-bold text-[#DC2626]">Next</span> (<kbd className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 font-mono text-xs">Space</kbd> / <kbd className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 font-mono text-xs">➔</kbd> on remote clicker) to begin <span className="font-bold text-emerald-600 dark:text-emerald-400">Topic 2: {topic2Title}</span>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-4">
              <button
                type="button"
                onClick={() => {
                  setIsTopicCompleteGate(false);
                  setCurrentChunkIndex(topic2StartIndex);
                  playCurrentChunkAudio(chunks[topic2StartIndex]);
                }}
                className="flex items-center gap-2 px-6 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm md:text-base shadow-lg hover:shadow-xl transition-all cursor-pointer active:scale-95 animate-pulse"
              >
                <span>Start Topic 2 ({topic2Title})</span>
                <ChevronRight className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsTopicCompleteGate(false);
                  setCurrentChunkIndex(topic1StartIndex);
                  playCurrentChunkAudio(chunks[topic1StartIndex]);
                }}
                className="flex items-center gap-2 px-5 py-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800 hover:bg-zinc-100 text-zinc-800 dark:text-zinc-200 font-bold text-xs md:text-sm transition-all cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Review Topic 1</span>
              </button>
            </div>
          </div>
        ) : isLessonCompleteGate ? (
          <div className="my-auto py-8 w-full max-w-3xl mx-auto p-8 sm:p-10 rounded-3xl border-2 shadow-2xl transition-all animate-fade-in text-center flex flex-col items-center bg-gradient-to-r from-rose-50 via-amber-50 to-rose-50 dark:from-zinc-900 dark:via-zinc-850 dark:to-zinc-900 border-amber-300 dark:border-amber-700/60 shadow-amber-500/10">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-amber-500 to-rose-500 text-white flex items-center justify-center text-4xl mb-4 shadow-md">
              🏆
            </div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 text-xs font-mono font-bold uppercase tracking-wider mb-2">
              <span>🎉 LESSON COMPLETED!</span>
            </div>
            <h2 className="font-display font-black text-2xl md:text-3xl text-zinc-950 dark:text-white tracking-tight mb-2">
              ALL {chunks.length} CHUNKS OF DAY {activeLesson?.day_number} COMPLETED!
            </h2>
            <p className="text-base font-bold text-[#DC2626] mb-2">
              {activeLesson?.lesson_title}
            </p>
            <p className="text-xs md:text-sm text-zinc-600 dark:text-zinc-300 max-w-lg mb-8">
              Press <span className="font-bold text-[#DC2626]">Replay (R)</span> to review again, or select next lesson from the navigation bar.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setIsLessonCompleteGate(false);
                  setCurrentChunkIndex(0);
                  playCurrentChunkAudio(chunks[0]);
                }}
                className="flex items-center gap-2 px-5 py-3 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] text-white font-extrabold text-xs md:text-sm shadow-lg transition-all cursor-pointer active:scale-95"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Review This Lesson</span>
              </button>
              {hasMultipleTopics && (
                <button
                  type="button"
                  onClick={() => {
                    setIsLessonCompleteGate(false);
                    setCurrentChunkIndex(topic2StartIndex);
                    playCurrentChunkAudio(chunks[topic2StartIndex]);
                  }}
                  className="flex items-center gap-2 px-5 py-3 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 font-bold text-xs md:text-sm transition-all cursor-pointer"
                >
                  <span>Review Topic 2</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  playLessonCompletionFanfare();
                  confetti({ particleCount: 150, spread: 100, origin: { y: 0.5 } });
                }}
                className="flex items-center gap-2 px-5 py-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 font-bold text-xs md:text-sm transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-600" />
                <span>Celebrate (Confetti)</span>
              </button>
            </div>
          </div>
        ) : isGrammarSlide ? (
          <GrammarSlideView
            grammar={currentGrammar}
            lessonTitle={activeLesson?.lesson_title || 'Grammar & Core Sentence Structures'}
            dayNumber={activeLesson?.day_number}
            highContrastDark={highContrastDark}
            onStartDrill={() => {
              setIsGrammarSlide(false);
              setCurrentChunkIndex(0);
              playChunkWithPartTransition(0, true);
            }}
          />
        ) : (
          <>
            {/* Badges */}
            <div className="flex items-center gap-2 mb-6 flex-wrap justify-center">
              {/* Part Badge */}
              <span className={`text-xs font-mono font-bold px-3 py-1 rounded-full border flex items-center gap-1.5 shadow-xs ${
                highContrastDark 
                  ? 'bg-zinc-800/90 text-zinc-200 border-zinc-700' 
                  : 'bg-zinc-100/90 text-zinc-800 border-zinc-200'
              }`}>
                <Layers className="w-3.5 h-3.5 text-[#DC2626]" />
                <span>
                  {currentPart 
                    ? `Part ${currentPart.part_index} · ${currentPart.title}` 
                    : (currentChunk.part || 'Drill Phase')}
                </span>
              </span>

              {currentChunk.speaker && (
                <span className="text-xs font-mono font-bold px-3 py-1 rounded-full bg-zinc-800 text-white flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5 text-[#DC2626]" />
                  Speaker: {currentChunk.speaker}
                </span>
              )}

              {/* Category Badge */}
              {(() => {
                const isSlangExample = currentChunk.category === 'slang' && Boolean(
                  currentChunk.is_example || 
                  (currentChunk.notes && (currentChunk.notes.includes('[Example Sentence]') || currentChunk.notes.toLowerCase().includes('example')))
                );

                if (isSlangExample) {
                  return (
                    <span className="text-xs font-mono font-bold px-3 py-1 rounded-full border border-amber-400/50 bg-amber-500/15 text-amber-600 dark:text-amber-400 uppercase tracking-wider shadow-xs">
                      SLANG EXAMPLE
                    </span>
                  );
                }

                return (
                  <span className={`text-xs font-mono font-bold px-3 py-1 rounded-full border uppercase tracking-wider ${getCategoryColor(currentChunk.category)}`}>
                    {currentChunk.category ? currentChunk.category.toUpperCase() : ''}
                  </span>
                );
              })()}

              {currentChunk.audio_url && (
                <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                  <Radio className="w-3 h-3 text-emerald-600" />
                  GCS Master Audio
                </span>
              )}

              {currentChunk.ipa && (
                <span className={`text-xs font-mono px-3 py-1 rounded-full border ${
                  highContrastDark ? 'bg-zinc-800 text-zinc-300 border-zinc-700' : 'bg-zinc-50 text-zinc-600 border-zinc-200'
                }`}>
                  {currentChunk.ipa}
                </span>
              )}
            </div>

            {/* Primary Stage Chunk (Dynamic Language Inversion based on languageMode) */}
            {(() => {
              const isViMode = languageMode === 'VI_ONLY';
              const primaryText = isViMode ? (currentChunk.vietnamese || currentChunk.english) : currentChunk.english;
              const subtitleText = isViMode ? currentChunk.english : currentChunk.vietnamese;
              const isPrimarySpeaking = isViMode ? activeSpeechStep === 'vi' : activeSpeechStep === 'en';
              const isSubtitleSpeaking = isViMode ? activeSpeechStep === 'en' : activeSpeechStep === 'vi';

              return (
                <div className="my-auto py-4 w-full">
                  {/* Primary Large Text / Focus Mode */}
                  {mainTextMode === 'hidden' ? (
                    <div className="flex items-center justify-center my-4">
                      <button
                        onClick={() => setMainTextMode('normal')}
                        className={`text-sm md:text-base font-mono px-5 py-3 rounded-2xl border border-dashed cursor-pointer transition-colors ${
                          highContrastDark 
                            ? 'text-zinc-400 hover:text-zinc-200 bg-zinc-900 border-zinc-700' 
                            : 'text-zinc-500 hover:text-zinc-800 bg-zinc-100 hover:bg-zinc-200/80 border-zinc-300'
                        }`}
                        title="Click to reveal main text"
                      >
                        {isViMode 
                          ? "[Vietnamese Text Hidden — Click to reveal]" 
                          : "[English Text Hidden — Click to reveal]"}
                      </button>
                    </div>
                  ) : (
                    <h1
                      className={`font-display transition-colors duration-150 transform-gpu ${
                        mainTextMode === 'compact'
                          ? `text-xl md:text-2xl font-semibold leading-relaxed tracking-normal ${
                              highContrastDark ? 'text-zinc-300' : 'text-zinc-600 dark:text-zinc-300'
                            }`
                          : `font-bold leading-tight md:leading-tight tracking-tight ${
                              primaryText.length > 70 
                                ? 'text-3xl md:text-5xl' 
                                : primaryText.length > 40 
                                  ? 'text-4xl md:text-6xl' 
                                  : 'text-5xl md:text-7xl'
                            }`
                      } ${isPrimarySpeaking ? '!text-[#DC2626]' : ''}`}
                    >
                      {primaryText}
                    </h1>
                  )}

                  {/* Subtitle (Toggleable via Key V, Font size +20% enlarged: text-2xl md:text-3xl font-medium) */}
                  <div className="min-h-[4rem] mt-6 flex items-center justify-center">
                    {showSubtitle ? (
                      <p className={`text-2xl md:text-3xl font-medium transition-colors duration-150 leading-relaxed ${
                        isSubtitleSpeaking 
                          ? 'text-emerald-600 font-bold' 
                          : highContrastDark ? 'text-zinc-400' : 'text-[#6B6B6B]'
                      }`}>
                        {subtitleText}
                      </p>
                    ) : (
                      <button
                        onClick={() => setShowSubtitle(true)}
                        className={`text-xs font-mono px-3.5 py-2 rounded-xl border border-dashed cursor-pointer transition-colors ${
                          highContrastDark 
                            ? 'text-zinc-400 hover:text-zinc-200 bg-zinc-800 border-zinc-700' 
                            : 'text-zinc-400 hover:text-zinc-600 bg-zinc-100 border-zinc-300'
                        }`}
                      >
                        {isViMode 
                          ? "[English translation hidden — Press 'V' or click to reveal]" 
                          : "[Subtitle Hidden — Press 'V' or click to reveal translation]"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Audio Speaking State Animation */}
            {isPlayingAudio && (
              <div className="flex items-center gap-2 font-mono text-xs text-[#DC2626] font-bold mt-2">
                <span className="flex gap-1 h-3 items-end">
                  <span className="w-1 bg-[#DC2626] h-full animate-bounce"></span>
                  <span className="w-1 bg-[#DC2626] h-2/3 animate-bounce [animation-delay:0.2s]"></span>
                  <span className="w-1 bg-[#DC2626] h-4/5 animate-bounce [animation-delay:0.4s]"></span>
                </span>
                <span>Playing: {activeSpeechStep === 'en' ? 'English (EN)' : activeSpeechStep === 'vi' ? 'Vietnamese (VI)' : 'Drill Audio'}</span>
              </div>
            )}

            {/* Awaiting Manual Play of First Chunk */}
            {isAwaitingFirstChunkPlay && !isPlayingAudio && (
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700/80 font-mono text-xs font-bold mt-3 animate-pulse shadow-xs">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping" />
                <span>⏸️ Manual mode: Press Next / Space (or click Replay) to play first Chunk audio</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* 5. PARTS NAVIGATION DRAWER */}
      <PartsDrawer
        isOpen={isPartsDrawerOpen}
        onClose={() => setIsPartsDrawerOpen(false)}
        parts={parts}
        currentChunkIndex={currentChunkIndex}
        isGrammarActive={isGrammarSlide}
        hasGrammar={Boolean(currentGrammar)}
        lessonTitle={activeLesson?.lesson_title}
        selectedVoice={selectedVoice}
        courseLevel={effectiveLevel}
        onSelectGrammar={() => {
          setIsAwaitingFirstChunkPlay(false);
          setIsTopicCompleteGate(false);
          setIsLessonCompleteGate(false);
          setIsGrammarSlide(true);
          audioPlayer.stop();
        }}
        onSelectPart={(startIndex) => {
          setIsTopicCompleteGate(false);
          setIsLessonCompleteGate(false);
          setIsGrammarSlide(false);
          setCurrentChunkIndex(startIndex);
          playChunkWithPartTransition(startIndex, true);
        }}
      />

      {/* 6. CLICKER SHORTCUT GUIDE MODAL */}
      {showKeyboardGuide && (
        <div
          onClick={() => setShowKeyboardGuide(false)}
          className="absolute inset-0 bg-black/60 z-40 flex items-center justify-center p-4 font-sans"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white text-zinc-900 rounded-2xl p-6 max-w-lg w-full shadow-2xl border border-zinc-200 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-2 font-display font-bold text-lg text-[#DC2626]">
                <Keyboard className="w-5 h-5" />
                <span>Presenter Remote & Keyboard Keymap</span>
              </div>
              <button
                onClick={() => setShowKeyboardGuide(false)}
                className="text-zinc-400 hover:text-zinc-800 text-lg font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Next Chunk (Manual Step)</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.next?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Previous Chunk</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.prev?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Replay Audio</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.replay?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Blackout (Blank Screen)</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.blackout?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Toggle Vietnamese Translation</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.subtitle?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Cycle Main Text Display (Normal / Compact / Hidden)</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  Key M / Key H
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Open Parts Navigation Drawer</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.drawer?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Fullscreen Toggle</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {shortcutConfig.keyBindings.fullscreen?.map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ') || 'Not assigned'}
                </span>
              </div>
              <div className="flex items-center justify-between p-2.5 rounded-lg bg-zinc-50 border border-zinc-200">
                <span className="font-semibold text-zinc-800">Loop 1x / 2x / 3x</span>
                <span className="font-mono font-bold px-2 py-0.5 bg-zinc-200 rounded text-zinc-900">
                  {(shortcutConfig.keyBindings.digit1?.length ? [...shortcutConfig.keyBindings.digit1, ...(shortcutConfig.keyBindings.digit2 || []), ...(shortcutConfig.keyBindings.digit3 || [])] : ['Digit1', 'Digit2', 'Digit3']).map(k => shortcutConfigService.getKeyFriendlyName(k)).join(' / ')}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-zinc-500 font-mono text-center pt-2">
              100% compatible with Logitech Spotlight, R400/R800, Baseus, and generic Bluetooth presenter remotes.
            </p>
          </div>
        </div>
      )}

      {/* 7. MINIMAL HIGH-CONTRAST FLOATING CLASSROOM DOCK (Feature 3: Speed Slider) */}
      <div className={`p-3 px-4 sm:px-6 border-t flex flex-wrap items-center justify-between gap-3 z-20 ${
        highContrastDark ? 'border-zinc-800 bg-[#0F0F12]' : 'border-zinc-200 bg-white/95 backdrop-blur-xs'
      }`}>
        {/* Navigation Step Buttons */}
        <div className="flex items-center gap-2">
          <button
            onClick={handlePrev}
            disabled={currentChunkIndex === 0 && isGrammarSlide}
            className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-white text-xs font-bold text-zinc-900 disabled:opacity-30 transition-all cursor-pointer shadow-xs"
            title={isGrammarSlide ? "Slide 0 (Lesson Overview)" : (currentChunkIndex === 0 ? "To Slide 0 (Grammar)" : "Previous Chunk (PageUp / Left)")}
          >
            <ChevronLeft className="w-4 h-4" />
            <span className="hidden sm:inline">{currentChunkIndex === 0 && !isGrammarSlide ? 'Grammar' : 'Prev'}</span>
          </button>

          <button
            onClick={handleReplay}
            disabled={isGrammarSlide}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#DC2626] text-white text-xs font-bold hover:bg-[#B91C1C] disabled:opacity-40 transition-all cursor-pointer shadow-xs"
            title="Replay Audio (Key R)"
          >
            <Volume2 className="w-4 h-4" />
            <span>Replay (R)</span>
          </button>

          <button
            onClick={handleNext}
            className={`inline-flex items-center gap-1 px-4 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-xs ${
              isGrammarSlide
                ? 'bg-[#DC2626] text-white animate-pulse shadow-red-500/20'
                : isTopicCompleteGate
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white animate-pulse shadow-emerald-500/20 ring-2 ring-emerald-400/50'
                : isLessonCompleteGate || currentChunkIndex === chunks.length - 1
                ? 'bg-amber-600 text-white hover:bg-amber-500 shadow-amber-500/20'
                : isAwaitingFirstChunkPlay
                ? 'bg-[#DC2626] text-white animate-pulse shadow-red-500/30 ring-2 ring-red-400/50'
                : 'bg-zinc-900 text-white hover:bg-zinc-800'
            }`}
            title={isAwaitingFirstChunkPlay ? "Play first chunk audio (Space / Next)" : "Next Chunk (PageDown / Right / Space)"}
          >
            <span>
              {isGrammarSlide
                ? 'Start Chunks ➔'
                : isTopicCompleteGate
                ? 'Start Topic 2 ➔'
                : (isLessonCompleteGate || currentChunkIndex === chunks.length - 1)
                ? 'Finished 🎉'
                : isAwaitingFirstChunkPlay
                ? 'Play Audio ▶'
                : 'Next ➔'}
            </span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Center: Language Mode, Smooth Speed Slider & Loop Count (Feature 3) */}
        <div className="hidden lg:flex items-center gap-3">
          {/* Language Mode Selector: EN and VI */}
          <div className="flex items-center gap-0.5 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 p-0.5 rounded-lg text-xs font-mono font-bold">
            <button
              type="button"
              onClick={() => setLanguageMode('EN_ONLY')}
              className={`px-2.5 py-1 rounded-md transition-all cursor-pointer text-[11px] ${
                languageMode === 'EN_ONLY' ? 'bg-[#DC2626] text-white shadow-xs font-extrabold' : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900'
              }`}
              title="English Mode (EN Only - Primary EN, Subtitle VI)"
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setLanguageMode('VI_ONLY')}
              className={`px-2.5 py-1 rounded-md transition-all cursor-pointer text-[11px] ${
                languageMode === 'VI_ONLY' ? 'bg-[#DC2626] text-white shadow-xs font-extrabold' : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900'
              }`}
              title="Vietnamese Mode (VI Only - Primary VI, Subtitle EN)"
            >
              VI
            </button>
          </div>

          {/* 3. SMOOTH SPEED RANGE SLIDER (Feature 3) */}
          <div className={`flex items-center gap-2 px-3 py-1 rounded-xl border ${
            highContrastDark ? 'bg-zinc-800/80 border-zinc-700' : 'bg-zinc-100/90 border-zinc-200'
          }`}>
            <span className="text-[11px] font-mono font-bold text-zinc-500 dark:text-zinc-400">Speed:</span>
            <input
              type="range"
              min="0.8"
              max="3.0"
              step="0.1"
              value={speed}
              onChange={(e) => setSpeed(parseFloat(e.target.value))}
              className="w-20 sm:w-24 accent-[#DC2626] cursor-pointer h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-lg"
              title={`Playback speed: ${speed.toFixed(1)}x (0.8x - 3.0x)`}
            />
            <span className="text-[11px] font-mono font-extrabold text-[#DC2626] min-w-[30px] text-right">
              {speed.toFixed(1)}x
            </span>
          </div>

          {/* Quick Speed Presets */}
          <div className="flex items-center gap-0.5 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 p-0.5 rounded-lg text-xs font-mono font-bold">
            {[1, 2, 3].map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={`px-2 py-1 rounded-md transition-colors cursor-pointer text-[11px] ${
                  Math.abs(speed - s) < 0.05 ? 'bg-amber-500 text-white shadow-xs' : 'text-zinc-600 dark:text-zinc-300 hover:text-zinc-900'
                }`}
                title={`Playback speed: ${s}.0x (Key ${s})`}
              >
                {s}x
              </button>
            ))}
          </div>

          {/* Repeat Count & Repeat Delay (session-only) */}
          <div className={`flex items-center gap-1.5 px-2 py-1 rounded-xl border ${
            highContrastDark ? 'bg-zinc-800/80 border-zinc-700' : 'bg-zinc-100/90 border-zinc-200'
          }`}>
            <span className="text-[11px] font-mono font-bold text-zinc-500 dark:text-zinc-400">Repeat:</span>
            <select
              value={repeatCount}
              onChange={handleRepeatCountChange}
              aria-label="Repeat count"
              className={`text-[11px] font-mono font-bold rounded-md px-1 py-0.5 cursor-pointer outline-none ${
                highContrastDark ? 'bg-zinc-900 text-zinc-100' : 'bg-white text-zinc-800'
              }`}
              title="Repeat count per chunk"
            >
              {[1, 2, 3].map((r) => (
                <option key={r} value={r}>{r === 1 ? '1 time' : `${r} times`}</option>
              ))}
            </select>
            <span
              className={`text-[11px] font-mono font-bold text-zinc-500 dark:text-zinc-400 ${repeatCount === 1 ? 'opacity-40' : ''}`}
              title="Delay between repeats"
            >
              Delay:
            </span>
            <select
              value={repeatDelayPresetValue}
              onChange={handleRepeatDelayPresetChange}
              disabled={repeatCount === 1}
              aria-label="Repeat delay preset"
              className={`text-[11px] font-mono font-bold rounded-md px-1 py-0.5 cursor-pointer outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
                highContrastDark ? 'bg-zinc-900 text-zinc-100' : 'bg-white text-zinc-800'
              }`}
              title="Delay between repeats"
            >
              <option value="1">1s</option>
              <option value="2">2s</option>
              <option value="custom">Custom</option>
            </select>
            <input
              key={`dock-delay-${repeatDelaySec}`}
              type="number"
              min="0.5"
              max="10"
              step="0.5"
              defaultValue={repeatDelaySec}
              disabled={repeatCount === 1}
              onBlur={(e) => commitRepeatDelayInput(e.currentTarget)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              aria-label="Repeat delay in seconds"
              className={`w-12 text-[11px] font-mono font-bold rounded-md px-1 py-0.5 text-right outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
                highContrastDark ? 'bg-zinc-900 text-zinc-100' : 'bg-white text-zinc-800'
              }`}
              title="Delay between repeats (0.5–10s)"
            />
            <span className={`text-[11px] font-mono font-bold text-zinc-500 dark:text-zinc-400 ${repeatCount === 1 ? 'opacity-40' : ''}`}>s</span>
          </div>
        </div>

        {/* Right: Quick Stage Feature Toggles */}
        <div className="flex items-center gap-1.5">
          {/* Subtitle Toggle */}
          <button
            onClick={handleToggleSubtitle}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
              showSubtitle
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                : 'bg-zinc-100 text-zinc-500 border-zinc-200'
            }`}
            title="Toggle Vietnamese Subtitle (Key: V)"
          >
            {showSubtitle ? <Eye className="w-3.5 h-3.5 text-emerald-600" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">Subtitles (V)</span>
          </button>

          {/* Main Text Focus Mode Toggle */}
          <button
            onClick={cycleMainTextMode}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-mono font-bold transition-all cursor-pointer ${
              mainTextMode === 'normal'
                ? 'bg-blue-50 text-blue-800 border-blue-300'
                : mainTextMode === 'compact'
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-zinc-100 text-zinc-500 border-zinc-300'
            }`}
            title="Main Text Display (Key: M) — Normal / Compact / Hidden"
          >
            {mainTextMode === 'normal' && (
              <>
                <Eye className="w-3.5 h-3.5 text-blue-600" />
                <span className="hidden sm:inline">Main Text (M)</span>
              </>
            )}
            {mainTextMode === 'compact' && (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-amber-600" />
                <span className="hidden sm:inline">Compact (M)</span>
              </>
            )}
            {mainTextMode === 'hidden' && (
              <>
                <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                <span className="hidden sm:inline">Hidden (M)</span>
              </>
            )}
          </button>

          {/* Words List Drawer */}
          <button
            onClick={() => setIsChunkListOpen(prev => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-white text-xs font-mono font-bold text-zinc-800 transition-all cursor-pointer"
            title="Vocabulary & Chunks List (Key: L)"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#DC2626]" />
            <span className="hidden sm:inline">List (L)</span>
          </button>

          {/* Parts Drawer */}
          <button
            onClick={() => setIsPartsDrawerOpen(prev => !prev)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-white text-xs font-mono font-bold text-zinc-800 transition-all cursor-pointer"
            title="Parts Drawer (Key: P)"
          >
            <Layers className="w-3.5 h-3.5 text-[#DC2626]" />
            <span className="hidden sm:inline">Parts (P)</span>
          </button>

          {/* Blackout */}
          <button
            onClick={handleToggleBlackout}
            className="p-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 transition-all cursor-pointer"
            title="Blackout Screen (Key: B)"
          >
            <Moon className="w-4 h-4" />
          </button>

          {/* Keyboard Guide */}
          <button
            onClick={() => setShowKeyboardGuide(true)}
            className="p-1.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-zinc-700 transition-all cursor-pointer"
            title="Remote Clicker Keymap (Key: ?)"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 8. VOCABULARY & CHUNKS PREVIEW DRAWER */}
      <ChunkListPreviewDrawer
        isOpen={isChunkListOpen}
        onClose={() => setIsChunkListOpen(false)}
        chunks={chunks}
        currentIndex={currentChunkIndex}
        parts={parts}
        currentPart={currentPart}
        highContrastDark={highContrastDark}
        onSelectChunk={(targetIndex) => {
          setIsAwaitingFirstChunkPlay(false);
          setIsTopicCompleteGate(false);
          setIsLessonCompleteGate(false);
          setCurrentChunkIndex(targetIndex);
          playCurrentChunkAudio(chunks[targetIndex]);
        }}
        onPreviewAudio={(targetChunk) => {
          playCurrentChunkAudio(targetChunk);
        }}
      />

      {/* 9. BATCH AUDIO PREPARATION MODAL */}
      {isPrepModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs font-sans">
          <div className="bg-white rounded-2xl border border-[#E8E8EC] shadow-2xl max-w-md w-full overflow-hidden animate-in fade-in zoom-in duration-150">
            {/* Header */}
            <div className="p-5 border-b border-[#E8E8EC] flex items-center justify-between bg-[#FAFAFA]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold">
                  <Zap className="w-4 h-4 fill-amber-500" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-[#0A0A0A] tracking-tight">Prepare Lesson Audio</h3>
                  <p className="text-xs text-zinc-500">Pre-synthesize & cache all chunks for 0ms in-class playback</p>
                </div>
              </div>
              <button
                onClick={() => {
                  if (!isPreparingAudio) setIsPrepModalOpen(false);
                }}
                disabled={isPreparingAudio}
                className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-400 hover:text-zinc-700 transition-colors disabled:opacity-30"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4">
              <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Lesson:</span>
                  <span className="font-bold text-zinc-900">{activeLesson.lesson_title}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">Total Chunks:</span>
                  <span className="font-mono font-bold text-[#DC2626]">{chunks.length} chunks</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-500">Engine EN:</span>
                  <span className="font-mono font-bold text-zinc-800">
                    {audioProvider === 'DEEPGRAM_AURA' ? 'Deepgram Aura AI' : 'Google Cloud TTS'} ({selectedVoice})
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-zinc-500">Engine VI:</span>
                  <span className="font-mono font-bold text-emerald-700">
                    Google Cloud TTS ({selectedVoiceVi})
                  </span>
                </div>
              </div>

              {/* Target Audio Selector */}
              <div>
                <label className="block text-[11px] font-bold text-zinc-700 mb-1.5">
                  Target Chunks:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setPrepTarget('BOTH')}
                    className={`py-1.5 px-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                      prepTarget === 'BOTH'
                        ? 'border-[#DC2626] bg-red-50 text-[#DC2626]'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100'
                    }`}
                  >
                    Both EN & VI
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrepTarget('ENGLISH')}
                    className={`py-1.5 px-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                      prepTarget === 'ENGLISH'
                        ? 'border-[#DC2626] bg-red-50 text-[#DC2626]'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100'
                    }`}
                  >
                    EN Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrepTarget('VIETNAMESE')}
                    className={`py-1.5 px-2 rounded-xl border text-xs font-bold transition-all cursor-pointer text-center ${
                      prepTarget === 'VIETNAMESE'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100'
                    }`}
                  >
                    VI Only
                  </button>
                </div>
              </div>

              {/* Progress State */}
              {prepProgress && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-600 truncate max-w-[240px] font-mono">{prepProgress.text}</span>
                    <span className="font-mono font-bold text-[#DC2626]">
                      {prepProgress.current} / {prepProgress.total} ({Math.round((prepProgress.current / prepProgress.total) * 100)}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-zinc-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#DC2626] rounded-full transition-all duration-150"
                      style={{ width: `${(prepProgress.current / prepProgress.total) * 100}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Completion Summary */}
              {prepSummary && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2 text-xs text-emerald-800 font-medium">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Successfully prepared <b>{prepSummary.prepared} chunks</b>. Ready for zero-delay offline playback!
                  </span>
                </div>
              )}

              {/* CTA Buttons */}
              <div className="pt-3 border-t border-[#E8E8EC] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsPrepModalOpen(false)}
                  disabled={isPreparingAudio}
                  className="px-4 py-2 rounded-xl border border-[#E8E8EC] text-xs font-bold text-zinc-600 hover:bg-zinc-50 transition-colors disabled:opacity-30"
                >
                  {prepSummary ? 'Close' : 'Cancel'}
                </button>

                {!prepSummary && (
                  <button
                    type="button"
                    onClick={handleStartPrepareAudio}
                    disabled={isPreparingAudio}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-bold hover:bg-[#B91C1C] shadow-sm transition-all cursor-pointer disabled:opacity-50"
                  >
                    {isPreparingAudio ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Synthesizing ({prepProgress?.current || 0}/{chunks.length})...</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-3.5 h-3.5 fill-current" />
                        <span>Start Batch Synthesis</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 10. AUDIO ENGINE DIAGNOSTICS MODAL */}
      <AudioDiagnosticModal
        isOpen={isDiagnosticOpen}
        onClose={() => setIsDiagnosticOpen(false)}
      />
    </div>
  );
};
