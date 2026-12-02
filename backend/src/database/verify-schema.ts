/**
 * db:verify — auditoria somente leitura de drift de schema.
 *
 * POR QUE ISTO EXISTE
 * O `synchronize` do TypeORM (PROB-0059) reconciliou o banco contra os
 * metadados das entities e apagou tudo que não é expressável nelas: 20 CHECK
 * constraints, os índices únicos parciais de regra de negócio e os triggers de
 * `updated_at`. As migrations continuavam marcadas como aplicadas em
 * `schema_migrations`, então `schema_migrations` PROVOU ser insuficiente como
 * fonte de verdade: ela diz o que rodou, não o que sobreviveu.
 *
 * Este script compara o catálogo real do PostgreSQL contra o inventário
 * esperado abaixo e sai com código != 0 se algo faltar ou divergir. É o portão
 * a ser executado ANTES de qualquer deploy, inclusive contra PRODUÇÃO, onde
 * ainda não se sabe se o mesmo drift existe.
 *
 * SOMENTE LEITURA: nenhum DDL, DML ou transação de escrita. Seguro em prod.
 *
 * USO
 *   npm run build
 *   DATABASE_URL=postgresql://user:pass@host:porta/base npm run db:verify
 *
 * Saída: 0 = schema íntegro; 1 = drift encontrado; 2 = falha de execução.
 */
import { Client } from 'pg';

type CheckEsperado = {
  tabela: string;
  nome: string;
  /** false = criada `NOT VALID` na migration de origem, intencionalmente. */
  validado: boolean;
  /** Expressão na forma canônica do PostgreSQL (`pg_get_constraintdef`). */
  expressao: string;
  origem: string;
};

type IndiceParcialEsperado = {
  tabela: string;
  /** Colunas na ordem do índice. O nome do índice NÃO é comparado: o
   *  synchronize renomeia índices livremente (`IDX_<hash>`), então casar por
   *  nome geraria falso positivo. A identidade real é (tabela, colunas). */
  colunas: string[];
  predicado: string;
  regra: string;
  origem: string;
};

