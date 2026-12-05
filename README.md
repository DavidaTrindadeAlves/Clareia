# Clareia — simulador do ENEM

Aplicação web local, em português, para fazer simulados, corrigir respostas e guardar redações. O projeto não vem com questões de exemplo: nenhuma questão histórica ou gabarito é inventado ou incluído no banco.

## Requisitos e execução

- Node.js 22.5 ou mais recente (usa o módulo SQLite integrado ao Node).
- A execução local não requer uma conta em serviços externos. As dependências do projeto são instaladas pelo npm.

Na pasta `Enem`, execute:

```powershell
npm install
npm start
```

Abra <http://127.0.0.1:3000>. O servidor escuta apenas no computador local. O banco persistente é criado automaticamente em `data/enem.sqlite`. Para usar outra localização, configure a variável `ENEM_DB_PATH`; a porta também pode ser definida com `PORT`.

Para executar os testes:

```powershell
npm test
```

## O que está implementado

- Painel de início com histórico e estatísticas dos simulados concluídos.
- Simulados de 90 questões: 45 por área, conforme a divisão do Dia 1 ou do Dia 2.
- Navegação por área e por matéria somente quando a questão traz uma classificação explícita; matérias ausentes na fonte não são inferidas.
- Modo de foco que amplia a questão e oculta a navegação, além de alternância entre tema claro e escuro com preferência salva neste dispositivo.
- Seleção aleatória que prioriza questões ainda não respondidas em simulados anteriores.
- Respostas e marcações para revisão salvas na base local.
- Cronômetro persistente: 5h30 para o Dia 1 e 5h para o Dia 2; o tempo expirado encerra a prova.
- Gabarito preservado durante a prova até o estudante pedir **Conferir resposta** para uma questão respondida; cada conferência mostra se acertou, a alternativa correta e, quando disponível, a explicação.
- Estatísticas por área e percentual de acertos — sem apresentar esse resultado como nota TRI.
- Editor de redação com salvamento automático, contador de palavras e limite de 30 linhas; gera propostas originais e devolutivas estimadas nas cinco competências com Ollama local ou Gemini na versão publicada.
- Sincronização em segundo plano com a API enem.dev, com paginação, controle de ritmo, deduplicação, imagens e variantes de Inglês/Espanhol.
- Tela de administração para acompanhar importações, distribuição do acervo e ignorar duplicatas.

## IA para redação (opcional)

### Execução local com Ollama

Na execução local, o Ollama processa os textos neste computador. Para ativar:

1. Instale e inicie o [Ollama](https://ollama.com/download).
2. Baixe o modelo padrão com `ollama pull qwen2.5:7b`.
3. Atualize ou reabra a seção **Redação**.

O modelo local pode ser alterado pela variável `ENEM_OLLAMA_MODEL`.

### Versão publicada com Gemini

Na Vercel, a IA da redação usa o Gemini. Crie uma chave no [Google AI Studio](https://aistudio.google.com/apikey) e adicione `GEMINI_API_KEY` às variáveis de ambiente do projeto na Vercel. Opcionalmente, configure `GEMINI_MODEL` (o padrão é `gemini-3.5-flash-lite`) e faça um novo deploy. A chave fica somente no servidor; não a coloque no repositório nem no código do navegador. Quotas e condições do plano gratuito podem mudar; confira os termos do Google antes de usar textos reais.

Na versão publicada, o tema, os textos de apoio e a redação são enviados ao Google Gemini para processamento. Evite incluir dados pessoais.

A geração produz um tema original e dois textos sintéticos de apoio; eles não são temas oficiais, citações nem fontes reais. A avaliação estima as cinco competências em faixas de 0 a 200, totalizando até 1.000 pontos, mas não substitui uma correção humana e não representa nota oficial do ENEM. O resultado é guardado junto à redação; alterar o tema, as anotações ou o texto invalida a avaliação anterior.

## Importar questões

Na seção **Banco de questões**, use **Sincronizar banco** para consultar as edições atualmente disponíveis (2009–2023) em [enem.dev](https://docs.enem.dev/introduction). A sincronização consulta a lista da API, então reconhecerá edições novas quando forem disponibilizadas. Ela:

- busca somente quando iniciada pelo estudante, não ao abrir uma prova;
- pagina os resultados e respeita a limitação documentada de uma requisição por segundo;
- importa as variantes disponíveis de Espanhol e Inglês e deduplica as questões repetidas entre elas;
- guarda a fonte, referência de licença, gabarito e imagens hospedadas em `enem.dev`;
- continua no servidor em segundo plano e mostra o andamento no painel.

A prova do Dia 1 permite escolher o idioma de Linguagens. Caso a edição atualizada não tenha questões suficientes naquele idioma, o sistema informa a quantidade disponível e não completa a prova com itens inventados.

Também é possível importar JSON de outras fontes que permitam o uso. Registre a licença ou autorização correspondente:

```json
{
  "source": "Identificação da fonte autorizada",
  "licenseReference": "URL, licença ou referência da autorização",
  "questions": [
    {
      "prompt": "Enunciado da questão",
      "support": "Texto de apoio (opcional)",
      "alternatives": {
        "A": { "text": "Alternativa A", "file": "" },
        "B": "Alternativa B",
        "C": "Alternativa C",
        "D": "Alternativa D",
        "E": "Alternativa E"
      },
      "answerKey": "C",
      "year": 2024,
      "day": 1,
      "area": "linguagens",
      "language": "espanhol",
      "subject": "Disciplina (opcional)",
      "originalNumber": 1,
      "media": ["https://enem.dev/2024/questions/imagem.png"],
      "explanation": "Comentário da questão (opcional)"
    }
  ]
}
```

Áreas aceitas: `linguagens` e `humanas` no Dia 1; `natureza` e `matematica` no Dia 2. Alternativas também podem ser strings simples. `language` aceita `ingles` ou `espanhol`; `media` e arquivos de alternativas aceitam URLs HTTPS hospedadas em `enem.dev`. A fonte e a referência de licença podem ser informadas no nível de cada questão em vez de no topo do arquivo. Questões sem enunciado, alternativas completas, gabarito, ano, classificação ou proveniência são recusadas. Questões duplicadas são ignoradas comparando enunciado, contexto, alternativas, idioma e imagens.

Para liberar o início de um simulado, importe pelo menos 45 questões de cada uma das duas áreas daquele dia. Se o acervo não for suficiente, a aplicação informa o que falta e não completa a prova com conteúdo fictício.

### Fonte e licença da API

A documentação do projeto enem.dev informa que seus dados são disponibilizados sob GNU GPL-2.0. A importação registra essa informação e a fonte em cada questão. Consulte os [termos da API](https://docs.enem.dev/introduction), o [repositório e os dados brutos](https://github.com/yunger7/enem-api/tree/main/public) e a [licença](https://github.com/yunger7/enem-api/blob/main/LICENSE) antes de redistribuir o banco ou usar os dados fora deste projeto. As questões mantêm a atribuição à API; imagens hospedadas em `enem.dev` são exibidas a partir da fonte.

## Privacidade e limites

Este projeto é uma aplicação local de usuário único: não possui cadastro/login, papéis multiusuário ou publicação na internet. As respostas e redações ficam no dispositivo; a sincronização consulta `enem.dev` apenas quando solicitada, e as imagens importadas são carregadas do domínio de origem ao abrir as questões. A IA opcional processa os textos pelo Ollama no próprio computador e salva as avaliações na base local. A base SQLite fica em `data/enem.sqlite`; faça cópias de segurança por um procedimento apropriado ao seu sistema.

Além da API, a importação manual recebe JSON estruturado e não extrai PDFs. A aplicação não calcula TRI oficial.

### Uso publicado na internet

O modo padrão continua sendo local. Quando hospedado na Vercel, o backend usa um banco Turso configurado por `TURSO_DATABASE_URL` e `TURSO_AUTH_TOKEN`. Configure também `ADMIN_TOKEN` como variável secreta na Vercel para proteger a importação de questões. Não coloque esses valores no repositório.

O banco Turso começa vazio: `data/enem.sqlite` é local e não é enviado ao GitHub nem copiado automaticamente. Os dados criados na versão hospedada ficam compartilhados entre todos os visitantes, inclusive respostas e redações. Na Vercel, a primeira abertura da seção **Banco de questões** inicia automaticamente uma sincronização global com enem.dev, sem solicitar a chave administrativa; aberturas seguintes retomam o mesmo trabalho ou mostram seu resultado. Cada chamada processa uma página e salva o cursor no Turso, sem uma função longa em segundo plano. A API limita chamadas sem cache a uma por segundo, então a importação pode levar alguns minutos.

Para publicar na Vercel:

1. Crie um banco no Turso e obtenha a URL e o token de autenticação.
2. Em **Vercel → Project → Settings → Environment Variables**, configure `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` e `ADMIN_TOKEN` para o ambiente **Production**.
3. Gere uma chave administrativa forte no PowerShell com `node -p "require('node:crypto').randomBytes(32).toString('hex')"` e cadastre o resultado como `ADMIN_TOKEN`. Não compartilhe essa chave.
4. Faça um novo deploy. A primeira abertura de **Banco de questões** inicia a sincronização automática e mostra o progresso. A chave administrativa continua necessária para importar JSON ou iniciar uma nova sincronização manual.

## API local

- `GET /api/dashboard` — resumo e histórico.
- `GET /api/admin/stats` — distribuição do banco.
- `GET /api/admin/sync-enem` — andamento da última sincronização.
- `POST /api/admin/sync-enem/auto` — iniciar ou retomar a sincronização automática e global na Vercel, sem chave administrativa.
- `POST /api/admin/sync-enem` — iniciar sincronização da API enem.dev.
- `POST /api/admin/sync-enem/step` — avançar uma página da sincronização automática na Vercel; jobs manuais exigem `x-admin-token`.
- `POST /api/admin/import` — validar e importar JSON; na Vercel, exige o cabeçalho `x-admin-token`.
- `POST /api/exams` com `{"day":1,"language":"espanhol"}` ou `{"day":2}` — montar uma prova completa.
- `GET /api/exams/:id` — retomar prova; antes do término não retorna gabarito.
- `PUT /api/exams/:id/answers` — salvar `{ "position": 1, "selectedAnswer": "A", "marked": true }`; os campos podem ser atualizados separadamente.
- `POST /api/exams/:id/check-answer` com `{ "position": 1 }` — conferir uma resposta durante um simulado ativo; revela o gabarito somente dessa questão.
- `POST /api/exams/:id/finish` — finalizar e corrigir.
- `GET /api/essays` e `POST /api/essays` — listar e salvar rascunhos.
- `GET /api/ai/status` — verificar disponibilidade do Ollama e do modelo local.
- `POST /api/essays/generate-theme` — gerar uma proposta original de redação.
- `POST /api/essays/:id/review` — avaliar localmente a redação salva pelas cinco competências.
#   C l a r e i a  
 