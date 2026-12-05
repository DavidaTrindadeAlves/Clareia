# Login e configuração do Supabase

Na Vercel, o Clareia usa o Supabase Auth para cadastro, login, confirmação de email e recuperação de senha. O Supabase verifica senhas; o Clareia não as armazena. A API valida a sessão antes de atender rotas e associa simulados e redações à conta autenticada.

O banco de questões do ENEM continua compartilhado. Históricos que já existiam antes da atualização não têm proprietário associado e, por segurança, não aparecem nas contas novas.

## Configurar o Supabase

1. Crie um projeto no [Supabase](https://supabase.com/dashboard) e aguarde a criação terminar.
2. Em **Authentication → Providers → Email**, mantenha o provedor de email habilitado e exija confirmação de endereço.
3. Em **Authentication → URL Configuration**:
   - Defina **Site URL** como `https://clareia-rho.vercel.app`.
   - Adicione `https://clareia-rho.vercel.app/**` à lista de redirecionamentos permitidos.
   - Para desenvolvimento local, adicione também `http://localhost:3000/**`.
4. Em **Authentication → Settings / Password Security**, configure no mínimo 8 caracteres e exija letra maiúscula e símbolo, para que o Supabase aceite a regra aplicada no Clareia. Habilite proteção contra senhas comprometidas, se disponível.
5. Em **Project Settings → API**, copie a **Project URL** e a chave pública **anon** (ou publishable). Não use nem compartilhe a `service_role` key.

Para envio confiável de mensagens em produção, configure um provedor SMTP próprio em **Authentication → SMTP Settings**. O serviço de email padrão do Supabase tem limites de envio.

## Configurar a Vercel

O repositório configura o preset **Other** para evitar que a Vercel tente iniciar `public/app.js` como uma função Node e encaminha as rotas `/api/...` ao handler da API. Em **Settings → Build and Deployment**, confirme também que **Root Directory** aponta para a raiz do repositório (não para `public`); o comando de build deve ser `npm run build` e o diretório de saída, `public`.

No projeto Clareia da Vercel, abra **Settings → Environment Variables** e adicione estas variáveis para **Production** (e também Preview, se usar previews):

| Nome | Valor |
| --- | --- |
| `SUPABASE_URL` | Project URL do Supabase |
| `SUPABASE_ANON_KEY` | Chave pública anon/publishable do Supabase |
| `GEMINI_API_KEY` | Chave privada do Gemini API para habilitar a IA de redação na versão publicada |
| `GEMINI_MODEL` | Opcional; modelo Gemini (padrão: `gemini-3.5-flash-lite`) |
| `ADMIN_EMAILS` | Emails de quem pode acessar o Banco de questões, separados por vírgula |

Mantenha também as variáveis já usadas pelo projeto:

- `TURSO_DATABASE_URL`
- `TURSO_AUTH_TOKEN`
- `ADMIN_TOKEN`

Os emails informados em `ADMIN_EMAILS` controlam o acesso à área administrativa; somente esses usuários podem abrir o Banco de questões. `ADMIN_TOKEN` continua protegendo importações e sincronizações manuais. Não cadastre `service_role` no Clareia nem exponha `GEMINI_API_KEY` no navegador ou no repositório. Crie a chave em [Google AI Studio](https://aistudio.google.com/apikey). Depois de salvar as variáveis, publique um novo deployment.

## Como o acesso funciona

1. A pessoa cria a conta com email e senha.
2. O Supabase envia um link; a conta só pode entrar depois de confirmar o endereço.
3. A opção **Esqueci minha senha** envia o link de redefinição.
4. Simulados e redações criados após o login ficam associados à conta. O banco ENEM permanece comum aos estudantes.
5. Para rodar localmente, use `npm install`, `npm run build` e `npm start`. O login é exigido na implantação Vercel; o modo local continua disponível sem conta.

O link de confirmação retorna ao mesmo endereço em que o cadastro foi iniciado. Se ele expirar, abra a tela de login, informe o email e escolha **Reenviar confirmação de email** para receber outro. Um link iniciado em `localhost` só pode ser aberto no mesmo computador, com o Clareia local em execução na porta 3000; para cadastros na versão publicada, inicie o cadastro em `https://clareia-rho.vercel.app`.
