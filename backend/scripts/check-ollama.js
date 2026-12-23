// Checks that Ollama and the two models are ready: npm run ollama:check
//
//   1. Ollama is running
//   2. the embedding model and chat model are installed
//   3. the embedding model answers, and its vector size matches EMBEDDING_DIMENSIONS
//   4. the chat model answers
// Exits with code 1 if anything is wrong, and says how to fix it.
import { env } from '../src/config/env.js';
import { createOllamaClient, hasModel } from '../src/clients/ollama.client.js';

const embedModel = env.OLLAMA_EMBEDDING_MODEL;
const chatModel = env.OLLAMA_CHAT_MODEL;
const client = createOllamaClient({ baseUrl: env.OLLAMA_BASE_URL });

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function timed(fn) {
  const start = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - start };
}

function fail(message, fix) {
  console.error(`  FAIL: ${message}`);
  if (fix) console.error(`  Fix:  ${fix}`);
  process.exit(1);
}

async function main() {
  console.log(`Ollama address: ${env.OLLAMA_BASE_URL}`);

  console.log('\n1. Is Ollama running?');
  const version = await client.getVersion().catch((err) => fail(err.message, 'Start the Ollama app, then run this again.'));
  console.log(`  OK: Ollama ${version ?? '(version unknown)'}`);

  console.log('\n2. Are the models installed?');
  const installed = await client.listModels().catch((err) => fail(err.message));
  console.log(`  Installed: ${installed.length ? installed.join(', ') : '(none)'}`);
  for (const model of [embedModel, chatModel]) {
    if (!hasModel(installed, model)) fail(`"${model}" is not installed`, `ollama pull ${model}`);
    console.log(`  OK: ${model}`);
  }

  console.log(`\n3. Embedding model (${embedModel})`);
  const first = await timed(() =>
    client.embed(embedModel, ['The cat sat on the mat.'], { timeout: env.OLLAMA_EMBED_TIMEOUT_MS })
  ).catch((err) => fail(err.message));
  const dimensions = first.value[0].length;
  console.log(`  Vector size: ${dimensions} (first call, includes loading the model: ${seconds(first.ms)})`);
  if (dimensions !== env.EMBEDDING_DIMENSIONS) {
    fail(
      `the model returns ${dimensions} numbers per vector, but EMBEDDING_DIMENSIONS and the database column expect ${env.EMBEDDING_DIMENSIONS}`,
      'Use a model with matching size, or add a migration that changes the vector(N) column and set EMBEDDING_DIMENSIONS to match.'
    );
  }
  console.log(`  OK: matches EMBEDDING_DIMENSIONS=${env.EMBEDDING_DIMENSIONS}`);

  const sentences = [
    'A kitten is sleeping on the sofa.',
    'A small cat naps on the couch.',
    'Quarterly tax returns are due next month.',
  ];
  const batch = await timed(() =>
    client.embed(embedModel, sentences, { timeout: env.OLLAMA_EMBED_TIMEOUT_MS })
  ).catch((err) => fail(err.message));
  const [v1, v2, v3] = batch.value;
  const similar = cosine(v1, v2);
  const unrelated = cosine(v1, v3);
  console.log(`  Similarity, cat sentences: ${similar.toFixed(3)}`);
  console.log(`  Similarity, cat vs taxes:  ${unrelated.toFixed(3)}  (${seconds(batch.ms)} for 3 texts)`);
  if (!(similar > unrelated)) {
    fail('related sentences did not score higher than unrelated ones', 'Something is wrong with the embedding model; try pulling it again.');
  }
  console.log('  OK: related text scores higher than unrelated text');

  console.log(`\n4. Chat model (${chatModel})`);
  const reply = await timed(() =>
    client.chat(chatModel, [{ role: 'user', content: 'Reply with the single word: ready' }], {
      timeout: env.OLLAMA_CHAT_TIMEOUT_MS,
      options: { temperature: 0, num_predict: 16 },
    })
  ).catch((err) => fail(err.message));
  console.log(`  Reply: "${reply.value.trim()}" (${seconds(reply.ms)}, includes loading the model)`);
  console.log('  OK');

  console.log('\nAll checks passed.');
}

main().catch((err) => fail(err.message));
