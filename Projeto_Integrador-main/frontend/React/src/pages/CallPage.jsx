import { useLocation, useNavigate } from "react-router-dom";
import { useState, useEffect, useRef, useCallback } from "react";
import {
  LiveKitRoom,
  GridLayout,
  ParticipantTile,
  RoomAudioRenderer,
  ControlBar,
  useTracks,
  useParticipants,
  useLocalParticipant,
  useDataChannel,
} from "@livekit/components-react";
import { Track } from "livekit-client";
import "@livekit/components-styles";
import { QRCodeSVG } from "qrcode.react";
import axios from "axios";
import echo from "../echo";
import { API_BASE_URL, getAuthHeaders } from "../services/api";

const LIVEKIT_URL =
  import.meta.env.VITE_LIVEKIT_URL || "wss://libras-2iiad817.livekit.cloud";
const CHAT_TOPIC = "chat-message";
const TRANSCRIPTION_FALLBACK_EVENT = "transcription:received";
const CHAT_SYNC_INTERVAL_MS = 2500;
const USER_TYPE_KEY = "userType";
const USER_TYPE_DEAF = "deaf";
const USER_TYPE_HEARING = "hearing";
const VLIBRAS_WINDOW_STORAGE_KEY = "vlibrasWindowSize";
const VLIBRAS_MIN_WIDTH = 280;
const VLIBRAS_MAX_WIDTH = 720;
const VLIBRAS_MIN_HEIGHT = 180;
const VLIBRAS_MAX_HEIGHT = 420;

const SILENCE_THRESHOLD = 0.006;
const SILENCE_DURATION = 850;
const MAX_DURATION = 6000;
const MIN_BLOB_BYTES = 1800;
const MIN_DURATION_MS = 900;
const VLIBRAS_ONLY_SYMBOLS_PATTERN = /^[^\p{L}\p{N}]+$/u;

function normalizeTextForVlibras(text) {
  if (!text || typeof text !== "string") return "";

  const normalizedText = text
    .normalize("NFKC")
    .replace(/[.,!?;:()[\]{}"'“”‘’]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

  if (!normalizedText) return "";
  if (VLIBRAS_ONLY_SYMBOLS_PATTERN.test(normalizedText)) return "";

  return normalizedText;
}

function describeMediaError(error) {
  const name = error?.name || error?.toString?.() || "";

  if (name.includes("NotAllowedError") || name.includes("PermissionDenied")) {
    return "Permissão negada pelo navegador.";
  }
  if (name.includes("NotFoundError") || name.includes("DevicesNotFound")) {
    return "Dispositivo não encontrado.";
  }
  if (name.includes("NotReadableError") || name.includes("TrackStartError")) {
    return "Dispositivo em uso por outro aplicativo.";
  }
  if (name.includes("OverconstrainedError")) {
    return "Configuração não suportada pelo dispositivo.";
  }

  return "Não foi possível iniciar o dispositivo.";
}

function ensureVlibrasCanvasLayout(wrapperNode) {
  if (!wrapperNode) return;

  const gameContainer = wrapperNode.querySelector(".emscripten");
  if (!gameContainer) return;

  gameContainer.style.width = "100%";
  gameContainer.style.height = "100%";
  gameContainer.style.maxWidth = "100%";
  gameContainer.style.maxHeight = "100%";
  gameContainer.style.margin = "0";
  gameContainer.style.overflow = "hidden";

  const canvases = gameContainer.querySelectorAll("canvas");
  canvases.forEach((canvas) => {
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.maxWidth = "100%";
    canvas.style.maxHeight = "100%";
  });
}

function getStoredUserType() {
  return localStorage.getItem(USER_TYPE_KEY) === USER_TYPE_DEAF
    ? USER_TYPE_DEAF
    : USER_TYPE_HEARING;
}

function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readStoredVlibrasWindowSize() {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(VLIBRAS_WINDOW_STORAGE_KEY) || "{}",
    );

    return {
      width: clampNumber(
        Number(parsed.width) || 420,
        VLIBRAS_MIN_WIDTH,
        VLIBRAS_MAX_WIDTH,
      ),
      height: clampNumber(
        Number(parsed.height) || 220,
        VLIBRAS_MIN_HEIGHT,
        VLIBRAS_MAX_HEIGHT,
      ),
    };
  } catch {
    return { width: 420, height: 220 };
  }
}

function appendUniqueMessage(previousMessages, nextMessage) {
  if (
    nextMessage?.serverId &&
    previousMessages.some(
      (message) => message.serverId === nextMessage.serverId,
    )
  ) {
    return previousMessages;
  }

  return [...previousMessages, nextMessage];
}

function normalizeServerMessage(message, displayName, isHistory = false) {
  return {
    id: `srv-${message.id}`,
    serverId: message.id,
    name: message.participant_name,
    text: message.message,
    type: message.type,
    time: message.time,
    isLocal: message.participant_name === displayName,
    isHistory,
  };
}

function sameMessageContent(left, right) {
  return (
    left.type === right.type &&
    left.name === right.name &&
    left.text === right.text &&
    left.time === right.time
  );
}

function mergeServerMessages(previousMessages, serverMessages) {
  const previousByServerId = new Map(
    previousMessages
      .filter((message) => message.serverId)
      .map((message) => [message.serverId, message]),
  );
  const nextServerIds = new Set(
    serverMessages.map((message) => message.serverId).filter(Boolean),
  );

  const withoutReplacedMessages = previousMessages.filter((message) => {
    if (message.serverId && nextServerIds.has(message.serverId)) {
      return false;
    }

    return !serverMessages.some(
      (serverMessage) =>
        !message.serverId && sameMessageContent(message, serverMessage),
    );
  });

  const syncedServerMessages = serverMessages.map((message) => {
    const previousMessage = previousByServerId.get(message.serverId);

    return previousMessage
      ? { ...message, isHistory: previousMessage.isHistory }
      : message;
  });

  return [...withoutReplacedMessages, ...syncedServerMessages];
}

/* ================= TTS ================= */
function normalizeVoiceLang(lang = "") {
  return lang.toLowerCase().replace("_", "-");
}

function getPortugueseVoices() {
  const availableVoices = window.speechSynthesis?.getVoices?.() || [];
  const brazilianVoices = availableVoices.filter(
    (v) => normalizeVoiceLang(v.lang) === "pt-br",
  );
  const portugueseVoices = availableVoices.filter((v) =>
    normalizeVoiceLang(v.lang).startsWith("pt"),
  );

  return brazilianVoices.length ? brazilianVoices : portugueseVoices;
}

function getVoiceLabel(voice) {
  const lang = normalizeVoiceLang(voice.lang);
  const suffix = lang === "pt-br" ? "Brasil" : voice.lang;

  return `${voice.name} - ${suffix}`;
}

function getPreferredBrazilianVoice(settings = {}) {
  const availableVoices = window.speechSynthesis?.getVoices?.() || [];

  if (settings.voiceURI) {
    const selectedVoice = availableVoices.find(
      (v) => v.voiceURI === settings.voiceURI,
    );

    if (selectedVoice) return selectedVoice;
  }

  return getPortugueseVoices()[0] || null;
}

function speak(text, settings = {}) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utt = new SpeechSynthesisUtterance(text);
  utt.lang = "pt-BR";
  utt.rate = settings.rate ?? 1.0;
  utt.pitch = settings.pitch ?? 1.0;
  utt.volume = settings.volume ?? 1.0;
  const voice = getPreferredBrazilianVoice(settings);
  if (voice) utt.voice = voice;
  window.speechSynthesis.speak(utt);
}

