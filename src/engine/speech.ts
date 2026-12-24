/**
 * Speech operations: the OpenRouter catalog, the OpenAI-compatible endpoints, and the xAI choice, the settings, synthesis into the history
 * and the player, transcription, voice samples in the voice language, and voice-language overrides.
 * Each model belongs to one speech provider; a failure never falls back to another one.
 * Derived in part from pi-openrouter-multimodal (MIT).
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";
import { normalizeLanguageTag, type VoiceLanguage, voiceLanguage, voiceSample } from "../voice-language/index";
import type { PlayStart } from "./audio";
import type { KeyRegistry } from "./credentials";
import { buildEndpoints, type Endpoint, endpointNameProblem, PRESETS } from "./endpoints";
import { childEnv, type Env, errorMessage } from "./env";
import { featureLine } from "./features";
import { History, type HistoryMessage, historyDir, type SavedMessage } from "./history";
import { type LocalModel, LocalModels } from "./local-models";
import { LocalSpeechProvider, localSpeechLanguage } from "./local-speech";
import type { ModelBackend } from "./model-backend";
import { OpenAiPricingCache } from "./openai-pricing";
import { fetchSpeechCatalog, OpenRouterProvider } from "./openrouter";
import { type Player, REPLACED, streamAndPlay } from "./player";
import {
  DEFAULT_VOICE,
  type ModelOption,
  type SpeechCatalog,
  type SpeechProvider,
  type SynthesisRequest,
} from "./provider";
import { READING_MIN_CHARS, ReadingFailed, type ReadingResult, splitForSpeech, streamReading } from "./reading";
import {
  DEFAULT_SETTINGS,
  type Hotkeys,
  type LocalModelSort,
  type ModelSort,
  type OsdStyle,
  type Settings,
  type SettingsFile,
  SOURCES,
  type Source,
} from "./settings";
import { XaiProvider } from "./xai";

/** Used only while the catalog cannot be loaded. */
const FALLBACK_CATALOG: SpeechCatalog = {
  tts: [
    {
      id: "google/gemini-3.8-flash-tts",
      label: "Google: Gemini 3.8 Flash TTS",
      voices: ["Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe"],
    },
    { id: "hexgrad/kokoro-82m", label: "Kokoro 82M", voices: ["af_heart", "af_bella", "am_adam", "jf_alpha"] },
  ],
  stt: [
    { id: "openai/whisper-large-v3-turbo", label: "Whisper Large V3 Turbo" },
    { id: "openai/whisper-large-v3", label: "Whisper Large V3" },
  ],
};

/** Retry a failed catalog load at most this often. */
const CATALOG_RETRY_MS = 60_000;

/** Audio formats accepted by /audio/transcriptions, by file extension. */
const AUDIO_FORMATS: Record<string, string> = {
  wav: "wav",
  mp3: "mp3",
  flac: "flac",
  m4a: "m4a",
  ogg: "ogg",
  oga: "ogg",
  webm: "webm",
  aac: "aac",
};

export type SettingName =
  | "tts-model"
  | "voice"
  | "stt-model"
  | "stt-language"
  | "tools"
  | "dictation-live"
  | "submit-word"
  | "tts-source"
  | "stt-source"
  | "device"
  | "summary-instructions"
  | "summary-language";
export const SETTING_NAMES: SettingName[] = [
  "tts-model",
  "voice",
  "stt-model",
  "stt-language",
  "tools",
  "dictation-live",
  "submit-word",
  "tts-source",
  "stt-source",
  "device",
  "summary-instructions",
  "summary-language",
];

/** What speaking says while the Speech source is Local and no local speech model is chosen. */
export const LOCAL_SPEECH_UNAVAILABLE = "Choose a local speech model first: /speech, Speech model";

/** The direction of a source: speech (text to speech) or transcription. */
export type Direction = "speech" | "transcription";

/** A language tag as transcription services take it: `ja`, `pt-BR`. */
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export interface SpeechResult {
  /** Files of the message that exist, the synthesized one first. */
  files: string[];
  model: string;
  voice: string;
  /** The player that was started, if any. */
  player?: string;
  /** Why the message was not played. */
  notPlayed?: string;
  /** A reading stopped or replaced before every piece was synthesized: nothing was saved (`files` is empty). */
  stopped?: boolean;
}

export interface SampleResult {
  model: string;
  voice: string;
  /** The language of the sample text. */
  language: string;
  /** The voice language the sample was chosen by. */
  voiceLanguage: VoiceLanguage;
  /** Set when the sample is in English because the voice language is unknown, multilingual, or has no text. */
  notice?: string;
  player?: string;
  notPlayed?: string;
}

export interface SpeechOptions {
  /** Pi's agent directory: credentials may come from its models.json. */
  agentDir: string;
  settingsFile: SettingsFile;
  player: Player;
  env: Env;
  home?: string;
  fetchCatalog?: () => Promise<SpeechCatalog>;
  /** The on-device models (default: through the bundled binary). */
  local?: LocalModels;
  /** Remote model backend selector (from Routes), used when constructing the default LocalModels. */
  remoteModels?: () => ModelBackend | undefined;
}

/** A local voice for display: its name or number, or "default" for the model's first voice. */
function voiceName(voice: string): string {
  return voice || "default";
}

/** The voice that stays when it is offered, else the preferred one when offered, else the first. */
function keepVoice(voices: string[], current: string, preferred: string): string {
  return voices.includes(current) ? current : voices.includes(preferred) ? preferred : voices[0];
}

interface CallOptions {
  signal?: AbortSignal;
  /** Crossfade from what plays now into this playback over this long (read-aloud's Streaming catch-up). */
  fadeMs?: number;
}

/** How a voice language is known, for display. */
export function languageSource(vl: VoiceLanguage): string {
  if (vl.status === "override") return "override";
  return vl.evidence ?? "no evidence";
}

/** The voice language for display: a tag, or "unknown" / "multilingual". */
export function languageLabel(vl: VoiceLanguage): string {
  if (vl.status === "unknown" || vl.status === "multilingual") return vl.status;
  return vl.locale ?? vl.language ?? "unknown";
}

