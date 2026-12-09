# Changelog

## Novidades da 2.2.1

- **Sync em dois níveis:** o **Básico** mostra só a letra e um botão de **Sincronizar automaticamente**, que roda no próprio aparelho (IA local no PC, alinhador acústico no Android e na TV). O **Avançado** reúne a marcação manual por voz, por linha ou palavra por palavra, correção de linhas, silêncios e censura.
- **Guia de uso novo:** índice de assuntos ao lado e um tópico por vez (no celular, lista e depois o tópico), com textos mais curtos e atualizados, incluindo retorno de voz, palco em VR e sync.
- **Vídeos de fundo:** pausam junto com a música e agora respeitam o desfoque do fundo.
- **Sombra da letra em vez de brilho:** a sombra se adapta ao fundo para a letra ficar legível em imagens e vídeos claros.
- **Palco mais simples:** saiu o X que parava tudo, no palco e na barra de baixo; **Minimizar** é o botão do canto superior direito.
- Correção: uma sincronização automática que terminava depois de você abrir outra música no editor gravava a letra na música errada.

## Novidades da 2.2

Criado por kaua0f0m e Will. Esta versão junta a 2.1 do Will com o palco em VR.

- **Palco 3D para Meta Quest (VR 360°)**, aberto pelo navegador do Quest e servido pelo PC. Você canta no centro de uma arena com a plateia em volta toda, com letra palavra por palavra no painel e nos telões, mixer de stems, fundos 360° (foto ou vídeo 2:1 da música) e realidade mista, que projeta luzes coloridas no chão e nas paredes da sua sala. Leia o QR do PC com o Quest: a página detecta o óculos e oferece um botão grande para entrar no palco, já conectado.
- **Sincronização automática com IA (Whisper) muito mais precisa.** Ela não pula mais versos repetidos e não se perde em notas longas e silêncios. Num teste com letra de referência, o erro médio por linha caiu de 3,3 s para 0,8 s, levando cerca de 1 a 1,5 min por música. O modelo de IA (~145 MB) é baixado uma única vez, na primeira sincronização, mediante confirmação. Backing e Voz 2 são unificados na Voz 1 antes de sincronizar.
- **Retorno de voz com efeitos de estúdio** (reverb, eco, presença e compressão) agora também no Android, Google TV e no palco VR. No Android ele roda nativo, com baixa latência.
- **Conectar com código:** Android, Google TV e Quest se conectam ao PC digitando o endereço e um código de 6 dígitos, sem câmera. O painel de conexão do PC foi simplificado.
- **Letras palavra por palavra do lrc.red** (experimental e opcional, em Configurações → Nuvem), com limite de uma consulta por minuto e sempre por pedido seu.
- **Tela cheia no palco:** novo botão e F11 usando a tela cheia nativa da janela, sem o travamento do mouse. O palco continua abrindo em janela, e Minimizar sai do palco mantendo a música tocando.
- Créditos e atribuições com links para cada projeto usado.
- Correções: o servidor HTTPS gera um certificado próprio em cada PC (a chave que tinha sido publicada foi removida); o microfone pelo celular exige a sessão do PC; arquivos que faltavam nos pacotes Android e Windows foram incluídos; o botão Auto-Sincronizar do editor de sync volta a aplicar os tempos.

## Novidades da 2.1.0

- **Sincronização Automática com IA Local (Whisper AI)**:
  - Alinhamento automático inteligente de letras com precisão no nível de palavras (*word-level timing*), sem depender do MVSEP e 100% offline.
  - Modelo Whisper neural integrado localmente com resolução acústica fonema por fonema.
  - Barra de progresso visual em tempo real integrada à interface com estilo monocromático nativo.
  - Suporte completo a músicas personalizadas, geradas por IA (Suno, Udio) ou sem correspondência no catálogo online.
- **Retorno de Voz em Tempo Real com Efeitos de Estúdio**:
  - Novo recurso de monitoramento vocal para ouvir a própria voz ao cantar.
  - Processador de áudio com Reverb de estúdio (convolução estéreo), Delay/Eco sutil e presença vocal (equalização paramétrica e compressão).
  - Controle de volume independente do microfone e botão de alternância rápida na HUD do palco.
- **Correções Críticas**:
  - Correção do travamento de mouse no Windows em tela cheia na sincronização manual.
  - Correção na resolução de URLs de mídia para evitar erros de leitura de áudio.
  - Resolução definitiva de erros de propriedades indefinidas de tempos de versos no reprodutor.

## Novidades da 2.0