/* ================= Envia áudio ================= */
function ChatSpeechListener({ ttsSettings }) {
  const { localParticipant } = useLocalParticipant();

  useEffect(() => {
    const loadVoices = () => getPortugueseVoices();

    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);

    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, []);

  useDataChannel(CHAT_TOPIC, (msg) => {
    try {
      const decoded = JSON.parse(new TextDecoder().decode(msg.payload));

      if (
        decoded.identity !== localParticipant?.identity &&
        decoded.text?.trim()
      ) {
        speak(decoded.text, ttsSettings);
      }
    } catch (error) {
      console.error("Erro ao falar mensagem do chat", error);
    }
  });

  return null;
}

async function sendAudio(
  blob,
  mimeType,
  participantName,
  roomCode,
  durationMs,
) {
  if (!blob || blob.size < MIN_BLOB_BYTES || durationMs < MIN_DURATION_MS)
    return;
  const ext = mimeType.includes("ogg") ? "ogg" : "webm";
  const buffer = await blob.arrayBuffer();
  const base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
  const response = await axios.post(
    `${API_BASE_URL}/transcribe`,
    {
      audio: base64,
      audio_ext: ext,
      audio_duration_ms: durationMs,
      participant_name: participantName,
      room_code: roomCode,
    },
    { headers: getAuthHeaders() },
  );

  return response.data;
}

/* ================= Transcrição com detecção de silêncio ================= */
function AudioTranscriber({ roomCode, userName, onSpeakingChange }) {
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant();

  useEffect(() => {
    if (!localParticipant || !isMicrophoneEnabled) {
      onSpeakingChange?.(false);
      return;
    }
    const getName = () =>
      userName ||
      localParticipant.name ||
      localParticipant.identity ||
      "Usuário";

    let active = true,
      mediaRecorder = null,
      chunks = [],
      silenceTimer = null;
    let maxTimer = null,
      audioCtx = null,
      analyser = null,
      rafId = null;
    let stream = null,
      isRecording = false,
      recordingStartedAt = 0;

    const mimeType = MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")
      ? "audio/ogg;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";

    const flush = () => {
      if (!isRecording || !mediaRecorder) return;
      clearTimeout(silenceTimer);
      clearTimeout(maxTimer);
      silenceTimer = null;
      maxTimer = null;
      if (mediaRecorder.state === "recording") mediaRecorder.stop();
    };

    const startRecording = () => {
      if (!active || !stream) return;
      chunks = [];
      isRecording = true;
      recordingStartedAt = Date.now();
      onSpeakingChange?.(true);
      mediaRecorder = new MediaRecorder(stream, { mimeType });
      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        isRecording = false;
        onSpeakingChange?.(false);
        if (!active) return;
        const blob = new Blob(chunks, { type: mimeType });
        const durationMs = Date.now() - recordingStartedAt;
        const response = await sendAudio(
          blob,
          mimeType,
          getName(),
          roomCode,
          durationMs,
        );

        if (response?.persisted && response.message) {
          window.dispatchEvent(
            new CustomEvent(TRANSCRIPTION_FALLBACK_EVENT, {
              detail: response.message,
            }),
          );
        }
      };
      mediaRecorder.start();
      maxTimer = setTimeout(() => {
        if (isRecording) flush();
      }, MAX_DURATION);
    };

    const analyseLoop = () => {
      if (!active || !analyser) return;
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      const rms = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
      if (rms > SILENCE_THRESHOLD) {
        if (silenceTimer) {
          clearTimeout(silenceTimer);
          silenceTimer = null;
        }
        if (!isRecording) startRecording();
      } else {
        if (isRecording && !silenceTimer)
          silenceTimer = setTimeout(flush, SILENCE_DURATION);
      }
      rafId = requestAnimationFrame(analyseLoop);
    };

    const microphonePublication = localParticipant.getTrackPublication?.(
      Track.Source.Microphone,
    );
    const mediaStreamTrack =
      microphonePublication?.track?.mediaStreamTrack ||
      microphonePublication?.audioTrack?.mediaStreamTrack;

    if (!mediaStreamTrack || mediaStreamTrack.readyState === "ended") {
      onSpeakingChange?.(false);
      return;
    }

    try {
      stream = new MediaStream([mediaStreamTrack]);
      audioCtx = new AudioContext();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      rafId = requestAnimationFrame(analyseLoop);
    } catch (error) {
      console.warn("Não foi possível iniciar transcrição local", error);
      onSpeakingChange?.(false);
    }

    return () => {
      active = false;
      clearTimeout(silenceTimer);
      clearTimeout(maxTimer);
      cancelAnimationFrame(rafId);
      if (mediaRecorder?.state === "recording") mediaRecorder.stop();
      stream = null;
      audioCtx?.close();
      onSpeakingChange?.(false);
    };
  }, [
    localParticipant,
    isMicrophoneEnabled,
    roomCode,
    userName,
    onSpeakingChange,
  ]);

  return null;
}

