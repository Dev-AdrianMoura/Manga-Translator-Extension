/**
 * @file popup.js
 * @description Controlador da interface do popup da extensão. Gerencia a sincronização
 * de preferências via chrome.storage.sync e despacha comandos de execução para a aba ativa.
 * @version 3.1
 */

/**
 * Inicializa o estado visual dos controles do popup ao carregar o DOM,
 * recuperando as preferências armazenadas no perfil do usuário.
 */
document.addEventListener('DOMContentLoaded', async () => {
  chrome.storage.sync.get(['mangaFloating', 'mangaAutoTranslate', 'mangaMobileMenu'], (data) => {
    document.getElementById('chk-floating').checked = data.mangaFloating !== false; 
    document.getElementById('chk-auto').checked = !!data.mangaAutoTranslate; 
    document.getElementById('chk-mobile').checked = !!data.mangaMobileMenu;
  });

  // Ouvintes reativos que persistem alterações imediatamente no chrome.storage.sync
  document.getElementById('chk-floating').addEventListener('change', (e) => {
    chrome.storage.sync.set({ mangaFloating: e.target.checked });
  });

  document.getElementById('chk-auto').addEventListener('change', (e) => {
    chrome.storage.sync.set({ mangaAutoTranslate: e.target.checked });
  });

  document.getElementById('chk-mobile').addEventListener('change', (e) => {
    chrome.storage.sync.set({ mangaMobileMenu: e.target.checked });
  });
});

/**
 * Manipulador do botão 'Traduzir Página'.
 * Atualiza o feedback visual de progresso, garante a injeção do content.js na aba ativa
 * e dispara a mensagem 'TRADUZIR_PAGINA_INTEIRA'.
 */
document.getElementById('btn-traduzir').addEventListener('click', async () => {
  const statusText = document.getElementById('status-text');
  const statusDot = document.getElementById('status-dot');
  const progressContainer = document.getElementById('progress-container');
  const progressBar = document.getElementById('progress-bar');
  const btnTraduzir = document.getElementById('btn-traduzir');
  const btnText = document.getElementById('btn-traduzir-text');

  btnTraduzir.disabled = true;
  btnText.textContent = "Traduzindo...";
  statusText.textContent = "Processando imagens...";
  statusDot.style.backgroundColor = "#F59E0B";
  statusDot.style.boxShadow = "0 0 6px #F59E0B";
  
  progressContainer.style.display = "block";
  progressBar.style.width = "30%";

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;

    progressBar.style.width = "60%";

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });

    chrome.tabs.sendMessage(tab.id, {
      action: "TRADUZIR_PAGINA_INTEIRA"
    }, (response) => {
      progressBar.style.width = "100%";
      setTimeout(() => {
        resetUI("Página traduzida!", "#00B87A");
      }, 500);
    });
  } catch (err) {
    console.error(err);
    resetUI("Erro na tradução", "#EF4444");
  }
});

/**
 * Manipulador do botão 'Limpar Balões'.
 * Envia o comando 'LIMPAR_BALOES' para remover todas as camadas traduzidas da aba ativa.
 */
document.getElementById('btn-limpar').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;

  chrome.tabs.sendMessage(tab.id, { action: "LIMPAR_BALOES" }, () => {
    resetUI("Pronto para traduzir", "#00B87A");
  });
});

/**
 * Restaura o estado padrão dos elementos visuais do popup após a execução de um comando.
 *
 * @param {string} mensagem - Texto exibido no indicador de status.
 * @param {string} cor - Código hexadecimal da cor aplicada ao indicador visual.
 */
function resetUI(mensagem, cor) {
  const statusText = document.getElementById('status-text');
  const statusDot = document.getElementById('status-dot');
  const progressContainer = document.getElementById('progress-container');
  const progressBar = document.getElementById('progress-bar');
  const btnTraduzir = document.getElementById('btn-traduzir');
  const btnText = document.getElementById('btn-traduzir-text');

  statusText.textContent = mensagem;
  statusDot.style.backgroundColor = cor;
  statusDot.style.boxShadow = `0 0 6px ${cor}`;
  
  btnTraduzir.disabled = false;
  btnText.textContent = "Traduzir Página";
  
  setTimeout(() => {
    progressContainer.style.display = "none";
    progressBar.style.width = "0%";
  }, 800);
}
