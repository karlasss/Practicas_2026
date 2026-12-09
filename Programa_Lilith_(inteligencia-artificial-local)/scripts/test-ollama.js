'use strict';

const ollama = require('../src/services/ollama');

async function main() {
  console.log('1. Comprobando estado de Ollama y modelo...');
  const status = await ollama.checkStatus();
  console.log(JSON.stringify(status, null, 2));

  if (!status.serviceRunning || !status.modelAvailable) {
    console.error('\nOllama o el modelo requerido aún no están disponibles para pruebas de inferencia.');
    process.exitCode = 1;
    return;
  }

  console.log('\n2. Probando respuesta en streaming real...');
  let chunks = 0;
  const result = await ollama.streamChat({
    requestId: 'test-stream',
    systemPrompt: ollama.buildSystemPrompt(),
    messages: ollama.buildBoundedHistory([], 'Preséntate en una sola frase breve.'),
    onToken: (token) => {
      chunks += 1;
      process.stdout.write(token);
    }
  });

  console.log(`\n\nChunks recibidos: ${chunks}, tokens: ${result.evalCount}, tiempo: ${result.durationMs} ms`);

  console.log('\n3. Probando detención de generación (AbortController)...');
  let abortTriggered = false;
  const abortTest = await ollama.streamChat({
    requestId: 'test-abort',
    systemPrompt: ollama.buildSystemPrompt(),
    messages: ollama.buildBoundedHistory([], 'Escribe una lista numerada del 1 al 50 explicando cada número.'),
    onToken: (_token, fullText) => {
      if (!abortTriggered && fullText.length >= 25) {
        abortTriggered = ollama.stopGeneration('test-abort');
      }
    }
  });

  console.log('Generación detenida correctamente:', {
    aborted: abortTest.aborted,
    partialChars: abortTest.content.length
  });

  if (!result.content || chunks === 0 || !abortTest.aborted) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Error en prueba de Ollama:', err.message);
  process.exitCode = 1;
});
