import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, hotkeyId, keyLabel, pttHotkeyId, SettingsFile } from "../../src/engine/settings";

let dir: string;
beforeEach(() => {
  dir = join(mkdtempSync(join(tmpdir(), "pi-speech-settings-")), "pi-speech");
});
afterEach(() => rmSync(dirname(dir), { recursive: true, force: true }));

describe("the settings file", () => {
  it("gives the defaults when nothing is saved", () => {
    const s = new SettingsFile(dir).load();
    expect(s).toEqual({
      speechModel: "google/gemini-3.8-flash-tts",
      voice: "Kore",
      transcriptionModel: "openai/whisper-large-v3-turbo",
      tools: true,
      bridge: "auto",
      languages: {},
      modelSort: "name",
      localModelSort: "name",
      endpoints: {},
      hotkeys: { speak: "alt+s", dictate: "alt+z" },
      readAloud: { length: "minimum", truncate: 0 },
      speechSource: "provider",
      transcriptionSource: "provider",
      localDevice: "cpu",
      playOn: "remote",
      recordOn: "remote",
      modelsOn: "remote",
      osdStyle: "line",
    });
  });

  it("defaults redirect off and persists only a boolean enabled value", () => {
    const file = new SettingsFile(dir);
    const settings = file.load();
    expect(Boolean(settings.dictationRedirect)).toBe(false);
    settings.dictationRedirect = true;
    file.save(settings);
    expect(file.load().dictationRedirect).toBe(true);
    writeFileSync(file.file, JSON.stringify({ dictationRedirect: "true" }));
    expect(Boolean(file.load().dictationRedirect)).toBe(false);
  });

  it("validates pttHotkeyId and persists hotkeys.ptt and osdStyle", () => {
    expect(pttHotkeyId("F8")).toBe("f8");
    expect(pttHotkeyId("alt+space")).toBe("alt+space");
    expect(pttHotkeyId("ctrl+shift+f12")).toBe("ctrl+shift+f12");
    expect(pttHotkeyId("alt+x")).toBe("alt+x");
    expect(pttHotkeyId("space")).toBeUndefined();
    expect(pttHotkeyId("ctrl+x")).toBeUndefined();

    const f = new SettingsFile(dir);
    const s = f.load();
    s.hotkeys = { ...s.hotkeys, ptt: "f8" };
    s.osdStyle = "wave";
    f.save(s);
    const reloaded = f.load();
    expect(reloaded.hotkeys.ptt).toBe("f8");
    expect(reloaded.osdStyle).toBe("wave");

    // Colliding PTT with speak/dictate is ignored on load.
    s.hotkeys.ptt = "alt+z";
    f.save(s);
    expect(f.load().hotkeys.ptt).toBeUndefined();
  });

  it("keeps a direction set to This machine, and a value that is not a machine keeps Remote machine", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    s.recordOn = "this";
    f.save(s);
    const saved = JSON.parse(readFileSync(f.file, "utf8"));
    expect(saved.recordOn).toBe("this");
    expect(saved.playOn).toBeUndefined();
    writeFileSync(f.file, JSON.stringify({ ...saved, playOn: "laptop" }));
    expect(f.load()).toMatchObject({ playOn: "remote", recordOn: "this", modelsOn: "remote" });
  });

  it("saves each source and local model, independently; an unknown source keeps Provider", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    s.transcriptionSource = "local";
    s.localTranscriptionModel = "parakeet-v3";
    f.save(s);
    const saved = JSON.parse(readFileSync(f.file, "utf8"));
    expect(saved).toMatchObject({ transcriptionSource: "local", localTranscriptionModel: "parakeet-v3" });
    expect(saved.speechSource).toBeUndefined();
    expect(f.load()).toMatchObject({
      speechSource: "provider",
      transcriptionSource: "local",
      localTranscriptionModel: "parakeet-v3",
    });
    writeFileSync(f.file, JSON.stringify({ version: 1, speechSource: "cloud", transcriptionSource: "local" }));
    expect(f.load()).toMatchObject({ speechSource: "provider", transcriptionSource: "local" });
  });

  it("saves the local speech voice only when it is set", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    s.speechSource = "local";
    s.localSpeechModel = "kokoro-multi-lang-v1.1-int8";
    f.save(s);
    expect(JSON.parse(readFileSync(f.file, "utf8")).localSpeechVoice).toBeUndefined();
    expect(f.load().localSpeechVoice).toBeUndefined();
    s.localSpeechVoice = "af_sol";
    f.save(s);
    expect(JSON.parse(readFileSync(f.file, "utf8")).localSpeechVoice).toBe("af_sol");
    expect(f.load()).toMatchObject({ localSpeechModel: "kokoro-multi-lang-v1.1-int8", localSpeechVoice: "af_sol" });
    writeFileSync(f.file, JSON.stringify({ version: 1, localSpeechVoice: 3 }));
    expect(f.load().localSpeechVoice).toBeUndefined();
  });

  it("saves the read-aloud options that differ from the defaults, and ignores values that are not choices", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    f.save(s);
    expect(JSON.parse(readFileSync(f.file, "utf8")).readAloud).toBeUndefined();
    s.readAloud = { summarizer: "anthropic/claude-haiku", length: "full", truncate: 60 };
    f.save(s);
    expect(f.load().readAloud).toEqual({ summarizer: "anthropic/claude-haiku", length: "full", truncate: 60 });
    // Instructions alone differ from the defaults, so they are saved; cleared, they are gone.
    s.readAloud = { length: "minimum", truncate: 0, language: "de" };
    f.save(s);
    expect(f.load().readAloud.language).toBe("de");
    s.readAloud = { length: "minimum", truncate: 0, instructions: "Be brief." };
    f.save(s);
    expect(f.load().readAloud).toEqual({ length: "minimum", truncate: 0, instructions: "Be brief." });
    s.readAloud = { length: "minimum", truncate: 0 };
    f.save(s);
    expect(JSON.parse(readFileSync(f.file, "utf8")).readAloud).toBeUndefined();
    writeFileSync(f.file, JSON.stringify({ version: 1, readAloud: { length: "huge", truncate: 7, summarizer: 3 } }));
    expect(f.load().readAloud).toEqual({ length: "minimum", truncate: 0 });
  });

  it("saves one versioned file and reads it back", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    s.voice = "Puck";
    s.tools = false;
    s.bridge = "on";
    s.languages = { "x-ai/grok": { eve: "fr" } };
    f.save(s);
    expect(readdirSync(dir)).toEqual(["settings.json"]);
    const raw = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(raw.version).toBe(1);
    expect(new SettingsFile(dir).load()).toEqual(s);
  });

  it("migrates the earlier three files at load: writes the versioned file and removes them at once", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({
        ttsModel: "hexgrad/kokoro-82m",
        ttsVoice: "af_heart",
        sttModel: "openai/whisper-1",
        toolsEnabled: false,
      }),
    );
    writeFileSync(join(dir, "bridge.json"), '{"route":"bridge"}\n');
    writeFileSync(join(dir, "language-overrides.json"), JSON.stringify({ "hexgrad/kokoro-82m": { jf_alpha: "fr" } }));
    const f = new SettingsFile(dir);
    const s = f.load();
    expect(s).toMatchObject({
      speechModel: "hexgrad/kokoro-82m",
      voice: "af_heart",
      transcriptionModel: "openai/whisper-1",
      tools: false,
      bridge: "on",
      languages: { "hexgrad/kokoro-82m": { jf_alpha: "fr" } },
    });
    expect(readdirSync(dir)).toEqual(["settings.json"]);
    const raw = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(raw.version).toBe(1);
    expect(new SettingsFile(dir).load()).toEqual(s);
  });

  it("migrates a lone earlier file at load", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "language-overrides.json"), JSON.stringify({ "x-ai/grok": { eve: "de" } }));
    const s = new SettingsFile(dir).load();
    expect(s.languages).toEqual({ "x-ai/grok": { eve: "de" } });
    expect(readdirSync(dir)).toEqual(["settings.json"]);
    expect(new SettingsFile(dir).load()).toEqual(s);
  });

  it("removes unreadable earlier files at load", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bridge.json"), "{broken");
    writeFileSync(join(dir, "language-overrides.json"), "[]");
    expect(new SettingsFile(dir).load()).toEqual({ ...DEFAULT_SETTINGS, languages: {} });
    expect(readdirSync(dir)).toEqual(["settings.json"]);
  });

  it("keeps the dictation language and the model order; leaves them out of the file at their defaults", () => {
    const f = new SettingsFile(dir);
    f.save({ ...DEFAULT_SETTINGS, languages: {}, dictationLanguage: "ja", modelSort: "provider" });
    expect(f.load()).toMatchObject({ dictationLanguage: "ja", modelSort: "provider" });
    f.save({ ...DEFAULT_SETTINGS, languages: {} });
    const raw = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(raw).not.toHaveProperty("dictationLanguage");
    expect(raw).not.toHaveProperty("modelSort");
    writeFileSync(
      join(dir, "settings.json"),
      JSON.stringify({ version: 1, modelSort: "random", dictationLanguage: 3 }),
    );
    expect(f.load()).toEqual({ ...DEFAULT_SETTINGS, languages: {} });
  });

  it("persists dictationLive, dictationSubmitWord, dictationVocabulary, and dictationCommands only when set", () => {
    const f = new SettingsFile(dir);
    f.save({
      ...f.load(),
      dictationLive: true,
      dictationSubmitWord: "over",
      dictationVocabulary: ["Pi", "zelij, Zellij"],
      dictationCommands: ["/compact"],
    });
    const raw = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(raw).toMatchObject({
      dictationLive: true,
      dictationSubmitWord: "over",
      dictationVocabulary: ["Pi", "zelij, Zellij"],
      dictationCommands: ["/compact"],
    });
    expect(f.load()).toMatchObject({
      dictationLive: true,
      dictationSubmitWord: "over",
      dictationVocabulary: ["Pi", "zelij, Zellij"],
      dictationCommands: ["/compact"],
    });
    f.save({
      ...f.load(),
      dictationLive: false,
      dictationSubmitWord: undefined,
      dictationVocabulary: [],
      dictationCommands: [],
    });
    const cleared = JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"));
    expect(cleared).not.toHaveProperty("dictationLive");
    expect(cleared).not.toHaveProperty("dictationSubmitWord");
    expect(cleared).not.toHaveProperty("dictationVocabulary");
    expect(cleared).not.toHaveProperty("dictationCommands");
  });

  it("writes nothing when there is nothing to migrate", () => {
    const f = new SettingsFile(dir);
    f.load();
    expect(existsSync(dir)).toBe(false);
  });

  it("maps the earlier bridge choices: route local is off, a saved mode is kept", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bridge.json"), '{"route":"local"}');
    expect(new SettingsFile(dir).load().bridge).toBe("off");
    expect(existsSync(join(dir, "bridge.json"))).toBe(false);
    writeFileSync(join(dir, "bridge.json"), '{"mode":"auto"}');
    expect(new SettingsFile(dir).load().bridge).toBe("auto");
    expect(readdirSync(dir)).toEqual(["settings.json"]);
  });

  it("ignores unreadable files and invalid values", () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "settings.json"), "{not json");
    expect(new SettingsFile(dir).load()).toEqual({ ...DEFAULT_SETTINGS, languages: {} });
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, tools: "yes", bridge: "maybe", voice: 3 }));
    expect(new SettingsFile(dir).load()).toEqual({ ...DEFAULT_SETTINGS, languages: {} });
    expect(existsSync(join(dir, "settings.json"))).toBe(true);
  });
});

