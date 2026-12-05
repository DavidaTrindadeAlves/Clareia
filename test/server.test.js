const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');
const vercelApiHandler = require('../api');
const serverModule = require('../src/server');
const {
  createDatabase,
  createServer,
  createTursoDatabase,
  TursoDatabase,
  validateQuestion,
} = serverModule;

function question(index, area) {
  return {
    id: `${area}-${index}`,
    prompt: `Questão de teste ${area} número ${index}`,
    alternatives: {
      A: 'Alternativa de teste A',
      B: 'Alternativa de teste B',
      C: 'Alternativa de teste C',
      D: 'Alternativa de teste D',
      E: 'Alternativa de teste E',
    },
    answerKey: 'C',
    year: 2024,
    day: 1,
    area,
  };
}

test('exports a default function for Vercel while keeping local server helpers available', () => {
  assert.equal(typeof serverModule, 'function');
  assert.equal(typeof serverModule.createServer, 'function');
  assert.equal(typeof serverModule.createDatabase, 'function');
});

test('restores nested API paths and preserves query parameters after Vercel rewrite', () => {
  assert.equal(
    vercelApiHandler.restoreRequestUrl('/api/index?__apiPath=auth%2Fconfig&returnTo=%2Fhome'),
    '/api/auth/config?returnTo=%2Fhome',
  );
});