const CHECKS_ESPERADOS: CheckEsperado[] = [
  // Concorrência otimista: `version` nunca pode zerar/negativar.
  { tabela: 'pedidos', nome: 'pedidos_version_check', validado: true, expressao: 'version > 0', origem: '0007' },
  { tabela: 'financeiro_movimentacao', nome: 'financeiro_movimentacao_version_check', validado: true, expressao: 'version > 0', origem: '0007' },
  { tabela: 'comissoes', nome: 'comissoes_version_check', validado: true, expressao: 'version > 0', origem: '0007' },
  { tabela: 'parceiros_comerciais', nome: 'parceiros_comerciais_version_check', validado: true, expressao: 'version > 0', origem: '0007' },
  { tabela: 'inadimplencia', nome: 'inadimplencia_version_check', validado: true, expressao: 'version > 0', origem: '0007' },
  { tabela: 'clientes', nome: 'clientes_version_check', validado: true, expressao: 'version > 0', origem: '0009' },
  { tabela: 'produtos', nome: 'produtos_version_check', validado: true, expressao: 'version > 0', origem: '0009' },
  { tabela: 'fornecedores', nome: 'fornecedores_version_check', validado: true, expressao: 'version > 0', origem: '0009' },
  { tabela: 'transportadoras', nome: 'transportadoras_version_check', validado: true, expressao: 'version > 0', origem: '0009' },
  { tabela: 'itens_pedido', nome: 'itens_pedido_version_check', validado: true, expressao: 'version > 0', origem: '0009' },
  { tabela: 'notas_fiscais', nome: 'notas_fiscais_version_check', validado: true, expressao: 'version > 0', origem: '0028' },
  { tabela: 'faturamento_finalizacoes', nome: 'faturamento_finalizacoes_version_check', validado: true, expressao: 'version > 0', origem: '0047' },
  { tabela: 'faturamento_finalizacoes', nome: 'faturamento_finalizacoes_saldo_encerrado_check', validado: true, expressao: 'saldo_encerrado > 0', origem: '0047' },
  { tabela: 'produto_fotos', nome: 'produto_fotos_version_check', validado: true, expressao: 'version > 0', origem: '0040' },
  { tabela: 'chamados_sac', nome: 'chamados_sac_version_check', validado: true, expressao: 'version > 0', origem: '0035' },
  { tabela: 'itens_chamado_sac', nome: 'itens_chamado_sac_version_check', validado: true, expressao: 'version > 0', origem: '0035' },

  // LGPD: enums fechados. Sem eles a trilha de auditoria aceita qualquer texto.
  {
    tabela: 'pii_audit_events',
    nome: 'pii_audit_events_action_check',
    validado: true,
    expressao: "action = ANY (ARRAY['READ','CREATE','UPDATE','DELETE','EXPORT','AUDIT_READ'])",
    origem: '0010',
  },
  { tabela: 'lgpd_requests', nome: 'lgpd_requests_subject_type_check', validado: true, expressao: "subject_type = ANY (ARRAY['CLIENT','USER','PREPOSTO'])", origem: '0055' },
  {
    tabela: 'lgpd_requests',
    nome: 'lgpd_requests_request_type_check',
    validado: true,
    expressao: "request_type = ANY (ARRAY['ERASURE','EXPORT'])",
    origem: '0011',
  },
  {
    tabela: 'lgpd_requests',
    nome: 'lgpd_requests_status_check',
    validado: true,
    expressao:
      "status = ANY (ARRAY['RECEIVED','IDENTITY_VERIFIED','APPROVED','IN_PROGRESS','COMPLETED','DENIED','FAILED'])",
    origem: '0011',
  },

  // Invalidação de sessão depende de `access_token_version` monotônico.
  { tabela: 'usuarios', nome: 'usuarios_access_token_version_positive', validado: true, expressao: 'access_token_version > 0', origem: '0023' },

  // NOT VALID por decisão das migrations de origem (evitar full scan em
  // tabela com histórico). Escrita nova já é protegida.
  {
    tabela: 'itens_pedido',
    nome: 'itens_pedido_desconto_perc_range',
    validado: false,
    expressao: 'desconto_perc >= 0 AND desconto_perc <= 100',
    origem: '0024',
  },
  { tabela: 'itens_pedido', nome: 'itens_pedido_ipi_perc_range', validado: false, expressao: 'ipi_perc >= 0 AND ipi_perc <= 100', origem: '0024' },
  { tabela: 'produtos', nome: 'produtos_ipi_perc_range', validado: false, expressao: 'ipi_perc >= 0 AND ipi_perc <= 100', origem: '0032' },
  { tabela: 'produtos', nome: 'produtos_quantidade_nonnegative', validado: true, expressao: 'quantidade >= 0', origem: '0045' },
  {
    tabela: 'pedidos',
    nome: 'pedidos_status_check',
    validado: false,
    expressao: "status = ANY (ARRAY['em_aberto','liberado','parcialmente_faturado','faturado','cancelado'])",
    origem: '0027',
  },
  {
    tabela: 'comissoes',
    nome: 'comissoes_status_check',
    validado: false,
    expressao: "status = ANY (ARRAY['pendente','faturado','pago','bloqueado'])",
    origem: '0048',
  },
  // Ajuste de valor do ADMIN vem completo ou não existe: sem ele, um UPDATE
  // parcial deixaria valor ajustado sem motivo/autor (auditoria perdida).
  {
    tabela: 'pedidos',
    nome: 'pedidos_valor_ajustado_check',
    validado: true,
    expressao:
      '(valor_ajustado IS NULL AND valor_ajustado_motivo IS NULL AND valor_ajustado_por IS NULL AND valor_ajustado_em IS NULL)'
      + ' OR (valor_ajustado > 0 AND length(TRIM(BOTH FROM valor_ajustado_motivo)) >= 3'
      + ' AND valor_ajustado_por IS NOT NULL AND valor_ajustado_em IS NOT NULL)',
    origem: '0049',
  },
  // Preposto (0050): percentual é base de comissão paga; documento só dígitos
  // é o que o índice único parcial compara.
  {
    tabela: 'prepostos',
    nome: 'prepostos_percentual_comissao_check',
    validado: true,
    expressao: 'percentual_comissao >= 0 AND percentual_comissao <= 100',
    origem: '0050',
  },
  {
    tabela: 'prepostos',
    nome: 'prepostos_documento_check',
    validado: true,
    expressao: "documento IS NULL OR documento ~ '^([0-9]{11}|[0-9]{14})$'",
    origem: '0050',
  },
  // Venda do preposto (0051): pago <=> saída no Financeiro + data. Sem ele a
  // comissão pode constar paga sem dinheiro saindo do caixa.
  {
    tabela: 'preposto_comissoes',
    nome: 'preposto_comissoes_pagamento_check',
    validado: true,
    expressao:
      "status = 'pago' AND movimento_id IS NOT NULL AND data_pagamento IS NOT NULL"
      + " OR status = 'pendente' AND movimento_id IS NULL AND data_pagamento IS NULL",
    origem: '0051',
  },
  {
    tabela: 'pedidos',
    nome: 'pedidos_origem_check',
    validado: false,
    expressao: "origem = ANY (ARRAY['interno','externo'])",
    origem: '0033',
  },
  // Forma do pedido conforme a origem. Sem ele, pedido externo sem valor entra
  // na fila de faturamento com divergência igual ao total da nota.
  {
    tabela: 'pedidos',
    nome: 'pedidos_origem_externa_check',
    validado: false,
    // `total_sem_imposto = total_com_imposto` entrou na 0037: pedido externo não
    // tem itens, então os dois totais são o mesmo valor declarado.
    expressao:
      "origem = 'externo' AND numero_pedido_externo IS NOT NULL AND sistema_origem IS NOT NULL"
      + " AND total_com_imposto IS NOT NULL AND total_sem_imposto = total_com_imposto"
      + " OR origem = 'interno' AND numero_pedido_externo IS NULL AND sistema_origem IS NULL",
    origem: '0033+0037',
  },

  // Foto do produto: formato, tamanho e coerência do destino de storage.
  // Tabela nova e vazia — todos criados já validados. Substituíram os mesmos
  // CHECKs de `pedido_fotos` (0034/0037), tabela dropada na 0040.
  {
    tabela: 'produto_fotos',
    nome: 'produto_fotos_mime_type_check',
    validado: true,
    expressao: "mime_type = ANY (ARRAY['image/jpeg','image/png','image/webp'])",
    origem: '0040',
  },
  {
    tabela: 'produto_fotos',
    nome: 'produto_fotos_tamanho_bytes_check',
    validado: true,
    expressao: 'tamanho_bytes > 0 AND tamanho_bytes <= 3145728',
    origem: '0040',
  },
  {
    tabela: 'produto_fotos',
    nome: 'produto_fotos_storage_backend_check',
    validado: true,
    // 'purgado' é o estado de uma foto cujo conteúdo foi apagado — trocar ou
    // remover a foto zera os bytes. A linha fica como prova de que houve anexo.
    expressao: "storage_backend = ANY (ARRAY['db','r2','purgado'])",
    origem: '0040',
  },
  // Sem este, uma linha 'db' sem `conteudo` vira foto fantasma: aparece na
  // tela e só falha na hora de montar o PDF.
  {
    tabela: 'produto_fotos',
    nome: 'produto_fotos_storage_check',
    validado: true,
    expressao:
      "storage_backend = 'db' AND conteudo IS NOT NULL AND storage_key IS NULL"
      + " OR storage_backend = 'r2' AND storage_key IS NOT NULL AND conteudo IS NULL"
      + " OR storage_backend = 'purgado' AND conteudo IS NULL AND storage_key IS NULL",
    origem: '0040',
  },

  // SAC: ciclo de vida do chamado e sanidade dos valores das linhas.
  {
    tabela: 'chamados_sac',
    nome: 'chamados_sac_status_check',
    validado: true,
    expressao: "status = ANY (ARRAY['aberto','em_andamento','resolvido','cancelado'])",
    origem: '0035',
  },
  {
    tabela: 'itens_chamado_sac',
    nome: 'itens_chamado_sac_quantidade_check',
    validado: true,
    expressao: 'quantidade >= 0',
    origem: '0035',
  },
  {
    tabela: 'itens_chamado_sac',
    nome: 'itens_chamado_sac_valor_unitario_check',
    validado: true,
    expressao: 'valor_unitario >= 0',
    origem: '0035',
  },
  {
    tabela: 'sac_numero_contador',
    nome: 'sac_numero_contador_ultimo_check',
    validado: true,
    expressao: 'ultimo >= 0',
    origem: '0038',
  },
];

