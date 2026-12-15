// Necessário antes dos DTOs: sem isto os decorators de class-validator/
// class-transformer não registram metadata e a validação vira ruído.
import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrdersService } from './orders.service';
import { CreateOrderDto, DuplicateOrderDto, UpdateOrderDto } from './dto/create-order.dto';
import { CreateExternalOrderDto, UpdateExternalOrderDto } from './dto/create-external-order.dto';
import { ListOrdersQueryDto } from './dto/query-orders.dto';
import { RequestUser } from '../common/types/jwt-payload.type';

function queryBuilder(overrides: Record<string, jest.Mock> = {}) {
  const builder: Record<string, jest.Mock> = {};
  for (const method of ['select', 'addSelect', 'leftJoin', 'leftJoinAndSelect', 'where', 'andWhere', 'update', 'set', 'returning', 'withDeleted']) {
    builder[method] = jest.fn().mockReturnValue(builder);
  }
  return Object.assign(builder, overrides);
}

function repoForWrite(updateBuilder: object, lookupBuilder: object) {
  return {
    createQueryBuilder: jest.fn((alias?: string) => (alias ? lookupBuilder : updateBuilder)),
  } as any;
}

const vendedorA: RequestUser = {
  sub: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  tenantId: 'tenant-a',
  tenantSubdomain: 'tenant-a',
  roles: ['VENDEDOR'],
  plan: 'pro',
  tokenVersion: 1,
  jti: 'jti-a',
};

const admin: RequestUser = { ...vendedorA, roles: ['ADMIN'] };

const orderUuid = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

describe('OrdersService.findAll — filtros', () => {
  function serviceParaLista() {
    const qb = queryBuilder({
      orderBy: jest.fn(),
      getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
    });
    qb.orderBy.mockReturnValue(qb);
    for (const method of ['skip', 'take']) qb[method] = jest.fn().mockReturnValue(qb);
    const orderRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) } as any;
    return { service: new OrdersService(orderRepo, {} as any, {} as any, {} as any), qb };
  }

  // Valor inválido devolvia 200 com lista vazia: indistinguível de "não há
  // pedidos", e um front com typo falharia em silêncio.
  it.each([
    ['status', 'faturadoo'],
    ['origem', 'externa'],
  ])('recusa %s fora do enum', async (campo, valor) => {
    const { service } = serviceParaLista();

    await expect(
      service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { [campo]: valor }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('aceita os valores do enum', async () => {
    const { service, qb } = serviceParaLista();

    await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { status: 'liberado', origem: 'externo' });

    expect(qb.andWhere).toHaveBeenCalledWith('o.status = :status', { status: 'liberado' });
    expect(qb.andWhere).toHaveBeenCalledWith('o.origem = :origem', { origem: 'externo' });
  });

  it('carrega fornecedor e inclui razão social/CNPJ na busca sem remover o escopo do tenant', async () => {
    const { service, qb } = serviceParaLista();

    await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { search: 'Acme' });

    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('o.fornecedor', 'fornecedor');
    expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('fornecedor.razao_social ILIKE'), { search: '%Acme%' });
    expect(qb.andWhere).toHaveBeenCalledWith(expect.stringContaining('fornecedor.cnpj ILIKE'), { search: '%Acme%' });
    expect(qb.where).toHaveBeenCalledWith('o.tenant_id = :tenantId', { tenantId: 'tenant-a' });
  });

  describe('busca (BACKLOG-0094)', () => {
    const searchCall = (qb: any) => qb.andWhere.mock.calls.find(([sql]: [string]) => sql.includes('ILIKE'));

    it.each(['55566677000183', '55.566.677/0001-83'])('CNPJ %s compara também só pelos dígitos', async (search) => {
      const { service, qb } = serviceParaLista();

      await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { search });

      const [where, params] = searchCall(qb);
      expect(where).toContain("regexp_replace(c.cnpj, '\\D', '', 'g') LIKE :searchDigits");
      expect(where).toContain("regexp_replace(fornecedor.cnpj, '\\D', '', 'g') LIKE :searchDigits");
      for (const expr of ['CAST(o.numero_pedido AS TEXT)', 'o.numero_pedido_externo', 'o.sistema_origem', 'c.razao_social']) {
        expect(where).toContain(`${expr} ILIKE :search`);
      }
      expect(params).toEqual({ search: `%${search}%`, searchDigits: '%55566677000183%' });
    });

    it('número curto não vira busca por dígitos de CNPJ', async () => {
      const { service, qb } = serviceParaLista();

      await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { search: '12' });

      expect(searchCall(qb)[1]).toEqual({ search: '%12%' });
    });

    it('% digitado é literal e busca só com espaços não filtra', async () => {
      const { service, qb } = serviceParaLista();
      await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { search: '50%' });
      expect(searchCall(qb)[1]).toEqual({ search: '%50\\%%' });

      const vazio = serviceParaLista();
      await vazio.service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { search: '   ' });
      expect(searchCall(vazio.qb)).toBeUndefined();
    });
  });

  it('filtra pelo fornecedor selecionado', async () => {
    const { service, qb } = serviceParaLista();

    await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { fornecedorUuid: 'forn-uuid' });

    expect(qb.andWhere).toHaveBeenCalledWith('fornecedor.uuid = :fornecedorUuid', { fornecedorUuid: 'forn-uuid' });
    expect(qb.where).toHaveBeenCalledWith('o.tenant_id = :tenantId', { tenantId: 'tenant-a' });
  });

  it('filtra pela forma de pagamento sem afrouxar o escopo do tenant', async () => {
    const { service, qb } = serviceParaLista();

    await service.findAll('tenant-a', { page: 1, limit: 20 }, admin, { pgt: 'BOL/PIX' });

    expect(qb.andWhere).toHaveBeenCalledWith('o.pgt = :pgt', { pgt: 'BOL/PIX' });
    expect(qb.where).toHaveBeenCalledWith('o.tenant_id = :tenantId', { tenantId: 'tenant-a' });
  });

  // PROB-0081: os testes acima passavam sem provar nada sobre o HTTP — `status` e
  // `origem` nem chegavam ao service, porque o `forbidNonWhitelisted` global os
  // rejeitava como propriedade desconhecida. O que impede o falso positivo de
  // voltar é a asserção de MENSAGEM: se o filtro sair do DTO outra vez, a
  // resposta volta a ser "property origem should not exist" e estes casos caem.
  describe('ListOrdersQueryDto — filtro chega ao service e nomeia o enum', () => {
    const pipeOptions = { whitelist: true, forbidNonWhitelisted: true };

    it('aceita os valores do enum', async () => {
      const dto = plainToInstance(ListOrdersQueryDto, { status: 'faturado', origem: 'externo' });
      expect(await validate(dto, pipeOptions)).toEqual([]);
    });

    it.each([
      ['status', 'faturadoo', 'Status inválido. Use um de:'],
      ['origem', 'externa', 'Origem inválida. Use um de:'],
    ])('recusa %s fora do enum com a mensagem do enum', async (campo, valor, mensagem) => {
      const errors = await validate(plainToInstance(ListOrdersQueryDto, { [campo]: valor }), pipeOptions);

      expect(errors).toHaveLength(1);
      expect(errors[0].property).toBe(campo);
      expect(Object.values(errors[0].constraints ?? {}).join(' ')).toContain(mensagem);
    });

    it('mantém `search` e a paginação aceitos', async () => {
      const dto = plainToInstance(ListOrdersQueryDto, { page: 2, limit: 50, search: 'acme' });
      expect(await validate(dto, pipeOptions)).toEqual([]);
    });

    it('aceita pgt de texto livre e recusa array (parameter pollution) e valor longo demais', async () => {
      const valido = plainToInstance(ListOrdersQueryDto, { pgt: 'BOL/PIX' });
      expect(await validate(valido, pipeOptions)).toEqual([]);

      const legado = plainToInstance(ListOrdersQueryDto, { pgt: 'Boleto 30/60' });
      expect(await validate(legado, pipeOptions)).toEqual([]);

      const array = await validate(plainToInstance(ListOrdersQueryDto, { pgt: ['a', 'b'] }), pipeOptions);
      expect(array).toHaveLength(1);
      expect(array[0].property).toBe('pgt');

      const longo = await validate(plainToInstance(ListOrdersQueryDto, { pgt: 'x'.repeat(256) }), pipeOptions);
      expect(longo).toHaveLength(1);
      expect(longo[0].property).toBe('pgt');
    });

    it('aceita fornecedor_uuid válido e recusa valor que não é uuid', async () => {
      const valido = plainToInstance(ListOrdersQueryDto, { fornecedor_uuid: '55555555-5555-4555-8555-555555555555' });
      expect(await validate(valido, pipeOptions)).toEqual([]);

      const errors = await validate(plainToInstance(ListOrdersQueryDto, { fornecedor_uuid: 'x' }), pipeOptions);
      expect(errors).toHaveLength(1);
      expect(errors[0].property).toBe('fornecedor_uuid');
    });
  });
});