/* ================= Modal QR Code ================= */
function QRModal({ roomCode, onClose }) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative flex w-[90%] max-w-sm flex-col items-center gap-5 rounded-3xl border border-zinc-800 bg-[#111111] p-7 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Botão fechar */}
        <button
          onClick={onClose}
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-800 text-sm text-zinc-400 transition hover:bg-zinc-700 hover:text-white"
        >
          ×
        </button>

        {/* Título */}
        <div className="flex flex-col items-center gap-1">
          <h3 className="text-lg font-bold text-white">
            Compartilhar Sala
          </h3>

          <p className="text-center text-[12px] text-zinc-500">
            Escaneie o QR Code ou envie o código da sala
          </p>
        </div>

        {/* QR CODE */}
        <div className="rounded-2xl bg-white p-4 shadow-lg">
          <QRCodeSVG value={roomCode} size={190} />
        </div>

        {/* Código */}
        <div className="flex w-full items-center justify-center rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-3">
          <span className="font-mono text-2xl font-bold tracking-[6px] text-white">
            {roomCode}
          </span>
        </div>

        {/* Botões */}
        <div className="flex w-full gap-2">
          <button
            onClick={() => {
              navigator.clipboard.writeText(roomCode);
            }}
            className="flex-1 rounded-xl border border-zinc-700 bg-zinc-800 py-2 text-[13px] font-semibold text-zinc-200 transition hover:bg-zinc-700"
          >
            Copiar Código
          </button>

          <button
            onClick={onClose}
            className="flex-1 rounded-xl bg-orange-600 py-2 text-[13px] font-semibold text-white transition hover:bg-orange-500"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= Modal TTS ================= */
function TTSModal({ settings, onChange, onClose }) {
  const [voices, setVoices] = useState([]);
  const [local, setLocal] = useState(settings);

  useEffect(() => {
    const load = () => {
      const nextVoices = getPortugueseVoices();

      setVoices(nextVoices);
      setLocal((current) => {
        if (current.voiceURI || nextVoices.length === 0) {
          return current;
        }

        return { ...current, voiceURI: nextVoices[0].voiceURI };
      });
    };

    load();
    window.speechSynthesis.addEventListener?.("voiceschanged", load);

    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", load);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70"
      onClick={onClose}
    >
      <div
        className="flex w-80 flex-col gap-5 rounded-2xl border border-zinc-800 bg-zinc-900 p-7"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-base font-bold text-white">Configurações de Voz</h3>
        <div>
          <label className="mb-1.5 block text-[11px] text-zinc-400">VOZ</label>
          <select
            value={local.voiceURI || ""}
            onChange={(e) =>
              setLocal((p) => ({ ...p, voiceURI: e.target.value }))
            }
            className="w-full rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-[13px] text-white outline-none"
          >
            <option value="">Padrão do sistema</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {getVoiceLabel(v)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] text-zinc-400">
            VELOCIDADE - {local.rate?.toFixed(1)}x
          </label>
          <input
            className="w-full accent-orange-600"
            type="range"
            min="0.5"
            max="2"
            step="0.1"
            value={local.rate ?? 1}
            onChange={(e) =>
              setLocal((p) => ({ ...p, rate: parseFloat(e.target.value) }))
            }
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] text-zinc-400">
            TOM - {local.pitch?.toFixed(1)}
          </label>
          <input
            className="w-full accent-orange-600"
            type="range"
            min="0.5"
            max="2"
            step="0.1"
            value={local.pitch ?? 1}
            onChange={(e) =>
              setLocal((p) => ({ ...p, pitch: parseFloat(e.target.value) }))
            }
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => speak("Olá, esta é uma voz de teste!", local)}
            className="flex-1 rounded-lg border border-zinc-700 bg-zinc-800 p-[9px] text-[13px] text-white"
          >
            Testar
          </button>
          <button
            onClick={() => {
              onChange(local);
              onClose();
            }}
            className="flex-1 rounded-lg bg-orange-600 p-[9px] text-[13px] font-semibold text-white"
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}

function ResizableVLibrasWindow({
  visible,
  speakerName,
  playerStatus,
  children,
}) {
  const [size, setSize] = useState(readStoredVlibrasWindowSize);
  const resizeStateRef = useRef(null);

  useEffect(() => {
    localStorage.setItem(VLIBRAS_WINDOW_STORAGE_KEY, JSON.stringify(size));
  }, [size]);

  const handleResizeMouseDown = useCallback(
    (event) => {
      event.preventDefault();
      event.stopPropagation();

      resizeStateRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        startWidth: size.width,
        startHeight: size.height,
      };

      const handleMouseMove = (moveEvent) => {
        const resizeState = resizeStateRef.current;
        if (!resizeState) return;

        const widthDelta = moveEvent.clientX - resizeState.startX;
        const heightDelta = moveEvent.clientY - resizeState.startY;

        setSize({
          width: clampNumber(
            resizeState.startWidth + widthDelta,
            VLIBRAS_MIN_WIDTH,
            VLIBRAS_MAX_WIDTH,
          ),
          height: clampNumber(
            resizeState.startHeight + heightDelta,
            VLIBRAS_MIN_HEIGHT,
            VLIBRAS_MAX_HEIGHT,
          ),
        });
      };

      const handleMouseUp = () => {
        resizeStateRef.current = null;
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
      };

      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [size.height, size.width],
  );

  if (!visible) return null;

  const statusLabel =
    playerStatus === "ready"
      ? "VLibras aguardando fala"
      : "VLibras inicializando";

  return (
    <div className="shrink-0 border-t border-zinc-800 bg-gradient-to-b from-[#101020] to-[#0b0b18] px-3 pb-3 pt-2">
  {/* HEADER */}
  <div className="mb-2 flex items-center justify-between">
    <div className="flex flex-col">
      <span className="text-[11px] font-bold uppercase tracking-wide text-indigo-300">
        VLibras Avatar
      </span>

      <p className="text-[11px] text-indigo-100">
        {speakerName
          ? `Interpretando fala de: ${speakerName}`
          : statusLabel}
      </p>
    </div>

    <div className="flex items-center gap-1 rounded-full bg-indigo-500/10 px-2 py-1">
      <span className="h-2 w-2 animate-pulse rounded-full bg-indigo-400" />

      <span className="text-[10px] font-medium text-indigo-300">
        Ativo
      </span>
    </div>
  </div>

  {/* CONTAINER */}
  <div className="relative inline-block max-w-full overflow-hidden rounded-2xl border border-zinc-800 bg-black shadow-xl">
    
    {/* PLAYER */}
    {typeof children === "function" ? children(size) : children}

    {/* OVERLAY */}
    <div className="pointer-events-none absolute inset-x-0 top-0 h-10 bg-gradient-to-b from-black/40 to-transparent" />

    {/* RESIZE BUTTON */}
    <button
      type="button"
      onMouseDown={handleResizeMouseDown}
      className="absolute bottom-2 right-2 z-20 flex h-7 w-7 cursor-nwse-resize items-center justify-center rounded-lg border border-zinc-700 bg-black/70 text-[11px] font-bold text-white backdrop-blur transition hover:bg-indigo-600"
      title="Redimensionar janela do VLibras"
    >
      ⤡
    </button>
  </div>
</div>
  );
}

/* ================= VLibras Avatar ================= */
const VLIBRAS_PLAYER_SCRIPT = "/vlibras-player/vlibras.js";
const VLIBRAS_TARGET_PATH = "/vlibras-player/target";
const VLIBRAS_BASE_SPEED = 1.5;
const VLIBRAS_FAST_SPEED = 2.0;

function VLibrasAvatar({
  transcriptions,
  visible,
  width = 420,
  height = 220,
  onPlaybackChange,
  onStatusChange,
}) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const timeoutRef = useRef(null);
  const itemTimeoutRef = useRef(null);
  const queueRef = useRef([]);
  const seenIdsRef = useRef(new Set());
  const playingRef = useRef(false);
  const startedRef = useRef(false);
  const minEndAtRef = useRef(0);
  const statusRef = useRef("idle");
  const playNextRef = useRef(null);
  const [status, setStatus] = useState("idle");
  const [queueSize, setQueueSize] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentItem, setCurrentItem] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [errorDetail, setErrorDetail] = useState("");

  const requestReload = useCallback(() => {
    console.info("[VLibras] retry requested by user");
    playerRef.current = null;
    statusRef.current = "idle";
    setStatus("idle");
    setErrorDetail("");
    setReloadKey((k) => k + 1);
  }, []);
  const onPlaybackChangeRef = useRef(onPlaybackChange);
  useEffect(() => {
    onPlaybackChangeRef.current = onPlaybackChange;
  }, [onPlaybackChange]);
  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  useEffect(() => {
    onStatusChangeRef.current?.(status);
  }, [status]);

  const notifyPlayback = useCallback((item) => {
    onPlaybackChangeRef.current?.(
      item ? { speakerName: item.name, text: item.text } : null,
    );
  }, []);

  const applySpeed = useCallback(() => {
    if (!playerRef.current) return;
    const speed =
      queueRef.current.length > 0 ? VLIBRAS_FAST_SPEED : VLIBRAS_BASE_SPEED;
    try {
      playerRef.current.setSpeed(speed);
    } catch (error) {
      console.warn("[VLibras] setSpeed error:", error);
    }
  }, []);

  const finalizeCurrent = useCallback((reason = "end") => {
    if (!playingRef.current) return;

    const now = Date.now();
    if (now < minEndAtRef.current && reason === "event") {
      return;
    }

    if (itemTimeoutRef.current) clearTimeout(itemTimeoutRef.current);
    playingRef.current = false;
    startedRef.current = false;
    setIsPlaying(false);
    setCurrentItem(null);
    notifyPlayback(null);
  }, [notifyPlayback]);

  const playNext = useCallback(() => {
    if (
      !playerRef.current ||
      statusRef.current !== "ready" ||
      playingRef.current
    )
      return;

    const nextItem = queueRef.current.shift();
    setQueueSize(queueRef.current.length);
    applySpeed();

    if (!nextItem) {
      setCurrentItem(null);
      notifyPlayback(null);
      return;
    }

    playingRef.current = true;
    startedRef.current = false;
    setIsPlaying(true);
    setCurrentItem(nextItem);
    notifyPlayback(nextItem);

    const minMs = 1200;
    const baseMs = 8500;
    const byTextMs = Math.min((nextItem.text || "").length * 65, 11000);
    const maxMs = baseMs + byTextMs;
    minEndAtRef.current = Date.now() + minMs;

    if (itemTimeoutRef.current) clearTimeout(itemTimeoutRef.current);
    itemTimeoutRef.current = setTimeout(() => {
      finalizeCurrent("timeout");
      playNextRef.current?.();
    }, maxMs);

    try {
      playerRef.current.translate(nextItem.normalizedText);
    } catch (error) {
      console.error("[VLibras] queue translate error:", error);
      finalizeCurrent("error");
      playNextRef.current?.();
    }
  }, [applySpeed, finalizeCurrent, notifyPlayback]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  useEffect(() => {
    if (!visible || playerRef.current || !containerRef.current) return;

    let cancelled = false;
    let loadingStatusId = null;
    statusRef.current = "loading";
    loadingStatusId = window.setTimeout(() => {
      if (cancelled) return;
      setStatus("loading");
      setErrorDetail("");
    }, 0);

    const buildPlayer = () => {
      if (cancelled || playerRef.current) return;
      try {
        if (!window.VLibras?.Player) {
          statusRef.current = "error";
          setStatus("error");
          setErrorDetail("window.VLibras.Player não foi encontrado");
          return;
        }

        const player = new window.VLibras.Player({
          targetPath: VLIBRAS_TARGET_PATH,
          onLoad: () => {
            if (cancelled) return;
            clearTimeout(timeoutRef.current);
            console.info("[VLibras] player onLoad fired");
            statusRef.current = "ready";
            setStatus("ready");
            setErrorDetail("");
            applySpeed();
            playNext();
          },
        });

        player.on("error", (error) => {
          console.warn("[VLibras] player error:", error);
          if (statusRef.current !== "ready") {
            statusRef.current = "error";
            setStatus("error");
            setErrorDetail(String(error || "Erro interno do player"));
            return;
          }

          finalizeCurrent("error");
          playNext();
        });
        player.on("gloss:start", () => {
          startedRef.current = true;
        });
        player.on("gloss:end", () => {
          if (!startedRef.current) return;
          finalizeCurrent("event");
          playNext();
        });

        player.load(containerRef.current);
        ensureVlibrasCanvasLayout(containerRef.current);
        playerRef.current = player;
        console.info("[VLibras] player.load() invoked, waiting Unity boot");

        const observer = new MutationObserver(() => {
          ensureVlibrasCanvasLayout(containerRef.current);
        });
        observer.observe(containerRef.current, {
          childList: true,
          subtree: true,
        });
        player.__vlibrasObserver = observer;

        timeoutRef.current = setTimeout(() => {
          if (statusRef.current === "ready") return;
          statusRef.current = "timeout";
          setStatus("timeout");
          setErrorDetail("Unity demorou mais de 90s para iniciar");
        }, 90000);
      } catch (error) {
        console.error("[VLibras] player init error:", error);
        statusRef.current = "error";
        setStatus("error");
        setErrorDetail(error?.message || String(error));
      }
    };

    const existingScript = document.getElementById("vlibras-player-sdk");
    if (existingScript) {
      if (window.VLibras?.Player) buildPlayer();
      else {
        existingScript.addEventListener("load", buildPlayer, {
          once: true,
        });
      }
      return () => {
        cancelled = true;
        clearTimeout(loadingStatusId);
        clearTimeout(timeoutRef.current);
        clearTimeout(itemTimeoutRef.current);
      };
    } else {
      const script = document.createElement("script");
      script.id = "vlibras-player-sdk";
      script.src = VLIBRAS_PLAYER_SCRIPT;
      script.onload = buildPlayer;
      script.onerror = () => {
        statusRef.current = "error";
        setStatus("error");
        setErrorDetail(`Falha ao carregar ${VLIBRAS_PLAYER_SCRIPT}`);
      };
      document.body.appendChild(script);
    }

    return () => {
      cancelled = true;
      clearTimeout(loadingStatusId);
      clearTimeout(timeoutRef.current);
      clearTimeout(itemTimeoutRef.current);
      playerRef.current?.__vlibrasObserver?.disconnect?.();
    };
  }, [applySpeed, finalizeCurrent, playNext, visible, reloadKey]);

  useEffect(() => {
    return () => {
      clearTimeout(timeoutRef.current);
      clearTimeout(itemTimeoutRef.current);
      playerRef.current?.__vlibrasObserver?.disconnect?.();
      playerRef.current = null;
      queueRef.current = [];
      seenIdsRef.current.clear();
      playingRef.current = false;
      startedRef.current = false;
      notifyPlayback(null);
    };
  }, [notifyPlayback]);

  useEffect(() => {
    if (!visible) return;
    ensureVlibrasCanvasLayout(containerRef.current);
  }, [height, visible, width]);

  useEffect(() => {
    if (!transcriptions?.length) return;

    let added = 0;
    for (const item of transcriptions) {
      const key = item.serverId || item.id;
      if (!key || seenIdsRef.current.has(key)) continue;

      const normalizedText = normalizeTextForVlibras(item.text || "");
      if (!normalizedText) {
        seenIdsRef.current.add(key);
        continue;
      }

      seenIdsRef.current.add(key);
      queueRef.current.push({
        id: key,
        name: item.name || "Usuário",
        text: item.text || "",
        normalizedText,
      });
      added += 1;
    }

    if (added > 0) {
      setQueueSize(queueRef.current.length);
      applySpeed();
      playNext();
    }
  }, [applySpeed, playNext, transcriptions]);

  if (!visible) return null;

  const overlay = {
    idle: { msg: "VLibras aguardando inicialização...", cls: "text-zinc-500" },
    loading: { msg: "Carregando VLibras (Unity)...", cls: "text-zinc-400" },
    timeout: {
      msg: "VLibras demorou demais para carregar.",
      cls: "text-amber-400",
      showRetry: true,
    },
    error: {
      msg: "Erro ao carregar VLibras.",
      cls: "text-red-400",
      showRetry: true,
    },
    ready: null,
  }[status];

  return (
    <div
  className="flex flex-col rounded-t-2xl border-t border-zinc-700 bg-gradient-to-b from-[#111827] to-[#0b0b18] shadow-2xl backdrop-blur-md"
  style={{
    width,
    maxWidth: "100%",
    borderTopLeftRadius: "20px",
    borderTopRightRadius: "20px",
  }}
>
  <div
    ref={containerRef}
    className="relative w-full overflow-hidden rounded-t-2xl"
    style={{
      height,
      background:
        "linear-gradient(180deg, rgba(17,24,39,1) 0%, rgba(11,11,24,1) 100%)",
    }}
  >
    {overlay && (
      <div
        className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-5 text-center text-xs backdrop-blur-sm ${overlay.cls}`}
        style={{
          background: "rgba(0,0,0,0.45)",
        }}
      >
        <p className="text-sm font-semibold">{overlay.msg}</p>

        {errorDetail && (
          <p className="max-w-[280px] text-[10px] text-zinc-400">
            {errorDetail}
          </p>
        )}

        {overlay.showRetry && (
          <button
            onClick={requestReload}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-[12px] font-semibold text-white transition-all duration-200 hover:bg-indigo-500 hover:scale-105"
          >
            Tentar novamente
          </button>
        )}
      </div>
    )}

    {status === "ready" && (isPlaying || queueSize > 0) && (
      <div
        className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full px-3 py-1.5 text-[10px] font-medium text-white shadow-lg backdrop-blur-md"
        style={{
          background: "rgba(0,0,0,0.55)",
          border: "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />

        <span>
          {isPlaying ? "Sinalizando" : "Na fila"} • {queueSize}
        </span>

        <span className="text-zinc-300">
          {queueSize > 0
            ? `${VLIBRAS_FAST_SPEED.toFixed(2)}x`
            : `${VLIBRAS_BASE_SPEED.toFixed(1)}x`}
        </span>
      </div>
    )}
  </div>

  {currentItem && (
    <div
      className="border-t border-zinc-700/70 px-4 py-3"
      style={{
        background:
          "linear-gradient(180deg, rgba(16,16,30,0.95) 0%, rgba(10,10,20,0.95) 100%)",
      }}
    >
      <span className="flex items-center gap-2 text-[11px] font-bold text-indigo-300">
        <span className="h-2 w-2 rounded-full bg-indigo-400 animate-pulse" />
        Interpretando: {currentItem.name}
      </span>

      <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-zinc-300">
        {currentItem.text}
      </p>
    </div>
  )}
</div>
  );
}

/* ================= Chat Unificado com histórico ================= */
function UnifiedChat({
  roomCode,
  userName,
  onClose,
  isMobile,
  onUnread,
  enableVlibras,
}) {
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState("");
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [showAvatar, setShowAvatar] = useState(enableVlibras);
  const [currentSpeakerName, setCurrentSpeakerName] = useState("");
  const [vlibrasStatus, setVlibrasStatus] = useState("idle");
  const bottomRef = useRef(null);
  const { localParticipant } = useLocalParticipant();
  const displayName = userName || localParticipant?.name || "Você";
  const isFirstLoad = useRef(true);

  const liveTranscriptions = messages.filter(
    (message) => message.type === "transcription" && !message.isHistory,
  );

  useEffect(() => {
    setShowAvatar(enableVlibras);
    if (!enableVlibras) {
      setCurrentSpeakerName("");
      setVlibrasStatus("idle");
    }
  }, [enableVlibras]);

  const syncHistory = useCallback(
    async (isInitialLoad = false) => {
      try {
        const res = await axios.get(
          `${API_BASE_URL}/transcriptions/${roomCode}`,
          { headers: getAuthHeaders() },
        );
        const history = (res.data.messages || []).map((message) =>
          normalizeServerMessage(message, displayName, isInitialLoad),
        );

        setMessages((previousMessages) =>
          isInitialLoad
            ? history
            : mergeServerMessages(previousMessages, history),
        );
      } catch (e) {
        console.error("Erro ao carregar histórico", e);
      } finally {
        if (isInitialLoad) {
          setLoadingHistory(false);
        }
      }
    },
    [roomCode, displayName],
  );

  useEffect(() => {
    setLoadingHistory(true);
    isFirstLoad.current = true;
    syncHistory(true);

    const intervalId = window.setInterval(() => {
      syncHistory(false);
    }, CHAT_SYNC_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, [syncHistory]);

  useEffect(() => {
    if (!loadingHistory && isFirstLoad.current) {
      isFirstLoad.current = false;
      setTimeout(
        () => bottomRef.current?.scrollIntoView({ behavior: "auto" }),
        50,
      );
    }
  }, [loadingHistory]);

  useEffect(() => {
    if (!isFirstLoad.current)
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const { send } = useDataChannel(CHAT_TOPIC, (msg) => {
    try {
      const decoded = JSON.parse(new TextDecoder().decode(msg.payload));
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + Math.random(),
          name: decoded.name,
          text: decoded.text,
          type: "chat",
          time: new Date().toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
          }),
          isLocal: decoded.identity === localParticipant?.identity,
        },
      ]);
      onUnread?.();
    } catch (error) {
      console.error("Erro ao receber mensagem do chat", error);
    }
  });

  useEffect(() => {
    const channel = echo.channel(`room.${roomCode}`);
    channel.listen(".transcription.received", (e) => {
      setMessages((prev) =>
        appendUniqueMessage(prev, {
          id: `srv-${e.id}`,
          serverId: e.id,
          name: e.participantName,
          text: e.transcript,
          type: "transcription",
          time:
            e.time ||
            new Date().toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
            }),
          isLocal: false,
        }),
      );
      onUnread?.();
    });
    return () => echo.leaveChannel(`room.${roomCode}`);
  }, [roomCode, onUnread, displayName]);

  useEffect(() => {
    const handleFallback = (event) => {
      const payload = event.detail;

      if (!payload || payload.roomCode !== roomCode) {
        return;
      }

      setMessages((prev) =>
        appendUniqueMessage(prev, {
          id: `srv-${payload.id}`,
          serverId: payload.id,
          name: payload.participantName,
          text: payload.transcript,
          type: "transcription",
          time: payload.time,
          isLocal: payload.participantName === displayName,
        }),
      );
    };

    window.addEventListener(TRANSCRIPTION_FALLBACK_EVENT, handleFallback);

    return () =>
      window.removeEventListener(TRANSCRIPTION_FALLBACK_EVENT, handleFallback);
  }, [roomCode, displayName]);

  const handleSend = useCallback(() => {
    if (!inputText.trim() || !send) return;
    const text = inputText.trim();
    const payload = {
      name: displayName,
      identity: localParticipant?.identity,
      text,
    };
    send(new TextEncoder().encode(JSON.stringify(payload)), { reliable: true });
    axios
      .post(
        `${API_BASE_URL}/chat-message`,
        { room_code: roomCode, participant_name: displayName, message: text },
        { headers: getAuthHeaders() },
      )
      .then((response) => {
        if (!response.data?.message) return;

        const persistedMessage = normalizeServerMessage(
          response.data.message,
          displayName,
        );

        setMessages((prev) => mergeServerMessages(prev, [persistedMessage]));
      })
      .catch(console.error);
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        name: displayName,
        text,
        type: "chat",
        time: new Date().toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        isLocal: true,
      },
    ]);
    setInputText("");
  }, [inputText, send, localParticipant, displayName, roomCode]);

  return (
    <div
  className={`flex h-full flex-col bg-[#111] ${
    isMobile ? "" : "border-l border-zinc-800"
  }`}
>
  <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-3">
    <div className="flex items-center gap-2">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-sm font-bold text-white shadow-lg">
        💬
      </div>

      <div className="flex flex-col">
        <span className="text-sm font-semibold text-white">
          Chat & Transcrições
        </span>
        <span className="text-[11px] text-zinc-500">
          Conversas em tempo real
        </span>
      </div>
    </div>

    <div className="flex items-center gap-2">
      {enableVlibras && (
        <button
          onClick={() => setShowAvatar((v) => !v)}
          title="Avatar Libras"
          className={`rounded-xl border px-3 py-1.5 text-[12px] font-semibold transition-all duration-200 ${
            showAvatar
              ? "border-indigo-500 bg-indigo-600 text-white shadow-lg shadow-indigo-900/30"
              : "border-zinc-700 bg-zinc-800 text-zinc-400 hover:bg-zinc-700"
          }`}
        >
          {showAvatar ? "VLibras ON" : "VLibras OFF"}
        </button>
      )}

      {isMobile && (
        <button
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-400 transition hover:bg-zinc-700 hover:text-white"
        >
          ×
        </button>
      )}
    </div>
  </div>

  <div className="flex flex-1 flex-col gap-3 overflow-y-auto bg-[#0d0d14] px-3 py-3">
    {loadingHistory ? (
      <div className="mt-10 flex flex-col items-center justify-center gap-3">
        <div className="h-10 w-10 animate-spin rounded-full border-2 border-zinc-700 border-t-indigo-500" />
        <p className="text-xs text-zinc-500">
          Carregando histórico...
        </p>
      </div>
    ) : (
      <>
        {messages.length === 0 && (
          <div className="mt-10 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-8 text-center">
            <p className="text-sm text-zinc-500">
              Nenhuma mensagem ainda
            </p>
            <span className="mt-1 block text-[11px] text-zinc-600">
              As mensagens e transcrições aparecerão aqui...
            </span>
          </div>
        )}

        {messages.some((m) => m.isHistory) &&
          messages.some((m) => !m.isHistory) && (
            <div className="my-2 flex items-center gap-3">
              <div className="h-px flex-1 bg-zinc-800" />
              <span className="rounded-full bg-zinc-800 px-3 py-1 text-[10px] uppercase tracking-wide text-zinc-500">
                Mensagens anteriores
              </span>
              <div className="h-px flex-1 bg-zinc-800" />
            </div>
          )}

        {messages.map((msg, i) => {
          const isFirstNew =
            !msg.isHistory &&
            (i === 0 || messages[i - 1]?.isHistory);

          const messageClass =
            msg.type === "transcription"
              ? "border-indigo-500/20 bg-gradient-to-br from-[#1a1d35] to-[#131625]"
              : msg.isLocal
              ? "border-emerald-500/20 bg-gradient-to-br from-[#15251a] to-[#101913]"
              : "border-zinc-700 bg-gradient-to-br from-[#1a1a1a] to-[#151515]";

          const badgeClass =
            msg.type === "transcription"
              ? "bg-indigo-500/15 text-indigo-300"
              : msg.isLocal
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-orange-500/15 text-orange-300";

          return (
            <div key={msg.id}>
              {isFirstNew && messages.some((m) => m.isHistory) && (
                <div className="my-3 flex items-center gap-3">
                  <div className="h-px flex-1 bg-zinc-700" />
                  <span className="rounded-full bg-zinc-800 px-3 py-1 text-[10px] uppercase tracking-wide text-zinc-500">
                    Agora
                  </span>
                  <div className="h-px flex-1 bg-zinc-700" />
                </div>
              )}

              <div
                className={`rounded-2xl border p-3 shadow-sm transition-all duration-200 hover:scale-[1.01] ${messageClass} ${
                  msg.isHistory ? "opacity-70" : "opacity-100"
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${badgeClass}`}
                    >
                      {msg.type === "transcription"
                        ? "Transcrição"
                        : "Chat"}
                    </span>

                    <span className="text-[12px] font-semibold text-white">
                      {msg.name}
                    </span>
                  </div>

                  <span className="text-[10px] text-zinc-500">
                    {msg.time}
                  </span>
                </div>

                <p className="text-[13px] leading-relaxed text-zinc-200">
                  {msg.text}
                </p>
              </div>
            </div>
          );
          })}
            {messages.map((msg, i) => {
              const isFirstNew =
                !msg.isHistory && (i === 0 || messages[i - 1]?.isHistory);
              const messageClass =
                msg.type === "transcription"
                  ? "border-indigo-800 bg-[#1c1c2e]"
                  : msg.isLocal
                    ? "border-green-800 bg-[#1a2e1a]"
                    : "border-zinc-800 bg-[#1e1e1e]";
              const nameClass =
                msg.type === "transcription"
                  ? "text-indigo-300"
                  : msg.isLocal
                    ? "text-green-400"
                    : "text-orange-400";
              return (
                <div key={msg.id}>
  {isFirstNew && messages.some((m) => m.isHistory) && (
    <div className="my-3 flex items-center gap-3">
      <div className="h-px flex-1 bg-zinc-700" />
      <span className="rounded-full bg-zinc-800 px-3 py-1 text-[10px] uppercase tracking-wide text-zinc-500">
        Agora
      </span>
      <div className="h-px flex-1 bg-zinc-700" />
    </div>
  )}

  <div
    className={`rounded-2xl border p-3 shadow-sm transition-all duration-200 hover:scale-[1.01] ${messageClass} ${
      msg.isHistory ? "opacity-70" : "opacity-100"
    }`}
  >
    <div className="mb-2 flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
            msg.type === "transcription"
              ? "bg-indigo-500/15 text-indigo-300"
              : msg.isLocal
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-orange-500/15 text-orange-300"
          }`}
        >
          {msg.type === "transcription"
            ? "Transcrição"
            : "Chat"}
        </span>

        <span className="text-[12px] font-semibold text-white">
          {msg.name}
        </span>
      </div>

      <span className="text-[10px] text-zinc-500">
        {msg.time}
      </span>
    </div>

    <p className="text-[13px] leading-relaxed text-zinc-200">
      {msg.text}
    </p>
  </div>
</div>
);
})}
</>
)}
<div ref={bottomRef} />
</div>