export class Speech {
  settings: Settings;
  /** Pi's credential store; set by the adapter. */
  registry?: KeyRegistry;
  /** The on-device models: This machine's, or the Remote machine's while Run models on says so. */
  readonly local: LocalModels;
  /** Hears warnings found while loading, such as a replaced model. */
  onWarning: (message: string) => void = () => {};
  private catalog: SpeechCatalog = FALLBACK_CATALOG;
  private live = false;
  private loading: Promise<void> = Promise.resolve();
  private failedAt = 0;
  private lastSaved?: string[];
  private readonly history: History;
  private readonly player: Player;
  private readonly store: SettingsFile;
  private readonly fetchCatalog: () => Promise<SpeechCatalog>;
  private readonly openrouter: OpenRouterProvider;
  private readonly xai: XaiProvider;
  private readonly pricingCache = new OpenAiPricingCache();
  /** Speech by the on-device voice models, through the bundled binary's `speak`. */
  private readonly localSpeech: LocalSpeechProvider;
  private readonly env: Env;
  /** The OpenAI-compatible endpoints: the built-in ones and the user's. */
  private endpoints: Endpoint[] = [];
  /** The models of the endpoints that answered. */
  private served: SpeechCatalog = { tts: [], stt: [] };
  /** What each endpoint answered at the last load. */
  private endpointState = new Map<string, { tts: number; stt: number } | { error: string } | "no key">();
  private endpointsLoading?: Promise<void>;
  private endpointsFailedAt = 0;

  constructor(opts: SpeechOptions) {
    this.env = opts.env;
    this.openrouter = new OpenRouterProvider(() => this.registry, opts.env, opts.agentDir);
    this.xai = new XaiProvider(() => this.registry);
    this.store = opts.settingsFile;
    this.player = opts.player;
    this.history = new History(historyDir(opts.env, opts.home ?? homedir()));
    this.fetchCatalog = opts.fetchCatalog ?? (() => fetchSpeechCatalog());
    this.local = opts.local ?? new LocalModels(opts.env, undefined, opts.remoteModels);
    this.localSpeech = new LocalSpeechProvider(
      () => this.local.binary(),
      () => childEnv(opts.env),
      () => this.local.remote(),
      () => this.local.ensureBinary(),
    );
    this.settings = this.store.load();
    this.local.setDevice(this.settings.localDevice);
  }

  get historyDir(): string {
    return this.history.dir;
  }

  // ── Settings and catalog ───────────────────────────────────────────────

  /** Reload the saved settings and start loading the catalog. */
  start(): void {
    this.settings = this.store.load();
    this.local.setDevice(this.settings.localDevice);
    this.xai.forget();
    this.loading = this.load();
    this.resetEndpoints();
  }

  /** Switch the local receiver edition (`cpu` or `gpu`), closing running workers and saving. */
  setDevice(device: "cpu" | "gpu"): void {
    this.settings.localDevice = device;
    this.local.setDevice(device);
    this.localSpeech.close();
    this.save();
  }

  /** Settles when the catalog is loaded (or could not be); retries a failed load now and then. */
  async ready(): Promise<void> {
    await this.loading;
    if (!this.live && Date.now() - this.failedAt > CATALOG_RETRY_MS) {
      this.loading = this.load();
      await this.loading;
    }
    if (!this.endpointsLoading || (this.endpointsFailedAt && Date.now() - this.endpointsFailedAt > CATALOG_RETRY_MS)) {
      this.endpointsLoading = this.loadEndpoints();
    }
    await this.endpointsLoading;
  }

  /** Rebuild the endpoints from the settings; their models load at the next ready(). */
  private resetEndpoints(): void {
    this.endpoints = buildEndpoints(this.settings.endpoints, () => this.registry, this.env, this.pricingCache);
    this.served = { tts: [], stt: [] };
    this.endpointState.clear();
    this.endpointsLoading = undefined;
    this.endpointsFailedAt = 0;
  }

  /** Ask every endpoint that can be asked for its models; one that fails leaves the others untouched. */
  private async loadEndpoints(): Promise<void> {
    const endpoints = this.endpoints;
    const served: SpeechCatalog = { tts: [], stt: [] };
    let failed = false;
    await Promise.all(
      endpoints.map(async (e) => {
        if (!(await e.available())) return void this.endpointState.set(e.id, "no key");
        try {
          const cat = await e.catalog();
          served.tts.push(...cat.tts);
          served.stt.push(...cat.stt);
          this.endpointState.set(e.id, { tts: cat.tts.length, stt: cat.stt.length });
        } catch (err) {
          failed = true;
          this.endpointState.set(e.id, { error: errorMessage(err) });
        }
      }),
    );
    if (endpoints !== this.endpoints) return; // replaced while loading
    // Promise.all settles in any order; the lists keep the endpoints' order.
    const rank = (m: ModelOption) => endpoints.findIndex((e) => m.id.startsWith(`${e.id}:`));
    this.served = {
      tts: served.tts.sort((a, b) => rank(a) - rank(b)),
      stt: served.stt.sort((a, b) => rank(a) - rank(b)),
    };
    this.endpointsFailedAt = failed ? Date.now() : 0;
  }

  /** The endpoint a model id names (`groq:whisper-large-v3`), if any. */
  private endpointOf(model: string): Endpoint | undefined {
    const colon = model.indexOf(":");
    return colon > 0 ? this.endpoints.find((e) => e.id === model.slice(0, colon)) : undefined;
  }

  /** A model OpenRouter's catalog does not decide: xai, or one of an endpoint. */
  private outside(model: string): boolean {
    return this.provider(model) !== this.openrouter;
  }

  /** Every listed model: OpenRouter's and the endpoints'. */
  private get listed(): SpeechCatalog {
    return { tts: [...this.catalog.tts, ...this.served.tts], stt: [...this.catalog.stt, ...this.served.stt] };
  }

