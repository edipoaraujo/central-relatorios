/* ==========================================================================
   modelos-prontos.js — Galeria de modelos sugeridos (v2)
   Pontos de partida genéricos e editáveis. Ao escolher um deles, o modelo é
   carregado em "Cadastrar Modelo" para o usuário ajustar e salvar.
   Campos entre {{ }} são preenchidos ao usar o modelo em um relatório.
   ========================================================================== */
'use strict';

window.MODELOS_PRONTOS = Object.freeze([
  {
    id: 'reds-historico',
    categoria: 'REDS',
    titulo: 'REDS — Histórico de ocorrência',
    descricao: 'Estrutura de histórico com acionamento, constatações, envolvidos, apreensões e encaminhamento.',
    secoes: [
      {
        titulo_secao: 'Dados da ocorrência',
        conteudo_padrao: 'Data: {{data}}\nHorário: {{hora}}\nLocal: {{local da ocorrência}}\nNatureza: {{natureza da ocorrência}}',
      },
      {
        titulo_secao: 'Acionamento',
        conteudo_padrao: 'Em {{data}}, por volta das {{hora}}, esta guarnição, composta por {{composição da guarnição}}, foi acionada via {{meio de acionamento}} para comparecer ao endereço acima, onde, segundo informações, {{motivo do acionamento}}.',
      },
      {
        titulo_secao: 'Diligências e constatações',
        conteudo_padrao: 'No local, a equipe constatou que ',
      },
      {
        titulo_secao: 'Envolvidos',
        conteudo_padrao: '{{nome do envolvido}}, na condição de {{condição (autor, vítima, testemunha)}}, ',
      },
      {
        titulo_secao: 'Material apreendido',
        conteudo_padrao: 'Foram apreendidos e descritos no campo próprio: ',
      },
      {
        titulo_secao: 'Providências e encaminhamento',
        conteudo_padrao: 'Diante dos fatos, as partes foram cientificadas e encaminhadas à {{unidade de destino}} para as providências cabíveis.',
      },
    ],
  },
  {
    id: 'bos-simplificado',
    categoria: 'BOS',
    titulo: 'BOS — Boletim de Ocorrência Simplificado',
    descricao: 'Registro objetivo de fatos de menor complexidade, com partes e providências.',
    secoes: [
      { titulo_secao: 'Dados gerais', conteudo_padrao: 'Data/hora: {{data}} às {{hora}}\nLocal: {{local}}\nNatureza: {{natureza}}' },
      { titulo_secao: 'Fato', conteudo_padrao: 'Comparecemos ao local acima, onde ' },
      { titulo_secao: 'Partes', conteudo_padrao: 'Solicitante: {{nome do solicitante}}\nOutros envolvidos: ' },
      { titulo_secao: 'Providências', conteudo_padrao: 'As partes foram orientadas quanto a ' },
    ],
  },
  {
    id: 'rat-atividade',
    categoria: 'RAT',
    titulo: 'RAT — Relatório de atividade',
    descricao: 'Registro de atividade operacional ou administrativa, com efetivo, ações e resultados.',
    secoes: [
      { titulo_secao: 'Identificação da atividade', conteudo_padrao: 'Atividade: {{tipo de atividade}}\nData: {{data}}\nHorário: {{horário de início}} às {{horário de término}}\nLocal/Setor: {{local ou setor}}' },
      { titulo_secao: 'Efetivo empregado', conteudo_padrao: '{{composição da equipe e viaturas}}' },
      { titulo_secao: 'Descrição das atividades', conteudo_padrao: 'Durante o turno, foram realizadas as seguintes ações: ' },
      { titulo_secao: 'Resultados obtidos', conteudo_padrao: '- Abordagens: \n- Veículos fiscalizados: \n- Ocorrências atendidas: ' },
      { titulo_secao: 'Observações', conteudo_padrao: '' },
    ],
  },
  {
    id: 'relatorio-servico',
    categoria: 'Relatório',
    titulo: 'Relatório de serviço',
    descricao: 'Relatório geral de turno ou de missão, com resumo, ocorrências e pendências.',
    secoes: [
      { titulo_secao: 'Identificação', conteudo_padrao: 'Serviço: {{serviço ou missão}}\nData: {{data}}\nResponsável: {{responsável}}' },
      { titulo_secao: 'Resumo do serviço', conteudo_padrao: '' },
      { titulo_secao: 'Ocorrências e fatos relevantes', conteudo_padrao: '' },
      { titulo_secao: 'Alterações de material e efetivo', conteudo_padrao: 'Sem alterações.' },
      { titulo_secao: 'Pendências e sugestões', conteudo_padrao: '' },
    ],
  },
  {
    id: 'oficio',
    categoria: 'Ofício',
    titulo: 'Ofício',
    descricao: 'Comunicação oficial externa, com cabeçalho, vocativo, texto e fecho.',
    secoes: [
      { titulo_secao: 'Cabeçalho', conteudo_padrao: 'Ofício nº {{número}}/{{ano}}\n{{cidade}}, {{data por extenso}}.' },
      { titulo_secao: 'Destinatário', conteudo_padrao: 'A Sua Senhoria o(a) Senhor(a)\n{{nome do destinatário}}\n{{cargo}}\n{{órgão}}' },
      { titulo_secao: 'Assunto', conteudo_padrao: '{{assunto}}' },
      { titulo_secao: 'Texto', conteudo_padrao: 'Senhor(a) {{cargo do destinatário}},\n\n1. Cumprimentando-o(a), ' },
      { titulo_secao: 'Fecho', conteudo_padrao: 'Atenciosamente,\n\n{{nome do signatário}}\n{{posto/cargo do signatário}}' },
    ],
  },
  {
    id: 'memorando',
    categoria: 'Memorando',
    titulo: 'Memorando',
    descricao: 'Comunicação interna entre setores, direta e objetiva.',
    secoes: [
      { titulo_secao: 'Identificação', conteudo_padrao: 'Memorando nº {{número}}/{{ano}}\nDe: {{setor de origem}}\nPara: {{setor de destino}}\nData: {{data}}' },
      { titulo_secao: 'Assunto', conteudo_padrao: '{{assunto}}' },
      { titulo_secao: 'Texto', conteudo_padrao: '1. ' },
      { titulo_secao: 'Assinatura', conteudo_padrao: '{{nome}}\n{{posto/cargo}}' },
    ],
  },
  {
    id: 'artigo',
    categoria: 'Artigo',
    titulo: 'Artigo científico / técnico',
    descricao: 'Estrutura acadêmica: resumo, introdução, desenvolvimento, conclusão e referências.',
    secoes: [
      { titulo_secao: 'Título', conteudo_padrao: '{{título do artigo}}\n{{autor}}' },
      { titulo_secao: 'Resumo', conteudo_padrao: 'Este artigo analisa ' },
      { titulo_secao: 'Palavras-chave', conteudo_padrao: '{{palavra 1}}; {{palavra 2}}; {{palavra 3}}.' },
      { titulo_secao: 'Introdução', conteudo_padrao: '' },
      { titulo_secao: 'Desenvolvimento', conteudo_padrao: '' },
      { titulo_secao: 'Conclusão', conteudo_padrao: '' },
      { titulo_secao: 'Referências', conteudo_padrao: '' },
    ],
  },
  {
    id: 'plano-aula',
    categoria: 'Aula',
    titulo: 'Plano de aula',
    descricao: 'Planejamento de aula ou instrução: objetivos, conteúdo, metodologia e avaliação.',
    secoes: [
      { titulo_secao: 'Identificação', conteudo_padrao: 'Disciplina/Instrução: {{disciplina}}\nTema: {{tema da aula}}\nPúblico: {{público-alvo}}\nCarga horária: {{duração}}' },
      { titulo_secao: 'Objetivos', conteudo_padrao: 'Ao final da aula, o participante deverá ser capaz de:\n- ' },
      { titulo_secao: 'Conteúdo programático', conteudo_padrao: '1. \n2. \n3. ' },
      { titulo_secao: 'Metodologia', conteudo_padrao: 'Aula expositiva dialogada, com ' },
      { titulo_secao: 'Recursos', conteudo_padrao: 'Projetor, quadro, material impresso.' },
      { titulo_secao: 'Avaliação', conteudo_padrao: '' },
      { titulo_secao: 'Referências', conteudo_padrao: '' },
    ],
  },
  {
    id: 'sinopse-juridica',
    categoria: 'Sinopse',
    titulo: 'Sinopse de estudo (jurídica)',
    descricao: 'Resumo para revisão: conceito, base legal, requisitos, jurisprudência e pegadinhas de prova.',
    secoes: [
      { titulo_secao: 'Tema', conteudo_padrao: '{{tema}} — {{disciplina}}' },
      { titulo_secao: 'Conceito', conteudo_padrao: '' },
      { titulo_secao: 'Previsão legal', conteudo_padrao: 'Art. ' },
      { titulo_secao: 'Requisitos / elementos', conteudo_padrao: '1. \n2. \n3. ' },
      { titulo_secao: 'Jurisprudência relevante', conteudo_padrao: 'STF: \nSTJ: ' },
      { titulo_secao: 'Pontos de atenção para a prova', conteudo_padrao: '- ' },
      { titulo_secao: 'Esquema de revisão', conteudo_padrao: '' },
    ],
  },
  {
    id: 'release',
    categoria: 'Release',
    titulo: 'Release para imprensa',
    descricao: 'Comunicado à imprensa com título, lide, corpo, declaração e contato.',
    secoes: [
      { titulo_secao: 'Título', conteudo_padrao: '{{título da notícia}}' },
      { titulo_secao: 'Lide', conteudo_padrao: '{{quem}} {{o quê}}, {{quando}}, em {{onde}}. ' },
      { titulo_secao: 'Corpo do texto', conteudo_padrao: '' },
      { titulo_secao: 'Declaração', conteudo_padrao: '"{{declaração}}", afirmou {{nome e cargo de quem fala}}.' },
      { titulo_secao: 'Informações adicionais', conteudo_padrao: '' },
      { titulo_secao: 'Contato para imprensa', conteudo_padrao: '{{setor de comunicação}} — {{telefone/e-mail}}' },
    ],
  },
  {
    id: 'resumo-fichamento',
    categoria: 'Resumo',
    titulo: 'Resumo / fichamento de leitura',
    descricao: 'Registro de leitura de livro, artigo ou aula, com ideias centrais e citações.',
    secoes: [
      { titulo_secao: 'Referência', conteudo_padrao: '{{autor}}. {{título da obra}}. {{edição/ano}}.' },
      { titulo_secao: 'Ideia central', conteudo_padrao: '' },
      { titulo_secao: 'Pontos principais', conteudo_padrao: '- \n- \n- ' },
      { titulo_secao: 'Citações relevantes', conteudo_padrao: '"" (p. )' },
      { titulo_secao: 'Comentários pessoais', conteudo_padrao: '' },
    ],
  },
  {
    id: 'parecer',
    categoria: 'Parecer',
    titulo: 'Parecer / informação técnica',
    descricao: 'Análise de um caso com relatório, fundamentação e conclusão.',
    secoes: [
      { titulo_secao: 'Referência', conteudo_padrao: 'Processo/Documento: {{referência}}\nInteressado: {{interessado}}\nAssunto: {{assunto}}' },
      { titulo_secao: 'Relatório', conteudo_padrao: 'Trata-se de ' },
      { titulo_secao: 'Fundamentação', conteudo_padrao: '' },
      { titulo_secao: 'Conclusão', conteudo_padrao: 'Diante do exposto, opina-se pela ' },
      { titulo_secao: 'Local, data e assinatura', conteudo_padrao: '{{cidade}}, {{data por extenso}}.\n\n{{nome}}\n{{cargo}}' },
    ],
  },
]);