describe('OrdersService.duplicate — cópia atômica e isolada', () => {
  const sourceUuid = '11111111-1111-4111-8111-111111111111';
  const sourceItemUuid = '22222222-2222-4222-8222-222222222222';
  const targetUuid = '33333333-3333-4333-8333-333333333333';
  const targetItemUuid = '44444444-4444-4444-8444-444444444444';

  function subject(source: Record<string, unknown> | null = { id: 7, uuid: sourceUuid, origem: 'interno' }) {
    const sourceQb = queryBuilder({
      setLock: jest.fn(),
      getOne: jest.fn().mockResolvedValue(source),
    });
    sourceQb.setLock.mockReturnValue(sourceQb);
    let nextId = 20;
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('SELECT 1 FROM pedidos')) return [];
      if (sql.includes('FROM clientes')) return [{ id: 2 }];
      if (sql.includes('FROM fornecedores')) return [{ id: 3 }];
      if (sql.includes('FROM usuarios')) return [{ id: 4 }];
      if (sql.includes('nextval')) return [{ numero: 99 }];
      if (sql.includes('SELECT uuid FROM itens_pedido')) return [{ uuid: sourceItemUuid }];
      if (sql.includes('INSERT INTO pedido_item_fotos')) return [];
      return [];
    });
    const manager = {
      getRepository: jest.fn(() => ({ createQueryBuilder: () => sourceQb })),
      query,
      create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
      save: jest.fn(async (value: any) => {
        if (Array.isArray(value)) return value.map((item) => ({ ...item, id: nextId++ }));
        return Object.assign(value, { id: value.id ?? nextId++ });
      }),
    };
    const dataSource = { transaction: jest.fn((callback: any) => callback(manager)) } as any;
    const service = new OrdersService({} as any, {} as any, {} as any, dataSource);
    jest.spyOn(service, 'findOne').mockResolvedValue({ uuid: targetUuid } as any);
    return { service, manager, query, sourceQb, dataSource };
  }

  const dto = {
    uuid: targetUuid,
    cliente_uuid: '55555555-5555-4555-8555-555555555555',
    fornecedor_uuid: '66666666-6666-4666-8666-666666666666',
    itens: [{
      uuid: targetItemUuid,
      foto_origem_item_uuid: sourceItemUuid,
      codigo_manual: 'ITEM-1', qtd_caixas: 1, qtd_unitaria: 2, preco_unitario: 10,
    }],
  } as DuplicateOrderDto;

  it('cria pedido, itens e copia foto por INSERT SELECT na mesma transação', async () => {
    const { service, query, dataSource } = subject();

    await service.duplicate(sourceUuid, dto, admin);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO pedido_item_fotos'),
      expect.arrayContaining([admin.tenantId, [sourceItemUuid], [targetItemUuid]]),
    );
  });

  it('aplica ownership de vendedor à busca da fonte', async () => {
    const { service, sourceQb } = subject();

    await service.duplicate(sourceUuid, dto, vendedorA);

    expect(sourceQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('o.vendedor_id ='),
      { sub: vendedorA.sub, tenantId: vendedorA.tenantId },
    );
  });

  it('não revela fonte fora do escopo', async () => {
    const { service, query } = subject(null);

    await expect(service.duplicate(sourceUuid, dto, vendedorA)).rejects.toBeInstanceOf(NotFoundException);
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO pedido_item_fotos'), expect.anything());
  });

  it('restringe a fonte ao tenant autenticado', async () => {
    const { service, sourceQb } = subject();

    await service.duplicate(sourceUuid, dto, admin);

    expect(sourceQb.andWhere).toHaveBeenCalledWith('o.tenant_id = :tenantId', { tenantId: admin.tenantId });
  });

  it('recusa pedido externo como fonte da rota de duplicação interna', async () => {
    const { service } = subject({ id: 7, uuid: sourceUuid, origem: 'externo' });

    await expect(service.duplicate(sourceUuid, dto, admin)).rejects.toBeInstanceOf(ConflictException);
  });

  it('recusa o mesmo item fonte mapeado para dois destinos', async () => {
    const { service, query } = subject();
    const repetido = {
      ...dto,
      itens: [dto.itens[0], {
        ...dto.itens[0], uuid: '77777777-7777-4777-8777-777777777777', codigo_manual: 'ITEM-2',
      }],
    } as DuplicateOrderDto;

    await expect(service.duplicate(sourceUuid, repetido, admin)).rejects.toBeInstanceOf(BadRequestException);
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO pedido_item_fotos'), expect.anything());
  });

  it('limita criação e duplicação a 200 itens', async () => {
    const body = { ...dto, itens: Array.from({ length: 201 }, (_, index) => ({
      uuid: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`,
      codigo_manual: `I-${index}`, qtd_caixas: 1, qtd_unitaria: 1, preco_unitario: 1,
    })) };
    const errors = await validate(plainToInstance(DuplicateOrderDto, body));

    expect(errors.find((error) => error.property === 'itens')?.constraints?.arrayMaxSize).toBeDefined();
  });

  it('aceita o vínculo de foto no DTO sem abrir campos arbitrários', async () => {
    const valid = await validate(plainToInstance(DuplicateOrderDto, dto), {
      whitelist: true, forbidNonWhitelisted: true,
    });
    const invalid = await validate(plainToInstance(DuplicateOrderDto, {
      ...dto, itens: [{ ...dto.itens[0], tenant_id: admin.tenantId }],
    }), { whitelist: true, forbidNonWhitelisted: true });

    expect(valid).toEqual([]);
    expect(invalid[0]?.children?.[0]?.children?.some((error) => error.property === 'tenant_id')).toBe(true);
  });
});

describe('OrdersService — IDOR entre vendedores do mesmo tenant', () => {
  describe('findOne', () => {
    it('retorna o pedido quando pertence ao vendedor autenticado', async () => {
      const order = { id: 1, uuid: orderUuid };
      const findQb = queryBuilder({ getOne: jest.fn().mockResolvedValue(order) });
      const orderRepo = { createQueryBuilder: jest.fn().mockReturnValue(findQb) } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);

      await expect(service.findOne(orderUuid, vendedorA)).resolves.toBe(order);
      expect(findQb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('o.vendedor_id ='),
        { sub: vendedorA.sub, tenantId: vendedorA.tenantId },
      );
    });

    it('retorna 404 (não 403) quando o pedido pertence a outro vendedor do mesmo tenant', async () => {
      const findQb = queryBuilder({ getOne: jest.fn().mockResolvedValue(undefined) });
      const orderRepo = { createQueryBuilder: jest.fn().mockReturnValue(findQb) } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);

      await expect(service.findOne(orderUuid, vendedorA)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('não restringe por vendedor para roles não exclusivamente VENDEDOR', async () => {
      const order = { id: 1, uuid: orderUuid };
      const findQb = queryBuilder({ getOne: jest.fn().mockResolvedValue(order) });
      const orderRepo = { createQueryBuilder: jest.fn().mockReturnValue(findQb) } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);

      await expect(service.findOne(orderUuid, admin)).resolves.toBe(order);
      expect(findQb.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('vendedor_id'),
        expect.anything(),
      );
    });
  });

  describe('updateStatus', () => {
    it('rejeita qualquer status diferente de cancelado', async () => {
      const orderRepo = { createQueryBuilder: jest.fn() } as any;
      const dataSource = { query: jest.fn() } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSource);

      await expect(
        service.updateStatus(orderUuid, 'liberado', 1, admin),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('bloqueia cancelamento quando há notas fiscais ativas', async () => {
      const orderRepo = {} as any;
      const dataSource = { query: jest.fn().mockResolvedValue([{ total: 1 }]) } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSource);
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 1, uuid: orderUuid } as any);

      await expect(
        service.updateStatus(orderUuid, 'cancelado', 1, admin),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('retorna 404 ao tentar cancelar pedido de outro vendedor', async () => {
      const orderRepo = {} as any;
      const dataSource = { query: jest.fn() } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSource);
      jest.spyOn(service, 'findOne').mockRejectedValue(new NotFoundException());

      await expect(
        service.updateStatus(orderUuid, 'cancelado', 1, vendedorA),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(dataSource.query).not.toHaveBeenCalled();
    });

    it('cancela quando não há notas fiscais ativas', async () => {
      const saved = { uuid: orderUuid, status: 'cancelado', version: 2 };
      const reloaded = { ...saved, itens: [] };
      const updateBuilder = queryBuilder({ execute: jest.fn().mockResolvedValue({ affected: 1, raw: [saved] }) });
      const lookupBuilder = queryBuilder();
      const orderRepo = repoForWrite(updateBuilder, lookupBuilder);
      const dataSource = { query: jest.fn().mockResolvedValue([{ total: 0 }]) } as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSource);
      jest.spyOn(service, 'findOne')
        .mockResolvedValueOnce({ id: 1, uuid: orderUuid, status: 'em_aberto' } as any)
        .mockResolvedValueOnce(reloaded as any);

      await expect(
        service.updateStatus(orderUuid, 'cancelado', 1, admin),
      ).resolves.toBe(reloaded);
    });
  });

  describe('liberar', () => {
    it('libera pedido em_aberto', async () => {
      const saved = { uuid: orderUuid, status: 'liberado', version: 2 };
      const reloaded = { ...saved, itens: [] };
      const updateBuilder = queryBuilder({ execute: jest.fn().mockResolvedValue({ affected: 1, raw: [saved] }) });
      const lookupBuilder = queryBuilder();
      const orderRepo = repoForWrite(updateBuilder, lookupBuilder);
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);
      jest.spyOn(service, 'findOne')
        .mockResolvedValueOnce({ id: 1, uuid: orderUuid, status: 'em_aberto' } as any)
        .mockResolvedValueOnce(reloaded as any);

      await expect(service.liberar(orderUuid, 1, admin)).resolves.toBe(reloaded);
    });

    it('bloqueia liberação de pedido que não está em_aberto (409)', async () => {
      const orderRepo = {} as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 1, uuid: orderUuid, status: 'liberado' } as any);

      await expect(service.liberar(orderUuid, 1, admin)).rejects.toBeInstanceOf(ConflictException);
    });

    it('retorna 404 ao tentar liberar pedido de outro vendedor', async () => {
      const orderRepo = {} as any;
      const service = new OrdersService(orderRepo, {} as any, {} as any, {} as any);
      jest.spyOn(service, 'findOne').mockRejectedValue(new NotFoundException());

      await expect(service.liberar(orderUuid, 1, vendedorA)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update — bloqueio de edição pós-liberação', () => {
    it('bloqueia PUT quando o pedido não está em_aberto', async () => {
      const order = { id: 1, uuid: orderUuid, tenant_id: 'tenant-a', version: 1, status: 'liberado', vendedor_id: null };
      const orderRepo = {
        findOne: jest.fn().mockResolvedValue(order),
        save: jest.fn(async (value: any) => value),
      };
      const manager = {
        getRepository: jest.fn().mockReturnValue(orderRepo),
        query: jest.fn().mockResolvedValue([{ id: 10 }]),
      };
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      await expect(
        service.update(orderUuid, { version: 1, itens: [] } as any, admin),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('remove', () => {
    /** `remove` passou a checar notas fiscais antes de apagar — precisa de dataSource. */
    // `remove` roda em transação: a contagem de notas e o soft delete do pedido
    // precisam ser atômicos.
    // O manager devolve o mesmo repositório mockado, como faz o TypeORM real.
    function dataSourceWithNotas(total: number, orderRepo: unknown = {}) {
      const query = jest.fn().mockResolvedValue([{ total }]);
      const manager = { query, getRepository: () => orderRepo };
      return {
        query,
        transaction: (cb: (m: unknown) => unknown) => cb(manager),
      } as any;
    }

    it('retorna 404 ao tentar apagar pedido de outro vendedor', async () => {
      const service = new OrdersService({} as any, {} as any, {} as any, dataSourceWithNotas(0));
      jest.spyOn(service, 'findOne').mockRejectedValue(new NotFoundException());

      await expect(service.remove(orderUuid, 1, vendedorA)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('mantém o escopo do vendedor no próprio soft delete', async () => {
      const updateBuilder = queryBuilder({ execute: jest.fn().mockResolvedValue({ affected: 0 }) });
      const lookupBuilder = queryBuilder({ getRawOne: jest.fn().mockResolvedValue(undefined) });
      const orderRepo = repoForWrite(updateBuilder, lookupBuilder);
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSourceWithNotas(0, orderRepo));
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 1, uuid: orderUuid } as any);

      await expect(service.remove(orderUuid, 1, vendedorA)).rejects.toBeInstanceOf(NotFoundException);

      expect(updateBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('vendedor_id ='),
        { sub: vendedorA.sub, tenantId: vendedorA.tenantId },
      );
    });

    it('permite ao vendedor apagar o próprio pedido', async () => {
      const updateBuilder = queryBuilder({ execute: jest.fn().mockResolvedValue({ affected: 1 }) });
      const lookupBuilder = queryBuilder();
      const orderRepo = repoForWrite(updateBuilder, lookupBuilder);
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSourceWithNotas(0, orderRepo));
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 1, uuid: orderUuid } as any);

      await expect(service.remove(orderUuid, 1, vendedorA)).resolves.toBeUndefined();
    });

    it('bloqueia exclusão de pedido com nota fiscal ativa (nota/comissão órfã no caixa)', async () => {
      const updateBuilder = queryBuilder({ execute: jest.fn().mockResolvedValue({ affected: 1 }) });
      const orderRepo = repoForWrite(updateBuilder, queryBuilder());
      const service = new OrdersService(orderRepo, {} as any, {} as any, dataSourceWithNotas(1, orderRepo));
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 1, uuid: orderUuid } as any);

      await expect(service.remove(orderUuid, 1, admin)).rejects.toBeInstanceOf(ConflictException);
      expect(updateBuilder.execute).not.toHaveBeenCalled();
    });
  });

  describe('findOneDetalhe', () => {
    function serviceComNotas(notas: any[]) {
      const notaRepo = { find: jest.fn().mockResolvedValue(notas) } as any;
      const service = new OrdersService({} as any, {} as any, notaRepo, {} as any);
      return { service, notaRepo };
    }

    const pedido = { id: 7, uuid: orderUuid, total_com_imposto: '1000.00', total_sem_imposto: '900.00' };

    it('anexa as notas e calcula total faturado e divergência', async () => {
      const notas = [{ uuid: 'n1', valor: '400.00' }, { uuid: 'n2', valor: '250.50' }];
      const { service, notaRepo } = serviceComNotas(notas);
      jest.spyOn(service, 'findOne').mockResolvedValue(pedido as any);

      const detalhe = await service.findOneDetalhe(orderUuid, admin);

      expect(detalhe.notas).toBe(notas);
      expect(detalhe.total_faturado).toBe('650.50');
      expect(detalhe.divergencia).toBe('349.50');
      // Escopo obrigatório: tenant + pedido + notas não apagadas.
      expect(notaRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ pedido_id: 7, tenant_id: admin.tenantId }),
        }),
      );
    });

    it('devolve totais zerados quando o pedido não tem nota', async () => {
      const { service } = serviceComNotas([]);
      jest.spyOn(service, 'findOne').mockResolvedValue(pedido as any);

      const detalhe = await service.findOneDetalhe(orderUuid, admin);

      expect(detalhe.notas).toEqual([]);
      expect(detalhe.total_faturado).toBe('0.00');
      expect(detalhe.divergencia).toBe('1000.00');
    });

    it('usa total_sem_imposto quando não há total_com_imposto', async () => {
      const { service } = serviceComNotas([{ uuid: 'n1', valor: '100.00' }]);
      jest.spyOn(service, 'findOne').mockResolvedValue({ ...pedido, total_com_imposto: null } as any);

      await expect(service.findOneDetalhe(orderUuid, admin)).resolves.toMatchObject({
        total_faturado: '100.00',
        divergencia: '800.00',
      });
    });

    it('propaga o 404 do findOne — vendedor sem ownership não vê as notas', async () => {
      const { service, notaRepo } = serviceComNotas([{ uuid: 'n1', valor: '100.00' }]);
      jest.spyOn(service, 'findOne').mockRejectedValue(new NotFoundException());

      await expect(service.findOneDetalhe(orderUuid, vendedorA)).rejects.toBeInstanceOf(NotFoundException);
      expect(notaRepo.find).not.toHaveBeenCalled();
    });
  });

  describe('status não é aceito no corpo de create/update', () => {
    // Guarda de regressão: enquanto `status` era @IsOptional() @IsString() no
    // DTO, um vendedor sem `pedidos.liberar` mandava {"status":"liberado"} no
    // POST/PUT e contornava o endpoint dedicado — e podia ir direto a
    // 'faturado' sem nenhuma nota fiscal. Valida contra o mesmo par de opções
    // do ValidationPipe global (`main.ts`).
    const pipeOptions = { whitelist: true, forbidNonWhitelisted: true };

    const validBody = {
      // v4 de verdade: `orderUuid` do resto do spec não passa em @IsUUID('4').
      uuid: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      itens: [{
        uuid: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
        qtd_caixas: 1, qtd_unitaria: 1, preco_unitario: 10,
      }],
    };

    it('aceita o corpo válido sem `status`', async () => {
      const errors = await validate(plainToInstance(CreateOrderDto, validBody), pipeOptions);
      expect(errors).toEqual([]);
    });

    it('rejeita `status` no corpo do create', async () => {
      const dto = plainToInstance(CreateOrderDto, { ...validBody, status: 'liberado' });
      const errors = await validate(dto, pipeOptions);

      expect(errors.map((error) => error.property)).toContain('status');
    });

    it('rejeita `status` no corpo do update', async () => {
      const dto = plainToInstance(UpdateOrderDto, { ...validBody, version: 1, status: 'faturado' });
      const errors = await validate(dto, pipeOptions);

      expect(errors.map((error) => error.property)).toContain('status');
    });
  });

  describe('pedido externo', () => {
    const externalUuid = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

    const externalDto = {
      uuid: externalUuid,
      cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      numero_pedido_externo: 'PED-9911',
      sistema_origem: 'Sistema do Fornecedor',
      valor: 1500.5,
    } as CreateExternalOrderDto;

    /**
     * `manager.query` atende quatro usos na mesma transação e cada um espera uma
     * forma diferente: guarda de uuid livre (nenhuma linha), resolução de
     * UUID→id (`[{ id }]`), guarda de número externo livre (nenhuma linha) e o
     * `nextval` da sequence (`[{ numero }]`). Um mock único quebraria as guardas.
     */
    function managerParaCreate(
      saved: Record<string, unknown>,
      ocupado: { uuid?: boolean; numeroExterno?: number } = {},
    ) {
      return {
        query: jest.fn(async (sql: string) => {
          if (sql.includes('SELECT 1 FROM pedidos')) return ocupado.uuid ? [{ '?column?': 1 }] : [];
          if (sql.includes('numero_pedido FROM pedidos')) {
            return ocupado.numeroExterno ? [{ numero_pedido: ocupado.numeroExterno }] : [];
          }
          if (sql.includes('nextval')) return [{ numero: 4321 }];
          return [{ id: 10 }];
        }),
        create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
        save: jest.fn(async (value: Record<string, unknown>) => Object.assign(value, saved)),
      };
    }

    it('consome a MESMA sequence do pedido interno e grava os dois totais', async () => {
      const manager = managerParaCreate({ uuid: externalUuid });
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);
      const reloaded = { uuid: externalUuid, origem: 'externo' };
      jest.spyOn(service, 'findOne').mockResolvedValue(reloaded as any);

      await expect(service.createExternal(externalDto, admin)).resolves.toBe(reloaded);

      expect(manager.query).toHaveBeenCalledWith(expect.stringContaining("nextval('pedidos_numero_seq')"));
      // Os dois totais precisam sair preenchidos: é o que faz o pedido externo
      // atravessar o faturamento (que lê `total_com_imposto ?? total_sem_imposto`).
      expect(manager.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        origem: 'externo',
        status: 'em_aberto',
        numero_pedido: 4321,
        numero_pedido_externo: 'PED-9911',
        sistema_origem: 'Sistema do Fornecedor',
        total_sem_imposto: '1500.50',
        total_com_imposto: '1500.50',
      }));
    });

    it('recusa (409) o mesmo número de origem no mesmo fornecedor', async () => {
      const manager = managerParaCreate({ uuid: externalUuid }, { numeroExterno: 4300 });
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      // Registrar duas vezes o mesmo pedido do sistema de origem duplicaria fila
      // de faturamento e comissão — e é o erro de digitação mais provável aqui.
      await expect(service.createExternal(externalDto, admin))
        .rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('recusa (409) uuid de pedido já cadastrado sem deixar o INSERT estourar', async () => {
      const manager = managerParaCreate({ uuid: externalUuid }, { uuid: true });
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      await expect(service.createExternal(externalDto, admin))
        .rejects.toBeInstanceOf(ConflictException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('marca o pedido interno com origem `interno`', async () => {
      const manager = Object.assign(managerParaCreate({ id: 1, uuid: orderUuid }), {
        create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
      });
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);
      jest.spyOn(service, 'findOne').mockResolvedValue({ uuid: orderUuid } as any);

      await service.create({
        uuid: orderUuid,
        cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        itens: [{ uuid: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', codigo_manual: 'X', qtd_caixas: 1, qtd_unitaria: 1, preco_unitario: 10 }],
      } as any, admin);

      expect(manager.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ origem: 'interno' }));
    });

    // Sem estas duas guardas o PUT do form errado destrói o pedido: o interno
    // apagaria número de origem/sistema e zeraria os totais; o externo
    // sobrescreveria os totais derivados dos itens.
    it('PUT /pedidos/:uuid recusa (409) um pedido externo', async () => {
      const order = { id: 1, uuid: externalUuid, tenant_id: 'tenant-a', version: 1, status: 'em_aberto', origem: 'externo', vendedor_id: null };
      const orderRepo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn() };
      const manager = {
        getRepository: jest.fn().mockReturnValue(orderRepo),
        query: jest.fn().mockResolvedValue([{ id: 10 }]),
      };
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      await expect(
        service.update(externalUuid, { version: 1, itens: [] } as any, admin),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(orderRepo.save).not.toHaveBeenCalled();
    });

    it('PUT /pedidos/externos/:uuid recusa (409) um pedido interno', async () => {
      const order = { id: 1, uuid: orderUuid, tenant_id: 'tenant-a', version: 1, status: 'em_aberto', origem: 'interno', vendedor_id: null };
      const orderRepo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn() };
      const manager = {
        getRepository: jest.fn().mockReturnValue(orderRepo),
        query: jest.fn().mockResolvedValue([{ id: 10 }]),
      };
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      await expect(
        service.updateExternal(orderUuid, { ...externalDto, version: 1 } as UpdateExternalOrderDto, admin),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(orderRepo.save).not.toHaveBeenCalled();
    });

    it('bloqueia edição de pedido externo fora de em_aberto', async () => {
      const order = { id: 1, uuid: externalUuid, tenant_id: 'tenant-a', version: 1, status: 'liberado', origem: 'externo', vendedor_id: null };
      const orderRepo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn() };
      const manager = {
        getRepository: jest.fn().mockReturnValue(orderRepo),
        query: jest.fn().mockResolvedValue([{ id: 10 }]),
      };
      const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
      const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

      await expect(
        service.updateExternal(externalUuid, { ...externalDto, version: 1 } as UpdateExternalOrderDto, admin),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    describe('DTO', () => {
      const pipeOptions = { whitelist: true, forbidNonWhitelisted: true };

      it('aceita o corpo válido', async () => {
        const errors = await validate(plainToInstance(CreateExternalOrderDto, externalDto), pipeOptions);
        expect(errors).toEqual([]);
      });

      it('rejeita `status`, `origem`, `itens` e totais no corpo', async () => {
        const dto = plainToInstance(CreateExternalOrderDto, {
          ...externalDto,
          status: 'liberado',
          origem: 'interno',
          itens: [],
          total_com_imposto: '1.00',
        });
        const errors = await validate(dto, pipeOptions);
        const rejeitados = errors.map((error) => error.property);

        expect(rejeitados).toEqual(expect.arrayContaining(['status', 'origem', 'itens', 'total_com_imposto']));
      });

      it('exige número de origem, sistema e valor positivo', async () => {
        const dto = plainToInstance(CreateExternalOrderDto, {
          uuid: externalUuid,
          cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          valor: 0,
        });
        const errors = await validate(dto, pipeOptions);

        expect(errors.map((error) => error.property)).toEqual(
          expect.arrayContaining(['numero_pedido_externo', 'sistema_origem', 'valor']),
        );
      });
    });
  });
});

/**
 * A cascata para a antiga `pedido_fotos` saiu na 0040. A foto específica por
 * item voltou em `pedido_item_fotos`; ela pertence ao pedido e deve ser
 * expurgada com ele, sem tocar a foto de catálogo usada como fallback.
 */
describe('OrdersService.remove — atomicidade', () => {
  const orderUuid2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

  function subject(affected: number) {
    const updateBuilder = queryBuilder({
      execute: jest.fn().mockResolvedValue({ affected }),
    });
    const lookupBuilder = queryBuilder({ getRawOne: jest.fn().mockResolvedValue(undefined) });
    const orderRepo = repoForWrite(updateBuilder, lookupBuilder);

    const query = jest.fn().mockResolvedValue([{ total: 0 }]);
    const manager = { query, getRepository: () => orderRepo };
    const transaction = jest.fn((cb: (m: unknown) => unknown) => cb(manager));

    const service = new OrdersService(orderRepo, {} as any, {} as any, { query, transaction } as any);
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 7, uuid: orderUuid2 } as any);

    return { service, query, transaction };
  }

  it('expurga fotos dos itens sem tocar nas fotos do catálogo', async () => {
    const { service, query } = subject(1);

    await service.remove(orderUuid2, 1, admin);

    expect(query.mock.calls.some(([sql]) => /UPDATE pedido_item_fotos/.test(String(sql)))).toBe(true);
    expect(query.mock.calls.some(([sql]) => /produto_fotos/.test(String(sql)))).toBe(false);
  });

  it('roda tudo na mesma transação', async () => {
    const { service, transaction } = subject(1);

    await service.remove(orderUuid2, 1, admin);

    expect(transaction).toHaveBeenCalledTimes(1);
  });

  /**
   * BACKLOG-0080: sem a cascata o item sobrevive com `deleted_at IS NULL` e só
   * fica escondido porque toda query o alcança pelo pedido — convenção, não
   * mecanismo. O banco de dev tinha 81 desses quando o gap foi encontrado.
   */
  it('marca os itens do pedido junto, com bump de version', async () => {
    const { service, query } = subject(1);

    await service.remove(orderUuid2, 1, admin);

    const cascata = query.mock.calls.find(([sql]) => /UPDATE itens_pedido/.test(String(sql)));
    expect(cascata).toBeDefined();
    expect(cascata![0]).toContain('version = version + 1');
    expect(cascata![0]).toContain('deleted_at IS NULL');
    expect(cascata![1]).toEqual([admin.tenantId, 7]);
  });

  /** Cascata DEPOIS do pai: conflito de version aborta antes de marcar filho. */
  it('não marca item quando o pedido dá conflito de version', async () => {
    const { service, query } = subject(0);

    await expect(service.remove(orderUuid2, 1, admin)).rejects.toBeInstanceOf(NotFoundException);
    expect(query.mock.calls.some(([sql]) => /UPDATE itens_pedido/.test(String(sql)))).toBe(false);
  });

  it('propaga o conflito de version do pedido', async () => {
    const { service } = subject(0);

    await expect(service.remove(orderUuid2, 1, admin)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('recusa quando há nota fiscal ativa', async () => {
    const { service, query } = subject(1);
    query.mockResolvedValue([{ total: 1 }]);

    await expect(service.remove(orderUuid2, 1, admin)).rejects.toBeInstanceOf(ConflictException);
  });
});

/**
 * Código repetido dentro do mesmo pedido. Antes desta guarda o form aceitava 22
 * linhas com o mesmo código, cada uma somando de novo no total do cabeçalho, na
 * fila de faturamento e na comissão. Espelha `uq_itens_pedido_codigo_manual`
 * (0044) — ver `assertCodigosItensUnicos` em `order-write.ts`.
 */
describe('OrdersService — código duplicado entre itens do pedido', () => {
  const orderUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const item = (uuid: string, codigo_manual: string) => ({
    uuid, codigo_manual, qtd_caixas: 1, qtd_unitaria: 1, preco_unitario: 10,
  });

  const dtoBase = {
    uuid: orderUuid,
    cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  };

  const itensDuplicados = [
    item('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'ABC'),
    item('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02', 'ABC'),
  ];

  it('create recusa (409) e não grava item nenhum', async () => {
    const manager = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('SELECT 1 FROM pedidos')) return [];
        if (sql.includes('nextval')) return [{ numero: 4321 }];
        return [{ id: 10 }];
      }),
      create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
      save: jest.fn(async (value: any) => Object.assign(value, { id: 1, uuid: orderUuid })),
    };
    const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
    const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

    await expect(service.create({ ...dtoBase, itens: itensDuplicados } as any, admin))
      .rejects.toBeInstanceOf(ConflictException);

    // O único `save` que chegou a acontecer é o do cabeçalho, antes dos itens.
    expect(manager.save).toHaveBeenCalledTimes(1);
  });

  it('update recusa (409) antes de gravar qualquer linha', async () => {
    const order = {
      id: 1, uuid: orderUuid, tenant_id: 'tenant-a', version: 1,
      status: 'em_aberto', origem: 'interno', vendedor_id: null,
    };
    const orderRepo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn() };
    const itemRepo = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((values: unknown) => values),
      save: jest.fn(),
      softRemove: jest.fn(),
    };
    const manager = {
      getRepository: jest.fn((entity: { name: string }) => (
        entity.name === 'Order' ? orderRepo : itemRepo
      )),
      query: jest.fn(async (sql: string) => (
        sql.includes('FROM itens_pedido') || sql.includes('FROM produtos') ? [] : [{ id: 10 }]
      )),
    };
    const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
    const service = new OrdersService({} as any, {} as any, {} as any, dataSource);

    await expect(service.update(orderUuid, {
      ...dtoBase, version: 1, itens: itensDuplicados,
    } as any, admin)).rejects.toBeInstanceOf(ConflictException);

    // A guarda roda entre as duas passadas: nada de item foi escrito, e o
    // cabeçalho também não.
    expect(itemRepo.save).not.toHaveBeenCalled();
    expect(itemRepo.softRemove).not.toHaveBeenCalled();
    expect(orderRepo.save).not.toHaveBeenCalled();
  });

  it('aceita códigos distintos', async () => {
    const manager = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('SELECT 1 FROM pedidos')) return [];
        if (sql.includes('nextval')) return [{ numero: 4321 }];
        return [{ id: 10 }];
      }),
      create: jest.fn((_entity: unknown, values: Record<string, unknown>) => ({ ...values })),
      save: jest.fn(async (value: any) => Object.assign(value, { id: 1, uuid: orderUuid })),
    };
    const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
    const service = new OrdersService({} as any, {} as any, {} as any, dataSource);
    jest.spyOn(service, 'findOne').mockResolvedValue({ uuid: orderUuid } as any);

    await expect(service.create({
      ...dtoBase,
      itens: [
        item('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01', 'ABC'),
        item('eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02', 'XYZ'),
      ],
    } as any, admin)).resolves.toEqual({ uuid: orderUuid });
  });
});

/**
 * Editar itens sem esbarrar nos índices únicos da 0044 no meio do caminho.
 * A guarda valida o estado FINAL, mas o banco checa linha a linha. Antes, a
 * ordem de gravação criava um estado intermediário repetido e o PUT caía em
 * 23505 ("Registro duplicado") com uma lista final válida.
 */
describe('OrdersService.update — ordem de gravação dos itens', () => {
  const orderUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const uuidA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01';
  const uuidB = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee02';
  const uuidNovo = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee03';

  const dtoBase = {
    uuid: orderUuid,
    cliente_uuid: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    fornecedor_uuid: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    version: 1,
  };

  const item = (uuid: string, codigo_manual: string, qtd_caixas = 1) => ({
    uuid, codigo_manual, qtd_caixas, qtd_unitaria: 1, preco_unitario: 10,
  });

  function subject() {
    const eventos: string[] = [];
    const order = {
      id: 1, uuid: orderUuid, tenant_id: 'tenant-a', version: 1,
      status: 'em_aberto', origem: 'interno', vendedor_id: null,
    };
    const existentes = [
      { id: 101, uuid: uuidA, pedido_id: 1, produto_id: null, codigo_manual: 'ABC', deleted_at: null },
      { id: 102, uuid: uuidB, pedido_id: 1, produto_id: null, codigo_manual: 'XYZ', deleted_at: null },
    ];
    const orderRepo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn() };
    const itemRepo = {
      find: jest.fn().mockResolvedValue(existentes),
      create: jest.fn((values: unknown) => values),
      save: jest.fn(async (value: { uuid: string; codigo_manual: string }) => {
        eventos.push(`save ${value.uuid} ${value.codigo_manual}`);
        return value;
      }),
      softRemove: jest.fn(async (rows: Array<{ uuid: string }>) => {
        eventos.push(`softRemove ${rows.map((row) => row.uuid).join(',')}`);
      }),
    };
    const query = jest.fn(async (sql: string, params: unknown[] = []) => {
      if (/UPDATE itens_pedido SET produto_id = NULL/.test(sql)) {
        eventos.push(`libera ${(params[1] as number[]).join(',')}`);
        return [];
      }
      if (sql.includes('FROM itens_pedido') || sql.includes('FROM produtos')) return [];
      if (sql.includes('UPDATE pedido_item_fotos')) return [];
      return [{ id: 10 }];
    });
    const manager = {
      getRepository: jest.fn((entity: { name: string }) => (
        entity.name === 'Order' ? orderRepo : itemRepo
      )),
      query,
    };
    const dataSource = { transaction: jest.fn((cb: any) => cb(manager)) } as any;
    const service = new OrdersService({} as any, {} as any, {} as any, dataSource);
    jest.spyOn(service, 'findOne').mockResolvedValue({ uuid: orderUuid } as any);
    return { service, eventos, orderRepo };
  }

  it('remove um item e re-adiciona o mesmo código em linha nova: apaga a antiga ANTES de gravar a nova', async () => {
    const { service, eventos, orderRepo } = subject();

    await expect(service.update(orderUuid, {
      ...dtoBase, itens: [item(uuidNovo, 'ABC'), item(uuidB, 'XYZ')],
    } as any, admin)).resolves.toEqual({ uuid: orderUuid });

    expect(eventos).toEqual([
      `softRemove ${uuidA}`,
      `save ${uuidNovo} ABC`,
      `save ${uuidB} XYZ`,
    ]);
    expect(orderRepo.save).toHaveBeenCalledTimes(1);
  });

  it('troca o código entre duas linhas: solta a chave das duas antes do primeiro save', async () => {
    const { service, eventos } = subject();

    await expect(service.update(orderUuid, {
      ...dtoBase, itens: [item(uuidA, 'XYZ'), item(uuidB, 'ABC')],
    } as any, admin)).resolves.toEqual({ uuid: orderUuid });

    expect(eventos).toEqual([
      'libera 101,102',
      `save ${uuidA} XYZ`,
      `save ${uuidB} ABC`,
    ]);
  });

  it('não solta chave de linha que mantém produto e código', async () => {
    const { service, eventos } = subject();

    await expect(service.update(orderUuid, {
      ...dtoBase, itens: [item(uuidA, 'ABC', 3), item(uuidB, 'XYZ', 5)],
    } as any, admin)).resolves.toEqual({ uuid: orderUuid });

    expect(eventos).toEqual([`save ${uuidA} ABC`, `save ${uuidB} XYZ`]);
  });
});