  /** A speech model of an endpoint, or a chat model, whose voices nobody lists: any voice name is passed on. */
  private anyVoice(model: string): boolean {
    const listed = this.listed.tts.find((m) => m.id === model);
    return (this.endpointOf(model) !== undefined || listed?.via === "chat") && !listed?.voices?.length;
  }

  /** The endpoint type a listed model is reached through (a chat model: "chat"); undefined is the audio endpoint. */
  private via(kind: "tts" | "stt", model: string) {
    return this.listed[kind].find((m) => m.id === model)?.via;
  }

  save(): void {
    this.store.save(this.settings);
  }

  private async load(): Promise<void> {
    try {
      const cat = await this.fetchCatalog();
      if (cat.tts.length === 0 || cat.stt.length === 0) throw new Error("catalog lists no speech models");
      this.catalog = cat;
      this.live = true;
      this.reconcile();
    } catch {
      this.failedAt = Date.now();
    }
  }

  /** Replace saved models the loaded catalog no longer lists, and a voice the model does not offer. */
  private reconcile(): void {
    const s = this.settings;
    const fixed: string[] = [];
    const { tts, stt } = this.catalog;
    // Providers outside OpenRouter's catalog keep their saved choice and are checked when used.
    if (!this.outside(s.speechModel)) {
      if (!tts.some((m) => m.id === s.speechModel)) {
        const next = tts.find((m) => m.id === DEFAULT_SETTINGS.speechModel)?.id ?? tts[0].id;
        fixed.push(`speech model ${s.speechModel} → ${next}`);
        s.speechModel = next;
      }
      if (!this.anyVoice(s.speechModel)) {
        const voices = this.voicesOf(s.speechModel);
        if (!voices.includes(s.voice)) {
          const next = keepVoice(voices, s.voice, DEFAULT_SETTINGS.voice);
          fixed.push(`voice ${s.voice} → ${next}`);
          s.voice = next;
        }
      }
    }
    if (!this.outside(s.transcriptionModel) && !stt.some((m) => m.id === s.transcriptionModel)) {
      const next = stt.find((m) => m.id === DEFAULT_SETTINGS.transcriptionModel)?.id ?? stt[0].id;
      fixed.push(`transcription model ${s.transcriptionModel} → ${next}`);
      s.transcriptionModel = next;
    }
    if (fixed.length) {
      this.save();
      this.onWarning(`pi-speech: OpenRouter no longer lists a saved choice; replaced ${fixed.join(", ")}`);
    }
  }

  /** The provider of a model: xAI for xai, its endpoint for `<endpoint>:<model>`, OpenRouter for every other id. */
  private provider(model: string): SpeechProvider {
    return this.xai.ownsModel(model) ? this.xai : (this.endpointOf(model) ?? this.openrouter);
  }

  /** The name of a model's speech provider, for display. */
  providerName(model: string): string {
    return this.provider(model).name;
  }

  /** Display label for a provider model id. */
  modelLabel(id: string): string {
    return this.provider(id).modelLabel?.(id) ?? id;
  }

  /** Alert note when `id` is missing from the active catalog. */
  missingModelNote(id: string): string {
    return this.provider(id).missingModelNote?.(id) ?? "✗ not offered";
  }

  /** Reason shown when `model` returns an empty voice list. */
  emptyVoicesReason(model: string): string {
    return this.provider(model).emptyVoicesReason ?? "no voices listed";
  }

  /** Whether `model` accepts arbitrary voice names (endpoint or chat model without a fixed voice list). */
  allowsAnyVoice(model: string): boolean {
    return this.anyVoice(model);
  }

  /** Fill in provider-owned display defaults for a catalog option. */
  enrichModel(option: ModelOption): ModelOption {
    return this.provider(option.id).enrichOption?.(option) ?? option;
  }

  /** Whether OpenRouter's catalog is loaded; false while it loads and after a failed load (built-in lists). */
  get catalogLoaded(): boolean {
    return this.live;
  }

  /** Whether a model is one of OpenRouter's while its catalog is not loaded (its entry is then a built-in guess). */
  catalogOffline(model: string): boolean {
    return !this.live && !this.outside(model);
  }

  /** The models offered now: OpenRouter's catalog, the endpoints' models, and xai while Pi holds an xAI login. */
  async models(opts?: { refresh?: boolean }): Promise<SpeechCatalog> {
    if (opts?.refresh) {
      if (!this.live) this.loading = this.load();
      this.endpointsLoading = undefined;
    }
    await this.ready();
    const extra = await this.xai.catalogOptions();
    const { tts, stt } = this.listed;
    return { tts: [...tts, ...extra], stt: [...stt, ...extra] };
  }

  /** Voices of a catalog speech model; [DEFAULT_VOICE] for one without voices or not listed. */
  voicesOf(model: string): string[] {
    const m = this.listed.tts.find((x) => x.id === model);
    return m?.voices?.length ? m.voices : [DEFAULT_VOICE];
  }

  /** Voices of a speech model; dynamic providers fetch their own list and throw on failure. */
  async voicesFor(model: string): Promise<string[]> {
    const p = this.provider(model);
    if (p.voicesFor) return p.voicesFor(model);
    await this.ready();
    return this.voicesOf(model);
  }

  private isSpeechModel(model: string): boolean {
    return this.listed.tts.some((m) => m.id === model);
  }

  /** Requires the xAI login, or the endpoint's key, before such a model is chosen; sends nothing without one. */
  private async requireOffered(model: string): Promise<void> {
    if (this.outside(model)) await this.provider(model).ensureCredential();
  }

  // ── Endpoints ───────────────────────────────────────────────────────────