test('importa questões com proveniência, monta a prova completa e só libera o gabarito ao finalizar', async (t) => {
  const db = createDatabase(':memory:');
  const server = createServer({ db });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const questions = [
    ...Array.from({ length: 46 }, (_, index) => question(index + 1, 'linguagens')),
    ...Array.from({ length: 46 }, (_, index) => question(index + 1, 'humanas')),
  ];

  const insufficient = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1 }),
  });
  assert.equal(insufficient.status, 422);
  assert.equal((await insufficient.json()).code, 'INSUFFICIENT_QUESTIONS');

  const imported = await fetch(`${baseUrl}/api/admin/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      source: 'Fonte autorizada de teste',
      licenseReference: 'Autorização de teste',
      questions: [...questions, { ...questions[0], id: 'duplicated-question' }],
    }),
  });
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), { imported: 92, skippedAsDuplicates: 1 });

  const started = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1 }),
  });
  assert.equal(started.status, 201);
  const exam = await started.json();
  assert.equal(exam.questions.length, 90);
  assert.equal(exam.questions.filter((item) => item.area === 'linguagens').length, 45);
  assert.equal(exam.questions.filter((item) => item.area === 'humanas').length, 45);
  assert.equal(new Set(exam.questions.map((item) => item.id)).size, 90);
  assert.equal(Object.hasOwn(exam.questions[0], 'answerKey'), false);

  const firstPosition = exam.questions[0].position;
  const secondPosition = exam.questions[1].position;
  const save = await fetch(`${baseUrl}/api/exams/${exam.id}/answers`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: firstPosition, selectedAnswer: 'C' }),
  });
  assert.equal(save.status, 200);
  const unselectedCheck = await fetch(`${baseUrl}/api/exams/${exam.id}/check-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: secondPosition }),
  });
  assert.equal(unselectedCheck.status, 409);

  const correctCheck = await fetch(`${baseUrl}/api/exams/${exam.id}/check-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: firstPosition }),
  });
  assert.equal(correctCheck.status, 200);
  assert.deepEqual(await correctCheck.json(), {
    position: firstPosition,
    selectedAnswer: 'C',
    isCorrect: true,
    answerKey: 'C',
    correctAlternative: 'Alternativa de teste C',
    correctAlternativeFile: '',
    explanation: '',
  });

  const wrongAnswer = await fetch(`${baseUrl}/api/exams/${exam.id}/answers`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: secondPosition, selectedAnswer: 'A' }),
  });
  assert.equal(wrongAnswer.status, 200);
  const wrongCheck = await fetch(`${baseUrl}/api/exams/${exam.id}/check-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: secondPosition }),
  });
  assert.equal(wrongCheck.status, 200);
  const wrongResult = await wrongCheck.json();
  assert.equal(wrongResult.isCorrect, false);
  assert.equal(wrongResult.answerKey, 'C');
  assert.equal(wrongResult.correctAlternative, 'Alternativa de teste C');

  await fetch(`${baseUrl}/api/exams/${exam.id}/answers`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: firstPosition, marked: true }),
  });
  const resumed = await fetch(`${baseUrl}/api/exams/${exam.id}`);
  const resumedExam = await resumed.json();
  assert.equal(resumedExam.questions[firstPosition - 1].selectedAnswer, 'C');
  assert.equal(resumedExam.questions[firstPosition - 1].marked, true);
  assert.equal(Object.hasOwn(resumedExam.questions[0], 'answerKey'), false);

  const finished = await fetch(`${baseUrl}/api/exams/${exam.id}/finish`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  const result = await finished.json();
  assert.equal(result.status, 'completed');
  assert.equal(result.correctCount, 1);
  assert.equal(result.incorrectCount, 1);
  assert.equal(result.unansweredCount, 88);
  assert.equal(result.accuracy, 1);
  assert.equal(result.questions[firstPosition - 1].answerKey, 'C');
  assert.equal(result.questions[firstPosition - 1].isCorrect, true);

  const afterFinish = await fetch(`${baseUrl}/api/exams/${exam.id}/answers`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: firstPosition, selectedAnswer: 'A' }),
  });
  assert.equal(afterFinish.status, 409);
  const checkAfterFinish = await fetch(`${baseUrl}/api/exams/${exam.id}/check-answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ position: firstPosition }),
  });
  assert.equal(checkAfterFinish.status, 409);

  const essayContent = Array.from({ length: 30 }, (_, index) => `Linha ${index + 1}`).join('\n');
  const savedEssay = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Rascunho de teste', content: essayContent }),
  });
  assert.equal(savedEssay.status, 200);
  const essays = await fetch(`${baseUrl}/api/essays`);
  assert.equal((await essays.json())[0].content, essayContent);
  const oversizedEssay = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Rascunho de teste', content: `${essayContent}\nLinha 31` }),
  });
  assert.equal(oversizedEssay.status, 400);

  const secondExamResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1 }),
  });
  const secondExam = await secondExamResponse.json();
  assert.equal(secondExamResponse.status, 201);
  assert.notDeepEqual(
    secondExam.questions.map((item) => item.id).sort(),
    exam.questions.map((item) => item.id).sort(),
  );

  const dayTwo = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 2 }),
  });
  assert.equal(dayTwo.status, 422);
});

test('recusa questão sem proveniência ou fora da matriz do dia', () => {
  const base = question(1, 'linguagens');
  assert.throws(() => validateQuestion(base), /fonte e a referência de licença/);
  assert.throws(() => validateQuestion({
    ...base,
    day: 2,
    source: 'Fonte autorizada',
    licenseReference: 'Licença registrada',
  }), /não correspondem à matriz/);
});

test('gera temas e salva avaliação local por competência, invalidando-a quando o texto muda', async (t) => {
  const db = createDatabase(':memory:');
  const chatPrompts = [];
  const ollamaFetchImpl = async (input, options = {}) => {
    const url = new URL(input);
    if (url.pathname === '/api/tags') {
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200 });
    }
    if (url.pathname === '/api/chat') {
      chatPrompts.push(JSON.parse(options.body).messages[0].content);
      const generatedTheme = chatPrompts[chatPrompts.length - 1].startsWith('Crie uma proposta')
        ? {
          theme: 'Desafios da inclusão digital no Brasil',
          task: 'Redija um texto dissertativo-argumentativo sobre o tema.',
          motivatingTexts: [
            { title: 'Acesso', content: 'Texto original sobre acesso à internet.' },
            { title: 'Cidadania', content: 'Texto original sobre inclusão.' },
          ],
        }
        : {
          competencies: [1, 2, 3, 4, 5].map((number) => ({
            number,
            score: 160,
            feedback: `Comentário fundamentado da competência ${number}.`,
          })),
          generalFeedback: 'A redação apresenta argumentos claros e pode avançar.',
          strengths: ['A tese aparece com clareza no texto.'],
          nextSteps: ['Detalhe melhor a proposta de intervenção.'],
        };
      return new Response(JSON.stringify({ message: { content: JSON.stringify(generatedTheme) } }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'Rota não encontrada.' }), { status: 404 });
  };
  const server = createServer({ db, ollamaFetchImpl, ollamaBaseUrl: 'http://ollama.test' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const status = await fetch(`${baseUrl}/api/ai/status`);
  assert.deepEqual(await status.json(), {
    available: true,
    model: 'qwen2.5:7b',
    reason: 'ready',
    message: 'IA local pronta.',
    provider: 'ollama',
  });

  const themeResponse = await fetch(`${baseUrl}/api/essays/generate-theme`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(themeResponse.status, 200);
  assert.equal((await themeResponse.json()).theme, 'Desafios da inclusão digital no Brasil');

  const id = '00000000-0000-4000-8000-000000000001';
  const saveResponse = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id,
      title: 'Redação de teste',
      prompt: 'Desafios da inclusão digital no Brasil',
      motivation: 'Anotações do estudante',
      content: 'A inclusão digital é um desafio importante. O poder público deve ampliar o acesso à internet.',
    }),
  });
  assert.equal(saveResponse.status, 200);

  const reviewResponse = await fetch(`${baseUrl}/api/essays/${id}/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(reviewResponse.status, 200);
  const review = await reviewResponse.json();
  assert.equal(review.totalScore, 800);
  assert.equal(review.competencies.length, 5);
  assert.equal(review.model, 'qwen2.5:7b');
  assert.equal(chatPrompts.length, 2);

  const titleUpdate = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id,
      title: 'Título revisado',
      prompt: 'Desafios da inclusão digital no Brasil',
      motivation: 'Anotações do estudante',
      content: 'A inclusão digital é um desafio importante. O poder público deve ampliar o acesso à internet.',
    }),
  });
  assert.equal(titleUpdate.status, 200);
  let essaysResponse = await fetch(`${baseUrl}/api/essays`);
  assert.equal((await essaysResponse.json())[0].review.totalScore, 800);

  const contentUpdate = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id,
      title: 'Título revisado',
      prompt: 'Desafios da inclusão digital no Brasil',
      motivation: 'Anotações do estudante',
      content: 'Versão alterada da redação para invalidar a avaliação anterior.',
    }),
  });
  assert.equal(contentUpdate.status, 200);
  essaysResponse = await fetch(`${baseUrl}/api/essays`);
  assert.equal((await essaysResponse.json())[0].review, null);
});