<ResizableVLibrasWindow
  visible={enableVlibras && showAvatar}
  speakerName={currentSpeakerName}
  playerStatus={vlibrasStatus}
>
  {({ width, height }) => (
    <VLibrasAvatar
      transcriptions={liveTranscriptions}
      visible={enableVlibras && showAvatar}
      width={width}
      height={height}
      onPlaybackChange={(payload) =>
        setCurrentSpeakerName(payload?.speakerName || "")
      }
      onStatusChange={setVlibrasStatus}
    />
  )}
</ResizableVLibrasWindow>

<div className="border-t border-zinc-800 bg-zinc-900/90 px-3 py-3 backdrop-blur">
  <div className="flex items-center gap-2 rounded-2xl border border-zinc-700 bg-zinc-800/80 p-2 shadow-inner">
    <input
      value={inputText}
      onChange={(e) => setInputText(e.target.value)}
      onKeyDown={(e) =>
        e.key === "Enter" && !e.shiftKey && handleSend()
      }
      placeholder="Digite uma mensagem..."
      className="flex-1 bg-transparent px-2 text-[13px] text-white outline-none placeholder:text-zinc-500"
    />

    <button
      onClick={handleSend}
      disabled={!inputText.trim()}
      className={`rounded-xl px-4 py-2 text-[13px] font-semibold text-white transition-all duration-200 ${
        inputText.trim()
          ? "bg-gradient-to-r from-orange-500 to-orange-600 shadow-lg shadow-orange-900/30 hover:scale-105"
          : "cursor-not-allowed bg-zinc-700 text-zinc-500"
      }`}
    >
      Enviar
    </button>
  </div>