describe("the macOS Option-key notice", () => {
  it("is remembered once shown, and left out of the file until then", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    expect(s.optionKeyHintShown).toBeUndefined();
    f.save(s);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8"))).not.toHaveProperty("optionKeyHintShown");
    f.save({ ...s, optionKeyHintShown: true });
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).optionKeyHintShown).toBe(true);
    expect(new SettingsFile(dir).load().optionKeyHintShown).toBe(true);
  });
});

describe("the hotkeys", () => {
  it("are saved only when changed, and read back", () => {
    const f = new SettingsFile(dir);
    const s = f.load();
    f.save(s);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).hotkeys).toBeUndefined();
    s.hotkeys = { speak: "alt+d", dictate: "alt+z" };
    f.save(s);
    expect(JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")).hotkeys).toEqual({
      speak: "alt+d",
      dictate: "alt+z",
    });
    expect(new SettingsFile(dir).load().hotkeys).toEqual({ speak: "alt+d", dictate: "alt+z" });
  });

  it("keep the default for a key that is not a hotkey, and for both on one key", () => {
    mkdirSync(dir, { recursive: true });
    const write = (hotkeys: unknown) =>
      writeFileSync(join(dir, "settings.json"), JSON.stringify({ version: 1, hotkeys }));
    write({ speak: "ctrl+c", dictate: "Alt+X" });
    expect(new SettingsFile(dir).load().hotkeys).toEqual({ speak: "alt+s", dictate: "alt+x" });
    write({ speak: "alt+q", dictate: "alt+q" });
    expect(new SettingsFile(dir).load().hotkeys).toEqual({ speak: "alt+s", dictate: "alt+z" });
    write("alt+q");
    expect(new SettingsFile(dir).load().hotkeys).toEqual({ speak: "alt+s", dictate: "alt+z" });
  });

  it("are Alt with a letter or digit, in Pi's spelling, shown capitalised", () => {
    expect(hotkeyId("alt+d")).toBe("alt+d");
    expect(hotkeyId("Shift+Alt+7")).toBe("alt+shift+7");
    expect(hotkeyId("alt+ctrl+k")).toBe("ctrl+alt+k");
    for (const bad of ["ctrl+s", "d", "alt+enter", "alt+up", "alt+meta+d", "alt+alt", ""]) {
      expect(hotkeyId(bad)).toBeUndefined();
    }
    expect(keyLabel("ctrl+alt+d")).toBe("Ctrl+Alt+D");
    expect(keyLabel("alt+s")).toBe("Alt+S");
  });
});

