<p align="center">
  <img src="branding/voxstage-animated.svg" alt="VoxStage — logo animada" width="180" height="172" />
</p>
<p align="center">
  <strong>Karaokê no seu palco. Windows, Android e Google TV.</strong>
</p>
<p align="center">
  <a href="https://github.com/kaua0f0m/VoxStage/releases/latest">Baixar a versão mais recente</a>
  · <a href="CHANGELOG.md">Novidades</a>
</p>

# VoxStage

Local karaoke for Windows, Android phones and Android / Google TV. The same
Android application detects a TV and adapts its interface and remote controls.

# Features

Plataformas
- [x] Aplicativo portátil para Windows.
- [x] Aplicativo para Android.
- [x] Suporte a Android TV e Google TV, com navegação pelo controle remoto.
- [x] Interface em português e inglês.

Biblioteca e reprodução
- [x] Importação de músicas e arquivos de áudio locais.
- [x] Reprodução de músicas completas ou separadas em instrumental, vocais principais e backing vocals.
- [x] Controle independente do volume de cada faixa; músicas completas usam um único controle de volume.
- [x] Busca na biblioteca, favoritos e músicas recentes.
- [x] Edição de título, artista, capa e fundo.
- [x] Exclusão e ocultação de músicas da biblioteca.
- [x] Busca de capas, com aplicação como capa, fundo ou ambos.
- [x] Imagens e vídeos sem áudio como fundo da apresentação.
- [x] Reprodução, pausa, avanço, retrocesso e seleção da posição na música.
- [x] Exibição do nome completo de arquivos em um overlay no Android.

Letras e apresentação
- [x] Busca de letras pelo LRCLIB.
- [x] Letras palavra por palavra pelo lrc.red (experimental, opcional; no máximo 1 consulta por minuto, com cache local).
- [x] Inserção e edição de letras, incluindo letras sincronizadas em LRC.
- [x] Sincronização manual por linha e por palavra.
- [x] Sincronização automática com IA local (Whisper), palavra por palavra e offline. O modelo (~145 MB) é baixado uma única vez, na primeira sincronização.
- [x] Ajustes de tempo e duração das linhas.
- [x] Destaque da linha e da palavra em reprodução.
- [x] Exibição de letras de backing vocals. (mediante calibração)
- [x] Marcação de pausas vocais e indicação do tempo restante. (mediante calibração)
- [x] Censura de palavras selecionadas, com tratamento visual e silenciamento dos vocais.
- [x] Modo de apresentação em tela cheia.
- [x] Botões para ocultar os controles e sair da apresentação.
- [x] Ocultação automática dos controles no PC após cinco segundos sem movimento, preservando sua exibição enquanto o mouse estiver sobre eles.
- [x] Personalização de cores, tamanho das letras e aparência da apresentação.
- [x] Retorno de voz com efeitos de estúdio (reverb, eco, presença e compressão) e predefinições: PC, Android, Google TV e Meta Quest.

Downloads e processamento
- [x] Busca no YouTube Music, com opção de incluir resultados do YouTube.
- [x] Importação por link do YouTube.
- [x] Download de áudio com yt-dlp integrado.
- [x] Download de vídeos no Windows.
- [x] Separação na nuvem pelo MVSEP usando a chave API do usuário.
- [x] Separação pelo MVSEP de músicas completas já salvas na biblioteca.
- [x] Orientações para obter e cadastrar uma chave MVSEP.
- [x] Tela de envios e processamentos em progresso, permitindo sair do formulário e voltar depois.
- [x] Notificações de processamento no Android.

Celular, computador e TV
- [x] Conexão entre dispositivos na mesma rede por QR code ou link.
- [x] Conexão por endereço + código de 6 dígitos (Android, Google TV e Meta Quest), sem câmera.
- [x] Leitura de QR code pela câmera ou por uma imagem no Android.
- [x] Controle remoto da reprodução pelo celular.
- [x] Envio de músicas do Android para o computador ou a TV.
- [x] Transferência de músicas do computador para o Android.
- [x] Envio da chave MVSEP do Android para a TV.
- [x] Configuração inicial da TV pela tela de conexão ao celular.
- [x] Fila de pedidos com aceitação automática de músicas já disponíveis.
- [x] Transferência automática quando a música existe apenas no celular.
- [x] Aprovação para pedidos de músicas ausentes nos dois dispositivos, que podem exigir processamento e gastar créditos.

Meta Quest 3S (VR 360°)
- [x] Palco em arena circular: a plateia, os telões e as luzes cercam você em 360°.
- [x] Letra karaokê com destaque palavra por palavra, backing vocals e contagem antes das entradas, repetida nos telões da arena.
- [x] Letra que acompanha o olhar (ou fixa à frente) e menu flutuante operado com controles ou com as mãos.
- [x] Stems com volume independente; a voz guia liga/desliga no botão B.
- [x] Coro 3D: os backing vocals soam atrás de você no palco.
- [x] Fundos 2:1 (foto ou vídeo 360°) da música viram o mundo ao seu redor.
- [x] Realidade mista: letras na sua sala e luzes coloridas projetadas no chão e nas paredes (Space Setup).
- [x] Microfone do óculos anima a plateia e mostra a nota cantada.

