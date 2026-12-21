# Manga Translator — Arquitetura e Documentação Técnica

Extensão para navegadores baseados em Chromium (Google Chrome, Microsoft Edge, Brave) desenvolvida sob o padrão **Manifest V3**, projetada para realizar Reconhecimento Óptico de Caracteres (OCR), agrupamento espacial de caixas de diálogo, tradução neural em lote e sobreposição dinâmica (*overlay*) de texto em histórias em quadrinhos digitais (mangás e webtoons).

## 1. Arquitetura do Sistema

O projeto adota uma arquitetura orientada a eventos e passagem de mensagens (*Message Passing*), dividindo responsabilidades em três contextos isolados de execução impostos pelo modelo de segurança do Chromium:

1. **Contexto da Interface (`popup.html` / `popup.js`):** Gerencia a interação direta com o usuário e a persistência de estado global.
2. **Contexto de Segundo Plano (`background.js`):** Opera como um *Service Worker* efêmero responsável por requisições de rede privilegiadas (contornando políticas de CORS) e processamento pós-tradução.
3. **Contexto da Página Web (`content.js`):** Script injetado diretamente no DOM da página hospedeira, responsável pela manipulação visual, observação de elementos e cálculo geométrico das camadas de tradução.

---

## 2. Especificação dos Arquivos e Funções

### 2.1. `manifest.json` — Configuração e Permissões
Arquivo declarativo que define os metadados da extensão (`Manga Translator offline`, v3.1) e suas fronteiras de segurança.
* **`permissions` (`activeTab`, `scripting`, `storage`):** Autoriza a injeção programática de scripts na aba ativa e o armazenamento sincronizado de preferências do usuário.
* **`host_permissions` (`<all_urls>`):** Permite o acesso irrestrito aos recursos de imagem de qualquer domínio web para extração binária.
* **`background`:** Registra o `background.js` como *Service Worker*.
* **`content_scripts`:** Injeta automaticamente o `content.js` no carregamento das páginas.
* **`commands`:** Mapeia atalhos globais de teclado (`Alt+Q` para tradução completa e `Alt+W` para limpeza de camadas).

---

### 2.2. `popup.html` & `popup.js` — Interface de Controle e Estado
Constituem o painel de controle acessível pela barra de ferramentas do navegador.

* **`popup.html`:** Estrutura a interface gráfica em HTML5 e CSS3 utilizando variáveis visuais de tema escuro, indicadores de status em tempo real (`status-badge`), barra de progresso (`progress-container`) e controles booleanos para as funcionalidades da extensão.
* **Ouvinte `DOMContentLoaded` (`popup.js`):** Consulta a API `chrome.storage.sync.get` para sincronizar o estado visual dos *checkboxes* (`Botão Flutuante`, `Tradução Automática` e `Menu Mobile`) com as preferências salvas anteriormente.
* **Eventos `change` (`popup.js`):** Persistem imediatamente qualquer alteração feita pelo usuário no `chrome.storage.sync`, disparando reações em tempo real nos scripts ativos.
* **Ouvinte `#btn-traduzir` (`popup.js`):** Identifica a aba ativa via `chrome.tabs.query`, garante a injeção do `content.js` via `chrome.scripting.executeScript` e despacha a mensagem `TRADUZIR_PAGINA_INTEIRA`.
* **Ouvinte `#btn-limpar` (`popup.js`):** Envia o comando `LIMPAR_BALOES` para a aba ativa e restaura a interface.
* **`resetUI(mensagem, cor)` (`popup.js`):** Função auxiliar responsável por reabilitar os botões de ação, atualizar o indicador visual de status e ocultar a barra de progresso após a conclusão das tarefas assíncronas.

---

### 2.3. `background.js` — Service Worker e Processamento Linguístico
Atua como camada intermediária de rede e motor de refinamento textual.

* **Ouvinte `chrome.runtime.onMessage`:** Intercepta requisições com a ação `EXECUTAR_TRADUCAO_LOTE`, mantém o canal de comunicação assíncrono aberto (`return true`) e delega o array de textos para processamento.
* **`processarTraducaoBackground(listaTextos)`:** Realiza requisições HTTP `GET` sequenciais ao endpoint público do Google Translate (`translate.googleapis.com`), aplicando um intervalo de *throttling* de 50ms entre chamadas para evitar bloqueios por excesso de requisições. Após obter o texto bruto, executa uma **Camada de Correção de Contexto** baseada em Expressões Regulares (*Regex*) para adequar honoríficos, expressões idiomáticas e concordância de gênero comuns em obras de mangá (ex.: conversão de *"master"* para *"Lorde"* e *"big bro"* para *"maninho"*).
* **Ouvinte `chrome.commands.onCommand`:** Captura os atalhos de teclado definidos no manifesto (`ativar-traducao` e `limpar-traducao`), injeta o script de conteúdo caso ainda não esteja presente e dispara a execução na aba ativa.