  /** The endpoints and what each answered; asks them again first. */
  async endpointsReport(): Promise<string> {
    this.endpointsLoading = undefined;
    await this.ready();
    const count = (n: number, noun: string) => `${n} ${noun} model${n === 1 ? "" : "s"}`;
    const rows = this.endpoints.map((e): [string, string, string] => {
      const state = this.endpointState.get(e.id);
      const what =
        state === undefined || state === "no key"
          ? `no key (${e.keyHint})`
          : "error" in state
            ? `✗ ${state.error}`
            : `${count(state.tts, "speech")}, ${count(state.stt, "transcription")}`;
      return [e.id, e.baseUrl, what];
    });
    const w = [0, 1].map((i) => Math.max(...rows.map((r) => r[i].length)));
    return [
      "Speech endpoints (OpenAI audio API); their models are named <endpoint>:<model>:",
      ...rows.map((r) => `  ${r[0].padEnd(w[0])}  ${r[1].padEnd(w[1])}  ${r[2]}`),
      "Add one: /speech --endpoint <name> <base-url> [key|KEY_ENV]   Remove: /speech --endpoint <name> off",
    ].join("\n");
  }

  /** Add or replace a user-defined endpoint (`key` is the key, or the name of the variable holding it). */
  async setEndpoint(name: string, baseUrl: string, key?: string): Promise<string> {
    const problem = endpointNameProblem(name);
    if (problem) throw new Error(`${name || "(empty)"} cannot name an endpoint: ${problem}`);
    let url: URL | undefined;
    try {
      url = new URL(baseUrl);
    } catch {
      /* reported below */
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      throw new Error(`${baseUrl} is not a base URL; give one such as http://localhost:8880/v1`);
    }
    const isEnvName = key !== undefined && /^[A-Z_][A-Z0-9_]*$/.test(key);
    this.settings.endpoints[name] = {
      ...this.settings.endpoints[name],
      baseUrl: baseUrl.replace(/\/+$/, ""),
      ...(key === undefined ? {} : isEnvName ? { apiKeyEnv: key } : { apiKey: key }),
    };
    if (key !== undefined) delete this.settings.endpoints[name][isEnvName ? "apiKey" : "apiKeyEnv"];
    this.save();
    this.resetEndpoints();
    await this.ready();
    const state = this.endpointState.get(name);
    if (state && state !== "no key" && "error" in state) {
      return `Endpoint ${name} saved, but it did not answer: ${state.error}`;
    }
    const n = state && state !== "no key" ? state : { tts: 0, stt: 0 };
    if (n.tts + n.stt === 0) {
      return `Endpoint ${name} saved, but its model list names no speech or transcription model; list them as "tts" and "stt" of endpoints.${name} in ${this.store.file}`;
    }
    return `Endpoint ${name}: ${n.tts} speech and ${n.stt} transcription model${n.stt === 1 ? "" : "s"}, named ${name}:<model>`;
  }

  /** Remove a user-defined endpoint; a model of it that is still selected fails when used. */
  async removeEndpoint(name: string): Promise<string> {
    if (!this.settings.endpoints[name]) {
      throw new Error(
        name in PRESETS
          ? `${name} is built in: it is offered while a key for it exists`
          : `No endpoint ${name || "(empty)"}; see /speech --endpoints`,
      );
    }
    delete this.settings.endpoints[name];
    this.save();
    this.resetEndpoints();
    await this.ready();
    return `Endpoint ${name} removed`;
  }

  /** Speech and transcription models with their prices. */
  async modelsReport(): Promise<string> {
    const { tts, stt } = await this.models();
    const line = (m: ModelOption, current: string) => {
      const features = featureLine(m);
      return `${m.id}  ${m.price ?? "unknown"}${features ? `  ${features}` : ""}${m.id === current ? "  (selected)" : ""}`;
    };
    return [
      "Speech models, price per minute of audio (~ marks an estimate):",
      ...tts.map((m) => line(m, this.settings.speechModel)),
      "",
      "Transcription models, price per minute of audio (~ marks an estimate):",
      ...stt.map((m) => line(m, this.settings.transcriptionModel)),
    ].join("\n");
  }

  async voicesReport(): Promise<string> {
    const target = this.localTarget();
    if (target) {
      const voices = await this.localVoices(target.model);
      return [`Voices of ${target.model} (local):`, ...(voices.length ? voices : ["(the model lists no voices)"])].join(
        "\n",
      );
    }
    const model = this.settings.speechModel;
    const voices = await this.voicesFor(model);
    return [`Voices of ${model}:`, ...(voices.length ? voices : ["(xAI lists no voices)"])].join("\n");
  }

  /** The speech lines of the status: models, voice, tools, history. */
  async statusLines(): Promise<string[]> {
    await this.ready();
    const s = this.settings;
    const local = (id?: string) => `${id ?? "none chosen"} (local)`;
    return [
      ...(s.speechSource === "local"
        ? [
            `Speech model: ${local(s.localSpeechModel)}`,
            ...(s.localSpeechModel ? [`Voice: ${voiceName(s.localSpeechVoice ?? "")}`] : []),
          ]
        : [`Speech model: ${s.speechModel}`, `Voice: ${s.voice}`]),
      `Transcription model: ${s.transcriptionSource === "local" ? local(s.localTranscriptionModel) : s.transcriptionModel}`,
      `Tools: ${s.tools ? "on" : "off"}`,
      `History: ${this.history.dir}`,
      ...(this.live ? [] : ["(OpenRouter model catalog not loaded; showing built-in lists)"]),
      ...this.endpoints.flatMap((e) => {
        const state = this.endpointState.get(e.id);
        if (!state || state === "no key") return [];
        return "error" in state
          ? [`Endpoint ${e.id}: ✗ ${state.error}`]
          : [`Endpoint ${e.id}: ${state.tts} speech, ${state.stt} transcription`];
      }),
    ];
  }

