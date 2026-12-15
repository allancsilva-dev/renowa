import { describe, expect, it, vi } from 'vitest';
import {
  MSG_LIMITE, MSG_LISTA_MUDOU, RELATORIO_MAX_LINHAS, RelatorioComissaoError,
  coletarComissoesDoVendedor, nomeArquivoRelatorio, periodoValido, totaisDoRelatorio,
  type FiltrosRelatorioComissao,
} from './comissaoVendedorRelatorio';
import type { PrepostoVenda, PrepostoVendasResponse } from '@/services/prepostos.service';

function venda(uuid: string, overrides: Partial<PrepostoVenda> = {}): PrepostoVenda {
  return {
    uuid, version: 1, status: 'pendente', situacao: 'liberada', data_liberacao: '2026-10-08',
    numero_nfe: 'NF-1', data_faturamento: '2026-10-01', data_pagamento: null,
    valor_faturado: '1000.00', perc_comissao: '3.00', valor_comissao: '30.00',
    vendedor: { tipo: 'preposto', uuid: 'vend-1', nome: 'Luana' },
    pedido: { uuid: 'ped', numero_pedido: 1, cliente: 'Cliente', fornecedor: 'Fornecedor' },
    ...overrides,
  };
}

function pagina(data: PrepostoVenda[], total: number, page = 1): PrepostoVendasResponse {
  return {
    data,
    meta: {
      total, page, limit: 100, totalPages: Math.ceil(total / 100),
      totais: { faturado: '0', comissao_pendente: '0', comissao_aguardando: '0', comissao_liberada: '0', comissao_paga: '0' },
    },
  };
}

const filtros: FiltrosRelatorioComissao = {
  inicio: '2026-08-01', fim: '2026-12-31', vendedor: { tipo: 'preposto', uuid: 'vend-1' }, status: 'liberada',
  fornecedorId: 7, search: 'abc',
};

const lote = (inicio: number, quantidade: number) => Array.from({ length: quantidade }, (_, i) => venda(`v${inicio + i}`));

describe('coletarComissoesDoVendedor', () => {
  it('lê todas as páginas com os filtros da tela, 100 por vez', async () => {
    const buscar = vi.fn()
      .mockResolvedValueOnce(pagina(lote(0, 100), 150, 1))
      .mockResolvedValueOnce(pagina(lote(100, 50), 150, 2));
    const linhas = await coletarComissoesDoVendedor(buscar, filtros);
    expect(linhas).toHaveLength(150);
    expect(buscar).toHaveBeenNthCalledWith(1, {
      page: 1, limit: 100, data_inicio: '2026-08-01', data_fim: '2026-12-31', status: 'liberada',
      fornecedor_id: 7, vendedor_tipo: 'preposto', vendedor_uuid: 'vend-1', search: 'abc',
    });
    expect(buscar).toHaveBeenNthCalledWith(2, expect.objectContaining({ page: 2 }));
  });

  it('status "Todos" e busca vazia não viram parâmetro', async () => {
    const buscar = vi.fn().mockResolvedValue(pagina([venda('a')], 1));
    await coletarComissoesDoVendedor(buscar, { ...filtros, status: '', search: '', fornecedorId: undefined });
    expect(buscar).toHaveBeenCalledWith(expect.objectContaining({ status: undefined, search: undefined, fornecedor_id: undefined }));
  });

  it('recusa período incompleto ou invertido sem chamar a API', async () => {
    const buscar = vi.fn();
    await expect(coletarComissoesDoVendedor(buscar, { ...filtros, inicio: '0002-01-01' })).rejects.toBeInstanceOf(RelatorioComissaoError);
    await expect(coletarComissoesDoVendedor(buscar, { ...filtros, inicio: '2026-12-31', fim: '2026-01-01' })).rejects.toBeInstanceOf(RelatorioComissaoError);
    expect(buscar).not.toHaveBeenCalled();
  });

  it('lista vazia não gera papel em branco', async () => {
    const buscar = vi.fn().mockResolvedValue(pagina([], 0));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow('Nenhuma comissão');
  });

  it(`acima de ${RELATORIO_MAX_LINHAS} linhas para na primeira página`, async () => {
    const buscar = vi.fn().mockResolvedValue(pagina(lote(0, 100), RELATORIO_MAX_LINHAS + 1));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow(MSG_LIMITE);
    expect(buscar).toHaveBeenCalledTimes(1);
  });

  it('aborta se o total muda entre as páginas', async () => {
    const buscar = vi.fn()
      .mockResolvedValueOnce(pagina(lote(0, 100), 150, 1))
      .mockResolvedValueOnce(pagina(lote(100, 51), 151, 2));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow(MSG_LISTA_MUDOU);
  });

  it('aborta com linha repetida (registro que andou de página)', async () => {
    const buscar = vi.fn()
      .mockResolvedValueOnce(pagina(lote(0, 100), 150, 1))
      .mockResolvedValueOnce(pagina([...lote(99, 1), ...lote(101, 49)], 150, 2));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow(MSG_LISTA_MUDOU);
  });

  it('aborta se faltar linha em relação ao total', async () => {
    const buscar = vi.fn().mockResolvedValue(pagina([venda('a')], 2));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow(MSG_LISTA_MUDOU);
  });

  it('aborta se vier comissão de outro vendedor', async () => {
    const outro = venda('b', { vendedor: { tipo: 'usuario', uuid: 'vend-1', nome: 'Homônimo' } });
    const buscar = vi.fn().mockResolvedValue(pagina([venda('a'), outro], 2));
    await expect(coletarComissoesDoVendedor(buscar, filtros)).rejects.toThrow('outro vendedor');
  });
});

describe('totaisDoRelatorio', () => {
  it('soma em decimal exato, sem erro de ponto flutuante', () => {
    const linhas = [
      venda('a', { valor_faturado: '0.10', valor_comissao: '0.10', situacao: 'aguardando' }),
      venda('b', { valor_faturado: '0.20', valor_comissao: '0.20', situacao: 'liberada' }),
      venda('c', { valor_faturado: '1234.56', valor_comissao: '37.04', situacao: 'pago' }),
    ];
    expect(totaisDoRelatorio(linhas)).toEqual({
      valorNotas: '1234.86',
      comissao: '37.34',
      porSituacao: { aguardando: '0.10', liberada: '0.20', pago: '37.04' },
    });
  });
});

describe('nomeArquivoRelatorio', () => {
  it('remove acento, barra e caracteres de caminho do nome do vendedor', () => {
    expect(nomeArquivoRelatorio('João ../Ávila/<x>', '2026-08-01', '2026-12-31')).toBe('comissao-joao-avila-x-2026-08-01_2026-12-31.pdf');
  });

  it('nome sem letra cai em "vendedor"', () => {
    expect(nomeArquivoRelatorio('///', '2026-08-01', '2026-08-31')).toBe('comissao-vendedor-2026-08-01_2026-08-31.pdf');
  });
});

describe('periodoValido', () => {
  it('exige datas completas e em ordem', () => {
    expect(periodoValido('2026-08-01', '2026-08-01')).toBe(true);
    expect(periodoValido('2026-08-02', '2026-08-01')).toBe(false);
    expect(periodoValido('2026-08', '2026-08-31')).toBe(false);
  });
});