</div>
</div>
  );
}

function MediaControls({ onMediaWarning }) {
  const {
    localParticipant,
    isMicrophoneEnabled,
    isCameraEnabled,
  } = useLocalParticipant();
  const [pendingDevice, setPendingDevice] = useState("");

  const toggleMicrophone = async () => {
    if (!localParticipant || pendingDevice) return;

    setPendingDevice("microphone");
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch (error) {
      console.warn("[LiveKit] microphone toggle failed:", error);
      onMediaWarning?.(`Microfone: ${describeMediaError(error)}`);
    } finally {
      setPendingDevice("");
    }
  };

  const toggleCamera = async () => {
    if (!localParticipant || pendingDevice) return;

    setPendingDevice("camera");
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
    } catch (error) {
      console.warn("[LiveKit] camera toggle failed:", error);
      onMediaWarning?.(`Câmera: ${describeMediaError(error)}`);
    } finally {
      setPendingDevice("");
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-3">
  <button
    type="button"
    onClick={toggleMicrophone}
    disabled={!localParticipant || Boolean(pendingDevice)}
    className={`group relative flex min-h-[48px] items-center gap-2 overflow-hidden rounded-2xl border px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-all duration-300 ${
      isMicrophoneEnabled
        ? "border-emerald-500/30 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:scale-105"
        : "border-zinc-700 bg-zinc-800 hover:bg-zinc-700"
    } ${pendingDevice ? "cursor-wait opacity-70" : ""}`}
  >
    <div
      className={`flex h-8 w-8 items-center justify-center rounded-xl ${
        isMicrophoneEnabled
          ? "bg-white/15"
          : "bg-zinc-700"
      }`}
    >
      {pendingDevice === "microphone"
        ? "⏳"
        : isMicrophoneEnabled
        ? "🎤"
        : "🔇"}
    </div>

    <div className="flex flex-col items-start leading-none">
      <span className="text-[13px] font-bold">
        {pendingDevice === "microphone"
          ? "Abrindo..."
          : isMicrophoneEnabled
          ? "Microfone ON"
          : "Microfone OFF"}
      </span>

      <span className="mt-1 text-[10px] text-white/70">
        {isMicrophoneEnabled
          ? "Áudio sendo capturado"
          : "Clique para ativar"}
      </span>
    </div>
  </button>

  <button
    type="button"
    onClick={toggleCamera}
    disabled={!localParticipant || Boolean(pendingDevice)}
    className={`group relative flex min-h-[48px] items-center gap-2 overflow-hidden rounded-2xl border px-4 py-2.5 text-sm font-semibold text-white shadow-lg transition-all duration-300 ${
      isCameraEnabled
        ? "border-sky-500/30 bg-gradient-to-r from-sky-600 to-sky-700 hover:scale-105"
        : "border-zinc-700 bg-zinc-800 hover:bg-zinc-700"
    } ${pendingDevice ? "cursor-wait opacity-70" : ""}`}
  >
    <div
      className={`flex h-8 w-8 items-center justify-center rounded-xl ${
        isCameraEnabled
          ? "bg-white/15"
          : "bg-zinc-700"
      }`}
    >
      {pendingDevice === "camera"
        ? "⏳"
        : isCameraEnabled
        ? "📷"
        : "🚫"}
    </div>

    <div className="flex flex-col items-start leading-none">
      <span className="text-[13px] font-bold">
        {pendingDevice === "camera"
          ? "Abrindo..."
          : isCameraEnabled
          ? "Câmera ON"
          : "Câmera OFF"}
      </span>

      <span className="mt-1 text-[10px] text-white/70">
        {isCameraEnabled
          ? "Vídeo ativo"
          : "Clique para ativar"}
      </span>
    </div>
  </button>
</div>
  );
}