---

### 2.4. `content.js` — Motor de Visão Computacional, Geometria e DOM
Encapsulado em uma *IIFE* (*Immediately Invoked Function Expression*) com trava de idempotência (`window.hasMangaTranslatorInjected`) para evitar múltiplas injeções simultâneas na mesma página.

#### Gerenciamento de Estado e Interface Injetada
* **`gerenciarMenuMobile(ativo)`:** Constrói e injeta dinamicamente no DOM um botão de ação flutuante (FAB) no canto inferior direito da tela, acompanhado de um painel expansível com controles rápidos de tradução, limpeza, seletor de tamanho de fonte e alternadores de estado.
* **`iniciarInjecao()` / `pararInjecao()`:** Controlam o ciclo de vida de um temporizador (`setInterval` de 1500ms) que monitora alterações dinâmicas no DOM (como carregamento tardio de páginas em leitores *infinite scroll*).
* **`injetarBotoesNasImagens()`:** Varre as imagens elegíveis, atribui identificadores únicos (`manga-btn-*` e `manga-overlay-*`) via atributos `data-*`, aplica mecanismos de autocura de DOM (*DOM healing*) caso o site recrie o elemento de imagem, e posiciona botões individuais de tradução no canto superior esquerdo de cada quadro.

#### Detecção e Automação
* **`encontrarImagensManga()`:** Filtra todos os elementos `<img>` do documento cujas dimensões renderizadas (`clientWidth` e `clientHeight`) sejam superiores a 300 pixels, descartando ícones, avatares e banners publicitários.
* **`observerTraducoesFuturas` (`IntersectionObserver`):** Implementa um sistema de pré-carregamento visual com margem de raiz de `150%` vertical. Quando o modo de tradução automática está ativo, dispara `dispararTraducaoAutomatica(img, btn)` antes mesmo que o quadro entre no campo de visão imediato do leitor.

#### Pipeline de Extração, Agrupamento e Renderização
* **`processarUmaImagem(imgElement, btnElement, targetOverlayId)`:** Função principal do pipeline de tradução, dividida em cinco etapas:
  1. **Captura Binária:** Converte a imagem alvo em um objeto `Blob` através de `baixarImagemBlob(url)` e a encapsula em um objeto `FormData`.
  2. **Extração OCR:** Submete a imagem via `POST` para a API do OCR.space (`OCREngine: 1`), solicitando as coordenadas espaciais de cada palavra (`isOverlayRequired: true`).
  3. **Filtragem de Ruído (SFX Blacklist):** Descarta caracteres isolados e onomatopeias comuns (ex.: *"gasp"*, *"sigh"*, *"thump"*, *"creak"*) para preservar a arte original.
  4. **Algoritmo de Agrupamento Espacial:** Converte as coordenadas absolutas em pixels para porcentagens relativas às dimensões da imagem (`topPct`, `leftPct`, `widthPct`, `heightPct`). Em seguida, agrupa linhas adjacentes cuja distância vertical (`distY < 2.5%`) e alinhamento horizontal (`distX < 5.0%`) indiquem pertencimento ao mesmo balão de diálogo.
  5. **Renderização e Tipografia Dinâmica:** Envia os blocos agrupados para `traduzirEmLoteGoogle(listaTextos)`. Com os textos traduzidos em mãos, cria camadas `<div>` (`manga-clean-layer`) com posicionamento absoluto sobre os balões originais. Aplica tipografia responsiva calculando o tamanho da fonte com base na extensão da frase e na preferência do usuário (`pequena`, `média` ou `grande`), além de vincular um evento `ondblclick` para remoção manual individual.
* **`removerTraducaoImagem(imgElement, btnElement)` / `limparBaloes(exibirNotificacao)`:** Gerenciam a remoção seletiva ou global das camadas de tradução do DOM, restaurando o estado inicial dos botões.
* **`mostrarAviso(msg)` / `removerAviso()`:** Exibem notificações temporárias (*toasts*) no canto da tela para feedback visual das ações executadas.

---

## 3. Fluxo de Execução (Resumo Operacional)

```text
[Usuário / Auto-Scroll] 
       │
       ▼
(content.js) Captura <img> > 300px ──► Converte para Blob
       │
       ▼
(API OCR.space) Extrai texto + Coordenadas em pixels
       │
       ▼
(content.js) Filtra SFX ──► Agrupa linhas por proximidade espacial (%)
       │
       ▼
(background.js) Traduz em lote via Google API ──► Aplica Regex de contexto
       │
       ▼
(content.js) Renderiza <div> branca proporcional sobre o balão original
```
