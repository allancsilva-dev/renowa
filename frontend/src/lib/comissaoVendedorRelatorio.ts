import { isDataCompleta } from '@/lib/date';
import { sumMoney } from '@/lib/decimal';
import type { PrepostoVenda, SituacaoVenda, fetchPrepostoVendas } from '@/services/prepostos.service';

/**
 * Demonstrativo de comissão do vendedor: o papel que a empresa e o vendedor
 * assinam para confirmar o que está sendo pago. Não é relatório gerencial —
 * imprime exatamente as linhas que a aba Vendedores mostra com os filtros em
 * vigor, então a busca usa o mesmo endpoint e os mesmos parâmetros da tabela.
 */

/** Página máxima aceita pelo backend (`PaginationDto` tem `@Max(100)`). */
export const RELATORIO_PAGINA = 100;
/**
 * Teto do papel: 5 requisições, longe do limite de 100 por minuto do
 * throttler. Um mês de comissões de um vendedor fica muito abaixo disso.
 */
export const RELATORIO_MAX_LINHAS = 500;

export const SITUACAO_VENDA_LABEL: Record<SituacaoVenda, string> = {
  aguardando: 'Aguardando empresa',
  liberada: 'Liberada',
  pago: 'Pago',
};

export interface FiltrosRelatorioComissao {
  inicio: string;
  fim: string;
  vendedor: { tipo: 'usuario' | 'preposto'; uuid: string };
  status: '' | SituacaoVenda;
  fornecedorId?: number;
  search?: string;
}

type BuscarPagina = typeof fetchPrepostoVendas;

/** Erro com texto pronto para o usuário: o papel não sai incompleto nem misturado. */
export class RelatorioComissaoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RelatorioComissaoError';
  }
}

export const MSG_LISTA_MUDOU = 'A lista mudou enquanto o relatório era montado. Gere de novo.';
export const MSG_LIMITE = `O relatório aceita até ${RELATORIO_MAX_LINHAS} comissões. Reduza o período.`;

/** Período completo e em ordem; o filtro de data da tela já garante isso, aqui é a última barreira. */
export function periodoValido(inicio: string, fim: string): boolean {
  return isDataCompleta(inicio) && isDataCompleta(fim) && inicio <= fim;
}

/**
 * Lê todas as páginas com os filtros congelados no clique. Aborta em vez de
 * imprimir algo errado: total que muda entre páginas, linha repetida, linha de
 * outro vendedor ou contagem final diferente do total anunciado.
 */
export async function coletarComissoesDoVendedor(buscar: BuscarPagina, filtros: FiltrosRelatorioComissao): Promise<PrepostoVenda[]> {
  if (!periodoValido(filtros.inicio, filtros.fim)) {
    throw new RelatorioComissaoError('Informe um período completo para gerar o relatório.');
  }
  const params = {
    limit: RELATORIO_PAGINA,
    data_inicio: filtros.inicio,
    data_fim: filtros.fim,
    status: filtros.status || undefined,
    fornecedor_id: filtros.fornecedorId,
    vendedor_tipo: filtros.vendedor.tipo,
    vendedor_uuid: filtros.vendedor.uuid,
    search: filtros.search || undefined,
  };

  const primeira = await buscar({ ...params, page: 1 });
  const total = primeira.meta.total;
  if (total === 0) throw new RelatorioComissaoError('Nenhuma comissão para imprimir com estes filtros.');
  if (total > RELATORIO_MAX_LINHAS) throw new RelatorioComissaoError(MSG_LIMITE);

  const linhas = [...primeira.data];
  const paginas = Math.ceil(total / RELATORIO_PAGINA);
  for (let page = 2; page <= paginas; page += 1) {
    const resposta = await buscar({ ...params, page });
    if (resposta.meta.total !== total) throw new RelatorioComissaoError(MSG_LISTA_MUDOU);
    linhas.push(...resposta.data);
  }

  const uuids = new Set(linhas.map((linha) => linha.uuid));
  if (linhas.length !== total || uuids.size !== linhas.length) throw new RelatorioComissaoError(MSG_LISTA_MUDOU);
  const deOutroVendedor = linhas.some((linha) =>
    linha.vendedor.uuid !== filtros.vendedor.uuid || linha.vendedor.tipo !== filtros.vendedor.tipo);
  if (deOutroVendedor) throw new RelatorioComissaoError('O relatório trouxe comissão de outro vendedor e foi cancelado. Gere de novo.');
  return linhas;
}

export interface TotaisRelatorioComissao {
  valorNotas: string;
  comissao: string;
  porSituacao: Record<SituacaoVenda, string>;
}

/** Soma os valores gravados (decimal exato), não recalcula: o papel bate com a tela. */
export function totaisDoRelatorio(linhas: PrepostoVenda[]): TotaisRelatorioComissao {
  const daSituacao = (situacao: SituacaoVenda) =>
    sumMoney(linhas.filter((linha) => linha.situacao === situacao).map((linha) => linha.valor_comissao));
  return {
    valorNotas: sumMoney(linhas.map((linha) => linha.valor_faturado)),
    comissao: sumMoney(linhas.map((linha) => linha.valor_comissao)),
    porSituacao: { aguardando: daSituacao('aguardando'), liberada: daSituacao('liberada'), pago: daSituacao('pago') },
  };
}

/** Só letras, números e hífen: o nome do vendedor não pode virar caminho nem caractere estranho no download. */
export function nomeArquivoRelatorio(vendedor: string, inicio: string, fim: string): string {
  const slug = vendedor
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'vendedor';
  return `comissao-${slug}-${inicio}_${fim}.pdf`;
}
