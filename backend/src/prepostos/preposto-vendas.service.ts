import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { PrepostoComissao } from './entities/preposto-comissao.entity';
import { Preposto } from './entities/preposto.entity';
import { User } from '../users/entities/user.entity';
import { FinanceMovement } from '../finance/entities/finance-movement.entity';
import { Commission } from '../finance/entities/commission.entity';
import { AlterarPercentualVendaDto, ListPrepostoVendasDto, PagamentoVendaDto } from './dto/preposto-vendas.dto';
import { OpcoesVendedoresDto } from './dto/opcoes-vendedores.dto';
import { LocalUser } from '../rbac/entities/local-user.entity';
import { ConcurrentModificationException } from '../common/errors/concurrent-modification.exception';
import { money, percentageOf } from '../common/decimal/decimal';
import { applySearch } from '../common/persistence/search-filter';
import { saoPauloDate } from '../common/dates/sao-paulo-date';

/** Tipo que o dashboard soma como custo (finance.service: Custo Fixo | Custo Rotativo). */
const TIPO_SAIDA = 'Custo Rotativo';

/**
 * A venda só é liberada para o vendedor quando a comissão da EMPRESA da mesma
 * nota foi paga no Financeiro (aba Comissão). Derivado, não gravado: estornar
 * a comissão da empresa devolve a venda para "aguardando" sem sincronizar nada.
 */
const LIBERADA_SQL = "(comissao_empresa.status = 'pago')";
/** A comissão liberada continua no mês do recebimento mesmo depois do pagamento ao vendedor. */
const DATA_REFERENCIA_SQL = `CASE WHEN COALESCE(${LIBERADA_SQL}, false) THEN COALESCE(comissao_empresa.data_pagamento, v.data_faturamento) ELSE v.data_faturamento END`;
const COMISSAO_EMPRESA_NAO_PAGA =
  'A comissão da empresa desta nota ainda não foi paga. Registre o pagamento na aba Comissão para liberar o vendedor.';

export type SituacaoVenda = 'aguardando' | 'liberada' | 'pago';

export interface VendedorOpcao { tipo: 'usuario' | 'preposto'; uuid: string; nome: string }

/** Teto do filtro "Vendedor"; acima disso o usuário refina pela busca. */
const OPCOES_LIMITE = 100;

export interface PrepostoVendaRow {
  uuid: string;
  version: number;
  status: 'pendente' | 'pago';
  /** `aguardando` até a empresa receber a comissão da NF; depois `liberada`; `pago` quando o vendedor recebeu. */
  situacao: SituacaoVenda;
  /** Data em que a empresa recebeu a comissão desta NF (aba Comissão). */
  data_liberacao: string | null;
  numero_nfe: string | null;
  data_faturamento: string | null;
  data_pagamento: string | null;
  valor_faturado: string;
  perc_comissao: string;
  valor_comissao: string;
  vendedor: { tipo: 'usuario' | 'preposto'; uuid: string; nome: string };
  pedido: { uuid: string; numero_pedido: number | null; cliente: string | null; fornecedor: string | null };
}

export interface PrepostoVendasTotais {
  faturado: string;
  /** Não paga ao vendedor (aguardando + liberada). */
  comissao_pendente: string;
  comissao_aguardando: string;
  comissao_liberada: string;
  comissao_paga: string;
}

@Injectable()
export class PrepostoVendasService {
  constructor(
    @InjectRepository(PrepostoComissao) private readonly vendaRepo: Repository<PrepostoComissao>,
    private readonly dataSource: DataSource,
  ) {}