  /** Change and save one setting; throws (leaving it unchanged) for an invalid value. Returns a summary. */
  async set(name: string, value: string): Promise<string> {
    await this.ready();
    const s = this.settings;
    const list = (xs: string[]) => xs.join(", ");
    switch (name) {
      case "tts-model": {
        await this.requireOffered(value);
        const p = this.provider(value);
        if (!p.ownsModel?.(value) && !this.isSpeechModel(value)) {
          const offered = (await this.models()).tts.map((m) => m.id);
          throw new Error(`${value || "(empty)"} is not a speech model; choose one of: ${list(offered)}`);
        }
        const voices = await this.voicesFor(value);
        if (voices.length === 0) {
          s.speechModel = value;
          this.save();
          const why = p.emptyVoicesReason ?? `${value} lists no voices`;
          return `Speech model: ${value}; ${why}, so nothing can be spoken with it now`;
        }
        s.speechModel = value;
        s.voice = keepVoice(voices, s.voice, p.defaultVoice ?? DEFAULT_SETTINGS.voice);
        this.save();
        return `Speech model: ${s.speechModel}, voice: ${s.voice}`;
      }
      case "voice": {
        if (s.speechSource === "local") return this.setLocalVoice(value);
        const voices = await this.voicesFor(s.speechModel);
        if (!voices.includes(value) && !(value && this.anyVoice(s.speechModel))) {
          throw new Error(`${value || "(empty)"} is not a voice of ${s.speechModel}; choose one of: ${list(voices)}`);
        }
        s.voice = value;
        this.save();
        return `Voice: ${value}`;
      }
      case "stt-model": {
        await this.requireOffered(value);
        const p = this.provider(value);
        if (!p.ownsModel?.(value) && !this.listed.stt.some((m) => m.id === value)) {
          const offered = (await this.models()).stt.map((m) => m.id);
          throw new Error(`${value || "(empty)"} is not a transcription model; choose one of: ${list(offered)}`);
        }
        s.transcriptionModel = value;
        this.save();
        return `Transcription model: ${value}`;
      }
      case "stt-language": {
        if (value === "auto") delete s.dictationLanguage;
        else if (LANGUAGE_TAG.test(value)) s.dictationLanguage = value;
        else throw new Error(`Invalid language tag ${value || "(empty)"}; use a tag such as ja or pt-BR, or auto`);
        this.save();
        return `Dictation language: ${s.dictationLanguage ?? "auto"}`;
      }
      case "tools": {
        if (value !== "on" && value !== "off") throw new Error(`tools must be on or off, not ${value || "empty"}`);
        s.tools = value === "on";
        this.save();
        return `Tools: ${value}`;
      }
      case "tts-source":
      case "stt-source": {
        if (!SOURCES.includes(value as Source))
          throw new Error(`${name} must be provider or local, not ${value || "empty"}`);
        return this.setSource(name === "tts-source" ? "speech" : "transcription", value as Source);
      }
      case "device": {
        if (value !== "cpu" && value !== "gpu") throw new Error(`device must be cpu or gpu, not ${value || "empty"}`);
        this.setDevice(value);
        if (value === "cpu") return "Local models run on: CPU";
        const gpu = await this.local.gpu().catch((e) => ({ usable: false, why: errorMessage(e) }));
        return gpu.usable ? "Local models run on: GPU" : `Local models run on: GPU (on the CPU until then: ${gpu.why})`;
      }
      case "dictation-live": {
        if (value !== "on" && value !== "off")
          throw new Error(`dictation-live must be on or off, not ${value || "empty"}`);
        if (value === "on") s.dictationLive = true;
        else delete s.dictationLive;
        this.save();
        return `Live dictation: ${value}`;
      }
      case "submit-word": {
        const w = value.trim();
        if (w) s.dictationSubmitWord = w;
        else delete s.dictationSubmitWord;
        this.save();
        return w ? `Submit word: ${w}` : "Submit word: off";
      }
      case "summary-instructions": {
        const text = value.trim();
        if (text && text !== "off") s.readAloud = { ...s.readAloud, instructions: text };
        else {
          const { instructions: _, ...rest } = s.readAloud;
          s.readAloud = rest;
        }
        this.save();
        return `Summary instructions: ${s.readAloud.instructions ?? "none"}`;
      }
      case "summary-language": {
        const { language: _, ...rest } = s.readAloud;
        if (value === "auto" || !value.trim()) s.readAloud = rest;
        else {
          const language = normalizeLanguageTag(value);
          if (!language) throw new Error(`Invalid language tag ${value}; use a tag such as ja or pt-BR, or auto`);
          s.readAloud = { ...rest, language };
        }
        this.save();
        return `Summary language: ${s.readAloud.language ?? "auto"}`;
      }
      default:
        throw new Error(`unknown setting ${name || "(none)"}; choose one of: ${list(SETTING_NAMES)}`);
    }
  }

  // ── Sources ─────────────────────────────────────────────────────────────

  /** Change and save where speech or transcription comes from; each direction on its own. */
  setSource(direction: Direction, source: Source): string {
    if (direction === "speech") this.settings.speechSource = source;
    else this.settings.transcriptionSource = source;
    this.save();
    const name = direction === "speech" ? "Speech source" : "Transcription source";
    const word = source === "local" ? "Local" : "Provider";
    return `${name}: ${word}`;
  }

  /** Choose and save the on-device model of a direction (an id of the local catalogue). */
  setLocalModel(direction: Direction, id: string): string {
    if (direction === "speech") {
      // A voice belongs to its model.
      if (id !== this.settings.localSpeechModel) delete this.settings.localSpeechVoice;
      this.settings.localSpeechModel = id;
    } else this.settings.localTranscriptionModel = id;
    this.save();
    return `${direction === "speech" ? "Speech" : "Transcription"} model: ${id} (local)`;
  }

  /** The voice names of a downloaded local speech model, the default (voice 0) first. */
  async localVoices(model: string, signal?: AbortSignal): Promise<string[]> {
    return (await this.localSpeech.voices(model, signal)).map((v) => v.name);
  }

  /** Choose and save the voice of the local speech model (`default` or empty: its first voice). */
  async setLocalVoice(value: string): Promise<string> {
    const model = this.settings.localSpeechModel;
    if (!model) throw new Error(LOCAL_SPEECH_UNAVAILABLE);
    if (!value || value === "default") {
      delete this.settings.localSpeechVoice;
    } else {
      const voices = await this.localVoices(model);
      if (!voices.includes(value)) {
        throw new Error(`${value} is not a voice of ${model}; choose one of: ${voices.join(", ")}`);
      }
      this.settings.localSpeechVoice = value;
    }
    this.save();
    return `Voice: ${voiceName(this.settings.localSpeechVoice ?? "")} (local)`;
  }

