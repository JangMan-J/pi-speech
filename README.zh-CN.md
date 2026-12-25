<p align="center">
  <img src="assets/banner.png" alt="pi-speech —— 按住说话 · 边想边听 · SSH 语音" />
</p>

<p align="center">
  <strong>那么……准备好开口了吗？</strong>
</p>

<div align="center">

[English](README.md) · **简体中文**

</div>

```bash
pi install npm:@jangmanj/pi-speech
```

<p align="center">
  <img width="720" alt="pi-speech 演示图" src="https://github.com/user-attachments/assets/8ce44098-9fac-4782-a154-4b647b4927d9" />
</p>

用按住说话（push-to-talk）和本地模型解放双手与 Pi 对话，SSH 远端也可以；回合还在进行时，就能实时听到模型推理的语音旁白。按 **Alt+S**（`/speech`）打开面板，轻按 **Alt+Z** 切换听写，或绑定一个**按住说话**键（`Alt+Space`、`F1`–`F12`、`Alt+K` 等）。

## 听写与按住说话

- **按住说话或轻按切换**：像对讲机一样按住 PTT 键，说完松开；或轻按 **Alt+Z** 开始与停止。
- **实时上屏或停止后填入**：用本地模型时，边说边把文字直接送入编辑器；也可以停止后一次性插入完整转写文本。
- **免提发送与命令**：提示词结尾说 "send it" 或 "submit"（或你自己的触发短语）立即发送。单独说 "compact" 运行 `/compact`，也可以把短语映射到任意斜杠命令。
- **重定向**：在听写选项里选择 Focused pane（聚焦窗格），把听写送入 Zellij 当前聚焦的窗格。不在 Zellij 中或出错时回退到 Pi。不报告聚焦窗格的 Zellij 版本无法可靠识别 Pi 自己的窗格；听写前请先聚焦到别的窗格。
- **自定义词汇**：纠正反复出现的误听（`pie` → `Pi`），并为项目术语和工具名保留精确大小写。
- **实时频谱可视化**：录音或朗读时，编辑器上方可显示一个跟随主题的音频可视化器（可选）。

## SSH 语音与跨机器分工

- **Pi 在服务器，音频在笔记本**：用 `pi-speech-receiver ssh <server>` 连接（二进制在 [releases 页面](https://github.com/JangMan-J/pi-speech/releases)）。Pi 留在远端主机，笔记本负责麦克风和扬声器，听写、按住说话和朗读因此都能跨 SSH 工作，无需转发音频守护进程。
- **卸载重模型**：在 `/speech` 里配对一台台式机或 GPU 主机，把本地模型放到另一台机器上跑，音频仍留在笔记本。
- **管理转发过来的接收器**：打开 `/speech` → **Receivers** → **Remote receiver** → **Manage over SSH**。输入运行接收器那台机器的 SSH 主机，而不是转发地址。然后选择 **Install / update** 或 **Start / restart**。Pi 会在面板里请求 SSH 认证和确认。这管理的是 Linux 上 `pi-speech-receiver` 的 systemd 用户服务，不改动桥接地址、配对或音频路由。

## 回合中实时旁白与语音摘要

智能体花一分钟思考、调用工具时，不必盯着终端：让 Pi 边做边讲给你听：

- **流式（回合中）**：用一个独立的 Pi 模型，在回合中实时总结并朗读当前模型的思考；摘要长度跟随模型思考速度调节，旁白追上进度时干净地交叉淡化。
- **摘要（回合结束）**：回复结束后朗读一段简短的语音总结，跳过原始代码块、Markdown 表格和文件路径。默认在同一回合内完成，不额外调用模型，也不在会话里留下多余内容；也可以另选一个 Pi 模型。

在 `/speech` 的 **Read aloud** 中填写 **TTS Hinting**，或运行 `/speech --set summary-instructions 无关紧要的脚本小错只说一声“哎呀”`，即可告诉摘要模型你希望它怎么说（`off` 清除）。两种模式都适用，只影响朗读内容，不影响回复本身。

其中的 **Language**（或 `/speech --set summary-language de`，`auto` 清除）让摘要用指定语言撰写和朗读。请选择支持该语言的语音模型和语音。xAI 和本地 Supertonic 还会收到语言提示。

配合按住说话和 "send it"，你可以给 Pi 下达提示词后离开键盘，用耳朵跟进整个回合。

## 免费本地模型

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

## 与 Jing 的 Zellij 侧边栏共享设置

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

## 云服务商与智能体工具

本地模型不需要密钥。想用云端音色或模型时，可选 OpenRouter、xAI、OpenAI、Groq、Together、Mistral、DeepInfra，或任何 OpenAI 兼容服务器。

智能体还会获得 `speech_synthesize` 和 `speech_transcribe` 工具，你可以直接让 Pi 朗读文本或转写音频文件。

## 许可证

MIT；见 [LICENSE](LICENSE)。OpenRouter 集成、计价、选择器、播放和音频历史派生自 DT Mirizzi 的 [pi-openrouter-multimodal](https://github.com/dtmirizzi/pi-openrouter-multimodal)，同为 MIT 许可证。

<p align="center">
  <img src="assets/icon.png" alt="pi-speech 圆球图标" width="56" />
</p>