test('usa o Gemini no backend e nunca expõe a chave de API', async (t) => {
  const db = createDatabase(':memory:');
  const requests = [];
  const generatedTheme = {
    theme: 'Desafios da inclusão digital no Brasil',
    task: 'Redija um texto dissertativo-argumentativo sobre o tema.',
    motivatingTexts: [
      { title: 'Acesso', content: 'Texto original sobre acesso à internet.' },
      { title: 'Cidadania', content: 'Texto original sobre inclusão.' },
    ],
  };
  const generatedReview = {
    competencies: [1, 2, 3, 4, 5].map((number) => ({
      number,
      score: 160,
      feedback: `Comentário fundamentado da competência ${number}.`,
    })),
    generalFeedback: 'A redação apresenta argumentos claros e pode avançar.',
    strengths: ['A tese aparece com clareza no texto.'],
    nextSteps: ['Detalhe melhor a proposta de intervenção.'],
  };
  const aiFetchImpl = async (input, options) => {
    const url = new URL(input);
    const requestBody = JSON.parse(options.body);
    requests.push({ url, options, requestBody });
    const isThemeRequest = requestBody.contents[0].parts[0].text.startsWith('Crie uma proposta');
    const result = isThemeRequest ? generatedTheme : generatedReview;
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }],
    }), { status: 200 });
  };
  const server = createServer({
    db,
    aiProvider: 'gemini',
    geminiApiKey: 'server-only-test-key',
    geminiModel: 'gemini-test',
    aiFetchImpl,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const statusResponse = await fetch(`${baseUrl}/api/ai/status`);
  assert.deepEqual(await statusResponse.json(), {
    available: true,
    provider: 'gemini',
    model: 'gemini-test',
    reason: 'ready',
    message: 'Gemini disponível. O texto será enviado ao Google para processamento.',
  });

  const themeResponse = await fetch(`${baseUrl}/api/essays/generate-theme`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(themeResponse.status, 200);
  assert.equal((await themeResponse.json()).model, 'gemini-test');

  const id = '00000000-0000-4000-8000-000000000002';
  const saveResponse = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      id,
      title: 'Redação de teste',
      prompt: 'Desafios da inclusão digital no Brasil',
      motivation: 'Anotações do estudante',
      content: 'A inclusão digital é um desafio importante. O poder público deve ampliar o acesso à internet.',
    }),
  });
  assert.equal(saveResponse.status, 200);

  const reviewResponse = await fetch(`${baseUrl}/api/essays/${id}/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(reviewResponse.status, 200);
  assert.equal((await reviewResponse.json()).model, 'gemini-test');
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.url.pathname, '/v1beta/models/gemini-test:generateContent');
    assert.equal(request.options.headers['x-goog-api-key'], 'server-only-test-key');
    assert.equal(request.requestBody.generationConfig.responseMimeType, 'application/json');
    assert.equal(request.url.search, '');
  }
});

test('informa que a chave Gemini está ausente e não chama o provedor', async (t) => {
  const db = createDatabase(':memory:');
  let requests = 0;
  const server = createServer({
    db,
    aiProvider: 'gemini',
    geminiApiKey: '',
    aiFetchImpl: async () => {
      requests += 1;
      return new Response('{}', { status: 200 });
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const status = await (await fetch(`${baseUrl}/api/ai/status`)).json();
  assert.equal(status.available, false);
  assert.equal(status.reason, 'api_key_missing');

  const response = await fetch(`${baseUrl}/api/essays/generate-theme`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /GEMINI_API_KEY/);
  assert.equal(requests, 0);
});

test('informa quando o modelo local está ausente e não tenta gerar conteúdo', async (t) => {
  const db = createDatabase(':memory:');
  let chatRequests = 0;
  const ollamaFetchImpl = async (input) => {
    if (new URL(input).pathname === '/api/tags') {
      return new Response(JSON.stringify({ models: [] }), { status: 200 });
    }
    chatRequests += 1;
    return new Response('{}', { status: 200 });
  };
  const server = createServer({ db, ollamaFetchImpl, ollamaBaseUrl: 'http://ollama.test' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const statusResponse = await fetch(`${baseUrl}/api/ai/status`);
  const status = await statusResponse.json();
  assert.equal(status.available, false);
  assert.equal(status.reason, 'model_missing');

  const themeResponse = await fetch(`${baseUrl}/api/essays/generate-theme`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(themeResponse.status, 503);
  assert.match((await themeResponse.json()).error, /ollama pull qwen2.5:7b/);
  assert.equal(chatRequests, 0);
});

test('migra rascunhos existentes para armazenar avaliações sem apagar o conteúdo', (t) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'enem-essay-migration-'));
  let db;
  t.after(() => {
    if (db) db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });
  const dbPath = path.join(tempDir, 'legacy.sqlite');
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE essays (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL DEFAULT '',
      motivation TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO essays (id, title, content, created_at, updated_at)
    VALUES ('legacy', 'Rascunho preservado', 'Texto antigo', 'ontem', 'ontem');
  `);
  legacyDb.close();

  db = createDatabase(dbPath);
  const row = db.prepare('SELECT title, content, review_json, reviewed_at FROM essays WHERE id = ?').get('legacy');
  assert.deepEqual({ ...row }, {
    title: 'Rascunho preservado',
    content: 'Texto antigo',
    review_json: null,
    reviewed_at: null,
  });
});