  async list(tenantId: string, dto: ListPrepostoVendasDto) {
    if (Boolean(dto.data_inicio) !== Boolean(dto.data_fim)) {
      throw new BadRequestException('Informe data_inicio e data_fim juntas.');
    }
    if (dto.data_inicio && dto.data_fim && dto.data_inicio > dto.data_fim) {
      throw new BadRequestException('data_inicio não pode ser posterior a data_fim.');
    }
    const { page = 1, limit = 20 } = dto;

    const qb = this.vendaRepo.createQueryBuilder('v')
      // Histórico de comissão continua visível depois da anonimização do preposto.
      .withDeleted()
      .leftJoin('v.preposto', 'preposto')
      .leftJoin('v.vendedor', 'vendedor')
      .innerJoin('v.pedido', 'pedido')
      .leftJoin('pedido.cliente', 'cliente')
      .leftJoin('pedido.fornecedor', 'fornecedor')
      // Índice único (tenant_id, nota_fiscal_id) em comissoes ativas: N:1, não multiplica linhas.
      .leftJoin(
        Commission, 'comissao_empresa',
        'comissao_empresa.tenant_id = v.tenant_id AND comissao_empresa.nota_fiscal_id = v.nota_fiscal_id AND comissao_empresa.deleted_at IS NULL',
      )
      .where('v.tenant_id = :tenantId', { tenantId })
      .andWhere('v.deleted_at IS NULL');
    if (dto.preposto_uuid) qb.andWhere('preposto.uuid = :prepostoUuid', { prepostoUuid: dto.preposto_uuid });
    if (dto.vendedor_tipo === 'usuario') qb.andWhere('v.vendedor_id IS NOT NULL');
    if (dto.vendedor_tipo === 'preposto') qb.andWhere('v.preposto_id IS NOT NULL');
    if (dto.vendedor_uuid) {
      if (dto.vendedor_tipo === 'usuario') qb.andWhere('vendedor.uuid = :vendedorUuid', { vendedorUuid: dto.vendedor_uuid });
      else if (dto.vendedor_tipo === 'preposto') qb.andWhere('preposto.uuid = :vendedorUuid', { vendedorUuid: dto.vendedor_uuid });
      else qb.andWhere('(vendedor.uuid = :vendedorUuid OR preposto.uuid = :vendedorUuid)', { vendedorUuid: dto.vendedor_uuid });
    }
    if (dto.fornecedor_id) qb.andWhere('pedido.fornecedor_id = :fornecedorId', { fornecedorId: dto.fornecedor_id });
    if (dto.data_inicio && dto.data_fim) {
      qb.andWhere(`${DATA_REFERENCIA_SQL} BETWEEN :inicio AND :fim`, { inicio: dto.data_inicio, fim: dto.data_fim });
    }
    applySearch(qb, dto.search, {
      text: ['v.numero_nfe', 'CAST(pedido.numero_pedido AS TEXT)', 'pedido.numero_pedido_externo', 'preposto.nome', 'vendedor.nome', 'cliente.razao_social', 'fornecedor.razao_social'],
      cnpj: ['cliente.cnpj', 'fornecedor.cnpj'],
    });

    // Totais ignoram o filtro de situação de propósito: a tela mostra aguardando,
    // liberada e paga lado a lado para o mesmo período/busca.
    const totaisRaw = await qb.clone()
      .select('COALESCE(SUM(v.valor_faturado), 0)', 'faturado')
      .addSelect("COALESCE(SUM(v.valor_comissao) FILTER (WHERE v.status = 'pendente'), 0)", 'comissao_pendente')
      .addSelect(`COALESCE(SUM(v.valor_comissao) FILTER (WHERE v.status = 'pendente' AND NOT COALESCE(${LIBERADA_SQL}, false)), 0)`, 'comissao_aguardando')
      .addSelect(`COALESCE(SUM(v.valor_comissao) FILTER (WHERE v.status = 'pendente' AND COALESCE(${LIBERADA_SQL}, false)), 0)`, 'comissao_liberada')
      .addSelect("COALESCE(SUM(v.valor_comissao) FILTER (WHERE v.status = 'pago'), 0)", 'comissao_paga')
      .getRawOne<Record<keyof PrepostoVendasTotais, string>>();

    if (dto.status === 'pago' || dto.status === 'pendente') qb.andWhere('v.status = :status', { status: dto.status });
    if (dto.status === 'liberada') qb.andWhere(`v.status = 'pendente' AND COALESCE(${LIBERADA_SQL}, false)`);
    if (dto.status === 'aguardando') qb.andWhere(`v.status = 'pendente' AND NOT COALESCE(${LIBERADA_SQL}, false)`);

    const total = await qb.clone().getCount();
    const rows = await qb
      .select([
        'v.uuid AS uuid', 'v.version AS version', 'v.status AS status', 'v.numero_nfe AS numero_nfe',
        "to_char(v.data_faturamento, 'YYYY-MM-DD') AS data_faturamento",
        "to_char(v.data_pagamento, 'YYYY-MM-DD') AS data_pagamento",
        `COALESCE(${LIBERADA_SQL}, false) AS liberada`,
        "to_char(comissao_empresa.data_pagamento, 'YYYY-MM-DD') AS data_liberacao",
        'v.valor_faturado AS valor_faturado', 'v.perc_comissao AS perc_comissao', 'v.valor_comissao AS valor_comissao',
        'preposto.uuid AS preposto_uuid', 'preposto.nome AS preposto_nome',
        'vendedor.uuid AS vendedor_uuid', 'vendedor.nome AS vendedor_nome',
        'pedido.uuid AS pedido_uuid', 'pedido.numero_pedido AS numero_pedido', 'cliente.razao_social AS cliente',
        'fornecedor.razao_social AS fornecedor',
      ])
      .orderBy(DATA_REFERENCIA_SQL, 'DESC', 'NULLS LAST')
      .addOrderBy('v.id', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<Record<string, string | number | boolean | null>>();

    const data: PrepostoVendaRow[] = rows.map((row) => {
      const status = row.status as PrepostoVendaRow['status'];
      const liberada = row.liberada === true || row.liberada === 'true';
      return {
      uuid: String(row.uuid),
      version: Number(row.version),
      status,
      situacao: status === 'pago' ? 'pago' : liberada ? 'liberada' : 'aguardando',
      data_liberacao: liberada ? ((row.data_liberacao as string | null) ?? null) : null,
      numero_nfe: (row.numero_nfe as string | null) ?? null,
      data_faturamento: (row.data_faturamento as string | null) ?? null,
      data_pagamento: (row.data_pagamento as string | null) ?? null,
      valor_faturado: money(row.valor_faturado as string),
      perc_comissao: money(row.perc_comissao as string),
      valor_comissao: money(row.valor_comissao as string),
      vendedor: row.vendedor_uuid
        ? { tipo: 'usuario', uuid: String(row.vendedor_uuid), nome: String(row.vendedor_nome) }
        : { tipo: 'preposto', uuid: String(row.preposto_uuid), nome: String(row.preposto_nome) },
      pedido: {
        uuid: String(row.pedido_uuid),
        numero_pedido: row.numero_pedido === null ? null : Number(row.numero_pedido),
        cliente: (row.cliente as string | null) ?? null,
        fornecedor: (row.fornecedor as string | null) ?? null,
      },
      };
    });

    const totais: PrepostoVendasTotais = {
      faturado: money(totaisRaw?.faturado),
      comissao_pendente: money(totaisRaw?.comissao_pendente),
      comissao_aguardando: money(totaisRaw?.comissao_aguardando),
      comissao_liberada: money(totaisRaw?.comissao_liberada),
      comissao_paga: money(totaisRaw?.comissao_paga),
    };

    return { data, meta: { total, page, limit, totalPages: Math.ceil(total / limit), totais } };
  }

  /**
   * Opções do filtro "Vendedor": todos os usuários do tenant, independente de
   * período e status — o filtro existe para achar o vendedor, não para listar
   * só quem já tem comissão no recorte.
   *
   * - Usuário: membro do tenant em `local_users` (o mesmo conjunto que o
   *   pedido oferece como vendedor). Desativado só aparece se ainda tiver
   *   comissão, para poder ser pago. Soft-deletado não aparece: `list()` filtra
   *   por `vendedor.uuid` num join que já os exclui.
   * - Preposto: todo cadastro ativo, inclusive antes da primeira comissão.
   * - Expõe apenas uuid e nome (sem e-mail ou papel).
   */
  async opcoes(tenantId: string, dto: OpcoesVendedoresDto): Promise<VendedorOpcao[]> {
    const usuariosQb = this.dataSource.getRepository(User).createQueryBuilder('u')
      .innerJoin(LocalUser, 'lu', 'lu.tenantId = u.tenant_id AND lu.authUserId = u.uuid AND lu.deletedAt IS NULL')
      .select(['u.uuid AS uuid', 'u.nome AS nome'])
      .where('u.tenant_id = :tenantId', { tenantId })
      .andWhere(`((u.is_active = true AND lu.active = true) OR EXISTS (
        SELECT 1 FROM preposto_comissoes vc
         WHERE vc.tenant_id = u.tenant_id AND vc.vendedor_id = u.id AND vc.deleted_at IS NULL))`);
    applySearch(usuariosQb, dto.search, { text: ['u.nome'] });

    const prepostosQb = this.dataSource.getRepository(Preposto).createQueryBuilder('p')
      .select(['p.uuid AS uuid', 'p.nome AS nome'])
      .where('p.tenant_id = :tenantId', { tenantId })
      .andWhere('p.deleted_at IS NULL');
    applySearch(prepostosQb, dto.search, { text: ['p.nome'] });

    const [usuarios, prepostos] = await Promise.all([
      usuariosQb.orderBy('u.nome', 'ASC').limit(OPCOES_LIMITE).getRawMany<{ uuid: string; nome: string }>(),
      prepostosQb.orderBy('p.nome', 'ASC').limit(OPCOES_LIMITE).getRawMany<{ uuid: string; nome: string }>(),
    ]);
    return [
      ...usuarios.map((row) => ({ tipo: 'usuario' as const, uuid: String(row.uuid), nome: String(row.nome) })),
      ...prepostos.map((row) => ({ tipo: 'preposto' as const, uuid: String(row.uuid), nome: String(row.nome) })),
    ]
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      .slice(0, OPCOES_LIMITE);
  }

  /** Percentual da venda (snapshot) — só enquanto não paga. */
  async alterarPercentual(
    uuid: string,
    dto: AlterarPercentualVendaDto,
    tenantId: string,
    tipoEsperado?: 'usuario' | 'preposto',
  ): Promise<PrepostoComissao> {
    return this.dataSource.transaction(async (manager) => {
      const venda = await this.lockVenda(manager, uuid, tenantId, dto.version);
      this.assertTipo(venda, tipoEsperado);
      if (venda.status === 'pago') {
        throw new ConflictException('Comissão já paga. Estorne o pagamento para alterar o percentual.');
      }
      const repo = manager.getRepository(PrepostoComissao);
      await repo.update({ id: venda.id, tenant_id: tenantId }, {
        perc_comissao: money(dto.perc_comissao),
        valor_comissao: percentageOf(venda.valor_faturado, dto.perc_comissao),
        version: () => '"version" + 1',
      } as any);
      return repo.findOneOrFail({ where: { id: venda.id, tenant_id: tenantId } });
    });
  }

  /**
   * Pagar cria a saída no Financeiro e grava o vínculo na mesma transação;
   * estornar (data null) apaga a saída e volta a venda para pendente. A linha
   * da venda fica travada (FOR UPDATE) — dois cliques não geram duas saídas, e
   * o índice único de `movimento_id` é a segunda barreira.
   */
  async registrarPagamento(
    uuid: string,
    dto: PagamentoVendaDto,
    tenantId: string,
    tipoEsperado?: 'usuario' | 'preposto',
  ): Promise<PrepostoComissao> {
    return this.dataSource.transaction(async (manager) => {
      const venda = await this.lockVenda(manager, uuid, tenantId, dto.version);
      this.assertTipo(venda, tipoEsperado);
      const repo = manager.getRepository(PrepostoComissao);
      const movimentoRepo = manager.getRepository(FinanceMovement);

      if (dto.data_pagamento) {
        if (venda.status === 'pago') throw new ConflictException('Esta comissão já está paga.');
        if (!(Number(venda.valor_comissao) > 0)) {
          throw new ConflictException('Comissão zerada não gera pagamento. Ajuste o percentual antes.');
        }
        if (venda.data_faturamento && dto.data_pagamento < venda.data_faturamento) {
          throw new BadRequestException(`Data de pagamento não pode ser anterior à data da NF (${venda.data_faturamento.split('-').reverse().join('/')}).`);
        }
        if (dto.data_pagamento > saoPauloDate()) {
          throw new BadRequestException('Data de pagamento não pode ser futura.');
        }
        // FOR SHARE: o estorno da comissão da empresa espera este pagamento
        // terminar e então vê a venda paga (e recusa), em vez de cruzar com ele.
        const [comissaoEmpresa] = await manager.query(
          `SELECT status, to_char(data_pagamento, 'YYYY-MM-DD') AS data_pagamento FROM comissoes
            WHERE tenant_id = $1 AND nota_fiscal_id = $2 AND deleted_at IS NULL
            LIMIT 1 FOR SHARE`,
          [tenantId, venda.nota_fiscal_id],
        ) as Array<{ status: string; data_pagamento: string | null }>;
        if (comissaoEmpresa?.status !== 'pago') throw new ConflictException(COMISSAO_EMPRESA_NAO_PAGA);
        if (!comissaoEmpresa.data_pagamento) {
          throw new ConflictException('A comissão da empresa está paga, mas não tem data de recebimento. Corrija o registro antes de pagar o vendedor.');
        }
        if (dto.data_pagamento < comissaoEmpresa.data_pagamento) {
          throw new BadRequestException(`Data de pagamento ao vendedor não pode ser anterior ao recebimento da empresa (${comissaoEmpresa.data_pagamento.split('-').reverse().join('/')}).`);
        }
        const preposto = venda.preposto_id ? await manager.getRepository(Preposto).findOne({
          where: { id: venda.preposto_id, tenant_id: tenantId }, withDeleted: true,
        }) : null;
        const vendedor = venda.vendedor_id ? await manager.getRepository(User).findOne({
          where: { id: venda.vendedor_id, tenant_id: tenantId }, withDeleted: true,
        }) : null;
        const movimento = await movimentoRepo.save(movimentoRepo.create({
          uuid: randomUUID(),
          tenant_id: tenantId,
          tipo: TIPO_SAIDA,
          valor: money(venda.valor_comissao),
          data: dto.data_pagamento,
          descricao: `Comissão vendedor ${vendedor?.nome ?? preposto?.nome ?? ''} – NF ${venda.numero_nfe ?? 's/n'}`.replace(/\s+/g, ' ').slice(0, 255),
        }));
        await repo.update({ id: venda.id, tenant_id: tenantId }, {
          status: 'pago',
          data_pagamento: dto.data_pagamento,
          movimento_id: movimento.id,
          version: () => '"version" + 1',
        } as any);
      } else {
        if (venda.status !== 'pago') throw new ConflictException('Esta comissão não está paga.');
        // Ordem importa: o CHECK de pagamento exige soltar o vínculo junto com o status.
        await repo.update({ id: venda.id, tenant_id: tenantId }, {
          status: 'pendente',
          data_pagamento: null,
          movimento_id: null,
          version: () => '"version" + 1',
        } as any);
        if (venda.movimento_id) {
          await movimentoRepo.update(
            { id: venda.movimento_id, tenant_id: tenantId, deleted_at: IsNull() },
            { deleted_at: () => 'CURRENT_TIMESTAMP', version: () => '"version" + 1' } as any,
          );
        }
      }
      return repo.findOneOrFail({ where: { id: venda.id, tenant_id: tenantId } });
    });
  }

  private async lockVenda(manager: EntityManager, uuid: string, tenantId: string, version: number): Promise<PrepostoComissao> {
    const venda = await manager.getRepository(PrepostoComissao).findOne({
      where: { uuid, tenant_id: tenantId, deleted_at: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!venda) throw new NotFoundException(`Venda ${uuid} não encontrada.`);
    if (venda.version !== version) {
      throw new ConcurrentModificationException('preposto-venda', uuid, version, venda.version);
    }
    return venda;
  }

  private assertTipo(venda: PrepostoComissao, tipoEsperado?: 'usuario' | 'preposto'): void {
    if (tipoEsperado === 'preposto' && !venda.preposto_id) throw new NotFoundException(`Venda ${venda.uuid} não encontrada.`);
    if (tipoEsperado === 'usuario' && !venda.vendedor_id) throw new NotFoundException(`Venda ${venda.uuid} não encontrada.`);
  }
}
