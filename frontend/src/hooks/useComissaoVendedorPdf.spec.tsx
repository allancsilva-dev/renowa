// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useComissaoVendedorPdf, type GerarRelatorioComissao } from './useComissaoVendedorPdf';

const mocks = vi.hoisted(() => ({ vendas: vi.fn(), toBlob: vi.fn(), pdf: vi.fn() }));

vi.mock('@/services/prepostos.service', () => ({ fetchPrepostoVendas: (...args: unknown[]) => mocks.vendas(...args) }));
vi.mock('@react-pdf/renderer', () => ({ pdf: (...args: unknown[]) => mocks.pdf(...args) }));
vi.mock('@/components/vendedores/ComissaoVendedorPdf', () => ({ ComissaoVendedorPdf: () => null }));

const filtros: GerarRelatorioComissao = {
  inicio: '2026-08-01', fim: '2026-12-31', vendedor: { tipo: 'preposto', uuid: 'vend-1' }, vendedorNome: 'Rótulo do combo',
  status: 'liberada',
};

function venda(nome = 'Luana Souza') {
  return {
    uuid: 'a', version: 1, status: 'pendente', situacao: 'liberada', data_liberacao: null, numero_nfe: '1',
    data_faturamento: '2026-10-01', data_pagamento: null, valor_faturado: '100.00', perc_comissao: '3', valor_comissao: '3.00',
    vendedor: { tipo: 'preposto', uuid: 'vend-1', nome }, pedido: { uuid: 'p', numero_pedido: 1, cliente: 'C', fornecedor: 'F' },
  };
}

const resposta = (rows: unknown[], total = rows.length) => ({ data: rows, meta: { total, page: 1, limit: 100, totalPages: 1, totais: {} } });

let preview: { document: { write: ReturnType<typeof vi.fn> }; location: { href: string }; close: ReturnType<typeof vi.fn> };
let downloads: string[];

beforeEach(() => {
  preview = { document: { write: vi.fn() }, location: { href: '' }, close: vi.fn() };
  vi.spyOn(window, 'open').mockReturnValue(preview as unknown as Window);
  URL.createObjectURL = vi.fn(() => 'blob:relatorio');
  URL.revokeObjectURL = vi.fn();
  downloads = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.download); });
  mocks.toBlob.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
  mocks.pdf.mockReturnValue({ toBlob: mocks.toBlob });
  mocks.vendas.mockResolvedValue(resposta([venda()]));
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('useComissaoVendedorPdf', () => {
  it('abre a prévia no clique, gera o PDF e baixa com nome seguro tirado do servidor', async () => {
    const { result } = renderHook(() => useComissaoVendedorPdf());
    await act(() => result.current.gerar(filtros));

    expect(window.open).toHaveBeenCalledWith('', '_blank');
    // A aba provisória só recebe texto fixo: nada vindo do usuário ou da API.
    expect(preview.document.write.mock.calls[0][0]).not.toContain('Luana');
    expect(preview.location.href).toBe('blob:relatorio');
    expect(downloads).toEqual(['comissao-luana-souza-2026-08-01_2026-12-31.pdf']);
    expect(mocks.pdf.mock.calls[0][0].props).toEqual(expect.objectContaining({ vendedor: 'Luana Souza', inicio: '2026-08-01', fim: '2026-12-31' }));
    expect(result.current.error).toBeNull();
    expect(result.current.gerando).toBe(false);
  });

  it('fecha a prévia e mostra a mensagem pronta quando a lista não fecha', async () => {
    mocks.vendas.mockResolvedValue(resposta([venda()], 2));
    const { result } = renderHook(() => useComissaoVendedorPdf());
    await act(() => result.current.gerar(filtros));

    expect(preview.close).toHaveBeenCalled();
    expect(result.current.error).toBe('A lista mudou enquanto o relatório era montado. Gere de novo.');
    expect(mocks.pdf).not.toHaveBeenCalled();
    expect(downloads).toEqual([]);
  });

  it('avisa quando o popup é bloqueado, mas ainda baixa o PDF', async () => {
    vi.mocked(window.open).mockReturnValue(null);
    const { result } = renderHook(() => useComissaoVendedorPdf());
    await act(() => result.current.gerar(filtros));

    expect(downloads).toHaveLength(1);
    expect(result.current.warning).toMatch(/Libere popups/);
  });

  it('ignora clique repetido enquanto gera', async () => {
    let liberar: (value: unknown) => void = () => {};
    mocks.vendas.mockReturnValue(new Promise((resolve) => { liberar = resolve; }));
    const { result } = renderHook(() => useComissaoVendedorPdf());
    let primeira: Promise<void> = Promise.resolve();
    act(() => { primeira = result.current.gerar(filtros); });
    await act(() => result.current.gerar(filtros));
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(result.current.gerando).toBe(true);
    await act(async () => { liberar(resposta([venda()])); await primeira; });
    expect(result.current.gerando).toBe(false);
  });

  it('limpar apaga erro e aviso da geração anterior', async () => {
    mocks.vendas.mockResolvedValue(resposta([venda()], 2));
    const { result } = renderHook(() => useComissaoVendedorPdf());
    await act(() => result.current.gerar(filtros));
    expect(result.current.error).not.toBeNull();
    act(() => result.current.limpar());
    expect(result.current.error).toBeNull();
    expect(result.current.warning).toBeNull();
  });

  it('desmontar no meio de uma geração bem-sucedida ainda baixa, sem gravar estado', async () => {
    vi.mocked(window.open).mockReturnValue(null);
    let liberar: (value: unknown) => void = () => {};
    mocks.vendas.mockReturnValue(new Promise((resolve) => { liberar = resolve; }));
    const erroConsole = vi.spyOn(console, 'error');
    const { result, unmount } = renderHook(() => useComissaoVendedorPdf());
    let geracao: Promise<void> = Promise.resolve();
    act(() => { geracao = result.current.gerar(filtros); });
    unmount();
    liberar(resposta([venda()]));
    await geracao;
    expect(downloads).toHaveLength(1);
    expect(erroConsole).not.toHaveBeenCalled();
  });

  it('desmontar no meio não grava estado em componente morto', async () => {
    let falhar: (reason: unknown) => void = () => {};
    mocks.vendas.mockReturnValue(new Promise((_, reject) => { falhar = reject; }));
    const erroConsole = vi.spyOn(console, 'error');
    const { result, unmount } = renderHook(() => useComissaoVendedorPdf());
    let geracao: Promise<void> = Promise.resolve();
    act(() => { geracao = result.current.gerar(filtros); });
    unmount();
    falhar(new Error('rede'));
    await geracao;
    expect(preview.close).toHaveBeenCalled();
    expect(erroConsole).not.toHaveBeenCalled();
  });
});
