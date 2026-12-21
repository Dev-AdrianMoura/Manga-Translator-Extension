/**
 * @file content.js
 * @description Content Script injetado nas páginas web. Responsável pela varredura do DOM,
 * captura binária de imagens, extração OCR via API externa, agrupamento geométrico de
 * balões de fala e renderização de camadas de texto sobrepostas (overlays).
 * @version 3.1
 */

(function () {
  // Trava de idempotência: impede múltiplas injeções simultâneas na mesma aba
  if (window.hasMangaTranslatorInjected) return;
  window.hasMangaTranslatorInjected = true;

  /** @constant {string} Chave de autenticação para o serviço OCR.space */
  const API_KEY_OCR = 'K81377845288957';

  /** @type {boolean} Estado da tradução automática por rolagem (IntersectionObserver) */
  let autoTranslateEnabled = false;
  /** @type {boolean} Estado de exibição dos botões flutuantes individuais nas imagens */
  let floatingEnabled = true;
  /** @type {string} Preferência tipográfica do usuário ('pequena' | 'media' | 'grande') */
  let fontSizeSetting = 'media';
  /** @type {number|null} Referência do temporizador de varredura periódica do DOM */
  let intervalInjecao = null; 

  // Carrega o estado inicial persistido no armazenamento sincronizado do navegador
  chrome.storage.sync.get(['mangaFloating', 'mangaAutoTranslate', 'mangaMobileMenu', 'mangaFontSize'], (data) => {
    autoTranslateEnabled = !!data.mangaAutoTranslate;
    floatingEnabled = data.mangaFloating !== false; 
    fontSizeSetting = data.mangaFontSize || 'media';
    
    if (floatingEnabled) {
      iniciarInjecao();
    }
    gerenciarMenuMobile(!!data.mangaMobileMenu); 
  });

  /**
   * Observador reativo de alterações no chrome.storage.sync.
   * Atualiza o comportamento da interface e dos observadores em tempo real sem exigir recarregamento.
   */
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.mangaFloating) {
      floatingEnabled = changes.mangaFloating.newValue;
      if (floatingEnabled) {
        iniciarInjecao();
      } else {
        pararInjecao();
        document.querySelectorAll('[id^="manga-btn-"]').forEach(btn => btn.remove());
      }
    }
    
    if (changes.mangaAutoTranslate) {
      autoTranslateEnabled = changes.mangaAutoTranslate.newValue;
      if (autoTranslateEnabled) {
        const imagens = encontrarImagensManga();
        imagens.forEach((img) => {
          if (img.dataset.tradutorInjetado) {
            observerTraducoesFuturas.unobserve(img); 
            observerTraducoesFuturas.observe(img);   
          }
        });
      }
    }

    if (changes.mangaMobileMenu) {
      gerenciarMenuMobile(changes.mangaMobileMenu.newValue);
    }

    if (changes.mangaFontSize) {
      fontSizeSetting = changes.mangaFontSize.newValue || 'media';
    }
  });

  /**
   * Constrói e gerencia o ciclo de vida do Menu Flutuante (FAB - Floating Action Button)
   * no canto inferior direito da viewport, oferecendo controles rápidos em dispositivos móveis ou leitura em tela cheia.
   *
   * @param {boolean} ativo - Define se o menu deve ser renderizado ou removido do DOM.
   */
  function gerenciarMenuMobile(ativo) {
    let container = document.getElementById('manga-mobile-container');
    
    if (!ativo) {
      if (container) container.remove();
      return;
    }
    
    if (container) return; 

    container = document.createElement('div');
    container.id = 'manga-mobile-container';
    container.style.position = 'fixed';
    container.style.bottom = '20px';
    container.style.right = '20px';
    container.style.zIndex = '2147483647';
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.alignItems = 'flex-end';
    container.style.gap = '10px';
    container.style.fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

    // Painel expansível de controles
    const painel = document.createElement('div');
    painel.id = 'manga-mobile-panel';
    painel.style.display = 'none';
    painel.style.backgroundColor = '#111214';
    painel.style.border = '1px solid #303238';
    painel.style.borderRadius = '12px';
    painel.style.padding = '12px';
    painel.style.boxShadow = '0 8px 24px rgba(0,0,0,0.8)';
    painel.style.width = '180px';
    painel.style.flexDirection = 'column';
    painel.style.gap = '8px';

    // Cabeçalho institucional do painel
    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.flexDirection = 'column';
    header.style.alignItems = 'center';
    header.style.marginBottom = '6px';
    header.style.textAlign = 'center';

    const logoContainer = document.createElement('div');
    logoContainer.style.width = '32px';
    logoContainer.style.height = '32px';
    logoContainer.style.background = 'rgba(0, 184, 122, 0.1)';
    logoContainer.style.borderRadius = '50%';
    logoContainer.style.display = 'flex';
    logoContainer.style.alignItems = 'center';
    logoContainer.style.justifyContent = 'center';
    logoContainer.style.marginBottom = '6px';
    logoContainer.style.border = '1px solid rgba(0, 184, 122, 0.2)';
    logoContainer.innerHTML = '<span style="font-size: 14px; filter: drop-shadow(0 2px 4px rgba(0, 184, 122, 0.4));">⚡</span>';
    
    const logoTitle = document.createElement('div');
    logoTitle.innerText = 'MANGA TRANSLATOR';
    logoTitle.style.fontSize = '11px';
    logoTitle.style.fontWeight = '700';
    logoTitle.style.letterSpacing = '0.5px';
    logoTitle.style.color = '#F5F5F5';
    
    const logoSubtitle = document.createElement('div');
    logoSubtitle.innerText = 'Motor Chrome v3.1';
    logoSubtitle.style.fontSize = '9px';
    logoSubtitle.style.color = '#8B93A1';
    logoSubtitle.style.marginTop = '2px';
    logoSubtitle.style.fontWeight = '500';

    header.appendChild(logoContainer);
    header.appendChild(logoTitle);
    header.appendChild(logoSubtitle);
    painel.appendChild(header);

    // Ação: Traduzir todas as imagens da página
    const btnTraduzir = document.createElement('button');
    btnTraduzir.innerHTML = '📝 Traduzir Página';
    btnTraduzir.style.backgroundColor = '#00B87A';
    btnTraduzir.style.color = '#FFF';
    btnTraduzir.style.border = 'none';
    btnTraduzir.style.padding = '8px';
    btnTraduzir.style.borderRadius = '6px';
    btnTraduzir.style.fontWeight = '600';
    btnTraduzir.style.fontSize = '10px';
    btnTraduzir.style.cursor = 'pointer';
    btnTraduzir.style.width = '100%';
    btnTraduzir.onclick = () => {
      traduzirPaginaInteira();
      painel.style.display = 'none'; 
    };
    painel.appendChild(btnTraduzir);

    // Ação: Remover todas as camadas traduzidas
    const btnLimpar = document.createElement('button');
    btnLimpar.innerHTML = '🧹 Limpar Balões';
    btnLimpar.style.backgroundColor = '#261D22';
    btnLimpar.style.color = '#EF4444';
    btnLimpar.style.border = '1px solid rgba(239, 68, 68, 0.2)';
    btnLimpar.style.padding = '8px';
    btnLimpar.style.borderRadius = '6px';
    btnLimpar.style.fontWeight = '600';
    btnLimpar.style.fontSize = '10px';
    btnLimpar.style.cursor = 'pointer';
    btnLimpar.style.width = '100%';
    btnLimpar.onclick = () => {
      limparBaloes(true);
      painel.style.display = 'none';
    };
    painel.appendChild(btnLimpar);

    const divisor = document.createElement('div');
    divisor.style.height = '1px';
    divisor.style.backgroundColor = '#303238';
    divisor.style.margin = '4px 0';
    painel.appendChild(divisor);

    // Seletor de escala tipográfica
    const labelFontSize = document.createElement('div');
    labelFontSize.style.display = 'flex';
    labelFontSize.style.justifyContent = 'space-between';
    labelFontSize.style.alignItems = 'center';
    labelFontSize.style.color = '#D1D5DB';
    labelFontSize.style.fontSize = '10px';
    labelFontSize.style.marginBottom = '2px';
    labelFontSize.innerText = 'Tamanho da fonte';

    const selectFont = document.createElement('select');
    selectFont.style.backgroundColor = '#1F242D';
    selectFont.style.color = '#F5F5F5';
    selectFont.style.border = '1px solid #303238';
    selectFont.style.borderRadius = '6px';
    selectFont.style.padding = '4px 6px';
    selectFont.style.fontSize = '10px';
    selectFont.style.width = '100%';
    selectFont.style.outline = 'none';
    selectFont.style.cursor = 'pointer';

    ['Pequena', 'Média', 'Grande'].forEach(opt => {
      const option = document.createElement('option');
      option.value = opt.toLowerCase();
      option.innerText = opt;
      if (option.value === fontSizeSetting) option.selected = true;
      selectFont.appendChild(option);
    });

    selectFont.onchange = (e) => {
      fontSizeSetting = e.target.value;
      chrome.storage.sync.set({ mangaFontSize: fontSizeSetting });
    };

    painel.appendChild(labelFontSize);
    painel.appendChild(selectFont);

    const divisor2 = document.createElement('div');
    divisor2.style.height = '1px';
    divisor2.style.backgroundColor = '#303238';
    divisor2.style.margin = '4px 0';
    painel.appendChild(divisor2);

    // Alternador: Botão Flutuante nas imagens
    const labelFloating = document.createElement('label');
    labelFloating.style.display = 'flex';
    labelFloating.style.justifyContent = 'space-between';
    labelFloating.style.alignItems = 'center';
    labelFloating.style.color = '#D1D5DB';
    labelFloating.style.fontSize = '10px';
    labelFloating.style.cursor = 'pointer';
    
    const textFloating = document.createElement('span');
    textFloating.innerText = 'Botão Flutuante';
    
    const chkFloating = document.createElement('input');
    chkFloating.type = 'checkbox';
    chkFloating.style.accentColor = '#00B87A';
    chkFloating.style.width = '12px';
    chkFloating.style.height = '12px';
    chkFloating.checked = floatingEnabled;
    
    chkFloating.onchange = (e) => {
      chrome.storage.sync.set({ mangaFloating: e.target.checked });
    };

    labelFloating.appendChild(textFloating);
    labelFloating.appendChild(chkFloating);
    painel.appendChild(labelFloating);

    // Alternador: Tradução Automática (Webtoon)
    const labelAuto = document.createElement('label');
    labelAuto.style.display = 'flex';
    labelAuto.style.justifyContent = 'space-between';
    labelAuto.style.alignItems = 'center';
    labelAuto.style.color = '#D1D5DB';
    labelAuto.style.fontSize = '10px';
    labelAuto.style.cursor = 'pointer';
    
    const textAuto = document.createElement('span');
    textAuto.innerText = 'Tradução Automática';
    
    const chkAuto = document.createElement('input');
    chkAuto.type = 'checkbox';
    chkAuto.style.accentColor = '#00B87A';
    chkAuto.style.width = '12px';
    chkAuto.style.height = '12px';
    chkAuto.checked = autoTranslateEnabled;
    
    chkAuto.onchange = (e) => {
      chrome.storage.sync.set({ mangaAutoTranslate: e.target.checked });
    };

    labelAuto.appendChild(textAuto);
    labelAuto.appendChild(chkAuto);
    painel.appendChild(labelAuto);

    // Gatilho circular principal (FAB)
    const btnFab = document.createElement('div');
    btnFab.innerHTML = '⚡';
    btnFab.style.width = '44px';
    btnFab.style.height = '44px';
    btnFab.style.borderRadius = '50%';
    btnFab.style.backgroundColor = '#00B87A';
    btnFab.style.color = 'white';
    btnFab.style.display = 'flex';
    btnFab.style.alignItems = 'center';
    btnFab.style.justifyContent = 'center';
    btnFab.style.fontSize = '20px';
    btnFab.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.4)';
    btnFab.style.border = '2px solid rgba(255,255,255,0.1)';
    btnFab.style.cursor = 'pointer';
    btnFab.style.userSelect = 'none';
    btnFab.style.transition = 'transform 0.2s';

    btnFab.onmousedown = () => { btnFab.style.transform = 'scale(0.9)'; };
    btnFab.onmouseup = () => { btnFab.style.transform = 'scale(1)'; };
    
    btnFab.onclick = () => {
      if (painel.style.display === 'none') {
        painel.style.display = 'flex';
        chkAuto.checked = autoTranslateEnabled; 
        chkFloating.checked = floatingEnabled;
        selectFont.value = fontSizeSetting;
      } else {
        painel.style.display = 'none';
      }
    };

    container.appendChild(painel);
    container.appendChild(btnFab);
    document.body.appendChild(container);
  }

  /**
   * Inicia o ciclo de varredura periódica (1500ms) para detectar novas páginas
   * carregadas dinamicamente via lazy-loading ou infinite scroll.
   */
  function iniciarInjecao() {
    if (!intervalInjecao) {
      injetarBotoesNasImagens(); 
      intervalInjecao = setInterval(injetarBotoesNasImagens, 1500);
    }
  }

  /**
   * Interrompe o temporizador de varredura do DOM.
   */
  function pararInjecao() {
    if (intervalInjecao) {
      clearInterval(intervalInjecao);
      intervalInjecao = null;
    }
  }

  /**
   * Receptor de comandos enviados pelo popup.js ou background.js.
   */
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "LIMPAR_BALOES") {
      limparBaloes(true);
      sendResponse({ status: "limpo" });
    } else if (request.action === "TRADUZIR_PAGINA_INTEIRA") {
      traduzirPaginaInteira().then(() => {
        sendResponse({ status: "concluido" });
      }).catch(err => {
        console.error(err);
        sendResponse({ status: "erro" });
      });
      return true; 
    }
  });

  /**
   * Filtra todos os elementos <img> da página, selecionando apenas aqueles com
   * dimensões superiores a 300x300px para isolar páginas de mangá de ícones e anúncios.
   *
   * @returns {HTMLImageElement[]} Lista de elementos de imagem elegíveis para tradução.
   */
  function encontrarImagensManga() {
    const imgs = Array.from(document.querySelectorAll('img'));
    return imgs.filter(img => img.clientWidth > 300 && img.clientHeight > 300);
  }

  /**
   * Observador de interseção configurado com margem de pré-carregamento vertical de 150%.
   * Antecipa a tradução de quadros subsequentes durante a leitura contínua (modo Webtoon).
   * @type {IntersectionObserver}
   */
  const observerTraducoesFuturas = new IntersectionObserver((entries) => {
    if (!autoTranslateEnabled) return;
    
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const img = entry.target;
        if (img.dataset.tradutorInjetado) {
          const btn = document.getElementById(img.dataset.tradutorInjetado);
          
          if (btn && btn.dataset.traduzido !== "true" && btn.dataset.processando !== "true") {
            dispararTraducaoAutomatica(img, btn);
          }
        }
      }
    });
  }, {
    rootMargin: "150% 0px 150% 0px" 
  });

  /**
   * Gerencia o estado visual do botão e executa o pipeline de tradução quando
   * acionado automaticamente pelo IntersectionObserver.
   *
   * @async
   * @param {HTMLImageElement} img - Elemento de imagem alvo.
   * @param {HTMLElement} btn - Botão de controle associado à imagem.
   */
  async function dispararTraducaoAutomatica(img, btn) {
    btn.dataset.processando = "true";
    btn.innerHTML = '⏳ Auto...';
    btn.style.opacity = '0.7';
    btn.style.pointerEvents = 'none';

    try {
      await processarUmaImagem(img, btn, img.dataset.overlayId);
      btn.innerHTML = '✅ Finalizado';
      btn.style.backgroundColor = '#00B87A';
      btn.style.color = '#fff';
      btn.dataset.traduzido = "true";
    } catch (err) {
      btn.innerHTML = '❌ Falhou';
      btn.style.backgroundColor = 'rgba(18, 18, 18, 0.85)';
      btn.style.color = '#EF4444';
    } finally {
      btn.dataset.processando = "false";
      btn.style.opacity = '1';
      btn.style.pointerEvents = 'auto'; 
    }
  }

  /**
   * Injeta botões de ação individuais sobre cada página de mangá detectada.
   * Implementa autocura de DOM (recriando botões caso o site substitua a tag <img>)
   * e bloqueio de propagação de eventos para evitar conflitos com leitores nativos.
   */
  function injetarBotoesNasImagens() {
    if (!floatingEnabled) return; 

    const imagens = encontrarImagensManga();

    imagens.forEach((img) => {
      // Verifica integridade do botão já injetado e sincroniza coordenadas com o scroll
      if (img.dataset.tradutorInjetado) {
        const btn = document.getElementById(img.dataset.tradutorInjetado);
        if (btn && document.body.contains(btn)) {
          const rect = img.getBoundingClientRect();
          btn.style.top = `${window.scrollY + rect.top + 10}px`;
          btn.style.left = `${window.scrollX + rect.left + 10}px`;
          return;
        } else {
          delete img.dataset.tradutorInjetado;
        }
      }

      const btnId = 'manga-btn-' + Math.random().toString(36).substring(2, 9);
      const overlayId = 'manga-overlay-' + btnId;
      
      img.dataset.tradutorInjetado = btnId;
      img.dataset.overlayId = overlayId; 

      observerTraducoesFuturas.observe(img);

      const btn = document.createElement('div');
      btn.id = btnId;
      btn.innerHTML = '⚡ Traduzir';
      
      btn.style.position = 'absolute';
      btn.style.backgroundColor = 'rgba(18, 18, 18, 0.85)';
      btn.style.color = '#00B87A';
      btn.style.padding = '6px 12px';
      btn.style.borderRadius = '6px';
      btn.style.cursor = 'pointer';
      btn.style.zIndex = '2147483646';
      btn.style.fontSize = '12px';
      btn.style.fontWeight = 'bold';
      btn.style.border = '1px solid #00B87A';
      btn.style.boxShadow = '0 2px 8px rgba(0,0,0,0.5)';
      btn.style.userSelect = 'none';
      btn.style.pointerEvents = 'auto'; 
      btn.style.transition = 'background-color 0.2s, color 0.2s';

      const rect = img.getBoundingClientRect();
      btn.style.top = `${window.scrollY + rect.top + 10}px`;
      btn.style.left = `${window.scrollX + rect.left + 10}px`;

      btn.onmouseenter = () => {
        if (btn.dataset.traduzido !== "true") {
          btn.style.backgroundColor = '#00B87A'; 
          btn.style.color = '#fff'; 
        }
      };
      btn.onmouseleave = () => {
        if (btn.dataset.traduzido !== "true") {
          btn.style.backgroundColor = 'rgba(18, 18, 18, 0.85)'; 
          btn.style.color = '#00B87A'; 
        }
      };

      // Impede que o clique no botão acione troca de página no site hospedeiro
      btn.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); };
      btn.onmouseup = (e) => { e.preventDefault(); e.stopPropagation(); };

      btn.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation(); 
        
        if (btn.dataset.processando === "true") return;

        // Alternância (Toggle): se já traduzido, remove a sobreposição
        if (btn.dataset.traduzido === "true") {
          removerTraducaoImagem(img, btn);
          return;
        }

        btn.dataset.processando = "true";
        btn.innerHTML = '⏳ Traduzindo...';
        btn.style.opacity = '0.7';
        btn.style.pointerEvents = 'none';

        try {
          await processarUmaImagem(img, btn, overlayId);
          btn.innerHTML = '✅ Finalizado';
          btn.style.backgroundColor = '#00B87A';
          btn.style.color = '#fff';
          btn.dataset.traduzido = "true";
        } catch (err) {
          btn.innerHTML = '❌ Falhou';
          btn.style.backgroundColor = 'rgba(18, 18, 18, 0.85)';
          btn.style.color = '#EF4444';
        } finally {
          btn.dataset.processando = "false";
          btn.style.opacity = '1';
          btn.style.pointerEvents = 'auto'; 
        }
      };

      document.body.appendChild(btn);
    });
  }

  /**
   * Processa sequencialmente todas as páginas de mangá encontradas no documento atual.
   * @async
   */
  async function traduzirPaginaInteira() {
    const imagens = encontrarImagensManga();
    for (const img of imagens) {
      const btn = document.getElementById(img.dataset.tradutorInjetado);
      if (btn && btn.dataset.traduzido !== "true" && btn.dataset.processando !== "true") {
        try {
          btn.dataset.processando = "true";
          btn.innerHTML = '⏳ Traduzindo...';
          btn.style.pointerEvents = 'none';
          
          await processarUmaImagem(img, btn, img.dataset.overlayId);
          
          btn.innerHTML = '✅ Finalizado';
          btn.style.backgroundColor = '#00B87A';
          btn.style.color = '#fff';
          btn.dataset.traduzido = "true";
        } catch (e) {
          console.error("Erro ao traduzir imagem em lote:", e);
          if (btn) btn.innerHTML = '⚡ Traduzir';
        } finally {
          if (btn) {
            btn.dataset.processando = "false";
            btn.style.pointerEvents = 'auto';
          }
        }
      }
    }
  }

  /**
   * Remove a camada de tradução de uma imagem específica e restaura o botão associado.
   *
   * @param {HTMLImageElement} imgElement - Elemento de imagem original.
   * @param {HTMLElement} btnElement - Botão flutuante vinculado.
   */
  function removerTraducaoImagem(imgElement, btnElement) {
    const overlayId = imgElement.dataset.overlayId;
    if (overlayId) {
      const overlay = document.getElementById(overlayId);
      if (overlay) overlay.remove();
    }

    btnElement.innerHTML = '⚡ Traduzir';
    btnElement.dataset.traduzido = "false";
    btnElement.dataset.processando = "false";
    btnElement.style.backgroundColor = 'rgba(18, 18, 18, 0.85)';
    btnElement.style.color = '#00B87A';
    btnElement.style.pointerEvents = 'auto';
  }

  /**
   * Remove globalmente todas as camadas de tradução injetadas na página e reinicia os botões.
   *
   * @param {boolean} [exibirNotificacao=false] - Exibe feedback visual (toast) ao limpar.
   */
  function limparBaloes(exibirNotificacao = false) {
    document.querySelectorAll('.manga-overlay-layer').forEach(el => el.remove());
    
    document.querySelectorAll('[id^="manga-btn-"]').forEach(btn => {
      btn.innerHTML = '⚡ Traduzir';
      btn.dataset.processando = "false";
      btn.dataset.traduzido = "false";
      btn.style.pointerEvents = 'auto';
      btn.style.backgroundColor = 'rgba(18, 18, 18, 0.85)';
      btn.style.color = '#00B87A';
    });

    if (exibirNotificacao) {
      mostrarAviso("🧹 Traduções removidas!");
      setTimeout(removerAviso, 1500);
    }
  }

  /**
   * Núcleo de processamento visual e geométrico:
   * 1. Converte a imagem em Blob e envia ao serviço OCR.space.
   * 2. Filtra onomatopeias (SFX) e ruídos de leitura.
   * 3. Agrupa linhas próximas espacialmente para reconstruir balões completos em coordenadas percentuais.
   * 4. Traduz em lote via Service Worker e renderiza divs responsivas sobre o texto original.
   *
   * @async
   * @param {HTMLImageElement} imgElement - Elemento de imagem a ser traduzido.
   * @param {HTMLElement} btnElement - Botão de controle da imagem.
   * @param {string} targetOverlayId - Identificador único da camada de sobreposição.
   */
  async function processarUmaImagem(imgElement, btnElement, targetOverlayId) {
    const rect = imgElement.getBoundingClientRect();
    
    let overlay = document.getElementById(targetOverlayId);
    if (overlay) overlay.remove();

    // Cria o contêiner transparente exatamente sobre as dimensões da imagem
    overlay = document.createElement('div');
    overlay.id = targetOverlayId; 
    overlay.className = 'manga-overlay-layer';
    overlay.style.position = 'absolute';
    overlay.style.top = `${window.scrollY + rect.top}px`;
    overlay.style.left = `${window.scrollX + rect.left}px`;
    overlay.style.width = `${rect.width}px`;
    overlay.style.height = `${rect.height}px`;
    overlay.style.pointerEvents = 'none';
    overlay.style.zIndex = '99998'; 
    document.body.appendChild(overlay);

    try {
      const imgBlob = await baixarImagemBlob(imgElement.src);
      const formData = new FormData();
      formData.append("file", imgBlob, "manga.jpg");
      formData.append("language", "eng");
      formData.append("isOverlayRequired", "true");
      formData.append("OCREngine", "1");

      const response = await fetch("https://api.ocr.space/parse/image", {
        method: "POST",
        headers: { "apikey": API_KEY_OCR },
        body: formData
      });

      const data = await response.json();

      if (data.ParsedResults && data.ParsedResults[0].TextOverlay) {
        const overlayLines = data.ParsedResults[0].TextOverlay.Lines;
        const imgWidth = data.ParsedResults[0].PageWidth || imgElement.naturalWidth || rect.width;
        const imgHeight = data.ParsedResults[0].PageHeight || imgElement.naturalHeight || rect.height;

        // Lista de exclusão de efeitos sonoros (onomatopeias) para preservar a arte
        const sfxBlacklist = [
          "fidget", "twitch", "creeeak", "tak", "mutter", "whfft", "bzzz", 
          "creak", "clack", "gasp", "sigh", "gulp", "thump", "rustle",
          "gripin", "grip", "echatter", "chatter", "conversa", "shff", "sfx"
        ];

        // Normalização de coordenadas absolutas em pixels para porcentagens proporcionais
        const linhasFormatadas = [];
        for (let line of overlayLines) {
          if (!line.Words || line.Words.length === 0) continue;

          const firstWord = line.Words[0];
          const lastWord = line.Words[line.Words.length - 1];

          const leftPct = (firstWord.Left / imgWidth) * 100;
          const topPct = (firstWord.Top / imgHeight) * 100;
          const rightPct = ((lastWord.Left + lastWord.Width) / imgWidth) * 100;
          const bottomPct = ((firstWord.Top + (line.MaxHeight || 20)) / imgHeight) * 100;

          const texto = line.LineText.trim();
          if (texto.length <= 1 || sfxBlacklist.includes(texto.toLowerCase())) continue;

          linhasFormatadas.push({ texto, topPct, leftPct, rightPct, bottomPct, usado: false });
        }

        // Algoritmo de agrupamento espacial (clustering) de linhas pertencentes ao mesmo balão
        const baloes = [];
        for (let i = 0; i < linhasFormatadas.length; i++) {
          if (linhasFormatadas[i].usado) continue;

          let grupo = [linhasFormatadas[i]];
          linhasFormatadas[i].usado = true;

          for (let j = i + 1; j < linhasFormatadas.length; j++) {
            if (linhasFormatadas[j].usado) continue;
            const ultimo = grupo[grupo.length - 1];
            
            const distY = linhasFormatadas[j].topPct - ultimo.bottomPct;
            const distX = Math.abs(linhasFormatadas[j].leftPct - grupo[0].leftPct);

            // Critério de proximidade: distância vertical < 2.5% e desalinhamento horizontal < 5.0%
            if (distY < 2.5 && distX < 5.0) {
              grupo.push(linhasFormatadas[j]);
              linhasFormatadas[j].usado = true;
            }
          }

          const minTop = Math.min(...grupo.map(g => g.topPct));
          const minLeft = Math.min(...grupo.map(g => g.leftPct));
          const maxBottom = Math.max(...grupo.map(g => g.bottomPct));
          const maxRight = Math.max(...grupo.map(g => g.rightPct));

          baloes.push({
            textoOriginal: grupo.map(g => g.texto).join(" "),
            topPct: minTop - 0.5,
            leftPct: minLeft - 0.5,
            widthPct: Math.max((maxRight - minLeft) + 1.0, 6),
            heightPct: (maxBottom - minTop) + 1.0
          });
        }

        if (baloes.length === 0) {
          overlay.remove();
          throw new Error("Nenhum texto encontrado");
        }

        const textosParaTraduzir = baloes.map(b => b.textoOriginal);
        const textosTraduzidos = await traduzirEmLoteGoogle(textosParaTraduzir);

        // Renderização das caixas de diálogo traduzidas (overlays)
        for (let i = 0; i < baloes.length; i++) {
          const balao = baloes[i];
          const textoTraduzido = textosTraduzidos[i] || balao.textoOriginal;

          const div = document.createElement('div');
          div.className = 'manga-clean-layer';
          div.innerText = textoTraduzido.toUpperCase();

          div.style.position = 'absolute';
          div.style.top = `${balao.topPct}%`;
          div.style.left = `${balao.leftPct}%`;
          div.style.width = `${balao.widthPct}%`;
          div.style.minHeight = `${balao.heightPct}%`;

          div.style.backgroundColor = '#ffffff';
          div.style.color = '#111111';
          div.style.fontFamily = '"Comic Sans MS", "Arial Rounded MT Bold", sans-serif';
          div.style.fontWeight = 'bold';
          
          div.style.textAlign = 'center';
          div.style.display = 'flex';
          div.style.alignItems = 'center';
          div.style.justifyContent = 'center';
          div.style.pointerEvents = 'auto';
          div.style.boxSizing = 'border-box';
          
          div.style.borderRadius = '6px';
          div.style.padding = '2px 4px';
          div.style.lineHeight = '1.05';
          div.style.letterSpacing = '-0.3px';
          div.style.wordBreak = 'keep-all';
          div.style.overflowWrap = 'break-word';

          // Cálculo adaptativo de escala tipográfica conforme o comprimento do texto e preferência do usuário
          const qtd = textoTraduzido.length;
          let baseSizeLong = 8.5;
          let baseSizeMed = 10;
          let baseSizeShort = 11.5;

          if (fontSizeSetting === 'pequena') {
            baseSizeLong = 7.0;
            baseSizeMed = 8.5;
            baseSizeShort = 10.0;
          } else if (fontSizeSetting === 'grande') {
            baseSizeLong = 10.0;
            baseSizeMed = 11.5;
            baseSizeShort = 13.0;
          }

          div.style.fontSize = qtd > 70 ? `${baseSizeLong}px` : (qtd > 35 ? `${baseSizeMed}px` : `${baseSizeShort}px`);

          // Permite ao leitor remover um balão específico com duplo clique
          div.ondblclick = () => div.remove();
          overlay.appendChild(div);
        }
      }
    } catch (err) {
      console.error("Erro no processamento da página:", err);
      overlay.remove();
      throw err;
    }
  }

  /**
   * Realiza o download da imagem alvo como objeto binário (Blob) para envio via FormData.
   *
   * @async
   * @param {string} url - Endereço SRC da imagem.
   * @returns {Promise<Blob>} Arquivo binário da imagem.
   */
  async function baixarImagemBlob(url) {
    const res = await fetch(url);
    return await res.blob();
  }

  /**
   * Envia o vetor de textos agrupados para o Service Worker (background.js) realizar
   * a tradução em lote sem restrições de CORS.
   *
   * @async
   * @param {string[]} listaTextos - Vetor de frases em inglês.
   * @returns {Promise<string[]>} Vetor de frases traduzidas (ou originais em caso de falha).
   */
  async function traduzirEmLoteGoogle(listaTextos) {
    try {
      return new Promise((resolve) => {
        chrome.runtime.sendMessage(
          { action: "EXECUTAR_TRADUCAO_LOTE", textos: listaTextos },
          (response) => {
            if (chrome.runtime.lastError || !response || !response.traducao) {
              resolve(listaTextos);
            } else {
              resolve(response.traducao);
            }
          }
        );
      });
    } catch (e) {
      return listaTextos;
    }
  }
  
  /**
   * Exibe uma notificação flutuante (toast) temporária no canto inferior direito da tela.
   * @param {string} msg - Mensagem de feedback ao usuário.
   */
  function mostrarAviso(msg) {
    removerAviso();
    const aviso = document.createElement('div');
    aviso.id = 'manga-status-toast';
    aviso.innerText = msg;
    aviso.style.position = 'fixed';
    aviso.style.bottom = '20px';
    aviso.style.right = '20px';
    aviso.style.backgroundColor = 'rgba(0,0,0,0.85)';
    aviso.style.color = '#00B87A';
    aviso.style.padding = '8px 14px';
    aviso.style.borderRadius = '8px';
    aviso.style.fontSize = '12px';
    aviso.style.fontWeight = 'bold';
    aviso.style.zIndex = '2147483647';
    document.body.appendChild(aviso);
  }

  /**
   * Remove a notificação flutuante (toast) ativa no DOM.
   */
  function removerAviso() {
    const el = document.getElementById('manga-status-toast');
    if (el) el.remove();
  }
})();
