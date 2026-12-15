import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchPrepostoVendas } from '@/services/prepostos.service';
import { PdfRenderTimeoutError, renderPdfBlobWithTimeout } from '@/lib/pdfRender';
import { getApiErrorMessage } from '@/lib/errors';
import {
  RelatorioComissaoError, coletarComissoesDoVendedor, nomeArquivoRelatorio, type FiltrosRelatorioComissao,
} from '@/lib/comissaoVendedorRelatorio';

const POPUP_BLOQUEADO = 'O PDF foi baixado, mas a prévia não pôde ser aberta. Libere popups para este site e tente novamente.';

export interface GerarRelatorioComissao extends FiltrosRelatorioComissao {
  vendedorNome: string;
  fornecedorNome?: string;
}

/**
 * Demonstrativo de comissão do vendedor, no mesmo fluxo do papel do pedido
 * (`useOrderPdf`):
 *
 * - A aba de prévia abre dentro do gesto do clique e recebe só texto fixo.
 * - Um relatório por vez: clique repetido enquanto gera é ignorado.
 * - O renderer de PDF é carregado sob demanda, para não pesar o Financeiro.
 * - Desmontar a tela no meio não grava estado em componente morto.
 */
export function useComissaoVendedorPdf() {
  const [gerando, setGerando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const gerar = useCallback(async (filtros: GerarRelatorioComissao) => {
    if (busyRef.current) return;
    busyRef.current = true;
    const previewWindow = window.open('', '_blank');
    previewWindow?.document.write(
      '<title>Gerando relatório…</title>'
      + '<p style="font:14px system-ui;padding:24px;color:#334155">Gerando o relatório de comissão…</p>',
    );
    setGerando(true);
    setError(null);
    setWarning(null);
    try {
      const linhas = await coletarComissoesDoVendedor(fetchPrepostoVendas, filtros);
      const [{ pdf }, { ComissaoVendedorPdf }] = await Promise.all([
        import('@react-pdf/renderer'),
        import('@/components/vendedores/ComissaoVendedorPdf'),
      ]);
      // Nome impresso vem das linhas (o que o servidor gravou), não do rótulo do combobox.
      const vendedor = linhas[0]?.vendedor.nome ?? filtros.vendedorNome;
      const blob = await renderPdfBlobWithTimeout(() => pdf(
        <ComissaoVendedorPdf
          vendedor={vendedor}
          inicio={filtros.inicio}
          fim={filtros.fim}
          status={filtros.status}
          fornecedor={filtros.fornecedorNome}
          busca={filtros.search}
          linhas={linhas}
          emitidoEm={new Date()}
        />,
      ).toBlob());
      const url = URL.createObjectURL(blob);
      if (previewWindow) previewWindow.location.href = url;
      const link = document.createElement('a');
      link.href = url;
      link.download = nomeArquivoRelatorio(vendedor, filtros.inicio, filtros.fim);
      link.click();
      if (!previewWindow && mountedRef.current) setWarning(POPUP_BLOQUEADO);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      previewWindow?.close();
      if (mountedRef.current) {
        setError(err instanceof RelatorioComissaoError || err instanceof PdfRenderTimeoutError ? err.message : getApiErrorMessage(err));
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setGerando(false);
    }
  }, []);

  /** Some com o aviso de uma geração anterior quando os filtros mudam: ele não vale mais para a lista nova. */
  const limpar = useCallback(() => {
    setError(null);
    setWarning(null);
  }, []);

  return { gerar, gerando, error, warning, limpar };
}