/**
 * Índices únicos parciais = as únicas travas de unicidade de negócio que o
 * banco garante sob concorrência. Um CHECK não impede duas transações
 * simultâneas de inserir a mesma nota fiscal; este índice impede.
 * Todos são escopados por `tenant_id`: unicidade de negócio é sempre por
 * tenant, nunca global.
 */
const INDICES_PARCIAIS_ESPERADOS: IndiceParcialEsperado[] = [
  {
    tabela: 'faturamento_finalizacoes',
    colunas: ['tenant_id', 'pedido_id'],
    predicado: 'deleted_at IS NULL AND reaberto_at IS NULL',
    regra: 'somente uma finalizacao manual ativa por pedido',
    origem: '0047',
  },
  {
    tabela: 'notas_fiscais',
    colunas: ['tenant_id', 'pedido_id', 'numero_nota'],
    predicado: 'deleted_at IS NULL',
    regra: 'numero de nota nao se repete dentro do mesmo pedido (soft delete libera o numero)',
    origem: '0028',
  },
  {
    tabela: 'comissoes',
    colunas: ['tenant_id', 'nota_fiscal_id'],
    predicado: 'deleted_at IS NULL AND nota_fiscal_id IS NOT NULL',
    regra: 'uma comissao por nota fiscal (1:1)',
    origem: '0029',
  },
  {
    tabela: 'lgpd_requests',
    colunas: ['tenant_id', 'subject_type', 'subject_uuid', 'request_type'],
    predicado: "status <> ALL (ARRAY['COMPLETED','DENIED','FAILED'])",
    regra: 'no maximo uma solicitacao LGPD em aberto por titular/tipo (idempotencia)',
    origem: '0011',
  },
  {
    tabela: 'tenant_roles',
    colunas: ['tenant_id', 'name'],
    predicado: 'deleted_at IS NULL',
    regra: 'nome de perfil unico por tenant entre os ativos',
    origem: '0025',
  },
  {
    tabela: 'pedidos',
    colunas: ['tenant_id', 'numero_pedido'],
    predicado: 'numero_pedido IS NOT NULL',
    regra: 'numero_pedido unico por tenant',
    origem: '0000',
  },
  {
    tabela: 'chamados_sac',
    colunas: ['tenant_id', 'numero_chamado'],
    predicado: 'deleted_at IS NULL',
    regra: 'numero de chamado SAC unico por tenant (soft delete libera o numero)',
    origem: '0035',
  },
  {
    tabela: 'pedidos',
    colunas: ['tenant_id', 'fornecedor_id', 'numero_pedido_externo'],
    predicado: "origem = 'externo' AND deleted_at IS NULL",
    regra: 'pedido externo nao se repete no mesmo fornecedor (soft delete libera o numero)',
    origem: '0038',
  },
  {
    tabela: 'produto_fotos',
    colunas: ['tenant_id', 'produto_id'],
    predicado: 'deleted_at IS NULL',
    regra: 'uma foto ativa por produto do catalogo (soft delete libera a vaga)',
    origem: '0040',
  },
  {
    tabela: 'prepostos',
    colunas: ['tenant_id', 'documento'],
    predicado: 'deleted_at IS NULL AND documento IS NOT NULL',
    regra: 'CPF/CNPJ de preposto unico entre os ativos do tenant',
    origem: '0050',
  },
  {
    tabela: 'preposto_comissoes',
    colunas: ['tenant_id', 'nota_fiscal_id'],
    predicado: 'deleted_at IS NULL',
    regra: 'uma venda de preposto por nota ativa (retry nao paga duas vezes)',
    origem: '0051',
  },
  {
    tabela: 'preposto_comissoes',
    colunas: ['tenant_id', 'movimento_id'],
    predicado: 'deleted_at IS NULL AND movimento_id IS NOT NULL',
    regra: 'uma saida do Financeiro paga no maximo uma venda de preposto',
    origem: '0051',
  },
];

