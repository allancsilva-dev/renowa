import { describe, expect, it } from 'vitest';
import { isValidElement, type ReactNode } from 'react';
import { ComissaoVendedorPdf, comissaoVendedorPdfColunas, type ComissaoVendedorPdfProps } from './ComissaoVendedorPdf';
import type { PrepostoVenda } from '@/services/prepostos.service';

/** Texto impresso, na ordem do documento: percorre a árvore sem renderizar o PDF. */
function textos(node: ReactNode): string[] {
  if (node == null || typeof node === 'boolean') return [];
  if (typeof node === 'string' || typeof node === 'number') return [String(node)];
  if (Array.isArray(node)) return node.flatMap(textos);
  if (isValidElement<{ children?: ReactNode }>(node)) return textos(node.props.children);
  return [];
}

function linhasDoPapel(props: Partial<ComissaoVendedorPdfProps> = {}) {
  return textos(ComissaoVendedorPdf({
    vendedor: 'Luana Souza', inicio: '2026-08-01', fim: '2026-12-31', status: 'liberada', linhas: [venda('a'), venda('b', { valor_faturado: '500.50', perc_comissao: '2.5', valor_comissao: '12.51', situacao: 'pago' })],
    emitidoEm: new Date('2026-12-15T10:00:00'),
    ...props,
  })).join('|');
}

function venda(uuid: string, overrides: Partial<PrepostoVenda> = {}): PrepostoVenda {
  return {
    uuid, version: 1, status: 'pendente', situacao: 'liberada', data_liberacao: '2026-10-08',
    numero_nfe: 'NF-1', data_faturamento: '2026-10-01', data_pagamento: null,
    valor_faturado: '1000.00', perc_comissao: '3.00', valor_comissao: '30.00',
    vendedor: { tipo: 'preposto', uuid: 'vend-1', nome: 'Luana Souza' },
    pedido: { uuid: 'ped', numero_pedido: 1, cliente: 'Mercado Bom Preço', fornecedor: 'Fornecedor Alfa' },
    ...overrides,
  };
}

describe('ComissaoVendedorPdf', () => {
  it('imprime as colunas na ordem pedida pelo cliente', () => {
    expect(linhasDoPapel()).toContain('FORNECEDOR|CLIENTE|DATA NF|VALOR NF|% COMISSÃO|COMISSÃO');
  });

  it('imprime fornecedor, cliente, data, valor, percentual e comissão de cada nota', () => {
    expect(linhasDoPapel()).toContain('Fornecedor Alfa|Mercado Bom Preço|01/10/2026|R$ 1.000,00|3%|R$ 30,00');
    expect(linhasDoPapel()).toContain('R$ 500,50|2,5%|R$ 12,51');
  });

  it('soma o valor das notas e o total da comissão', () => {
    expect(linhasDoPapel()).toContain('TOTAL (|2| |notas|)|R$ 1.500,50|R$ 42,51');
  });

  it('termina com as duas assinaturas: Renowa e o vendedor', () => {
    expect(linhasDoPapel()).toMatch(/Renowa Representações\|Empresa\|Luana Souza\|Vendedor$/);
  });

  it('mostra vendedor, período, status e fornecedor no cabeçalho', () => {
    const papel = linhasDoPapel({ fornecedor: 'Fornecedor Alfa' });
    expect(papel).toContain('Luana Souza| · |01/08/2026 a 31/12/2026');
    expect(papel).toContain('STATUS|Liberada');
    expect(papel).toContain('FORNECEDOR|Fornecedor Alfa');
  });

  it('com status "Todos", acrescenta a coluna Situação e o resumo por situação', () => {
    const papel = linhasDoPapel({ status: '' });
    expect(papel).toContain('DATA NF|SITUAÇÃO|VALOR NF');
    expect(papel).toContain('01/10/2026|Pago|R$ 500,50');
    expect(papel).toContain('Aguardando empresa|R$ 0,00|Liberada|R$ 30,00|Pago|R$ 12,51');
  });

  it('sem "Todos", não mistura a coluna Situação', () => {
    expect(linhasDoPapel()).not.toContain('SITUAÇÃO');
  });

  it('mantém as larguras das colunas somando 100% nos dois layouts', () => {
    for (const cols of Object.values(comissaoVendedorPdfColunas)) {
      const soma = Object.values(cols).reduce((total, largura) => total + Number.parseFloat(largura), 0);
      expect(soma).toBeCloseTo(100, 5);
    }
  });
});
