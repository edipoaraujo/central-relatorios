# Central de Relatórios e Normas — versão 2.0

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
├── modelos-prontos.js            # Galeria de modelos prontos (REDS, BOS, RAT, ofício, artigo, aula...)
├── schema.sql                    # Tabelas, RLS e tipos de norma padrão (instalação nova)
├── migration-v2.sql              # Atualização de um banco da versão 1 para a 2 (sem perder dados)
├── netlify.toml                  # Configuração do Netlify (funções, headers, CSP)
└── netlify/functions/
    ├── ai-assist.js              # Correção e reescrita com IA (Gemini ou OpenAI)
    └── config.js                 # Entrega SUPABASE_URL e a anon key ao navegador
```

---

## Atualizar da versão 1 para a 2.0 (mantendo seus dados)

Seus relatórios, modelos, normas e tipos personalizados **continuam no Supabase** e não são apagados.
A atualização tem 3 passos, **nesta ordem**:

### Passo 1: atualizar o banco (Supabase)
1. Supabase → **SQL Editor → New query**.
2. Cole **todo** o conteúdo de `migration-v2.sql` e clique em **Run**.
3. Ao final aparece uma tabelinha com a contagem de modelos por categoria. Seus modelos antigos aparecem como **Outro**, e você pode trocar a categoria depois em *Meus Modelos → Editar*.

> O script só **acrescenta** a coluna `categoria` aos modelos. Pode ser executado mais de uma vez sem problemas.
> Se pular este passo, o app avisa *"execute o arquivo migration-v2.sql"* ao salvar um modelo.

### Passo 2: substituir os arquivos no GitHub
1. Descompacte o novo `central-relatorios.zip` e abra a pasta `central-relatorios`.
2. No repositório do GitHub: **Add file → Upload files**.
3. Selecione **todo o conteúdo** da pasta (Ctrl+A, incluindo a pasta `netlify`) e **arraste** para a página. Não arraste a pasta `central-relatorios` em si.
4. Os arquivos com o mesmo nome são substituídos automaticamente. Arquivos novos desta versão: `modelos-prontos.js` e `migration-v2.sql`.
5. Clique em **Commit changes**.

### Passo 3: publicar (Netlify)
- O Netlify publica sozinho em 1 ou 2 minutos (aba **Deploys** → status **Published**).
- As variáveis de ambiente **não mudam**: não mexa nelas.
- Abra o site e recarregue com **Ctrl+Shift+R**. No menu lateral deve aparecer **"versão 2.0"**.

---

## Novidades da versão 2.0

**Biblioteca de Normas**
- Correção: no modo **Lista**, todas as colunas (inclusive *Situação* e as ações) aparecem por completo. Textos longos quebram linha e, em telas menores, a tabela vira uma grade.
- Ordenação (cadastro, tipo e número, data de início, situação).
- Botão **Copiar referência** (tipo, número, assunto e link).
- Aviso **"Vence em X dias"** para normas em vigor com data de fim nos próximos 30 dias.

**Modelos de documentos e textos**
- Campo **Categoria / Tipo de documento**: REDS, BOS, RAT, Relatório, Ofício, Memorando, Requerimento, Parecer, Artigo, Aula, Sinopse, Resumo, Release, Texto, ou qualquer outra que você digitar.
- **Modelos prontos**: galeria com 12 estruturas (REDS, BOS, RAT, relatório de serviço, ofício, memorando, artigo, plano de aula, sinopse jurídica, release, resumo/fichamento, parecer). Escolha um, ajuste e salve.
- **Campos preenchíveis `{{ }}`**: escreva `{{nome do envolvido}}`, `{{local}}` etc. no conteúdo das seções. Ao usar o modelo, o app abre um formulário para preencher tudo de uma vez. `{{data}}`, `{{hora}}`, `{{data por extenso}}` e `{{ano}}` já vêm preenchidos.
- Botão **Inserir campo** em cada seção.
- Filtro por categoria e busca também pela categoria em *Meus Modelos*.
- **Duplicar** modelo.
- Ao usar um modelo, o *Tipo de Relatório* já vem preenchido com a categoria. Só a *Natureza* fica em destaque para preencher.

**Relatórios**
- Barra **"campos a preencher"** no editor, e aviso ao salvar se ainda houver `{{ }}` pendentes.
- **Baixar para Word (.RTF)**, com acentos, título e texto justificado, além de **.TXT** e **Imprimir / salvar PDF**.
- **Duplicar** relatório e **Salvar como modelo**: os títulos em MAIÚSCULAS viram as seções do modelo.
- Filtro por **natureza** e ordenação (recentes, antigos, título).
- Editor em **tela cheia** (Esc para sair).
- Ações secundárias organizadas nos menus **Baixar** e **⋯**.

---

## Instalação do zero

## Como funciona a configuração (leia antes)

Você **não edita nenhum arquivo do projeto**. Os arquivos já estão prontos.
O que você faz é **copiar 3 valores** e **colar no Netlify**, como variáveis de ambiente:

```
 SUPABASE  ──(copiar URL e Publishable key)──┐
                                              ├──►  NETLIFY (Environment variables)  ──►  app funcionando
 GEMINI ou OPENAI  ──(copiar chave da IA)─────┘