/** Tabelas declaradas por migrations já marcadas como aplicadas. */
const TABELAS_ESPERADAS = [
  'chamados_sac',
  'clientes',
  'comissoes',
  'financeiro_movimentacao',
  'faturamento_finalizacoes',
  'fornecedores',
  'inadimplencia',
  'itens_chamado_sac',
  'itens_pedido',
  'lgpd_requests',
  'local_users',
  'mobile_sessions',
  'notas_fiscais',
  'parceiros_comerciais',
  'pedidos',
  'permissions',
  'pii_audit_events',
  'prepostos',
  'preposto_comissoes',
  'produto_fotos',
  'produtos',
  'refresh_tokens',
  'sac_numero_contador',
  'schema_migrations',
  'tenant_role_permissions',
  'tenant_roles',
  'transportadoras',
  'usuarios',
  // Infra de sync mobile (0008/0009). Ausente = push/pull do mobile quebra em runtime.
  'sync_outbox',
  'sync_changes',
  'sync_mutation_inbox',
];

const FUNCOES_ESPERADAS = [
  'set_updated_at', // 0020 — autoridade de updated_at
  'capture_sync_outbox', // 0008
  'drain_sync_outbox', // 0008
];

/**
 * Sequences que não pertencem a nenhuma coluna `serial` — ninguém as recria por
 * acidente e nada as declara em entidade.
 *
 * `sync_change_revision_seq` estava entre os objetos que PROB-0061 contou como
 * ausentes no banco de dev enquanto `schema_migrations` dizia que `0008` tinha
 * sido aplicada. Sem ela, `sync_changes.revision` não tem default e o pull do
 * mobile quebra na primeira drenagem.
 */
const SEQUENCES_ESPERADAS = [
  'sync_change_revision_seq', // 0008
  'pedidos_numero_seq', // numeração de pedido; sem ela, criar pedido falha
];

/**
 * Tabelas que a `0008` cobre com `trg_<tabela>_sync_outbox`.
 *
 * Ponto cego real até aqui: a seção de triggers só olhava `set_updated_at`, e
 * `CREATE OR REPLACE FUNCTION` restaura a FUNÇÃO sem restaurar os TRIGGERS. Um
 * banco podia ter `capture_sync_outbox()` viva e nenhum trigger chamando-a —
 * push/pull do mobile silenciosamente parado, com `db:verify` passando limpo.
 */
const TABELAS_COM_TRIGGER_OUTBOX = [
  'clientes', 'produtos', 'fornecedores', 'transportadoras', 'pedidos', 'itens_pedido',
];

/**
 * Tabelas que a `0009` põe sob concorrência otimista.
 *
 * Os CHECKs `<tabela>_version_check` já são conferidos na seção [2/7], mas
 * `ADD COLUMN IF NOT EXISTS ... CHECK` pula a cláusula inteira quando a coluna
 * existe: tabela com `version` e sem CHECK não é reparada por reexecutar a
 * migration. Conferir coluna e CHECK separadamente distingue os dois casos.
 */