- Interface renovada para cada plataforma: biblioteca e fila lateral no PC, navegação inferior no Android e menus adaptados ao controle remoto na TV. Adição de músicas guiada, configurações reorganizadas e pareamento com mais espaço.
- Editor com Voz 1, Voz 2 e Backing independentes: editar ou sincronizar uma voz preserva as demais. Letras com () e [] podem ser separadas automaticamente entre as vozes.
- Duetos com uma única linha e ponto em gradiente nas palavras compartilhadas. Falas diferentes da segunda voz ficam separadas, sem deslocar a letra principal.
- Sincronização manual com início e fim das frases, intervalos entre trechos, marcação de palavras com hífen e cancelamento que preserva os tempos existentes. Censura organizada por voz.
- Capas pelo Apple/iTunes, Cover Art Archive sob demanda e miniaturas do YouTube. Busca pelo título, reaproveitamento de resultados e aplicação automática da miniatura da música escolhida, preservando capas manuais.
- Exportação de músicas individuais ou da biblioteca em .voxstage.zip, com áudio, imagens, letras e sincronização. Importação com prévia e restauração opcional de preferências.
- Fila editável e continuação pela ordem da biblioteca; filtros de letras prontas, favoritas e músicas ocultas. Opção de baixar o vídeo junto da música e remoção de anexos adicionados por engano.
- Palco com controles compactos, fontes e cores personalizáveis, ocultamento manual independente do mouse e cursor oculto após cinco segundos de inatividade. Na TV, navegação por setas revisada, retorno de foco ao fechar menus e play direto no palco.
- Introdução guiada e Guia de uso com ajuda sobre sincronização, pontuação, conexão entre aparelhos e erros comuns. A TV abre diretamente na conexão com o celular.
- O processamento local de separação e alinhamento foi removido. A separação usa MVSEP; músicas completas e faixas já separadas continuam funcionando sem processamento.

O YouTube ainda pode exigir confirmação de robô em algumas redes. Na pontuação, fones de ouvido ajudam a evitar que o som da música encubra a voz ou seja contado como canto.

Essa é a última versão em que eu (kaua0f0m) estarei trabalhando, por um tempo. Minha assinatura grátis do Codex acabou, e eu não consigo atualizar o app sem ela. Meu bom colega [willzmkv](https://github.com/willzmkv) estará trabalhando em futuras atualizações com novas features, como um sistema de sincronia automatizada (usando processamento local, coisa que eu não conseguia fazer) e o playback do próprio microfone com reverb. Uma versão para Linux também está nos planos, mas sem garantia.

## Novidades da 1.1.2

- Busca de capas com recuperação de falhas de conexão, cache, proteção contra buscas duplicadas e espera indicada quando o serviço estiver indisponível.
- Extrator do YouTube atualizado no Windows, Android e Google TV para acompanhar as mudanças do serviço.
- Menos consultas repetidas: artista e álbum vêm da busca do YouTube Music, sem abrir cada resultado; pesquisas recentes são reaproveitadas e o download começa sem uma consulta extra de metadados.
- Requisições espaçadas e pausa temporária quando o YouTube pede confirmação de robô, evitando tentativas em sequência. Alguns bloqueios por rede ainda podem exigir aguardar, trocar de rede ou importar o áudio de outra forma.

## Novidades da 1.1.1

- Pontuação mais compacta no Android em paisagem, com controles ocultos ao começar e acesso rápido para mostrá-los novamente. Tocar na letra com os controles ocultos pausa ou continua a música.
- Motor JavaScript integrado no Android/Google TV para os desafios do YouTube, com recuperação de falhas e tentativas alternativas. Bloqueios por aparelho ou rede ainda podem exigir importar o áudio de outra forma.
- Filtro do microfone de −80 a −6 dB, ajustável durante o canto, com indicação do nível captado e recomendação de fones para reduzir o vazamento da música.

**Sobre a experiência no celular:** peço desculpas pelas dificuldades com a pontuação. Estes ajustes ajudaram, mas ainda não posso garantir uma experiência tão boa quanto no PC/TV. Recomendo fones de ouvido; o som dos alto-falantes pode encobrir sua voz ou contar como canto.

## Novidades da 1.1

- Pontuação de canto com notas sustentadas, microfone local, referências por ambos os vocais ou pelas três trilhas, início automático da música e histórico local.
- Pontos cumulativos: 1.000 por nota acertada, sem perder pontos. Estrelas em 9/18/27/36/45%; cinco estrelas douradas em 55%.
- Velocidade de 0,75× a 1,25× e tom de −4 a +4 semitons em tempo real, com letras e pontuação acompanhando os ajustes.
- Celular conectado como microfone do PC/TV, além da captura nativa no Android. Essa integração ainda precisa de avaliação em aparelhos físicos.
- Faixa de notas adaptada ao Android vertical/horizontal e à TV, com letras opcionais e controles compactos.
- Preenchimento automático pelo YouTube, correções de metadados do YouTube Music, melhor reconhecimento do instrumental no MVSEP e botão Acoplar arquivos.
- Busca automática de letras com recuperação de falhas temporárias; pausas instrumentais preservam o texto e respeitam a sincronização dos trechos cantados.
- Aba Sobre com logo, versão, autor, inspiração e atribuições; links abrem o navegador e as configurações ficam mais organizadas.

## 1.0.2

Primeira versão pública para Windows, Android e Google TV.

- Controles rápidos para sair e ocultar a apresentação; melhorias na censura em tela cheia.
- Aceitação automática de músicas disponíveis e transferência entre celular, PC e TV.
- Tela de envios em andamento e notificações de processamento no Android.
- Configurações em abas verticais e melhorias no pareamento, na biblioteca e nos textos da interface.