test('sincroniza edições paginadas da API com variantes de idioma e imagens', async (t) => {
  const db = createDatabase(':memory:');
  const apiRequests = [];
  const sourceQuestions = [
    ...Array.from({ length: 45 }, (_, index) => {
      const number = index + 1;
      return {
        title: `Questão ${number} — ENEM 2023`,
        index: number,
        discipline: 'linguagens',
        language: number <= 5 ? 'espanhol' : null,
        year: 2023,
        context: `Texto de apoio ${number}`,
        files: number === 1 ? ['https://enem.dev/2023/questions/support.png'] : [],
        alternativesIntroduction: `Enunciado ${number}`,
        correctAlternative: 'C',
        alternatives: ['A', 'B', 'C', 'D', 'E'].map((letter) => ({
          letter,
          text: `Alternativa ${letter} da questão ${number}`,
          file: number === 1 && letter === 'A' ? 'https://enem.dev/2023/questions/alternative.png' : null,
          isCorrect: letter === 'C',
        })),
      };
    }),
    ...Array.from({ length: 46 }, (_, index) => {
      const number = index + 46;
      return {
        title: `Questão ${number} — ENEM 2023`,
        index: number,
        discipline: 'ciencias-humanas',
        language: null,
        year: 2023,
        context: `Texto de apoio ${number}`,
        files: [],
        alternativesIntroduction: `Enunciado ${number}`,
        correctAlternative: 'C',
        alternatives: ['A', 'B', 'C', 'D', ...(number === 91 ? [] : ['E'])].map((letter) => ({
          letter,
          text: `Alternativa ${letter} da questão ${number}`,
          file: null,
          isCorrect: letter === 'C',
        })),
      };
    }),
  ];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    apiRequests.push(url);
    if (url.pathname === '/v1/exams') {
      return new Response(JSON.stringify([{
        year: 2023,
        languages: [{ value: 'espanhol' }, { value: 'ingles' }],
      }]), { status: 200 });
    }
    if (url.pathname === '/v1/exams/2023/questions') {
      const limit = Number(url.searchParams.get('limit'));
      const offset = Number(url.searchParams.get('offset'));
      const language = url.searchParams.get('language');
      const questions = sourceQuestions.slice(offset, offset + limit).map((question) => {
        if (question.discipline !== 'linguagens' || question.index > 5) return question;
        return {
          ...question,
          language: language || 'espanhol',
          context: `Texto de apoio ${question.index} ${language || 'espanhol'}`,
        };
      });
      return new Response(JSON.stringify({
        metadata: { limit, offset, total: sourceQuestions.length, hasMore: offset + limit < sourceQuestions.length },
        questions,
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
  };
  const server = createServer({ db, fetchImpl, apiDelayMs: 0 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const started = await fetch(`${baseUrl}/api/admin/sync-enem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(started.status, 202);

  let job;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/admin/sync-enem`);
    job = (await response.json()).job;
    if (job.status !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(job.status, 'completed', job.error);
  assert.equal(job.totalYears, 1);
  assert.equal(job.processedYears, 1);
  assert.equal(job.pagesCompleted, 4);
  assert.equal(job.imported, 95);
  assert.equal(job.skippedAsDuplicates, 85);
  assert.equal(job.rejected, 1);
  assert.match(job.error, /ENEM 2023, questão 91/);
  assert.equal(apiRequests.filter((url) => url.pathname.endsWith('/questions')).length, 4);

  const secondSyncResponse = await fetch(`${baseUrl}/api/admin/sync-enem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(secondSyncResponse.status, 202);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/admin/sync-enem`);
    job = (await response.json()).job;
    if (job.status !== 'running') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(job.status, 'completed', job.error);
  assert.equal(job.imported, 0);
  assert.equal(job.skippedAsDuplicates, 180);

  const englishExamResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1, language: 'ingles' }),
  });
  assert.equal(englishExamResponse.status, 201);
  const englishExam = await englishExamResponse.json();
  const languageQuestions = englishExam.questions.filter((question) => question.area === 'linguagens');
  assert.equal(languageQuestions.length, 45);
  assert.equal(languageQuestions.filter((question) => question.language === 'ingles').length, 5);
  assert.equal(languageQuestions.find((question) => question.originalNumber === 1).media.length, 1);
  assert.equal(languageQuestions.find((question) => question.originalNumber === 1).alternatives.A.file, 'https://enem.dev/2023/questions/alternative.png');
  assert.equal(Object.hasOwn(englishExam.questions[0], 'answerKey'), false);
  const statsResponse = await fetch(`${baseUrl}/api/admin/stats`);
  assert.equal((await statsResponse.json()).questionCount, 95);
});

test('protects cloud administration and enables resumable ENEM synchronization on Vercel', async (t) => {
  const db = createDatabase(':memory:');
  const server = createServer({
    db,
    adminToken: 'test-admin-key',
    requireAdminToken: true,
    serverless: true,
    aiEnabled: false,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const denied = await fetch(`${baseUrl}/api/admin/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(denied.status, 401);

  const imported = await fetch(`${baseUrl}/api/admin/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-token': 'test-admin-key' },
    body: JSON.stringify({
      source: 'Fonte autorizada de teste',
      licenseReference: 'Autorização de teste',
      questions: [question(1, 'linguagens')],
    }),
  });
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), { imported: 1, skippedAsDuplicates: 0 });

  const syncStatus = await fetch(`${baseUrl}/api/admin/sync-enem`);
  assert.deepEqual(await syncStatus.json(), { job: null, syncAvailable: true, stepBased: true });

  const unauthorizedStep = await fetch(`${baseUrl}/api/admin/sync-enem/step`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'unknown' }),
  });
  assert.equal(unauthorizedStep.status, 401);

  const aiStatus = await fetch(`${baseUrl}/api/ai/status`);
  assert.equal((await aiStatus.json()).available, false);
});