  /**
   * With Speech source Local, the chosen local speech model and the voice: the one given, else the chosen local
   * voice (a name or number of the model; empty is its first voice); throws when no model is chosen. Undefined
   * with Speech source Provider.
   */
  private localTarget(voice?: string): { model: string; voice: string } | undefined {
    if (this.settings.speechSource !== "local") return undefined;
    const model = this.settings.localSpeechModel;
    if (!model) throw new Error(LOCAL_SPEECH_UNAVAILABLE);
    return { model, voice: voice || this.settings.localSpeechVoice || "" };
  }

  /** End the running local workers (transcription and speech), giving back their models' memory. */
  closeWorkers(): void {
    this.local.close();
    this.localSpeech.close();
  }

  /** Get transcription ready for audio to come: a local model is loaded while the user speaks. */
  prepareTranscription(language?: string): void {
    if (this.settings.transcriptionSource !== "local") return;
    const id = this.settings.localTranscriptionModel;
    if (id) this.local.preload(id, language);
  }

  /** The local transcription model to use; throws when none is chosen. */
  private localTranscription(model?: string): string {
    const id = model || this.settings.localTranscriptionModel;
    if (!id) throw new Error("Choose a local transcription model first: /speech, Transcription model");
    return id;
  }

  // ── Voice languages ─────────────────────────────────────────────────────

  /** The saved override, or undefined when none is set or the saved value is not a valid tag. */
  private override(model: string, voice: string): string | undefined {
    const tag = this.settings.languages[model]?.[voice];
    if (!tag) return undefined;
    try {
      voiceLanguage({ model, voice, override: tag });
      return tag;
    } catch {
      return undefined;
    }
  }

  /** The voice language, including provider-supplied metadata when available. */
  languageOf(model: string, voice: string): VoiceLanguage {
    const metadata = this.provider(model).voiceLanguageMetadata?.(model, voice);
    return voiceLanguage({
      model,
      voice,
      override: this.override(model, voice),
      ...(metadata?.language ? { metadata: { language: metadata.language } } : {}),
    });
  }

  /** Why the chosen voice is unlikely to speak `language` well; undefined when nothing says so. */
  async languageNotice(language: string): Promise<string | undefined> {
    const base = language.split("-")[0];
    const target = this.localTarget();
    if (target) {
      const entry = (await this.local.list("speech").catch(() => [])).find((m) => m.id === target.model);
      const spoken = entry?.languages ?? [];
      if (spoken.length === 0 || spoken.some((l) => l === "mul" || l.split("-")[0] === base)) return undefined;
      return `${target.model} does not speak ${language}; choose another speech model in /speech`;
    }
    const { speechModel, voice } = this.settings;
    const vl = this.languageOf(speechModel, voice);
    if (!vl.language || vl.language === base) return undefined;
    return `the voice ${voice} is ${languageLabel(vl)}, not ${language}; choose another voice in /speech`;
  }

  private async requireVoice(model: string, voice: string): Promise<void> {
    const voices = await this.voicesFor(model);
    if (!voices.includes(voice) && !(voice && this.anyVoice(model))) {
      const valid = voices.length ? voices.join(", ") : "(none listed)";
      throw new Error(`${voice || "(empty)"} is not a voice of ${model}; choose one of: ${valid}`);
    }
  }

  async languagesReport(): Promise<string> {
    const model = this.settings.speechModel;
    const voices = await this.voicesFor(model);
    if (voices.length === 0) return `Voice languages of ${model}:\n(${this.emptyVoicesReason(model)})`;
    const lines = voices.map((voice) => {
      const vl = this.languageOf(model, voice);
      return `${voice}: ${languageLabel(vl)} (${languageSource(vl)})`;
    });
    return [`Voice languages of ${model}:`, ...lines].join("\n");
  }

  /** Set (or with "auto" remove) the language override of a voice of the current model. */
  async setLanguage(voice: string, tag: string): Promise<string> {
    await this.ready();
    const model = this.settings.speechModel;
    await this.requireVoice(model, voice);
    const all = this.settings.languages;
    if (tag === "auto") {
      if (all[model]) {
        delete all[model][voice];
        if (Object.keys(all[model]).length === 0) delete all[model];
      }
      this.save();
      const vl = this.languageOf(model, voice);
      return `Language override of ${voice} removed; language: ${languageLabel(vl)} (${languageSource(vl)})`;
    }
    let vl: VoiceLanguage;
    try {
      vl = voiceLanguage({ model, voice, override: tag });
    } catch {
      throw new Error(
        `Invalid language tag "${tag}": use a tag such as "ja" or "pt-BR", or "auto" to remove the override`,
      );
    }
    all[model] = { ...all[model], [voice]: vl.locale ?? vl.language ?? tag };
    this.save();
    return `Language of ${voice}: ${languageLabel(vl)} (override)`;
  }

  // ── Operations ──────────────────────────────────────────────────────────

  /** Model and voice for one synthesis, checked against the catalog or dynamic provider voice list. */
  private async choose(model?: string, voice?: string): Promise<{ model: string; voice: string }> {
    await this.ready();
    const m = model || this.settings.speechModel;
    const p = this.provider(m);
    if (p.voicesFor) {
      const voices = await p.voicesFor(m);
      if (voices.length === 0) {
        const why = p.emptyVoicesReason ?? `${m} lists no voices`;
        throw new Error(`${why}; nothing can be spoken with ${m} now`);
      }
      const v = voice || keepVoice(voices, this.settings.voice, p.defaultVoice ?? DEFAULT_SETTINGS.voice);
      await this.requireVoice(m, v);
      return { model: m, voice: v };
    }
    // An endpoint's model is checked by the endpoint when used, as is a voice nobody lists.
    const open = (this.endpointOf(m) !== undefined && !this.isSpeechModel(m)) || this.anyVoice(m);
    if (this.live && !this.endpointOf(m) && !this.isSpeechModel(m)) {
      throw new Error(`${m} is not a speech model; see /speech --models`);
    }
    const voices = this.voicesOf(m);
    const v = voice || (open || voices.includes(this.settings.voice) ? this.settings.voice : voices[0]);
    if (!open && (this.live || this.isSpeechModel(m)) && !voices.includes(v)) {
      throw new Error(
        voices[0] === DEFAULT_VOICE && voices.length === 1
          ? `${m} has no selectable voices; leave the voice unset`
          : `${v} is not a voice of ${m}; choose one of: ${voices.join(", ")}`,
      );
    }
    return { model: m, voice: v };
  }