describe("Jing's pi-speech.json", () => {
  const jingPath = () => join(dirname(dir), "zellij", "pi-speech.json");
  const writeJing = (d: unknown) => {
    mkdirSync(dirname(jingPath()), { recursive: true });
    writeFileSync(jingPath(), JSON.stringify(d));
  };
  const saved = (f: SettingsFile) => JSON.parse(readFileSync(f.file, "utf8"));

  it("imports a Jing file newer than settings.json and persists it", () => {
    const f = new SettingsFile(dir, jingPath());
    f.save(f.load());
    writeJing({ ttsSource: "local", model: "kokoro", voice: "af_sol", providerVoice: "Puck" });
    utimesSync(f.file, 1000, 1000);
    utimesSync(jingPath(), 2000, 2000);
    const s = f.load();
    expect(s.speechSource).toBe("local");
    expect(s.localSpeechModel).toBe("kokoro");
    expect(s.localSpeechVoice).toBe("af_sol");
    expect(s.voice).toBe("Puck");
    const d = saved(f);
    expect(d.speechSource).toBe("local");
    expect(d.localSpeechModel).toBe("kokoro");
    expect(d.localSpeechVoice).toBe("af_sol");
    expect(d.voice).toBe("Puck");
  });

  it("ignores a Jing file older than settings.json", () => {
    const f = new SettingsFile(dir, jingPath());
    f.save(f.load());
    writeJing({ ttsSource: "local", model: "kokoro", providerVoice: "Puck" });
    utimesSync(f.file, 2000, 2000);
    utimesSync(jingPath(), 1000, 1000);
    const s = f.load();
    expect(s.speechSource).toBe("provider");
    expect(s.localSpeechModel).toBeUndefined();
    expect(s.voice).toBe(DEFAULT_SETTINGS.voice);
  });

  it("mirrors save() into an existing Jing file, keeping unknown keys", () => {
    writeJing({ url: "ws://example:1234", extra: 1 });
    const f = new SettingsFile(dir, jingPath());
    utimesSync(jingPath(), 1000, 1000);
    const s = f.load();
    s.voice = "Puck";
    s.speechSource = "local";
    s.localSpeechModel = "kokoro";
    f.save(s);
    const d = JSON.parse(readFileSync(jingPath(), "utf8"));
    expect(d.url).toBe("ws://example:1234");
    expect(d.extra).toBe(1);
    expect(d.providerVoice).toBe("Puck");
    expect(d.ttsSource).toBe("local");
    expect(d.model).toBe("kokoro");
    // Our own mirror is newer but matches, so loading changes nothing.
    expect(f.load()).toEqual(s);
  });

  it("does not create a missing Jing file", () => {
    const f = new SettingsFile(dir, jingPath());
    const s = f.load();
    s.voice = "Puck";
    f.save(s);
    expect(existsSync(jingPath())).toBe(false);
    expect(f.load().voice).toBe("Puck");
  });

  it("without a jingFile leaves behavior unchanged", () => {
    writeJing({ ttsSource: "local", providerVoice: "Puck" });
    const f = new SettingsFile(dir);
    const s = f.load();
    expect(s.speechSource).toBe("provider");
    expect(s.voice).toBe(DEFAULT_SETTINGS.voice);
    s.voice = "Charon";
    f.save(s);
    expect(JSON.parse(readFileSync(jingPath(), "utf8")).providerVoice).toBe("Puck");
  });
});