test('sincroniza a API ENEM em etapas autenticadas e persiste o cursor no banco', async (t) => {
  const db = createDatabase(':memory:');
  const apiRequests = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    apiRequests.push(url.pathname);
    if (url.pathname === '/v1/exams') {
      return new Response(JSON.stringify([{ year: 2024, languages: [{ value: 'espanhol' }] }]), { status: 200 });
    }
    if (url.pathname === '/v1/exams/2024/questions') {
      return new Response(JSON.stringify({
        metadata: { limit: 50, offset: 0, total: 1, hasMore: false },
        questions: [{
          title: 'ENEM 2024',
          index: 1,
          discipline: 'matematica',
          language: null,
          year: 2024,
          context: '',
          files: [],
          alternativesIntroduction: 'Quanto é 2 + 2?',
          correctAlternative: 'C',
          alternatives: ['A', 'B', 'C', 'D', 'E'].map((letter) => ({
            letter,
            text: `Alternativa ${letter}`,
            file: null,
          })),
        }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
  };
  const server = createServer({
    db,
    fetchImpl,
    adminToken: 'test-admin-key',
    requireAdminToken: true,
    serverless: true,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const headers = { 'content-type': 'application/json', 'x-admin-token': 'test-admin-key' };

  const started = await fetch(`${baseUrl}/api/admin/sync-enem`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(started.status, 202);
  const { job: startedJob } = await started.json();
  assert.equal(startedJob.status, 'running');
  assert.deepEqual(apiRequests, []);

  const firstStep = await fetch(`${baseUrl}/api/admin/sync-enem/step`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: startedJob.id }),
  });
  assert.equal(firstStep.status, 200);
  assert.equal((await firstStep.json()).job.totalYears, 1);
  assert.deepEqual(apiRequests, ['/v1/exams']);

  const secondStep = await fetch(`${baseUrl}/api/admin/sync-enem/step`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ id: startedJob.id }),
  });
  const { job: completedJob } = await secondStep.json();
  assert.equal(completedJob.status, 'completed', completedJob.error);
  assert.equal(completedJob.processedYears, 1);
  assert.equal(completedJob.pagesCompleted, 1);
  assert.equal(completedJob.imported, 1);
  assert.deepEqual(apiRequests, ['/v1/exams', '/v1/exams/2024/questions']);

  const storedQuestion = await db.prepare('SELECT source, license_reference FROM questions').get();
  assert.equal(storedQuestion.source, 'API ENEM (enem.dev)');
  assert.match(storedQuestion.license_reference, /GPL-2.0/);
});

test('inicia automaticamente uma sincronização hospedada sem repetir jobs nem expor a chave administrativa', async (t) => {
  const db = createDatabase(':memory:');
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname === '/v1/exams') {
      return new Response(JSON.stringify([{ year: 2024, languages: [] }]), { status: 200 });
    }
    if (url.pathname === '/v1/exams/2024/questions') {
      return new Response(JSON.stringify({
        metadata: { limit: 50, offset: 0, total: 0, hasMore: false },
        questions: [],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: { message: 'Not found' } }), { status: 404 });
  };
  const server = createServer({
    db,
    fetchImpl,
    adminToken: 'test-admin-key',
    requireAdminToken: true,
    serverless: true,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const startAutoSync = () => fetch(`${baseUrl}/api/admin/sync-enem/auto`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });

  const firstStart = await startAutoSync();
  const { job: firstJob } = await firstStart.json();
  assert.equal(firstStart.status, 202);
  assert.equal(firstJob.status, 'running');
  assert.equal(firstJob.autoSync, true);

  const repeatedStart = await startAutoSync();
  const { job: repeatedJob } = await repeatedStart.json();
  assert.equal(repeatedJob.id, firstJob.id);

  db.prepare("UPDATE import_runs SET status = 'failed' WHERE id = ?").run(firstJob.id);
  const retryStart = await startAutoSync();
  const { job: retryJob } = await retryStart.json();
  assert.equal(retryJob.status, 'running');
  assert.notEqual(retryJob.id, firstJob.id);

  const repeatedRetry = await startAutoSync();
  assert.equal((await repeatedRetry.json()).job.id, retryJob.id);

  const manualStart = await fetch(`${baseUrl}/api/admin/sync-enem`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(manualStart.status, 401);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const step = await fetch(`${baseUrl}/api/admin/sync-enem/step`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: retryJob.id }),
    });
    assert.equal(step.status, 200);
  }
  const status = await fetch(`${baseUrl}/api/admin/sync-enem?id=${retryJob.id}`);
  const { job: completedJob } = await status.json();
  assert.equal(completedJob.status, 'completed');
});

