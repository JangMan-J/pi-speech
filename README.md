<div align="center">

<img src="assets/banner.png" alt="pi-speech — push-to-talk, spoken narration and voice over SSH" width="100%">

**Talk to Pi and hear it answer, on one machine or over SSH.**

**English** · [简体中文](README.zh-CN.md)

[What it does](#what-it-does) · [Get started](#get-started) · [Usage](#usage) · [Local models](#local-models) · [How it works](#how-it-works)

</div>

`pi-speech` is a [Pi](https://github.com/earendil-works/pi) extension for dictating prompts, hearing replies and transcribing audio files. Speech and transcription each run either on a local model or with a cloud provider that you choose.

Local models keep audio on your machines; cloud providers receive what you send them. It needs Node 22.19 or newer. Push-to-talk needs a terminal that reports key releases (the Kitty keyboard protocol); elsewhere, toggle dictation with **Alt+Z**.

## What it does

- **Dictation.** Tap **Alt+Z** or hold a push-to-talk key. Local models can type as you speak; saying `send it` or `submit` sends the prompt.
- **Spoken replies.** **Summarized** reads a short wrap-up when a reply finishes. **Streaming** narrates the model's reasoning while the turn is still running.
- **Your language and style.** Pick a summary language from a list that matches `portuguese` or `pt-BR`, and give the summarizer your own notes with **TTS Hinting**.
- **Voice over SSH.** Pi runs on the server while `pi-speech-receiver` on your laptop handles the microphone and speakers.
- **Agent tools.** The agent gets `speech_synthesize` and `speech_transcribe`, so you can ask it to read text aloud or transcribe an audio file.

## Get started

```bash
pi install npm:@jangmanj/pi-speech
```

Restart Pi, press **Alt+S** to open the panel and choose a speech model. A cloud provider needs its API key; a local model downloads from the panel and needs none. Then type:

```text
/speech Hello from Pi.
```

You should hear the sentence in the selected voice.

<p align="center">
  <img width="720" alt="pi-speech demo" src="https://github.com/user-attachments/assets/8ce44098-9fac-4782-a154-4b647b4927d9">
</p>

## Usage

| Key or command                                 | What it does                                       |
| ---------------------------------------------- | -------------------------------------------------- |
| `Alt+S`, `/speech`                             | Open the settings panel                            |
| `Alt+Z`, `/speech --dictate [language]`        | Start dictation, or stop and insert the transcript |
| `/speech <text>`                               | Speak the text                                     |
| `/speech --read-aloud summary`                 | Choose `off`, `summary` or `streaming`             |
| `/speech --transcribe <audio-file> [language]` | Insert a file's transcript into the editor         |
| `/speech --stop`, `/speech --replay`           | Stop playback, or play the last message again      |
| `/speech --status`, `/speech --help`           | Show the current settings, or every command        |

The push-to-talk key is unset until you bind one in the panel (`Alt+Space`, `F1`–`F12`, `Alt+K` and others).

### Spoken summaries

**Read aloud options** in the panel holds these settings. **Language** sets the language summaries are written and spoken in; `auto` follows the reply. The list matches as you type, by English name or tag, and also takes a tag that is not listed. **TTS Hinting** is sent to the summarizer with every request. Both apply to Summarized and Streaming, and change only what is spoken, not the reply.

```text
/speech --read-aloud summary
/speech --set summary-language pt-BR
/speech --set summary-instructions When a harmless script mistake happens, just say "oops".
```

Pick a speech model and voice that speak the language you choose. xAI and the local Supertonic model are also told the language. Enter `off` to clear the instructions.

### Dictation

In **Dictation options** you can choose live typing or fill-on-stop, set your own submit word, add vocabulary for recurring mishearings (`pie` → `Pi`) and map spoken phrases to slash commands (`compact` runs `/compact`). **Focused pane** sends dictation to the focused Zellij pane, falling back to Pi outside Zellij or on errors. Zellij versions that do not report the focused pane cannot reliably detect Pi's own pane, so focus another pane before dictating.

### Over SSH

Get the receiver from the [releases page](https://github.com/JangMan-J/pi-speech/releases) and connect from your laptop:

```bash
pi-speech-receiver ssh <server>
```

Dictation, push-to-talk and read-aloud then work from the remote Pi without forwarding audio daemons. You can also pair a desktop or GPU host from `/speech` to run local models there while audio stays on your laptop.

To manage a forwarded receiver, open **Receivers** → **Remote receiver** → **Manage over SSH** and enter the SSH host of the machine running it, not the address of the forward. **Install / update** and **Start / restart** manage its Linux systemd user service; the bridge address, pairing and audio routes stay as they are.

## Local models

Speech and transcription each switch independently between **Local** and cloud providers. Local models download right from `/speech` and run in a native receiver fetched automatically on first use, with no Python environments or manual setup.

**Transcription (STT)**:

| Model                                                                                              | Coverage and notes                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Parakeet TDT 0.6B**                                                                              | `v3` across 25 European languages, plus English `v2`, `Ultra`, `Redux`, and `110M`; sub-second sentence transcription on CPU with live typing. |
| **Nemotron 3.5 ASR 0.6B**                                                                          | True-streaming transducer across 36 languages for live dictation.                                                                              |
| **Whisper** (`large-v3`, `large-v3 turbo`, `distil-large-v3.5`, `medium`, `small`, `base`, `tiny`) | 99-language coverage on CPU (`int8`) and GPU (`fp32`).                                                                                         |
| **Canary 1B v2 & 180M Flash**                                                                      | —                                                                                                                                              |
| **Qwen3-ASR 0.6B**                                                                                 | 30 languages.                                                                                                                                  |
| **Cohere Transcribe**                                                                              | 14 languages.                                                                                                                                  |
| **SenseVoice**                                                                                     | —                                                                                                                                              |
| **Omnilingual ASR v2**                                                                             | 1,600+ languages.                                                                                                                              |
| **Dolphin**                                                                                        | —                                                                                                                                              |
| **Moonshine v2**                                                                                   | Lightweight.                                                                                                                                   |

**Speech (TTS)**:

| Model                       | Coverage and notes                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| **Phonon 31M**              | 13 natural English voices that stream straight from the CPU with low latency.             |
| **Kokoro** (`v1.1`, `v1.0`) | `v1.1` with 103 voices, `v1.0` across 8 languages; multi-speaker voices on CPU or GPU.    |
| **Orpheus 3B**              | 8 expressive GPU voices with inline vocal tags like `<laugh>`, `<chuckle>`, and `<sigh>`. |
| **Zonos 3 Mini**            | 44.1 kHz audio, 8 languages; GPU synthesis.                                               |
| **Qwen3-TTS 1.7B**          | 10 languages; GPU synthesis.                                                              |
| **Supertonic 3**            | 31 languages.                                                                             |
| **Pocket TTS**              | —                                                                                         |
| **ZipVoice distill**        | —                                                                                         |
| **Matcha-TTS**              | —                                                                                         |
| **Kitten v0.8**             | —                                                                                         |
| **Piper**                   | Including 904-speaker LibriTTS and 109-speaker VCTK packs.                                |

- **NVIDIA GPU acceleration (Linux & Windows)**: Switch to the CUDA 12 or CUDA 13 GPU receiver right from `/speech` for full-precision transcription (`fp32`/`fp16`) and heavyweight expressive TTS models.

## How it works

The extension runs inside Pi. For cloud speech it calls OpenRouter, xAI, OpenAI, Groq, Together, Mistral, DeepInfra or any OpenAI-compatible server. Local models run in a native Rust receiver, fetched from the GitHub release on first use, with no Python environment.

**Summarized** mode by default asks the reply's own model for the summary in the same turn, with no extra model call and nothing extra left in your session; you can pick another Pi model instead. **Streaming** uses a separate Pi model and reads the reasoning as it streams, gathering more of it before each summary at a longer **Length**. It paces the summary length to how fast the active model thinks, and crossfades when narration catches up. Code blocks, tables and file paths are left out of summaries.

### Sharing settings with Jing's Zellij sidebar

Jing's speech-settings pane saves TTS/STT source, model, and voice to `$XDG_CONFIG_HOME/zellij/pi-speech.json` (default `~/.config/zellij/pi-speech.json`). It reads Pi Speech's `<agent dir>/pi-speech/settings.json` as a fallback. If the Zellij file exists, Pi Speech imports it at load when it is newer than its own settings file, and mirrors saved choices back on save. Pi Speech never creates the Zellij file.

| Jing key           | Pi Speech setting                                   |
| ------------------ | --------------------------------------------------- |
| `ttsSource`        | `speechSource`                                      |
| `sttSource`        | `transcriptionSource`                               |
| `model`            | `localSpeechModel`                                  |
| `voice`            | `localSpeechVoice`                                  |
| `sttModel`         | `localTranscriptionModel`                           |
| `providerTtsModel` | `speechModel`                                       |
| `providerVoice`    | `voice`                                             |
| `providerSttModel` | `transcriptionModel`                                |
| `url`              | Not imported; use Pairing or `PI_SPEECH_BRIDGE_URL` |

Jing plugin overrides `speech_url` and `speech_token_file` correspond to `PI_SPEECH_BRIDGE_URL` and `PI_SPEECH_BRIDGE_TOKEN_FILE`. If xAI cannot fetch its voice list, it falls back to `eve`, `ara`, `leo`, `rex`, and `sal`.

## Build from source

The extension needs Node 22.19 or newer. `pi -e .` loads the checkout into Pi.

```bash
git clone https://github.com/JangMan-J/pi-speech.git
cd pi-speech
npm ci
npm run check
pi -e .
```

The receiver needs a Rust toolchain, and on Linux the ALSA development library (`libasound2-dev`).

```bash
cd receiver
cargo test --release
cargo build --release
```

---

<div align="center">

[Releases](https://github.com/JangMan-J/pi-speech/releases) · [Issues](https://github.com/JangMan-J/pi-speech/issues) · [MIT License](LICENSE)

OpenRouter integration, pricing, picker, playback and audio history are derived from [pi-openrouter-multimodal](https://github.com/dtmirizzi/pi-openrouter-multimodal) by DT Mirizzi, also MIT.

<img src="assets/icon.png" alt="pi-speech orb" width="56">

</div>