/* ================= Layout de Vídeo ================= */
function VideoLayout({ speakingLocal, onMediaWarning }) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  return (
    <div className="flex h-full flex-col bg-[#09090b]">
  <div className="relative flex-1 overflow-hidden">
    <GridLayout tracks={tracks} className="h-full">
      <ParticipantTile />
    </GridLayout>

    {/* Overlay gradiente */}
    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/40 via-transparent to-black/20" />

    {/* Badge transcrição */}
    {speakingLocal && (
      <div className="absolute bottom-5 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-indigo-500/30 bg-[#181828]/90 px-5 py-2.5 shadow-2xl backdrop-blur-xl">
        <div className="relative flex items-center justify-center">
          <span className="absolute h-4 w-4 animate-ping rounded-full bg-indigo-400 opacity-70" />
          <span className="relative h-3 w-3 rounded-full bg-indigo-300" />
        </div>

        <div className="flex flex-col leading-none">
          <span className="text-[13px] font-semibold text-white">
            Transcrevendo áudio
          </span>

          <span className="mt-1 text-[11px] text-indigo-200">
            Sua fala está sendo convertida em texto
          </span>
        </div>
      </div>
    )}

    {/* Badge LIVE */}
    <div className="absolute left-4 top-4 z-10 flex items-center gap-2 rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1.5 backdrop-blur">
      <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
      <span className="text-[11px] font-bold tracking-wide text-red-300">
        AO VIVO
      </span>
    </div>
  </div>

  {/* Bottom controls */}
  <div className="shrink-0 border-t border-zinc-800 bg-[#111118]/95 px-3 py-3 backdrop-blur-xl">
    <div className="mx-auto flex max-w-full flex-wrap items-center justify-center gap-3">
      <MediaControls onMediaWarning={onMediaWarning} />

      <div className="rounded-2xl border border-zinc-700 bg-zinc-900/80 p-2 shadow-inner">
        <ControlBar
          className="!m-0 flex !w-auto flex-wrap justify-center gap-2"
          controls={{
            microphone: false,
            camera: false,
            screenShare: true,
            chat: false,
            leave: true,
          }}
        />
      </div>
    </div>
  </div>
</div>
);
}

