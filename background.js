/**
 * @file background.js
 * @description Service Worker (Manifest V3) responsável pela orquestração de rede,
 * tradução neural em lote com contorno de políticas CORS e escuta de atalhos globais.
 * @version 3.1
 */

/**
 * Ouvinte principal de mensagens internas da extensão.
 * Intercepta requisições enviadas pelos Content Scripts e mantém o canal de resposta
 * assíncrono ativo até a conclusão do processamento em lote.
 *
 * @param {Object} request - Objeto contendo a ação ('EXECUTAR_TRADUCAO_LOTE') e o payload de textos.
 * @param {chrome.runtime.MessageSender} sender - Metadados do remetente da mensagem.
 * @param {function(Object): void} sendResponse - Callback para retornar os textos traduzidos.
 * @returns {boolean} Retorna true para indicar resposta assíncrona no Manifest V3.
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "EXECUTAR_TRADUCAO_LOTE") {
    processarTraducaoBackground(request.textos).then((resultado) => {
      sendResponse({ traducao: resultado });
    });
    return true;
  }
});

/**
 * Executa a tradução sequencial de um lote de strings de inglês para português
 * utilizando o endpoint público do Google Translate, seguida por uma camada de
 * pós-processamento semântico via Expressões Regulares (Regex) adaptada ao contexto de mangás.
 *
 * @async
 * @param {string[]} listaTextos - Vetor contendo os textos extraídos de cada balão de diálogo.
 * @returns {Promise<string[]>} Promessa que resolve para um vetor com os textos traduzidos e refinados.
 */
async function processarTraducaoBackground(listaTextos) {
  const traducoesFinais = [];

  for (const texto of listaTextos) {
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=pt&dt=t&q=${encodeURIComponent(texto)}`;
      
      const res = await fetch(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
        }
      });

      const textResponse = await res.text();
      
      // Validação de integridade: caso a API retorne bloqueio HTML em vez de array JSON, preserva o original
      if (!textResponse.startsWith("[")) {
        traducoesFinais.push(texto);
        continue;
      }

      const json = JSON.parse(textResponse);
      let traducao = json[0].map(item => item[0]).join("");
      traducao = traducao.replace(/\r?\n|\r/g, " ").replace(/\s+/g, " ").trim();

      // --- CAMADA DE CORREÇÃO DE CONTEXTO E LOCALIZAÇÃO PARA MANGÁS ---
      traducao = traducao
        // Adequação de honoríficos e pronome de tratamento
        .replace(/\bgentiles\b/gi, "gentis")
        .replace(/\bmaster\s+([a-zÀ-ÿ]+)/gi, "Lorde $1")
        .replace(/\bbig\s+bro\b/gi, "maninho")
        .replace(/\blittle\s+brother\b/gi, "irmãozinho")
        .replace(/\blittle\s+sister\b/gi, "irmãzinha")
        .replace(/\bsr\.?\s*([a-zÀ-ÿ]+)/gi, "Sr. $1")
        
        // Localização de expressões idiomáticas frequentes
        .replace(/\bwhat's\s+wrong\s+with\s+you\b/gi, "qual é o seu problema")
        .replace(/\bshut\s+up\b/gi, "cala a boca")
        .replace(/\bget\s+out\b/gi, "fora daqui")
        .replace(/\bno\s+way\b/gi, "não pode ser")
        .replace(/\bDamn\b/gi, "Droga")
        
        // Correções morfológicas e de pontuação
        .replace(/\btão\s+espartana\b/gi, "tão espartano")
        .replace(/\beu\s+fui\s+treinada\b/gi, "eu fui treinado")
        .replace(/\bestava\s+sendo\s+treinada\b/gi, "estava sendo treinado")
        .replace(/\s+([,\.?!])/g, "$1");

      traducoesFinais.push(traducao);

      // Throttling de 50ms para evitar rate-limiting por rajada de requisições
      await new Promise(resolve => setTimeout(resolve, 50));

    } catch (e) {
      console.error("Erro no background fetch:", e);
      traducoesFinais.push(texto);
    }
  }

  return traducoesFinais;
}

/**
 * Ouvinte de atalhos globais de teclado registrados no manifest.json (Alt+Q e Alt+W).
 * Injeta o content.js sob demanda na aba ativa e dispara comandos de tradução ou limpeza.
 *
 * @param {string} command - Identificador do comando acionado ('ativar-traducao' ou 'limpar-traducao').
 */
chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || tab.url.startsWith("chrome://")) return;

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });

    if (command === "ativar-traducao") {
      chrome.tabs.captureVisibleTab(null, { format: 'png' }, (dataUrl) => {
        if (chrome.runtime.lastError) return;
        chrome.tabs.sendMessage(tab.id, {
          action: "TRADUZIR_PAGINA_INTEIRA",
          dataUrl: dataUrl
        });
      });
    } else if (command === "limpar-traducao") {
      chrome.tabs.sendMessage(tab.id, { action: "LIMPAR_BALOES" });
    }
  } catch (err) {
    console.error("Erro no comando de teclado:", err);
  }
});
