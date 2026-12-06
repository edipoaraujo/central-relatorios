# Central de Relatórios e Normas

Aplicação web para redigir relatórios (com correção e reescrita por IA), montar modelos de documentos e manter uma biblioteca de normas com cálculo automático de vigência.

- **Front-end:** HTML + CSS + JavaScript puro (sem build), tema claro/escuro, responsivo.
- **Back-end:** Netlify Functions (a chave da IA nunca chega ao navegador).
- **Banco e login:** Supabase (PostgreSQL + Auth por e-mail e senha) com Row Level Security.

---

## Estrutura

```
├── index.html                    # Interface (todas as telas)
├── styles.css                    # Estilos, temas e responsividade
├── app.js                        # Lógica da aplicação
├── supabase-client.js            # Inicialização do Supabase + tema
├── schema.sql                    # Tabelas, RLS e tipos de norma padrão
├── netlify.toml                  # Configuração do Netlify (funções, headers, CSP)
└── netlify/functions/
    ├── ai-assist.js              # Correção e reescrita com IA (Gemini ou OpenAI)
    └── config.js                 # Entrega SUPABASE_URL e a anon key ao navegador
```

---

## 1. Supabase (gratuito)

1. Crie um projeto em <https://supabase.com> (plano Free).
2. Abra **SQL Editor → New query**, cole todo o conteúdo de `schema.sql` e clique em **Run**. O script pode ser executado novamente sem problemas.
3. Em **Project Settings → API** (ou **API Keys**), copie:
   - **Project URL** → será a `SUPABASE_URL`
   - **anon public key** (ou a *publishable key*) → será a `SUPABASE_ANON_KEY`
   > Nunca use a `service_role`/*secret key* neste projeto.
4. Em **Authentication → URL Configuration**:
   - **Site URL:** o endereço do seu site no Netlify (ex.: `https://meu-app.netlify.app`)
   - **Redirect URLs:** adicione o mesmo endereço (e `http://localhost:8888` se for testar localmente).
   Isso faz os links de confirmação de conta e de redefinição de senha voltarem para o app.
5. (Opcional) Em **Authentication → Providers → Email**, você pode desativar *Confirm email* para testes. O SMTP embutido do Supabase tem limite baixo de envios por hora; para uso real, configure um SMTP próprio em **Authentication → Emails → SMTP Settings**.

## 2. Chave da IA

Use **uma** das opções:

- **Google Gemini** (tem nível gratuito): gere a chave em <https://aistudio.google.com/apikey>.
- **OpenAI**: gere em <https://platform.openai.com/api-keys> (chaves começam com `sk-`).

O provedor é detectado automaticamente pelo formato da chave.

## 3. Netlify (gratuito)

1. Envie esta pasta para um repositório no GitHub (ou arraste a pasta em **Add new site → Deploy manually**; para as Functions funcionarem no deploy manual, prefira o **Netlify CLI**: `netlify deploy --prod`).
2. Em **Add new site → Import an existing project**, selecione o repositório. Não é preciso comando de build: o `netlify.toml` já configura tudo.
3. Em **Site configuration → Environment variables**, crie:

| Variável | Valor | Obrigatória |
|---|---|---|
| `SUPABASE_URL` | Project URL do Supabase | Sim |
| `SUPABASE_ANON_KEY` | anon/publishable key do Supabase | Sim |
| `AI_API_KEY` | chave do Gemini ou da OpenAI | Sim |
| `AI_PROVIDER` | `gemini` ou `openai` (força o provedor) | Não |
| `AI_MODEL` | modelo a usar (padrão: `gemini-3.5-flash-lite` / `gpt-4o-mini`) | Não |
| `AI_TIMEOUT_MS` | tempo máximo de espera da IA (padrão `8500`) | Não |

4. Faça um novo deploy (**Deploys → Trigger deploy**) após cadastrar as variáveis.
5. Volte ao Supabase e confirme que a **Site URL** aponta para o endereço final do Netlify.

### Teste local

```bash
npm install -g netlify-cli
netlify link            # vincula ao site criado
netlify dev             # sobe em http://localhost:8888 com as Functions e as variáveis
```

> Abrir o `index.html` direto do disco não funciona: as variáveis e a IA dependem das Netlify Functions.

---

## Segurança

- **RLS** ativo em todas as tabelas: cada usuário só lê e altera os próprios registros. Os tipos de norma padrão (`user_id` nulo) são somente leitura.
- A função `ai-assist` **valida o token do usuário no Supabase** antes de chamar a IA, então ninguém de fora consegue gastar a sua cota.
- A chave da IA fica apenas nas variáveis do Netlify.
- Cabeçalhos de segurança (CSP, `X-Frame-Options`, `nosniff`) definidos no `netlify.toml`.
- Todo conteúdo exibido é escapado (proteção contra XSS) e links de normas só abrem se forem `http(s)`.
- O rascunho automático fica no `localStorage` deste navegador, separado por usuário, e é apagado ao salvar no banco ou ao clicar em **Limpar**. Em computadores compartilhados, salve ou limpe o rascunho antes de sair.

## Limites e observações

- As Netlify Functions do plano gratuito têm cerca de **10 segundos** de execução. Por isso a correção aceita até 15.000 caracteres por vez e a reescrita até 8.000; prefira modelos rápidos ("flash"/"mini").
- A reescrita substitui exatamente o trecho selecionado. É possível desfazer com **Ctrl+Z** ou com o botão **Desfazer IA**.
- **Ctrl+S** salva o formulário aberto.
- A situação da norma é calculada na hora: **REVOGADA** se marcada manualmente ou se a data de fim já passou; caso contrário, **EM VIGOR**.