const TABELAS_COM_VERSION = [
  'clientes', 'produtos', 'fornecedores', 'transportadoras', 'pedidos', 'itens_pedido',
];

/**
 * Normaliza expressão SQL para comparar semântica, não formatação.
 * O `pg_get_constraintdef` devolve a forma reescrita pelo planner (`IN` vira
 * `= ANY (ARRAY[...])`, `BETWEEN` vira `>= AND <=`) e enche de casts e
 * parênteses. Sem normalizar, a comparação acusaria diferença onde não há.
 */
function normalizar(expressao: string): string {
  return expressao
    .replace(/::[a-z_]+(\s+[a-z_]+)*(\[\])?/gi, '') // casts: ::text, ::character varying, ::text[]
    .replace(/[()\s]/g, '')
    .toLowerCase();
}

/**
 * Tabelas com `tenant_id` e `id` que NÃO precisam de `UNIQUE(tenant_id, id)`.
 *
 * O critério é estreito: a tabela tem que ser INCAPAZ de ser alvo de FK, não
 * apenas não ser alvo hoje. "Ninguém referencia ainda" não isenta — é
 * exatamente o caso que o invariante existe para cobrir.
 *
 * Isenção sem justificativa escrita não entra. A seção [7/7] também reprova
 * isenção obsoleta, para a lista não virar depósito.
 */
const ISENTAS_DE_UNIQUE_TENANT_ID: Record<string, string> = {
  sync_outbox:
    'Fila de trânsito. `drain_sync_outbox()` (0008) apaga TODAS as linhas a cada ' +
    'pull, movendo-as para `sync_changes` — uma FK contra ela quebraria na primeira ' +
    'drenagem, então ser alvo de FK é impossível por construção, não improvável. ' +
    'O `id` é bigserial só para ordenar a fila; a identidade durável vive em ' +
    '`sync_changes`. O índice seria custo puro de INSERT no caminho de escrita mais ' +
    'quente do sistema: trigger `capture_sync_outbox()` em clientes, produtos, ' +
    'fornecedores, transportadoras, pedidos e itens_pedido.',
};

type Problema = { categoria: string; detalhe: string };