## Sobre o projeto

Criado por [kaua0f0m](https://github.com/kaua0f0m) e [Will](https://github.com/willzmkv).

O VoxStage foi inteiramente vibecodeado. Pull requests são bem-vindos se você
tiver uma ideia para melhorar o projeto — vibecodeada ou não.

## Structure

| Path | Purpose |
| --- | --- |
| Root HTML/JS/CSS | Shared player, lyrics editor, import UI and phone remote |
| server.py | Windows library, downloads, MVSep and LAN transfers on port 8000 |
| native-app/src-tauri/src | Native Rust host and Android service bridge |
| native-app/src-tauri/gen/android | Android project with custom Kotlin integrations |
| native-app/scripts | Development, builds, packaging and logo generation |
| native-app/assets, branding, fonts | Icons, logos and locally bundled Nunito |

The Android project is committed despite its `gen` name: it contains the camera,
media notification and yt-dlp integrations. Do not regenerate it with `android
init` over these customizations. Machine paths are regenerated by
`prepare-android.mjs`, not committed.

## Development (Windows)

Install Node.js, Rust with the MSVC toolchain / C++ Build Tools, and Python 3.13.
Then, from this folder:

```powershell
npm ci --prefix native-app
py -3.13 -m pip install -r requirements-build.txt
npm run dev
```

Windows playback uses WebView2. Track separation uses MVSEP on every platform;
ready audio files can also be imported without separation.

## Build Windows

```powershell
npm run build:windows
```

Output: `releases/V2.2.1/VoxStage-2.2.1-Windows-x64.zip`. Extract the full folder and
open `VoxStage.exe` or `Abrir VoxStage.vbs`. The server runs without a terminal.
Node and Python are included in this portable package. The packager needs the
Node distribution's LICENSE beside node.exe; `VOXSTAGE_NODE_LICENSE` can override
that path. `VOXSTAGE_FFMPEG` can select an existing FFmpeg executable; otherwise
imageio-ffmpeg supplies it.

## Build Android / Google TV

Install Android Studio / JDK, SDK platform 37, build tools 36.0.0 and NDK
27.2.12479018. Set JAVA_HOME, ANDROID_HOME and NDK_HOME if using nondefault paths.

```powershell
npm run build:android
```

Builds target ARM64 only, for both Android phones and Google TV.
Public release: `releases/V2.2.1/VoxStage-2.2.1-Android-GoogleTV-ARM64.apk`.
Output: `native-app/src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release.apk`.

The current release signing configuration uses the developer's local debug key.
Keys are not in this repository. Keep your existing key to update installed
builds without uninstalling; configure your own release signing before store
publication.

## Meta Quest 3S (VR)

The VR stage lives in `vr/` (WebXR + three.js) and is served by the Windows host.
WebXR needs HTTPS, so `server.py` also listens on port 8443 with a self-signed
certificate generated by `vr_tls.py` (stored in `<data>/.vr-tls/`, ignored by Git).

1. Open VoxStage on the PC → **Conectar celular**. The **Meta Quest** box shows
   `https://<PC-IP>:8443/vr/` and a 6-digit code.
2. On the Quest (same Wi-Fi), open that address in the Meta Quest Browser. The
   first time, accept the certificate warning (Advanced → Proceed).
3. Type the code, pick a song and tap **Entrar no palco (VR)** or **Realidade mista**.

Controls: trigger/pinch clicks the menu · A play/pause · B guide vocal on/off ·
grip or X shows/hides the menu · Y recenters · right stick snap-turns · left
stick seeks ±5 s. Allow the Windows firewall prompt for Python on private networks.
`VOXSTAGE_VR=0` disables the HTTPS listener; `VOXSTAGE_VR_PORT` changes its port.
Without a PC, the page still offers a built-in demo song.

## Branding

The Nunito font and its OFL license are bundled in `fonts/`. To regenerate PNG,
SVG, ICO and Android assets:

```powershell
npm install
npx playwright install chromium
npm run brand
```

## Private data

Songs, keys, downloaded files, models, dependencies and compiled binaries are
ignored by Git. Development data lives in `native-app/dev-data/`; portable
Windows uses an existing native library beside the project or the application
data directory. `VOXSTAGE_DATA_DIR` can select another library. Android data
stays in app storage; uninstalling removes it.

See `MIGRACAO.md` for moving this local workspace. Online services require the
user's own connection and MVSep key. See `THIRD_PARTY_NOTICES.md` for bundled
dependencies. Choose a project license before offering permission to reuse the
VoxStage code; third-party licenses remain applicable.