  /** `language` is the language of the text: a tag, or "auto" to leave it to the service. */
  private async synthesize(provider: SpeechProvider, req: SynthesisRequest) {
    try {
      return await provider.synthesize(req);
    } catch (err) {
      throw new Error(`Speech synthesis failed: ${errorMessage(err)}`);
    }
  }

  /** Synthesize, save in the history, and play through the player unless `play` is false. Throws on failure. */
  async speak(
    text: string,
    opts: CallOptions & { model?: string; voice?: string; play?: boolean; language?: string } = {},
  ): Promise<SpeechResult> {
    if (!text.trim()) throw new Error("Nothing to say: the text is empty");
    // Local: the chosen on-device model (a provider model the caller names does not apply).
    const target = this.localTarget(opts.voice);
    const { model, voice } = target ?? (await this.choose(opts.model, opts.voice));
    const play = opts.play !== false;
    const provider = target ? this.localSpeech : this.provider(model);
    await provider.ensureCredential();
    // Only a summary asked for in a chosen language names one; other text is spoken as written.
    const via = target ? undefined : this.via("tts", model);
    const req = { text, model, voice, language: opts.language ?? "auto", signal: opts.signal, via };
    if (!play) {
      const audio = await this.synthesize(provider, req);
      const saved = await this.history.save(text, audio.audio, audio.format);
      return this.spoken(saved, model, voiceName(voice), { ok: false, reason: "play was false" });
    }
    const ticket = this.player.claim(opts.fadeMs);
    const r = await streamAndPlay(provider, req, this.player, "message", ticket, opts.fadeMs);
    const shown = voiceName(voice);
    if (r.state === "stopped") return { files: [], model, voice: shown, stopped: true, notPlayed: REPLACED };
    const saved = await this.history.save(text, r.audio.audio, r.audio.format);
    return this.spoken(saved, model, shown, r.started);
  }

  /** The result of a message saved in the history, played by `started` or not. */
  private spoken(saved: SavedMessage, model: string, voice: string, started: PlayStart): SpeechResult {
    this.lastSaved = [saved.file];
    const result: SpeechResult = { files: [saved.file], model, voice };
    if (started.ok) result.player = started.player;
    else result.notPlayed = started.reason;
    return result;
  }

  /**
   * Playback-only speech (read-aloud, /speech <text>): a text longer than READING_MIN_CHARS is a Reading, spoken
   * in pieces played as one Stream, and saved as one message; a shorter one as `speak`.
   * Stopped before every piece was synthesized, it saves nothing and is `stopped`. A failed synthesis throws
   * ReadingFailed with the provider's message regardless of text length.
   */
  async say(text: string, opts: CallOptions & { language?: string } = {}): Promise<SpeechResult> {
    const target = this.localTarget();
    // Without a language the service is left to tell it from the text.
    const language = opts.language ?? "auto";
    if (text.trim().length <= READING_MIN_CHARS) {
      try {
        return await this.speak(text, opts);
      } catch (err) {
        if (err instanceof ReadingFailed) throw err;
        const msg = errorMessage(err);
        const prefix = "Speech synthesis failed: ";
        if (msg.startsWith(prefix)) throw new ReadingFailed(msg.slice(prefix.length));
        throw err;
      }
    }
    if (target) {
      // One `speak` for the whole text: the model loads once and generates it sentence by sentence, so the
      // Reading is one piece that streams from its first sentence.
      const r = await streamReading({
        pieces: [text],
        synthesize: (piece, signal) => this.localSpeech.synthesizeStream({ text: piece, ...target, language, signal }),
        player: this.player,
        save: (audio) => this.history.save(text, audio.audio, audio.format),
        who: this.localSpeech.name,
        signal: opts.signal,
        text,
        fadeMs: opts.fadeMs,
      });
      return this.readingResult(r, target.model, voiceName(target.voice));
    }
    const { model, voice } = await this.choose();
    const provider = this.provider(model);
    await provider.ensureCredential();
    const via = this.via("tts", model);
    const r = await streamReading({
      pieces: splitForSpeech(text),
      synthesize: (piece, signal) => provider.synthesizeStream({ text: piece, model, voice, language, signal, via }),
      player: this.player,
      save: (audio) => this.history.save(text, audio.audio, audio.format),
      who: provider.name,
      signal: opts.signal,
      text,
      fadeMs: opts.fadeMs,
    });
    return this.readingResult(r, model, voice);
  }

  /** The result of a Reading. */
  private readingResult(r: ReadingResult, model: string, voice: string): SpeechResult {
    if (r.state === "stopped") return { files: [], model, voice, stopped: true };
    this.lastSaved = [r.saved.file];
    const result: SpeechResult = { files: [r.saved.file], model, voice };
    if (r.player) result.player = r.player;
    else result.notPlayed = r.notPlayed;
    return result;
  }

  /** A short sample of a voice of the current model in its voice language; never saved in the history. */
  async sample(voice?: string, opts: CallOptions = {}): Promise<SampleResult> {
    const target = this.localTarget(voice);
    if (target) return this.localSample(target, opts);
    await this.ready();
    const model = this.settings.speechModel;
    const v = voice || this.settings.voice;
    await this.requireVoice(model, v);
    const vl = this.languageOf(model, v);
    const s = voiceSample(vl, v);
    const provider = this.provider(model);
    await provider.ensureCredential();
    const ticket = this.player.claim();
    const started = await this.playSample(provider, ticket, {
      text: s.text,
      model,
      voice: v,
      language: s.language,
      signal: opts.signal,
      via: this.via("tts", model),
    });
    return {
      model,
      voice: v,
      language: s.language,
      voiceLanguage: vl,
      ...(s.notice ? { notice: s.notice } : {}),
      ...(started.ok ? { player: started.player } : { notPlayed: started.reason }),
    };
  }