/* ================= Lista de Participantes ================= */
function ParticipantsList({ onClose, isMobile }) {
  const participants = useParticipants();
  return (
   <div
  className={`flex h-full flex-col bg-[#0f0f17] ${
    isMobile ? "" : "border-l border-zinc-800"
  }`}
>
  {/* Header */}
  <div className="flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900/90 px-4 py-3 backdrop-blur">
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-orange-700 shadow-lg shadow-orange-900/30">
        👥
      </div>

      <div className="flex flex-col">
        <span className="text-sm font-semibold text-white">
          Participantes
        </span>

        <span className="text-[11px] text-zinc-500">
          {participants.length} online
        </span>
      </div>
    </div>

    {isMobile && (
      <button
        onClick={onClose}
        className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-800 text-lg text-zinc-400 transition hover:bg-zinc-700 hover:text-white"
      >
        ×
      </button>
    )}
  </div>

  {/* Lista */}
  <div className="flex flex-1 flex-col gap-3 overflow-y-auto bg-[#0d0d14] p-3">
    {participants.length === 0 ? (
      <div className="mt-10 rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 px-6 py-8 text-center">
        <p className="text-sm text-zinc-500">
          Nenhum participante conectado
        </p>
      </div>
    ) : (
      participants.map((p, index) => (
        <div
          key={p.identity}
          className="group flex items-center gap-3 rounded-2xl border border-zinc-800 bg-gradient-to-r from-zinc-900 to-zinc-800/80 px-3 py-3 shadow-sm transition-all duration-300 hover:scale-[1.02] hover:border-orange-500/30 hover:shadow-lg"
        >
          {/* Avatar */}
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-500 to-orange-700 text-sm font-bold text-white shadow-lg">
            {(p.name || "?").charAt(0).toUpperCase()}

            {/* Online dot */}
            <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#0f0f17] bg-green-500" />
          </div>

          {/* Infos */}
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[13px] font-semibold text-white">
              {p.name || "Sem nome"}
            </span>

            <span className="mt-0.5 truncate text-[11px] text-zinc-500">
              Participante #{index + 1}
            </span>
          </div>

          {/* Badge */}
          <div className="rounded-full bg-green-500/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-green-400">
            Online
          </div>
        </div>
      ))
    )}
  </div>
</div>
);
}

