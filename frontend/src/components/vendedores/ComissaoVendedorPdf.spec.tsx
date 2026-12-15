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
    vendedor: 'Luana Souza', inicio: '2026-08-01', fim: '2026-12-31', linhas: [venda('a'), venda('b', { valor_faturado: '500.50', perc_comissao: '2.5', valor_comissao: '12.51', situacao: 'pago' })],
    // 13:00 UTC = 10:00 em Brasília (UTC-3).
    emitidoEm: new Date('2026-12-15T13:00:00Z'),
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
  it('imprime as colunas na ordem pedida pelo cliente, sem Situação', () => {
    expect(linhasDoPapel()).toContain('FORNECEDOR|CLIENTE|DATA NF|VALOR NF|% COMISSÃO|COMISSÃO');
    expect(linhasDoPapel()).not.toContain('SITUAÇÃO');
  });

  it('imprime fornecedor, cliente, data, valor, percentual e comissão de cada nota', () => {
    expect(linhasDoPapel()).toContain('Fornecedor Alfa|Mercado Bom Preço|01/10/2026|R$ 1.000,00|3%|R$ 30,00');
    expect(linhasDoPapel()).toContain('R$ 500,50|2,5%|R$ 12,51');
  });

  it('linha TOTAL soma as notas; a comissão total aparece só em "Valor total"', () => {
    const papel = linhasDoPapel();
    expect(papel).toContain('TOTAL (|2| |notas|)|R$ 1.500,50|Valor total|R$ 42,51');
    expect(papel.match(/R\$ 42,51/g)).toHaveLength(1);
  });

  it('cabeçalho traz só vendedor, período e data e hora de Brasília, sem cidade', () => {
    const papel = linhasDoPapel();
    expect(papel).toContain('VENDEDOR|Luana Souza|PERÍODO|01/08/2026 a 31/12/2026|DATA E HORA|15/12/2026 às 10:00');
    expect(papel).toContain('Emitido em |15/12/2026|, |10:00:00');
    expect(papel).not.toContain('____');
    expect(papel).not.toMatch(/STATUS|BUSCA|Aguardando empresa|Liberada\||Pago\|/);
    expect(papel).not.toContain('FORNECEDOR|Todos');
  });

  it('destaca o nome do vendedor no quadro de informações: maior e em negrito', () => {
    // Primeiro elemento cujo texto é só o nome: o campo VENDEDOR (a assinatura vem depois).
    function estiloDoNome(node: ReactNode): Record<string, unknown> | null {
      if (Array.isArray(node)) {
        for (const filho of node) { const achou = estiloDoNome(filho); if (achou) return achou; }
        return null;
      }
      if (!isValidElement<{ children?: ReactNode; style?: Record<string, unknown> }>(node)) return null;
      if (node.props.style && textos(node.props.children).join('') === 'Luana Souza') return node.props.style;
      return estiloDoNome(node.props.children);
    }
    const estilo = estiloDoNome(ComissaoVendedorPdf({
      vendedor: 'Luana Souza', inicio: '2026-08-01', fim: '2026-12-31', linhas: [], emitidoEm: new Date('2026-12-15T13:00:00Z'),
    }));
    expect(estilo).toMatchObject({ fontFamily: 'Helvetica-Bold', fontSize: 11 });
  });

  it('termina com as duas assinaturas, sem linha de local e data para preencher', () => {
    const papel = linhasDoPapel();
    expect(papel).toMatch(/Renowa Representações\|Empresa\|Luana Souza\|Vendedor$/);
    expect(papel).not.toContain('Local e data:');
  });

  it('usa o horário de Brasília mesmo quando a data já virou em UTC', () => {
    // 02:30 UTC do dia 16 ainda é 23:30 do dia 15 em Brasília.
    expect(linhasDoPapel({ emitidoEm: new Date('2026-12-16T02:30:00Z') })).toContain('DATA E HORA|15/12/2026 às 23:30');
  });

  it('mantém as larguras das colunas somando 100%', () => {
    const soma = Object.values(comissaoVendedorPdfColunas).reduce((total, largura) => total + Number.parseFloat(largura), 0);
    expect(soma).toBeCloseTo(100, 5);
  });
});