async function main(): Promise<number> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('ERRO: DATABASE_URL é obrigatória.');
    console.error('Uso: DATABASE_URL=postgresql://user:senha@host:porta/base npm run db:verify');
    return 2;
  }

  const client = new Client({ connectionString });
  await client.connect();

  const problemas: Problema[] = [];

  try {
    const versao = await client.query<{ server_version: string }>('SHOW server_version');
    const alvo = await client.query<{ db: string; host: string }>(
      'SELECT current_database() AS db, inet_server_addr()::text AS host',
    );
    console.log('='.repeat(78));
    console.log('db:verify — auditoria de drift de schema (somente leitura)');
    console.log(`banco: ${alvo.rows[0].db}  |  host: ${alvo.rows[0].host ?? 'local'}  |  PostgreSQL ${versao.rows[0].server_version}`);
    console.log('='.repeat(78));

    // ── Tabelas ──────────────────────────────────────────────────────────────
    const tabelas = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`,
    );
    const tabelasPresentes = new Set(tabelas.rows.map((linha) => linha.tablename));

    console.log('\n[1/7] Tabelas');
    for (const tabela of TABELAS_ESPERADAS) {
      if (!tabelasPresentes.has(tabela)) {
        console.log(`  FALTANDO  ${tabela}`);
        problemas.push({ categoria: 'tabela', detalhe: tabela });
      }
    }
    console.log(`  ${TABELAS_ESPERADAS.length - problemas.length}/${TABELAS_ESPERADAS.length} presentes`);

    // ── CHECK constraints ────────────────────────────────────────────────────
    const checks = await client.query<{
      tabela: string;
      nome: string;
      validado: boolean;
      definicao: string;
    }>(`
      SELECT rel.relname AS tabela,
             con.conname AS nome,
             con.convalidated AS validado,
             pg_get_constraintdef(con.oid) AS definicao
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
      WHERE ns.nspname = 'public' AND con.contype = 'c'
    `);
    const checksPresentes = new Map(checks.rows.map((linha) => [`${linha.tabela}.${linha.nome}`, linha]));

    console.log('\n[2/7] CHECK constraints');
    let checksOk = 0;
    for (const esperado of CHECKS_ESPERADOS) {
      const chave = `${esperado.tabela}.${esperado.nome}`;
      const encontrado = checksPresentes.get(chave);

      if (!encontrado) {
        console.log(`  FALTANDO    ${chave}  (migration ${esperado.origem})  ->  CHECK (${esperado.expressao})`);
        problemas.push({ categoria: 'check ausente', detalhe: chave });
        continue;
      }

      const definicaoNua = encontrado.definicao.replace(/^CHECK\s*/i, '').replace(/\s*NOT VALID$/i, '');
      if (normalizar(definicaoNua) !== normalizar(esperado.expressao)) {
        console.log(`  DIVERGENTE  ${chave}  (migration ${esperado.origem})`);
        console.log(`              esperado: ${esperado.expressao}`);
        console.log(`              no banco: ${definicaoNua}`);
        problemas.push({ categoria: 'check divergente', detalhe: chave });
        continue;
      }

      if (encontrado.validado !== esperado.validado) {
        const situacao = encontrado.validado ? 'validado' : 'NOT VALID';
        const alvoTexto = esperado.validado ? 'validado' : 'NOT VALID';
        console.log(`  DIVERGENTE  ${chave}: está ${situacao}, esperado ${alvoTexto}`);
        problemas.push({ categoria: 'check validade', detalhe: chave });
        continue;
      }

      checksOk += 1;
    }
    console.log(`  ${checksOk}/${CHECKS_ESPERADOS.length} conformes`);

    // ── Índices únicos parciais ──────────────────────────────────────────────
    const indices = await client.query<{
      tabela: string;
      indice: string;
      colunas: string[];
      predicado: string | null;
    }>(`
      SELECT rel.relname AS tabela,
             idx.relname AS indice,
             ARRAY(
               SELECT pg_get_indexdef(ix.indexrelid, k + 1, true)
               FROM generate_subscripts(ix.indkey, 1) AS k
               ORDER BY k
             ) AS colunas,
             pg_get_expr(ix.indpred, ix.indrelid) AS predicado
      FROM pg_index ix
      JOIN pg_class idx ON idx.oid = ix.indexrelid
      JOIN pg_class rel ON rel.oid = ix.indrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
      WHERE ns.nspname = 'public' AND ix.indisunique AND ix.indpred IS NOT NULL
    `);

    console.log('\n[3/7] Índices únicos parciais (unicidade de negócio por tenant)');
    let indicesOk = 0;
    for (const esperado of INDICES_PARCIAIS_ESPERADOS) {
      const candidatos = indices.rows.filter(
        (linha) =>
          linha.tabela === esperado.tabela &&
          linha.colunas.length === esperado.colunas.length &&
          linha.colunas.every((coluna, posicao) => coluna === esperado.colunas[posicao]),
      );

      const rotulo = `${esperado.tabela}(${esperado.colunas.join(', ')})`;

      if (candidatos.length === 0) {
        console.log(`  FALTANDO    UNIQUE ${rotulo} WHERE ${esperado.predicado}`);
        console.log(`              regra: ${esperado.regra}  (migration ${esperado.origem})`);
        problemas.push({ categoria: 'indice unico parcial ausente', detalhe: rotulo });
        continue;
      }

      const compativel = candidatos.find(
        (linha) => normalizar(linha.predicado ?? '') === normalizar(esperado.predicado),
      );

      if (!compativel) {
        console.log(`  DIVERGENTE  UNIQUE ${rotulo}`);
        console.log(`              predicado esperado: ${esperado.predicado}`);
        console.log(`              predicado no banco: ${candidatos[0].predicado}`);
        problemas.push({ categoria: 'indice unico parcial divergente', detalhe: rotulo });
        continue;
      }

      indicesOk += 1;
    }
    console.log(`  ${indicesOk}/${INDICES_PARCIAIS_ESPERADOS.length} conformes`);

    // ── Funções e triggers ───────────────────────────────────────────────────
    const funcoes = await client.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'`,
    );
    const funcoesPresentes = new Set(funcoes.rows.map((linha) => linha.proname));

    /**
     * Trigger conferido por FUNÇÃO alvo, não por nome: `notas_fiscais` usa
     * legitimamente `trg_notas_fiscais_updated_at` (0028) enquanto as demais
     * usam `trg_set_updated_at` (0020). O invariante é "existe trigger que
     * delega updated_at ao banco", não o nome dele.
     */
    const triggers = await client.query<{ tabela: string; tgname: string }>(`
      SELECT rel.relname AS tabela, t.tgname
      FROM pg_trigger t
      JOIN pg_class rel ON rel.oid = t.tgrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE ns.nspname = 'public' AND NOT t.tgisinternal AND p.proname = 'set_updated_at'
    `);
    const tabelasComTrigger = new Set(triggers.rows.map((linha) => linha.tabela));

    const comUpdatedAt = await client.query<{ table_name: string }>(`
      SELECT table_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'updated_at'
        AND data_type = 'timestamp with time zone'
      ORDER BY table_name
    `);

    console.log('\n[4/7] Funções e triggers de updated_at');
    for (const funcao of FUNCOES_ESPERADAS) {
      if (!funcoesPresentes.has(funcao)) {
        console.log(`  FALTANDO    função public.${funcao}()`);
        problemas.push({ categoria: 'funcao', detalhe: funcao });
      }
    }

    let triggersOk = 0;
    for (const linha of comUpdatedAt.rows) {
      if (!tabelasComTrigger.has(linha.table_name)) {
        console.log(`  FALTANDO    trigger set_updated_at em ${linha.table_name}`);
        problemas.push({ categoria: 'trigger updated_at', detalhe: linha.table_name });
        continue;
      }
      triggersOk += 1;
    }
    console.log(`  ${triggersOk}/${comUpdatedAt.rowCount ?? 0} tabelas com updated_at protegidas por trigger`);

    // ── Infra de sync (0008/0009) ────────────────────────────────────────────
    /**
     * PROB-0061: `0008` e `0009` constavam aplicadas em `schema_migrations` e
     * seus objetos não existiam no banco. As TABELAS e as FUNÇÕES daquele
     * conjunto já eram conferidas acima; a SEQUENCE, os TRIGGERS e a coluna
     * `version` não eram — e são justamente objetos que somem sem levar junto
     * nada que as outras seções observem. `schema_migrations` não é evidência;
     * o catálogo do Postgres é.
     */
    const sequences = await client.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'S'`,
    );
    const sequencesPresentes = new Set(sequences.rows.map((linha) => linha.relname));

    const triggersOutbox = await client.query<{ tabela: string }>(`
      SELECT rel.relname AS tabela
      FROM pg_trigger t
      JOIN pg_class rel ON rel.oid = t.tgrelid
      JOIN pg_namespace ns ON ns.oid = rel.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
      WHERE ns.nspname = 'public' AND NOT t.tgisinternal AND p.proname = 'capture_sync_outbox'
    `);
    const tabelasComOutbox = new Set(triggersOutbox.rows.map((linha) => linha.tabela));

    const colunasVersion = await client.query<{ table_name: string }>(`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'version'
    `);
    const tabelasComVersion = new Set(colunasVersion.rows.map((linha) => linha.table_name));

    console.log('\n[5/7] Infra de sync (sequence, triggers de outbox, coluna version)');
    let syncOk = 0;
    const syncTotal = SEQUENCES_ESPERADAS.length
      + TABELAS_COM_TRIGGER_OUTBOX.length
      + TABELAS_COM_VERSION.length;

    for (const sequence of SEQUENCES_ESPERADAS) {
      if (!sequencesPresentes.has(sequence)) {
        console.log(`  FALTANDO    sequence public.${sequence}`);
        problemas.push({ categoria: 'sequence', detalhe: sequence });
        continue;
      }
      syncOk += 1;
    }

    for (const tabela of TABELAS_COM_TRIGGER_OUTBOX) {
      if (!tabelasComOutbox.has(tabela)) {
        console.log(`  FALTANDO    trigger capture_sync_outbox em ${tabela}  (migration 0008)`);
        problemas.push({ categoria: 'trigger outbox', detalhe: tabela });
        continue;
      }
      syncOk += 1;
    }

    for (const tabela of TABELAS_COM_VERSION) {
      if (!tabelasComVersion.has(tabela)) {
        console.log(`  FALTANDO    coluna ${tabela}.version  (migration 0009)`);
        problemas.push({ categoria: 'coluna version', detalhe: tabela });
        continue;
      }
      syncOk += 1;
    }
    console.log(`  ${syncOk}/${syncTotal} objetos de sync presentes`);

    // ── FKs que furam o isolamento de tenant ─────────────────────────────────
    /**
     * A doença, não o sintoma. Uma FK para tabela com `tenant_id` que NÃO carrega
     * `tenant_id` nas duas pontas permite que a linha filha aponte para um pai de
     * OUTRO tenant: o banco valida só o `id`. É exatamente o que
     * `0021_cross_tenant_foreign_keys.sql` (PROB-0011) removeu.
     *
     * Nada impede a volta. Quem não consegue criar a FK composta — porque o alvo
     * não tem `UNIQUE(tenant_id, id)`, ver a seção seguinte — tem como atalho
     * óbvio referenciar só `id`, e o PostgreSQL aceita em silêncio. Este é o
     * único ponto do `db:verify` que checa vazamento entre tenants.
     */
    const fksSemTenant = await client.query<{ nome: string; origem: string; alvo: string }>(`
      SELECT con.conname AS nome,
             con.conrelid::regclass::text AS origem,
             con.confrelid::regclass::text AS alvo
      FROM pg_constraint con
      WHERE con.contype = 'f'
        AND EXISTS (SELECT 1 FROM pg_attribute t
                    WHERE t.attrelid = con.confrelid AND t.attname = 'tenant_id'
                      AND NOT t.attisdropped)
        AND NOT (con.conkey @> ARRAY[
          (SELECT attnum FROM pg_attribute
           WHERE attrelid = con.conrelid AND attname = 'tenant_id' AND NOT attisdropped)
        ]::int2[])
      ORDER BY 2, 1
    `);

    console.log('\n[6/7] FKs para tabela de tenant sem tenant_id na chave');
    for (const linha of fksSemTenant.rows) {
      console.log(`  CROSS-TENANT  ${linha.origem} -> ${linha.alvo}  (${linha.nome})`);
      problemas.push({ categoria: 'fk sem isolamento de tenant', detalhe: linha.nome });
    }
    console.log(`  ${fksSemTenant.rowCount ?? 0} FK(s) sem isolamento`);

    // ── UNIQUE(tenant_id, id) ────────────────────────────────────────────────
    /**
     * Prontidão para ser alvo de FK composta `(tenant_id, x) -> (tenant_id, id)`.
     * O PostgreSQL recusa a FK sem índice único no alvo (42830), então esta seção
     * não protege contra FK inválida — protege contra o ATALHO: sem o índice,
     * criar a FK correta exige uma migration extra numa tabela grande, e a saída
     * fácil é referenciar só `id`, que é o que a seção [6/7] pega.
     * Ver PROB-0073 / BACKLOG-0052 / migration 0036.
     *
     * Três predicados da subquery são não-óbvios e nenhum é dispensável:
     *
     * - `indpred IS NULL` — índice PARCIAL não serve de alvo de FK: ele só
     *   garante unicidade nas linhas que casam com o predicado.
     * - `indisvalid AND indisready` — um `CREATE INDEX CONCURRENTLY` abortado
     *   deixa índice inválido no catálogo. Ele satisfaria a busca e continuaria
     *   não servindo de alvo de FK.
     * - `indnkeyatts = 2` (e não `indnatts`) — em PG11+ `indnatts` conta chave
     *   MAIS colunas INCLUDE. Coluna INCLUDE não participa da unicidade, então
     *   um índice `(tenant_id) INCLUDE (id)` passaria por `indnatts = 2` e não
     *   serviria. `indnkeyatts` conta só a chave.
     */
    const semUniqueTenantId = await client.query<{ tabela: string }>(`
      SELECT c.relname AS tabela
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
        AND a.attname = 'tenant_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM pg_attribute x
                    WHERE x.attrelid = c.oid AND x.attname = 'id' AND NOT x.attisdropped)
        AND NOT EXISTS (
          SELECT 1 FROM pg_index i
          WHERE i.indrelid = c.oid AND i.indisunique
            AND i.indpred IS NULL
            AND i.indisvalid AND i.indisready
            AND i.indnkeyatts = 2
            AND i.indkey::int2[] @> ARRAY[
              a.attnum,
              (SELECT attnum FROM pg_attribute WHERE attrelid = c.oid AND attname = 'id')
            ]::int2[]
        )
      ORDER BY 1
    `);

    console.log('\n[7/7] UNIQUE(tenant_id, id) — prontidão para FK composta de tenant');
    let semIndice = 0;
    for (const linha of semUniqueTenantId.rows) {
      if (linha.tabela in ISENTAS_DE_UNIQUE_TENANT_ID) {
        console.log(`  ISENTA      ${linha.tabela}`);
        continue;
      }
      console.log(`  FALTANDO    UNIQUE ${linha.tabela}(tenant_id, id)`);
      problemas.push({ categoria: 'unique(tenant_id,id) ausente', detalhe: linha.tabela });
      semIndice += 1;
    }

    // Isenção que deixou de fazer sentido é dívida silenciosa: a tabela sumiu, ou
    // ganhou o índice de qualquer forma, e a justificativa continua no código
    // dando cobertura a um caso que não existe mais.
    const aindaSemIndice = new Set(semUniqueTenantId.rows.map((linha) => linha.tabela));
    for (const tabela of Object.keys(ISENTAS_DE_UNIQUE_TENANT_ID)) {
      if (aindaSemIndice.has(tabela)) continue;
      console.log(`  ISENÇÃO OBSOLETA  ${tabela} não precisa mais constar como isenta`);
      problemas.push({ categoria: 'isencao obsoleta', detalhe: tabela });
    }
    console.log(`  ${semIndice} tabela(s) sem o índice, ${Object.keys(ISENTAS_DE_UNIQUE_TENANT_ID).length} isenta(s)`);

    // ── Veredito ─────────────────────────────────────────────────────────────
    console.log('\n' + '='.repeat(78));
    if (problemas.length === 0) {
      console.log('OK: schema íntegro. Nenhum drift encontrado.');
      console.log('='.repeat(78));
      return 0;
    }

    console.log(`DRIFT: ${problemas.length} problema(s) encontrado(s).`);
    const porCategoria = new Map<string, number>();
    for (const problema of problemas) {
      porCategoria.set(problema.categoria, (porCategoria.get(problema.categoria) ?? 0) + 1);
    }
    for (const [categoria, total] of porCategoria) {
      console.log(`  ${total}x ${categoria}`);
    }
    console.log('\nNÃO faça deploy antes de resolver. Objetos ausentes NÃO voltam');
    console.log('sozinhos: `schema_migrations` já marca as migrations como aplicadas.');
    console.log('='.repeat(78));
    return 1;
  } finally {
    await client.end();
  }
}

main()
  .then((codigo) => {
    process.exit(codigo);
  })
  .catch((erro: unknown) => {
    console.error('db:verify falhou:', erro);
    process.exit(2);
  });