```

| Variável no Netlify | De onde copiar | Exemplo do formato |
|---|---|---|
| `SUPABASE_URL` | Supabase → botão verde **Connect** (topo da tela) | `https://abcdefghijklmnop.supabase.co` |
| `SUPABASE_ANON_KEY` | Supabase → Project Settings → **API Keys** → seção **Publishable key** | `sb_publishable_...` |
| `AI_API_KEY` | Google AI Studio (Gemini) ou OpenAI | `AIza...` ou `sk-...` |

A ordem recomendada é: **1) Supabase → 2) chave da IA → 3) Netlify → 4) voltar ao Supabase** para informar o endereço do site.

---

## 1. Supabase (gratuito)

### 1.1 Criar o projeto e o banco
1. Crie um projeto em <https://supabase.com> (plano Free).
2. No menu lateral, abra **SQL Editor → New query**, cole **todo** o conteúdo do arquivo `schema.sql` e clique em **Run**. (Em instalação nova, **não** é preciso rodar o `migration-v2.sql`: o `schema.sql` já inclui a versão 2.)
   Deve aparecer *Success. No rows returned*. O script pode ser executado de novo sem problemas.

### 1.2 Copiar a URL do projeto (→ `SUPABASE_URL`)
1. Clique no botão verde **Connect**, no topo da tela do Supabase.
2. Copie a URL do projeto, no formato `https://xxxxxxxxxxxx.supabase.co`.
   - Use só esse endereço: sem `/rest/v1` e sem barra no final.
   - Atalho: o código depois de `/project/` na barra de endereço do navegador é o identificador.
     Exemplo: `supabase.com/dashboard/project/abcdefghijklmnop` → `https://abcdefghijklmnop.supabase.co`.
3. Guarde esse valor num bloco de notas. Ele vai para o Netlify.

### 1.3 Copiar a chave pública (→ `SUPABASE_ANON_KEY`)
1. Vá em **Project Settings** (ícone de engrenagem, no fim do menu lateral) → **API Keys**.
2. Na seção **Publishable key**, clique no ícone de copiar ao lado da chave `sb_publishable_...`.
3. Guarde esse valor também.

> **Atenção:**
> - Nas telas antigas do Supabase, essa chave se chamava **anon public key**. As duas funcionam, mas as chaves antigas (*legacy*) serão desativadas no início de 2027, então use a **Publishable key**.
> - **Nunca** use a **Secret key** (`sb_secret_...`), nem a antiga `service_role`. Ela dá acesso total ao banco e não pode ficar exposta no navegador.
> - A Publishable key pode ser exposta com segurança porque o `schema.sql` ativa o RLS (Row Level Security) em todas as tabelas.

