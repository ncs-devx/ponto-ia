# Ponto IA

Uma central de IA para Windows. A janela própria reúne PowerShell, ChatGPT, Claude, Gemini, atalhos e métricas no mesmo espaço.

## Abrir

1. Se você baixou o ZIP, extraia todos os arquivos.
2. Abra **Ponto IA.exe** ou **Abrir Ponto IA.cmd**. A janela do aplicativo inicia o seu servidor local e mostra os painéis juntos.
3. Clique em **Conexões**. Use **Instalar** para os clientes que estiverem faltando. Depois clique em **Entrar** e siga o login oficial de cada serviço. Volte à central e clique em **Atualizar status**.

O botão **Janela ↗** abre a janela própria a partir do painel web. A janela usa o [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) quando ele está instalado. A abertura dos sites oficiais e o login nas contas podem usar o navegador padrão.

O servidor local usa o Node.js 22 ou mais recente. Se o Node.js estiver disponível junto do Codex no Windows, o iniciador pode reaproveitá-lo. Se faltar, instale a [versão LTS do Node.js](https://nodejs.org/).

O iniciador aceita a opção `--navegador` para abrir o painel web. O endereço usado aparece no terminal e normalmente é [127.0.0.1:4673](http://127.0.0.1:4673).

| IA | Cliente oficial | Login no terminal |
| --- | --- | --- |
| ChatGPT | [Codex CLI](https://learn.chatgpt.com/docs/codex/cli) | Abra `codex login` e escolha sua conta ChatGPT |
| Claude | [Claude Code](https://code.claude.com/docs/en/setup#install-on-native-windows) | Abra `claude auth login` e escolha sua conta Claude |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/getting-started/) | Abra `agy`, entre com a conta Google do plano e siga a configuração inicial |

O status **Cliente encontrado** indica que o executável está disponível. No caso do Gemini, a autenticação é confirmada na primeira resposta. Se um cliente recém-instalado continuar ausente, reabra a central para atualizar o PATH do Windows.

## Conversar

Selecione uma IA acima da caixa de mensagem. **Comparar** envia a mesma pergunta àquelas três contas e mostra uma resposta de cada uma. Se uma conta estiver indisponível, as demais ainda podem responder. **Nova conversa** inicia um contexto novo.

A central salva o histórico no computador e compartilha as conversas concluídas entre as telas da mesma instalação. Cada cliente mantém sua sessão e gerencia as credenciais do login oficial. As mensagens vão aos serviços escolhidos e o uso segue os limites das contas. As assinaturas podem ter configurações próprias para uso excedente. As conversas anteriores dos sites podem ser acessadas pelos atalhos **Sites oficiais**.

Ao abrir o executável diretamente, fechar a janela também encerra o servidor que ela iniciou. Se o servidor já estava aberto, ele continua até fechar sua janela de origem.

## Personalizar o modo Terminal

- A janela própria abre PowerShell no painel **Shell do Windows** ao lado de **Conversa IA**. O seletor do shell também oferece o Git Bash quando ele está instalado. Use **Janela separada** para abrir o shell escolhido no console nativo do Windows.
- No painel web, clique em **Terminal** e alterne entre **Shell** e **Conversa IA**. Você pode conversar enquanto o shell executa um comando. Use **Encerrar** ou digite **exit** para fechar a sessão. Recarregar a página encerra a sessão do shell.
- Os comandos digitados no shell usam seu usuário do Windows e começam na sua pasta de usuário.
- Em **Editar layout**, arraste um painel pelo título ou pelo controle à esquerda e puxe o canto inferior direito para mudar o tamanho. Os dois controles também respondem às setas do teclado. Segure Shift para mover ou redimensionar em passos maiores.
- Em **Adicionar**, crie um botão com um prompt, um botão para alternar a comparação ou um painel com as métricas que você escolher. Use **Configurar** durante a edição para alterar ou remover um painel.
- Em **Aparência**, escolha um tema, ajuste as cores do fundo, painéis, texto e destaque e altere o tamanho da fonte. O painel web e a janela própria podem guardar layouts distintos.
- Digite **/ajuda** no prompt para ver os comandos locais. **/ia claude** seleciona o Claude, **/comparar** alterna a comparação, **/nova** abre outra conversa e **/parar** interrompe a resposta em andamento.

As métricas abrangem as respostas concluídas do Ponto IA. Você pode filtrar por IA e escolher a última pergunta, a conversa atual ou todo o histórico local. Os clientes oficiais informam os tokens de entrada, saída, cache e raciocínio quando disponíveis. O tempo médio é medido entre a abertura e o encerramento do cliente em cada resposta. Uma métrica aparece como **—** enquanto não há dados para ela.

## Arquivos

| Arquivo | Função |
| --- | --- |
| `index.html`, `style.css`, `app.js` | Interface |
| `terminal.js`, `terminal.css` | Área de trabalho personalizável |
| `shell.mjs`, `shell-view.js` | Shell local interativo |
| `Ponto IA.exe`, `desktop/` | Janela nativa e componentes do WebView2 |
| `workspace.mjs`, `history.mjs` | Histórico e preferências locais |
| `server.mjs` | Servidor local |
| `providers.mjs` | Integração com os três clientes |

O shell embutido inclui [xterm.js 6.0.0](https://github.com/xtermjs/xterm.js), [Fit 0.11.0](https://github.com/xtermjs/xterm.js/tree/master/addons/addon-fit) e [node-pty 1.1.0 com ConPTY](https://github.com/microsoft/node-pty). As licenças dos componentes estão em `vendor`.
