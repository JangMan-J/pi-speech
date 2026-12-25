<div align="center">

<img src="assets/banner.png" alt="pi-speech —— 按住说话、语音旁白与 SSH 语音" width="100%">

**在本机或通过 SSH 用语音和 Pi 对话，并听它回答。**

[English](README.md) · **简体中文**

[功能](#功能) · [快速上手](#快速上手) · [用法](#用法) · [本地模型](#本地模型) · [工作原理](#工作原理)

</div>

`pi-speech` 是一个 [Pi](https://github.com/earendil-works/pi) 扩展，用于听写提示词、朗读回复和转写音频文件。语音合成与语音转写可以分别选用本地模型或你指定的云服务商。

使用本地模型时，音频只在你自己的机器之间处理；使用云服务商时，你提交的内容会发送给对方。需要 Node 22.19 或更高版本。按住说话要求终端能上报按键释放事件（Kitty 键盘协议）；其他终端请用 **Alt+Z** 开关听写。

## 功能

- **听写。** 轻按 **Alt+Z**，或按住“按住说话”键。本地模型支持边说边上屏；句末说 `send it` 或 `submit` 即可发送提示词。
- **朗读回复。** **摘要（Summarized）**模式在回复结束后朗读简短总结；**流式（Streaming）**模式在回合进行中实时讲述模型的推理过程。
- **指定语言和风格。** 在列表中选择摘要语言，输入 `portuguese` 或 `pt-BR` 都能匹配；还可以用 **TTS Hinting** 向摘要模型提出你自己的要求。
- **SSH 语音。** Pi 运行在服务器上，笔记本上的 `pi-speech-receiver` 负责麦克风和扬声器。
- **智能体工具。** 智能体可以使用 `speech_synthesize` 和 `speech_transcribe`，你可以直接让它朗读文本或转写音频文件。

## 快速上手

```bash
pi install npm:@jangmanj/pi-speech
```

重启 Pi，按 **Alt+S** 打开面板并选择语音模型。云服务商需要相应的 API 密钥；本地模型在面板里下载，无需密钥。然后输入：

```text
/speech Hello from Pi.
```

你应该会听到所选音色读出这句话。

<p align="center">
  <img width="720" alt="pi-speech 演示图" src="https://github.com/user-attachments/assets/8ce44098-9fac-4782-a154-4b647b4927d9">
</p>

## 用法

| 按键或命令                                     | 作用                                                |
| ---------------------------------------------- | --------------------------------------------------- |
| `Alt+S`、`/speech`                             | 打开设置面板                                        |
| `Alt+Z`、`/speech --dictate [language]`        | 开始听写，或停止并插入转写文本                      |
| `/speech <text>`                               | 朗读这段文字                                        |
| `/speech --read-aloud summary`                 | 选择 `off`、`summary`（摘要）或 `streaming`（流式） |
| `/speech --transcribe <audio-file> [language]` | 把音频文件的转写文本插入编辑器                      |
| `/speech --stop`、`/speech --replay`           | 停止播放，或重播上一条                              |
| `/speech --status`、`/speech --help`           | 查看当前设置，或列出全部命令                        |

“按住说话”键默认未设置，需在面板中绑定（如 `Alt+Space`、`F1`–`F12`、`Alt+K`）。

### 语音摘要

相关设置在面板的 **Read aloud options** 中。**Language** 指定摘要撰写和朗读所用的语言，`auto` 表示跟随回复。列表会随输入筛选，可按英文名称或语言标签匹配，也接受列表之外的标签。**TTS Hinting** 中的内容会随每次请求发给摘要模型。两项设置在摘要和流式模式下都生效，只影响朗读内容，不改变回复本身。

```text
/speech --read-aloud summary
/speech --set summary-language pt-BR
/speech --set summary-instructions When a harmless script mistake happens, just say "oops".
```

请选择支持该语言的语音模型和音色。xAI 和本地 Supertonic 模型还会收到语言提示。输入 `off` 可清除自定义要求。

### 听写

在 **Dictation options** 中可以选择实时上屏或停止后填入、设置自定义发送词、添加词汇以纠正反复出现的误听（`pie` → `Pi`），以及把口头短语映射到斜杠命令（说 `compact` 即运行 `/compact`）。**Focused pane** 把听写内容送入 Zellij 当前聚焦的窗格；不在 Zellij 中或出错时回退到 Pi。如果你的 Zellij 版本不报告聚焦窗格，就无法可靠识别 Pi 自己的窗格，请在听写前先聚焦到别的窗格。

### 通过 SSH 使用

从[发布页面](https://github.com/JangMan-J/pi-speech/releases)下载接收器，然后在笔记本上连接：

```bash
pi-speech-receiver ssh <server>
```

之后远端 Pi 的听写、按住说话和朗读都可直接使用，无需转发音频守护进程。也可以在 `/speech` 里配对一台台式机或 GPU 主机运行本地模型，音频仍留在笔记本。

要管理经转发连接的接收器，打开 **Receivers** → **Remote receiver** → **Manage over SSH**，填写运行接收器那台机器的 SSH 主机，而不是转发地址。**Install / update** 和 **Start / restart** 管理的是该机器上的 Linux systemd 用户服务；桥接地址、配对和音频路由保持不变。

## 本地模型

语音合成与语音转写各自独立地在**本地**与云服务商之间切换。本地模型直接在 `/speech` 里下载，运行在首次使用时自动获取的原生接收器中，无需 Python 环境，也无需手动配置。

**语音转写（STT）**：

| 模型                                                                                                | 覆盖与说明                                                                                               |
| --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| **Parakeet TDT 0.6B**                                                                               | `v3` 覆盖 25 种欧洲语言，另有英语 `v2`、`Ultra`、`Redux` 和 `110M`；CPU 上亚秒级整句转写，支持实时上屏。 |
| **Nemotron 3.5 ASR 0.6B**                                                                           | 真流式 transducer，覆盖 36 种语言，用于实时听写。                                                        |
| **Whisper**（`large-v3`、`large-v3 turbo`、`distil-large-v3.5`、`medium`、`small`、`base`、`tiny`） | 99 种语言，CPU（`int8`）与 GPU（`fp32`）。                                                               |
| **Canary 1B v2 与 180M Flash**                                                                      | —                                                                                                        |
| **Qwen3-ASR 0.6B**                                                                                  | 30 种语言。                                                                                              |
| **Cohere Transcribe**                                                                               | 14 种语言。                                                                                              |
| **SenseVoice**                                                                                      | —                                                                                                        |
| **Omnilingual ASR v2**                                                                              | 1,600+ 种语言。                                                                                          |
| **Dolphin**                                                                                         | —                                                                                                        |
| **Moonshine v2**                                                                                    | 轻量。                                                                                                   |

**语音合成（TTS）**：

| 模型                         | 覆盖与说明                                                                        |
| ---------------------------- | --------------------------------------------------------------------------------- |
| **Phonon 31M**               | 13 个自然英语音色，直接从 CPU 低延迟流式输出。                                    |
| **Kokoro**（`v1.1`、`v1.0`） | `v1.1` 有 103 个音色，`v1.0` 覆盖 8 种语言；CPU 或 GPU 上的多说话人音色。         |
| **Orpheus 3B**               | 8 个富有表现力的 GPU 音色，支持 `<laugh>`、`<chuckle>`、`<sigh>` 等内联声音标签。 |
| **Zonos 3 Mini**             | 44.1 kHz 音频，8 种语言；GPU 合成。                                               |
| **Qwen3-TTS 1.7B**           | 10 种语言；GPU 合成。                                                             |
| **Supertonic 3**             | 31 种语言。                                                                       |
| **Pocket TTS**               | —                                                                                 |
| **ZipVoice distill**         | —                                                                                 |
| **Matcha-TTS**               | —                                                                                 |
| **Kitten v0.8**              | —                                                                                 |
| **Piper**                    | 含 904 说话人的 LibriTTS 和 109 说话人的 VCTK 语音包。                            |

- **NVIDIA GPU 加速（Linux 与 Windows）**：直接在 `/speech` 里切换到 CUDA 12 或 CUDA 13 GPU 接收器，获得全精度转写（`fp32`/`fp16`）和重量级富表现力 TTS 模型。

## 工作原理

扩展运行在 Pi 内部。云端语音调用 OpenRouter、xAI、OpenAI、Groq、Together、Mistral、DeepInfra 或任何 OpenAI 兼容服务器。本地模型运行在 Rust 编写的原生接收器中，首次使用时从 GitHub 发布版下载，不需要 Python 环境。

**摘要**模式默认让生成回复的模型在同一回合内写出摘要，不额外调用模型，也不在会话里留下多余内容；也可以另选一个 Pi 模型。**流式**模式使用单独的 Pi 模型，边接收推理内容边总结。第一段摘要会尽早发出；某段摘要播放期间，推理内容继续积累，下一段一次性概括。**Length** 决定每段摘要的长度。摘要会略过代码块、表格和文件路径。

### 与 Jing 的 Zellij 侧边栏共享设置

Jing 的语音设置窗格把 TTS/STT 的来源、模型和音色保存到 `$XDG_CONFIG_HOME/zellij/pi-speech.json`（默认 `~/.config/zellij/pi-speech.json`），并以 Pi Speech 的 `<agent dir>/pi-speech/settings.json` 作为回退。如果 Zellij 文件存在且比 Pi Speech 自己的设置文件更新，Pi Speech 会在加载时导入它，并在保存时把选择镜像回去。Pi Speech 从不创建 Zellij 文件。

| Jing 键            | Pi Speech 设置                            |
| ------------------ | ----------------------------------------- |
| `ttsSource`        | `speechSource`                            |
| `sttSource`        | `transcriptionSource`                     |
| `model`            | `localSpeechModel`                        |
| `voice`            | `localSpeechVoice`                        |
| `sttModel`         | `localTranscriptionModel`                 |
| `providerTtsModel` | `speechModel`                             |
| `providerVoice`    | `voice`                                   |
| `providerSttModel` | `transcriptionModel`                      |
| `url`              | 不导入；使用配对或 `PI_SPEECH_BRIDGE_URL` |

Jing 插件的 `speech_url` 和 `speech_token_file` 覆盖项分别对应 `PI_SPEECH_BRIDGE_URL` 和 `PI_SPEECH_BRIDGE_TOKEN_FILE`。如果 xAI 拉取不到音色列表，会回退到 `eve`、`ara`、`leo`、`rex` 和 `sal`。

## 从源码构建

扩展需要 Node 22.19 或更高版本。`pi -e .` 会把当前代码目录加载到 Pi 中。

```bash
git clone https://github.com/JangMan-J/pi-speech.git
cd pi-speech
npm ci
npm run check
pi -e .
```

构建接收器需要 Rust 工具链；Linux 上还需要 ALSA 开发库（`libasound2-dev`）。

```bash
cd receiver
cargo test --release
cargo build --release
```

---

<div align="center">

[发布版本](https://github.com/JangMan-J/pi-speech/releases) · [问题反馈](https://github.com/JangMan-J/pi-speech/issues) · [MIT 许可证](LICENSE)

OpenRouter 集成、计价、选择器、播放和音频历史派生自 DT Mirizzi 的 [pi-openrouter-multimodal](https://github.com/dtmirizzi/pi-openrouter-multimodal)，同为 MIT 许可证。

<img src="assets/icon.png" alt="pi-speech 圆球图标" width="56">

</div>