### 1.4 Ajuste de e-mails (opcional, mas recomendado)
Em **Authentication → Sign In / Providers → Email**, você pode desativar *Confirm email* para testes.
O SMTP embutido do Supabase tem limite baixo de envios por hora. Para uso real, configure um SMTP próprio em **Authentication → Emails → SMTP Settings**.

---

## 2. Chave da IA (→ `AI_API_KEY`)

Use **uma** das opções:

- **Google Gemini** (tem nível gratuito): gere a chave em <https://aistudio.google.com/apikey> (começa com `AIza`).
- **OpenAI**: gere em <https://platform.openai.com/api-keys> (começa com `sk-`).

O app detecta o provedor automaticamente pelo formato da chave. Guarde a chave junto com os outros dois valores.

---

## 3. Netlify (gratuito): aqui você cola os valores

### 3.1 Publicar o site
- **Opção A, pelo GitHub (recomendada):** envie esta pasta para um repositório. No Netlify, vá em **Add new site → Import an existing project** e selecione o repositório. Não é preciso comando de build: o `netlify.toml` já configura tudo.
- **Opção B, pelo Netlify CLI:** na pasta do projeto, rode `npm install -g netlify-cli`, `netlify login` e `netlify deploy --prod`.
  > Arrastar a pasta em *Deploy manually* publica o site, mas **não publica as Functions** (login e IA não funcionarão). Use a opção A ou a B.

### 3.2 Cadastrar as variáveis
1. No painel do site: **Site configuration → Environment variables → Add a variable → Add a single variable**.
2. Crie uma variável por vez. Em **Key**, digite o nome exatamente como na tabela abaixo; em **Value**, cole o valor copiado.

| Key (nome exato) | Value (cole aqui) | Obrigatória |
|---|---|---|
| `SUPABASE_URL` | URL copiada no passo 1.2 | Sim |
| `SUPABASE_ANON_KEY` | Publishable key copiada no passo 1.3 (`sb_publishable_...`) | Sim |
| `AI_API_KEY` | chave da IA do passo 2 | Sim |
| `AI_PROVIDER` | `gemini` ou `openai` (só se quiser forçar o provedor) | Não |
| `AI_MODEL` | outro modelo de IA (padrão: `gemini-3.5-flash-lite` / `gpt-4o-mini`) | Não |
| `AI_TIMEOUT_MS` | tempo máximo de espera da IA (padrão `8500`) | Não |

   - Sem espaços antes ou depois dos valores, e sem aspas.
   - O nome continua sendo `SUPABASE_ANON_KEY` mesmo usando a Publishable key: é só o nome da variável que o código procura.

3. **Obrigatório:** vá em **Deploys → Trigger deploy → Deploy site**. As variáveis só passam a valer depois de um novo deploy.

### 3.3 Conferir
Abra `https://SEU-SITE.netlify.app/env.js` no navegador. Deve aparecer algo como:
```
window.__ENV__ = Object.freeze({"SUPABASE_URL":"https://....supabase.co","SUPABASE_ANON_KEY":"sb_publishable_..."});
```
Se os valores aparecerem vazios (`""`), as variáveis não foram salvas ou falta o novo deploy.

---

## 4. Voltar ao Supabase: informar o endereço do site

Agora que você já tem o endereço do Netlify (ex.: `https://meu-app.netlify.app`):

1. No Supabase, vá em **Authentication → URL Configuration**.
2. **Site URL:** cole o endereço do Netlify.
3. **Redirect URLs → Add URL:** adicione o mesmo endereço (e `http://localhost:8888` se for testar localmente).
4. Salve.

Sem isso, os links de **confirmação de conta** e de **redefinição de senha** enviados por e-mail não voltam para o app.

---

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