/* ================= Hook mobile ================= */
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return isMobile;
}

/* ================= Página Principal ================= */
export default function CallPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { token, roomCode } = location.state || {};
  const userName = localStorage.getItem("userName") || "";
  const userType = getStoredUserType();
  const isDeafUser = userType === USER_TYPE_DEAF;
  const isMobile = useIsMobile();

  const [copied, setCopied] = useState(false);
  const [showChat, setShowChat] = useState(isDeafUser);
  const [showParticipants, setShowParticipants] = useState(false);
  const [showQR, setShowQR] = useState(false);
  const [showTTS, setShowTTS] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [speakingLocal, setSpeakingLocal] = useState(false);
  const [ttsSettings, setTtsSettings] = useState({
    rate: 1.0,
    pitch: 1.0,
    volume: 1.0,
    voiceURI: "",
  });
  const [mediaWarning, setMediaWarning] = useState("");

  useEffect(() => {
    if (!mediaWarning) return undefined;
    const timeoutId = setTimeout(() => setMediaWarning(""), 7000);
    return () => clearTimeout(timeoutId);
  }, [mediaWarning]);

  // ── Apaga histórico ao sair ──────────────────────────────────────────────
  const handleDisconnected = useCallback(() => {
    axios
      .delete(`${API_BASE_URL}/transcriptions/${roomCode}`, {
        headers: getAuthHeaders(),
      })
      .catch(console.error);
    navigate("/home");
  }, [roomCode, navigate]);

  if (!token || !roomCode) {
    return (
      <div className="p-10">
        <h2 className="text-xl font-bold">Erro</h2>
        <p>Você entrou na sala de forma inválida.</p>
        <button
          onClick={() => navigate("/")}
          className="mt-4 rounded-lg bg-black px-4 py-2 text-white"
        >
          Voltar
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#09090b]">
      {showQR && (
        <QRModal roomCode={roomCode} onClose={() => setShowQR(false)} />
      )}
      {showTTS && (
        <TTSModal
          settings={ttsSettings}
          onChange={setTtsSettings}
          onClose={() => setShowTTS(false)}
        />
      )}

      {/* Header */}
      <div className="z-10 flex shrink-0 items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-[13px] text-zinc-200">
            Sala: <strong>{roomCode}</strong>
          </span>
          <span className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-[3px] text-[11px] text-zinc-400">
            Perfil: {isDeafUser ? "Surdo" : "Não deficiente"}
          </span>
          <button
            onClick={() => {
              navigator.clipboard.writeText(roomCode);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-[3px] text-[11px] text-zinc-400"
          >
            {copied ? "✓" : "Copiar"}
          </button>
          <button
            onClick={() => setShowQR(true)}
            className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-[3px] text-[11px] text-zinc-400"
          >
            QR
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowTTS(true)}
            className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-400"
          >
            Som
          </button>
          <button
            onClick={() => {
              setShowChat(!showChat);
              setShowParticipants(false);
              setUnreadCount(0);
            }}
            className={`relative rounded-md px-3 py-1 text-xs text-white transition-colors ${showChat ? "bg-orange-600 font-bold" : "bg-zinc-800 font-normal"}`}
          >
            Chat
            {unreadCount > 0 && !showChat && (
              <span className="absolute -right-1.5 -top-1.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>
          <button
            onClick={() => {
              setShowParticipants(!showParticipants);
              setShowChat(false);
            }}
            className={`rounded-md px-3 py-1 text-xs text-white transition-colors ${showParticipants ? "bg-orange-600 font-bold" : "bg-zinc-800 font-normal"}`}
          >
            Pessoas
          </button>
        </div>
      </div>

      {/* Conteúdo */}
      <div className="relative flex flex-1 overflow-hidden">
        <LiveKitRoom
          serverUrl={LIVEKIT_URL}
          token={token}
          connect={true}
          video={false}
          audio={false}
          onDisconnected={handleDisconnected}
          onMediaDeviceFailure={(failure) => {
            console.warn("[LiveKit] media device failure:", failure);
            setMediaWarning(
              "Falha ao iniciar dispositivo: " +
                (failure?.toString?.() || "verifique câmera/microfone"),
            );
          }}
          data-lk-theme="default"
          className="flex flex-1 overflow-hidden"
        >
          <RoomAudioRenderer />
          <ChatSpeechListener ttsSettings={ttsSettings} />
          <AudioTranscriber
            roomCode={roomCode}
            userName={userName}
            onSpeakingChange={setSpeakingLocal}
          />

          <div className="min-w-0 flex-1 overflow-hidden">
            <VideoLayout
              speakingLocal={speakingLocal}
              onMediaWarning={setMediaWarning}
            />
          </div>

          {!isMobile && showChat && (
            <div className="flex w-80 shrink-0 flex-col">
              <UnifiedChat
                roomCode={roomCode}
                userName={userName}
                onClose={() => setShowChat(false)}
                isMobile={false}
                enableVlibras={isDeafUser}
                onUnread={() => !showChat && setUnreadCount((c) => c + 1)}
              />
            </div>
          )}
          {!isMobile && showParticipants && (
            <div className="w-[260px] shrink-0">
              <ParticipantsList
                onClose={() => setShowParticipants(false)}
                isMobile={false}
              />
            </div>
          )}

          {isMobile && (showChat || showParticipants) && (
            <>
              <div
                onClick={() => {
                  setShowChat(false);
                  setShowParticipants(false);
                }}
                className="absolute inset-0 z-20 bg-black/50"
              />
              <div className="absolute bottom-0 left-0 right-0 z-30 h-[70%] overflow-hidden rounded-t-2xl">
                {showChat && (
                  <UnifiedChat
                    roomCode={roomCode}
                    userName={userName}
                    onClose={() => setShowChat(false)}
                    isMobile={true}
                    enableVlibras={isDeafUser}
                    onUnread={() => !showChat && setUnreadCount((c) => c + 1)}
                  />
                )}
                {showParticipants && (
                  <ParticipantsList
                    onClose={() => setShowParticipants(false)}
                    isMobile={true}
                  />
                )}
              </div>
            </>
          )}
        </LiveKitRoom>

        {mediaWarning && (
          <div className="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2 px-3">
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-amber-700/60 bg-amber-950/80 px-4 py-2 text-[12px] text-amber-100 backdrop-blur">
              <span>{mediaWarning}</span>
              <button
                onClick={() => setMediaWarning("")}
                className="rounded-md bg-amber-800/80 px-2 py-0.5 text-[11px] font-semibold text-amber-50"
              >
                OK
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