  /** A sample of a local voice, in the model's language when it has one, else in English. */
  private async localSample(target: { model: string; voice: string }, opts: CallOptions): Promise<SampleResult> {
    const { model, voice } = target;
    let entry: LocalModel | undefined;
    try {
      entry = (await this.local.list("speech")).find((m) => m.id === model);
    } catch {
      /* the sample is then in English; speaking says what is wrong */
    }
    const languages = entry?.languages ?? [];
    const vl =
      languages.length === 1
        ? voiceLanguage({ model, voice, override: languages[0] })
        : voiceLanguage({ model, voice: voice || "default" });
    const shown = voiceName(voice);
    const s = voiceSample(vl, shown);
    const ticket = this.player.claim();
    const started = await this.playSample(this.localSpeech, ticket, {
      text: s.text,
      model,
      voice,
      language: localSpeechLanguage(entry, s.language) ?? "auto",
      signal: opts.signal,
    });
    return {
      model,
      voice: shown,
      language: s.language,
      voiceLanguage: vl,
      ...(s.notice ? { notice: s.notice } : {}),
      ...(started.ok ? { player: started.player } : { notPlayed: started.reason }),
    };
  }

  /** Play a sample as a Stream; nothing of it is kept. */
  private async playSample(provider: SpeechProvider, ticket: number, req: SynthesisRequest): Promise<PlayStart> {
    const r = await streamAndPlay(provider, req, this.player, "sample", ticket);
    return r.state === "stopped" ? { ok: false, reason: REPLACED } : r.started;
  }

  /** The spoken messages of the history, the newest first. */
  messages(): HistoryMessage[] {
    return this.history.list();
  }

  /** How the panel orders its model lists; saved. */
  setModelSort(sort: ModelSort): void {
    this.settings.modelSort = sort;
    this.save();
  }

  /** How the panel orders its local model lists; saved. */
  setLocalModelSort(sort: LocalModelSort): void {
    this.settings.localModelSort = sort;
    this.save();
  }

  setOsdStyle(style: OsdStyle): void {
    this.settings.osdStyle = style;
    this.save();
  }

  setShowUnpricedModels(show: boolean): void {
    if (show) this.settings.showUnpricedModels = true;
    else delete this.settings.showUnpricedModels;
    this.save();
  }

  setHotkeys(hotkeys: Hotkeys): void {
    this.settings.hotkeys = hotkeys;
    this.save();
  }

  setDictationLive(live: boolean): void {
    if (live) this.settings.dictationLive = true;
    else delete this.settings.dictationLive;
    this.save();
  }

  setDictationSubmitWord(word: string | undefined): void {
    const trimmed = word?.trim();
    if (trimmed) this.settings.dictationSubmitWord = trimmed;
    else delete this.settings.dictationSubmitWord;
    this.save();
  }

  setDictationVocabulary(lines: string[]): void {
    if (lines.length) this.settings.dictationVocabulary = lines;
    else delete this.settings.dictationVocabulary;
    this.save();
  }

  setDictationCommands(lines: string[]): void {
    if (lines.length) this.settings.dictationCommands = lines;
    else delete this.settings.dictationCommands;
    this.save();
  }

  /** The last spoken message on disk: from this session, else the newest in the history. */
  lastMessage(): string | undefined {
    return this.lastSaved?.find((f) => existsSync(f)) ?? this.history.newest();
  }

  /** Transcribe an audio file (relative paths from `cwd`, `~` expanded). Throws on failure. */
  async transcribeFile(
    path: string,
    opts: CallOptions & { cwd: string; model?: string; language?: string },
  ): Promise<string> {
    const full = path.startsWith("~/")
      ? join(homedir(), path.slice(2))
      : isAbsolute(path)
        ? path
        : resolve(opts.cwd, path);
    const format = AUDIO_FORMATS[extname(full).slice(1).toLowerCase()];
    if (!format)
      throw new Error(`Unsupported audio file ${path}; use one of: ${Object.keys(AUDIO_FORMATS).join(", ")}`);
    if (this.settings.transcriptionSource === "local") {
      // On This machine: the binary reads the file; nothing goes over the network.
      const id = this.localTranscription(opts.model);
      try {
        return await this.local.transcribeFile(id, full, opts.signal, opts.language);
      } catch (err) {
        throw new Error(`Transcription failed: ${errorMessage(err)}`);
      }
    }
    await this.provider(opts.model || this.settings.transcriptionModel).ensureCredential();
    let audio: Buffer;
    try {
      audio = readFileSync(full);
    } catch (err) {
      throw new Error(`Cannot read audio file ${path}: ${(err as NodeJS.ErrnoException).code ?? String(err)}`);
    }
    return this.transcribeAudio(audio, format, opts);
  }

  /** Transcribe audio held in memory (for example a dictation recording). Throws on failure. */
  async transcribeAudio(
    audio: Buffer,
    format: string,
    opts: CallOptions & { model?: string; language?: string } = {},
  ): Promise<string> {
    if (this.settings.transcriptionSource === "local") {
      const id = this.localTranscription(opts.model);
      try {
        return await this.local.transcribe(id, audio, format, opts.signal, opts.language);
      } catch (err) {
        throw new Error(`Transcription failed: ${errorMessage(err)}`);
      }
    }
    const model = opts.model || this.settings.transcriptionModel;
    const provider = this.provider(model);
    await provider.ensureCredential();
    await this.ready();
    if (!this.outside(model) && this.live && !this.catalog.stt.some((m) => m.id === model)) {
      throw new Error(`${model} is not a transcription model; see /speech --models`);
    }
    try {
      const via = this.via("stt", model);
      return await provider.transcribe({ audio, format, model, language: opts.language, signal: opts.signal, via });
    } catch (err) {
      throw new Error(`Transcription failed: ${errorMessage(err)}`);
    }
  }
}