test('adapts Turso query results and named parameters', async () => {
  const calls = [];
  const client = {
    async execute(statement) {
      calls.push(statement);
      return {
        rows: [{ id: 'question-1' }],
        rowsAffected: 1,
        lastInsertRowid: 1,
      };
    },
  };
  const db = new TursoDatabase(client);

  assert.deepEqual(await db.prepare('SELECT id FROM questions WHERE id = ?').get('question-1'), {
    id: 'question-1',
  });
  assert.deepEqual(await db.prepare('INSERT INTO questions (id) VALUES (@id)').run({ id: 'question-1' }), {
    changes: 1,
    lastInsertRowid: 1,
  });
  assert.deepEqual(calls.map((call) => call.args), [
    ['question-1'],
    { id: 'question-1' },
  ]);
});

test('exige sessão Supabase confirmada e isola simulados e redações por conta', async (t) => {
  const db = createDatabase(':memory:');
  const now = new Date().toISOString();
  const examInsert = db.prepare(`
    INSERT INTO exams (id, user_id, day, status, started_at, ends_at, completed_at, total_count, correct_count)
    VALUES (?, ?, 1, ?, ?, ?, ?, 90, 45)
  `);
  examInsert.run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'user-a', 'completed', now, now, now);
  examInsert.run('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'user-b', 'completed', now, now, now);
  examInsert.run('cccccccc-cccc-4ccc-8ccc-cccccccccccc', null, 'completed', now, now, now);
  const essayInsert = db.prepare(`
    INSERT INTO essays (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
  `);
  essayInsert.run('essay-a', 'user-a', 'Redação privada A', now, now);
  essayInsert.run('essay-b', 'user-b', 'Redação privada B', now, now);
  essayInsert.run('essay-legacy', null, 'Rascunho antigo', now, now);

  const usersByToken = {
    'token-a': { id: 'user-a', email: 'a@example.com', email_confirmed_at: now },
    'token-b': { id: 'user-b', email: 'b@example.com', email_confirmed_at: now },
    'token-unconfirmed': { id: 'user-c', email: 'c@example.com', email_confirmed_at: null },
  };
  const authClient = {
    auth: {
      async getUser(token) {
        const user = usersByToken[token];
        return user
          ? { data: { user }, error: null }
          : { data: { user: null }, error: { status: 401 } };
      },
    },
  };
  const server = createServer({
    db,
    requireAuth: true,
    requireAdminToken: true,
    adminToken: 'test-admin-token',
    adminEmails: ' A@example.com ; ',
    aiProvider: 'gemini',
    geminiApiKey: 'server-only-test-key',
    geminiModel: 'test-model',
    authClient,
    supabaseUrl: 'https://auth.example.com',
    supabaseAnonKey: 'public-test-key',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const request = (url, token) => fetch(`${baseUrl}${url}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });

  const config = await request('/api/auth/config');
  assert.deepEqual(await config.json(), {
    enabled: true,
    supabaseUrl: 'https://auth.example.com',
    supabaseAnonKey: 'public-test-key',
  });
  assert.equal((await request('/api/dashboard')).status, 401);
  assert.equal((await request('/api/dashboard', 'invalid')).status, 401);
  assert.equal((await request('/api/dashboard', 'token-unconfirmed')).status, 403);
  assert.deepEqual(await (await request('/api/admin/access', 'token-a')).json(), { isAdmin: true });
  assert.deepEqual(await (await request('/api/admin/access', 'token-b')).json(), { isAdmin: false });
  assert.equal((await request('/api/admin/stats', 'token-b')).status, 403);
  assert.deepEqual(await (await request('/api/ai/status', 'token-b')).json(), { available: true });
  assert.deepEqual(await (await request('/api/ai/status', 'token-a')).json(), {
    available: true,
    provider: 'gemini',
    model: 'test-model',
    reason: 'ready',
    message: 'Gemini disponível. O texto será enviado ao Google para processamento.',
  });

  const dashboardA = await (await request('/api/dashboard', 'token-a')).json();
  assert.equal(dashboardA.completedCount, 1);
  assert.deepEqual(dashboardA.completed.map((exam) => exam.id), ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']);
  const essaysA = await (await request('/api/essays', 'token-a')).json();
  assert.deepEqual(essaysA.map((essay) => essay.id), ['essay-a']);
  assert.equal((await request('/api/exams/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'token-a')).status, 404);
  assert.equal((await request('/api/exams/cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'token-a')).status, 404);

  const saveEssay = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer token-a',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ title: 'Minha redação', content: 'Texto de teste.' }),
  });
  assert.equal(saveEssay.status, 200);
  const { id: createdEssayId } = await saveEssay.json();
  assert.equal(
    db.prepare('SELECT user_id FROM essays WHERE id = ?').get(createdEssayId).user_id,
    'user-a',
  );

  const examQuestions = [
    ...Array.from({ length: 45 }, (_, index) => question(index + 1, 'linguagens')),
    ...Array.from({ length: 45 }, (_, index) => question(index + 1, 'humanas')),
  ];
  const imported = await fetch(`${baseUrl}/api/admin/import`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer token-a',
      'x-admin-token': 'test-admin-token',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      source: 'Fonte autorizada de teste',
      licenseReference: 'Autorização de teste',
      questions: examQuestions,
    }),
  });
  assert.equal(imported.status, 200);
  const createdExamResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { authorization: 'Bearer token-a', 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1, language: 'espanhol' }),
  });
  assert.equal(createdExamResponse.status, 201);
  const createdExam = await createdExamResponse.json();
  assert.equal(
    db.prepare('SELECT user_id FROM exams WHERE id = ?').get(createdExam.id).user_id,
    'user-a',
  );
  assert.equal((await request(`/api/exams/${createdExam.id}`, 'token-b')).status, 404);

  const overwriteEssay = await fetch(`${baseUrl}/api/essays`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer token-a',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ id: 'essay-b', title: 'Tentativa', content: 'Texto.' }),
  });
  assert.equal(overwriteEssay.status, 404);
});

test('adiciona sync_state em bancos Turso existentes', async (t) => {
  const previousUrl = process.env.TURSO_DATABASE_URL;
  const previousToken = process.env.TURSO_AUTH_TOKEN;
  const databaseUrl = 'file::memory:';
  let legacyClient = createClient({ url: databaseUrl });
  let db;

  t.after(async () => {
    if (db) await db.close();
    if (legacyClient) await legacyClient.close();
    if (typeof previousUrl === 'undefined') delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = previousUrl;
    if (typeof previousToken === 'undefined') delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = previousToken;
  });

  await legacyClient.execute(`
    CREATE TABLE import_runs (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      total_years INTEGER NOT NULL,
      processed_years INTEGER NOT NULL DEFAULT 0,
      pages_completed INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0,
      duplicate_count INTEGER NOT NULL DEFAULT 0,
      rejected_count INTEGER NOT NULL DEFAULT 0,
      auto_sync INTEGER NOT NULL DEFAULT 0,
      error TEXT
    )
  `);
  await legacyClient.execute(`
    CREATE TABLE exams (
      id TEXT PRIMARY KEY,
      day INTEGER NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ends_at TEXT NOT NULL,
      completed_at TEXT,
      total_count INTEGER NOT NULL DEFAULT 90,
      correct_count INTEGER,
      results TEXT
    )
  `);
  await legacyClient.execute(`
    CREATE TABLE essays (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL DEFAULT '',
      motivation TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  await legacyClient.close();
  legacyClient = null;

  process.env.TURSO_DATABASE_URL = databaseUrl;
  process.env.TURSO_AUTH_TOKEN = 'local-test-token';
  db = await createTursoDatabase({ client: legacyClient });
  legacyClient = null;

  const columns = await db.prepare('PRAGMA table_info(import_runs)').all();
  assert.equal(columns.find((column) => column.name === 'sync_state').dflt_value, "''");
  assert.ok((await db.prepare('PRAGMA table_info(exams)').all()).some((column) => column.name === 'user_id'));
  assert.ok((await db.prepare('PRAGMA table_info(essays)').all()).some((column) => column.name === 'user_id'));
});

test('runs imports and exam creation through the Turso-compatible database adapter', async (t) => {
  const previousUrl = process.env.TURSO_DATABASE_URL;
  const previousToken = process.env.TURSO_AUTH_TOKEN;
  process.env.TURSO_DATABASE_URL = 'file::memory:';
  process.env.TURSO_AUTH_TOKEN = 'local-test-token';
  let db;
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (db) await db.close();
    if (typeof previousUrl === 'undefined') delete process.env.TURSO_DATABASE_URL;
    else process.env.TURSO_DATABASE_URL = previousUrl;
    if (typeof previousToken === 'undefined') delete process.env.TURSO_AUTH_TOKEN;
    else process.env.TURSO_AUTH_TOKEN = previousToken;
  });

  db = await createTursoDatabase();
  server = createServer({
    db,
    adminToken: 'test-admin-key',
    requireAdminToken: true,
    serverless: true,
    aiEnabled: false,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const questions = [
    ...Array.from({ length: 45 }, (_, index) => question(index + 1, 'linguagens')),
    ...Array.from({ length: 45 }, (_, index) => question(index + 1, 'humanas')),
  ];

  const imported = await fetch(`${baseUrl}/api/admin/import`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-admin-token': 'test-admin-key',
    },
    body: JSON.stringify({
      source: 'Fonte autorizada de teste',
      licenseReference: 'Autorização de teste',
      questions,
    }),
  });
  assert.equal(imported.status, 200);
  assert.deepEqual(await imported.json(), { imported: 90, skippedAsDuplicates: 0 });

  const examResponse = await fetch(`${baseUrl}/api/exams`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ day: 1 }),
  });
  assert.equal(examResponse.status, 201);
  assert.equal((await examResponse.json()).questions.length, 90);
});
