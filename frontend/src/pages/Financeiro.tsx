import { cloneElement, useState, useEffect, useCallback, useId, useRef } from 'react';
import {
  Plus, Wallet, TrendingDown, BarChart2, Trash2, Package, User, Pin, RefreshCw, CheckCircle2, Pencil,
  ArrowDown, ArrowUp, CalendarCheck, AlertTriangle, Undo2, Percent, Printer, Loader2,
} from 'lucide-react';
import api from '@/lib/apiClient';
import { InputMoney } from '@/components/ui/InputMoney';
import Dialog from '@/components/ui/Dialog';
import DataTable from '@/components/tables/DataTable';
import { moneyForDisplay, moneyString, percentageOf, sumMoney } from '@/lib/decimal';
import { useAuth } from '@/hooks/useAuth';
import { useUuidDeCriacao } from '@/hooks/useUuidDeCriacao';
import { Can } from '@/components/Can';
import { usePaginatedQuery } from '@/hooks/usePaginatedQuery';
import { useDebounce } from '@/hooks/useDebounce';
import { useNavigate } from 'react-router-dom';
import type { PaginatedResponse } from '@/types';
import { AsyncCombobox, type AsyncComboboxFetchResult } from '@/components/ui/AsyncCombobox';
import { filterLocalOptions } from '@/lib/relationOptions';
import PrepostosCadastro from '@/pages/prepostos/PrepostosCadastro';
import EmptyState from '@/components/feedback/EmptyState';
import { RowMenu, type RowMenuItem } from '@/components/tables/RowMenu';
import { hojeLocal, isDataCompleta } from '@/lib/date';
import {
  alterarPercentualVenda, fetchPrepostoVendas, fetchVendedoresOpcoes, registrarPagamentoVenda,
  type PrepostoVenda, type PrepostoVendasTotais, type SituacaoVenda,
} from '@/services/prepostos.service';
import { useComissaoVendedorPdf } from '@/hooks/useComissaoVendedorPdf';
import { MSG_LIMITE, RELATORIO_MAX_LINHAS } from '@/lib/comissaoVendedorRelatorio';

// ─── Formatação ──────────────────────────────────────────────────────────────

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDate = (d: string | null) =>
  d ? new Date(d + 'T00:00:00').toLocaleDateString('pt-BR') : '—';

// ─── Tipos ───────────────────────────────────────────────────────────────────

interface Lancamento {
  uuid: string;
  version: number;
  tipo: string;
  descricao: string | null;
  valor: string;
  data: string | null;
}

interface Comissao {
  uuid: string;
  version: number;
  fornecedor_id: number | null;
  fornecedor?: { razao_social: string } | null;
  cliente?: { razao_social: string } | null;
  numero_pedido: string | null;
  numero_nfe: string | null;
  /** Presente quando a comissão nasceu do registro de uma nota fiscal (fluxo de faturamento). */
  nota_fiscal_id: number | null;
  data_pedido: string | null;
  data_faturamento: string | null;
  data_pagamento: string | null;
  valor_pedido: string | null;
  valor_faturado: string | null;
  perc_comissao: string | null;
  valor_comissao: string;
  status: string;
}

/** Data da NF: a mesma que filtra e ordena no backend (`COALESCE(data_faturamento, data_pedido)`). */
function dataNf(c: Comissao): string | null {
  return c.data_faturamento ?? c.data_pedido;
}

interface AcaoComissao {
  tipo: 'pagamento' | 'atraso' | 'estorno';
  comissao: Comissao;
}

interface Parceiro {
  uuid: string;
  version: number;
  nome_parceiro: string;
  empresa_parceiro: string | null;
  fornecedor?: { razao_social: string } | null;
  cliente?: { razao_social: string } | null;
  numero_pedido: string | null;
  data_pedido: string;
  valor_faturado: string | null;
  percentual_comissao: string;
  valor_comissao: string;
  status: string;
}

interface Inadimplencia {
  uuid: string;
  version: number;
  cliente?: { razao_social: string } | null;
  empresa_devedora: string | null;
  valor_aberto: string | null;
  observacao: string | null;
}

interface Fornecedor {
  id: number;
  uuid: string;
  razao_social: string;
}

interface Faturado {
  uuid: string;
  numero_nota: string;
  valor: string;
  data_faturamento: string;
  pedido_uuid: string;
  numero_pedido: number | null;
  cliente: string | null;
  fornecedor_uuid: string | null;
  fornecedor: string | null;
}

// ─── Helpers visuais ─────────────────────────────────────────────────────────

const now = new Date();
const currentMonthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
const currentMonthEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, '0')}`;

const inputCls =
  'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-primary focus:ring-1 focus:ring-primary/40 w-full';
const labelCls = 'text-xs font-semibold uppercase tracking-wide text-slate-500';

interface Periodo {
  inicio: string;
  fim: string;
}

function writeErrorMessage(error: unknown): string {
  const apiError = error as {
    response?: { status?: number; data?: { error?: { code?: string; message?: string } } };
  };
  if (apiError.response?.data?.error?.code === 'CONCURRENT_MODIFICATION') {
    return 'Registro alterado por outro usuário. Lista atualizada; revise antes de tentar novamente.';
  }
  return apiError.response?.data?.error?.message ?? 'Não foi possível concluir a operação.';
}

function WriteError({ message }: { message: string | null }) {
  if (!message) return null;
  return <div role='alert' className='border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700'>{message}</div>;
}

function FiltroMesAno({
  mes, setMes, ano, setAno,
}: { mes: number; setMes: (m: number) => void; ano: number; setAno: (a: number) => void }) {
  const meses = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const anos = Array.from({ length: now.getFullYear() - 2024 + 1 }, (_, i) => 2024 + i);
  const sel =
    'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-primary';
  return (
    <div className='flex items-center gap-2'>
      <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className={sel}>
        {meses.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
      </select>
      <select value={ano} onChange={(e) => setAno(Number(e.target.value))} className={sel}>
        {anos.map((a) => <option key={a} value={a}>{a}</option>)}
      </select>
    </div>
  );
}

function FiltroIntervaloDatas({
  value, onChange,
}: {
  value: Periodo;
  onChange: (periodo: Periodo) => void;
}) {
  // Rascunho local: o input emite `0002-…` a cada dígito do ano. Só data
  // completa vira filtro — senão cada tecla buscava e o ano parcial "puxava"
  // a outra ponta do intervalo.
  const [inicio, setInicio] = useState(value.inicio);
  const [fim, setFim] = useState(value.fim);
  useEffect(() => { setInicio(value.inicio); }, [value.inicio]);
  useEffect(() => { setFim(value.fim); }, [value.fim]);

  function changeInicio(novo: string) {
    setInicio(novo);
    if (!isDataCompleta(novo)) return;
    onChange({ inicio: novo, fim: novo > value.fim ? novo : value.fim });
  }

  function changeFim(novo: string) {
    setFim(novo);
    if (!isDataCompleta(novo)) return;
    onChange({ inicio: novo < value.inicio ? novo : value.inicio, fim: novo });
  }

  // Ao sair com data incompleta, volta ao período em vigor em vez de deixar
  // na tela uma data que não está filtrando nada.
  return (
    <div className='grid min-w-0 grid-cols-2 gap-2 xl:w-72 xl:shrink-0'>
      <label className='flex min-w-0 flex-col gap-1'>
        <span className={labelCls}>Data inicial</span>
        <input type='date' required aria-label='Data inicial' value={inicio} max={value.fim} onChange={(event) => changeInicio(event.target.value)} onBlur={() => { if (!isDataCompleta(inicio)) setInicio(value.inicio); }} className={`${inputCls} min-h-11`} />
      </label>
      <label className='flex min-w-0 flex-col gap-1'>
        <span className={labelCls}>Data final</span>
        <input type='date' required aria-label='Data final' value={fim} min={value.inicio} onChange={(event) => changeFim(event.target.value)} onBlur={() => { if (!isDataCompleta(fim)) setFim(value.fim); }} className={`${inputCls} min-h-11`} />
      </label>
    </div>
  );
}

const BUSCA_PLACEHOLDER = 'Nº pedido, CNPJ ou razão social';

/** Busca das abas, filtrada no servidor; o debounce evita uma requisição por tecla. */
function useBusca() {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim());
  return { search, setSearch, debouncedSearch };
}

function BuscaInput({ value, onChange, label, placeholder = BUSCA_PLACEHOLDER }: { value: string; onChange: (value: string) => void; label: string; placeholder?: string }) {
  return (
    <label className='flex min-w-0 flex-col gap-1 xl:min-w-64 xl:max-w-sm xl:flex-1'>
      <span className={labelCls}>Busca</span>
      <input
        type='search'
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className={`${inputCls} min-h-11`}
      />
    </label>
  );
}

function FinanceToolbar({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    // Sem ação, nada de segunda coluna: o `gap` dela encurtava a linha de filtros em 12px.
    <div className={`grid gap-3 xl:items-end ${action ? 'xl:grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
      <div className='grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 xl:flex xl:flex-wrap xl:items-end'>
        {children}
      </div>
      {action && <div className='justify-self-end'>{action}</div>}
    </div>
  );
}

function RelationFilter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className='flex min-w-0 flex-col gap-1 xl:w-56 xl:shrink-0'>
      <span className={labelCls}>{label}</span>
      {children}
    </div>
  );
}

/**
 * Cada busca digitada dispara uma requisição; sem esta guarda, a resposta de
 * um termo antigo que chega por último sobrescreve a lista do termo atual.
 */
function useRequisicaoAtual() {
  const ultima = useRef(0);
  return useCallback(() => {
    const id = ++ultima.current;
    return () => id === ultima.current;
  }, []);
}

function BtnPrimary({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className='flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-800 transition-colors'
    >
      {children}
    </button>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open title={title} onClose={onClose}>{children}</Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = useId();
  return (
    <div className='flex flex-col gap-1'>
      <label htmlFor={id} className={labelCls}>{label}</label>
      {cloneElement(children, { id })}
    </div>
  );
}

function ModalBtns({
  onClose, saving, submitLabel = 'Salvar', disabled = false, danger = false,
}: { onClose: () => void; saving: boolean; submitLabel?: string; disabled?: boolean; danger?: boolean }) {
  return (
    <div className='flex justify-end gap-3 pt-3'>
      <button type='button' onClick={onClose} className='rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 transition-colors'>
        Cancelar
      </button>
      <button type='submit' disabled={saving || disabled} className={`min-h-11 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60 transition-colors ${danger ? 'bg-red-600 hover:bg-red-700' : 'bg-primary hover:bg-primary-800'}`}>
        {saving ? 'Salvando...' : submitLabel}
      </button>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    pendente: 'bg-slate-100 text-slate-700',
    faturado: 'bg-primary-50 text-primary-700',
    pago: 'bg-teal-100 text-teal-700',
  };
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${map[status] ?? 'bg-slate-100 text-slate-600'}`}>
      {status}
    </span>
  );
}

function CommissionStatusBadge({ status }: { status: string }) {
  const states: Record<string, { label: string; cls: string }> = {
    pendente: { label: 'EM ABERTO', cls: 'bg-amber-100 text-amber-800' },
    faturado: { label: 'EM ABERTO', cls: 'bg-amber-100 text-amber-800' },
    pago: { label: 'PAGO', cls: 'bg-emerald-100 text-emerald-800' },
    bloqueado: { label: 'BLOQUEADO', cls: 'bg-red-100 text-red-800' },
  };
  const state = states[status] ?? { label: status.toUpperCase(), cls: 'bg-slate-100 text-slate-700' };
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${state.cls}`}>{state.label}</span>;
}

// ─── Tab: Fluxo de Caixa ─────────────────────────────────────────────────────

function FluxoCaixa() {
  const [mes, setMes] = useState(now.getMonth() + 1);
  const [ano, setAno] = useState(now.getFullYear());
  const [data, setData] = useState<{ receitas: string; custos: string; saldo: string; lancamentos: Lancamento[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{ tipo: string; descricao: string; valor: number | null; data: string }>({ tipo: 'Custo Fixo', descricao: '', valor: null, data: '' });
  const [saving, setSaving] = useState(false);
  // Identidade estável do lançamento em criação: o retry depois de um erro
  // reenvia o MESMO uuid, e o servidor devolve o registro já criado em vez de
  // criar um segundo. Renova só depois do sucesso.
  const { uuid: uuidDeCriacao, renovar: renovarUuidDeCriacao } = useUuidDeCriacao();
  const [error, setError] = useState<string | null>(null);

  const TIPO_COLORS: Record<string, string> = {
    'Custo Fixo': 'bg-red-100 text-red-700',
    'Custo Rotativo': 'bg-slate-100 text-slate-700',
    'Venda': 'bg-teal-100 text-teal-700',
  };

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get(`/financeiro/fluxo-caixa?mes=${mes}&ano=${ano}`)
      .then((r) => {
        const d = (r.data as { data: typeof data }).data ?? r.data;
        setData(d as { receitas: string; custos: string; saldo: string; lancamentos: Lancamento[] });
      })
      .catch(() => { setData(null); setError('Não foi possível carregar o fluxo de caixa.'); })
      .finally(() => setLoading(false));
  }, [mes, ano]);

  useEffect(() => { load(); }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/financeiro/lancamentos', {
        uuid: uuidDeCriacao,
        tipo: form.tipo,
        descricao: form.descricao || null,
        valor: moneyString(form.valor),
        data: form.data || null,
      });
      renovarUuidDeCriacao();
      setShowForm(false);
      setForm({ tipo: 'Custo Fixo', descricao: '', valor: null, data: '' });
      load();
    } catch (requestError) {
      setError(writeErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className='space-y-5'>
      <FinanceToolbar action={(
        <Can permission='financeiro.editar'>
          <BtnPrimary onClick={() => setShowForm(true)}><Plus className='h-4 w-4' />Novo Lançamento</BtnPrimary>
        </Can>
      )}>
        <FiltroMesAno mes={mes} setMes={setMes} ano={ano} setAno={setAno} />
      </FinanceToolbar>
      <WriteError message={error} />

      {loading ? (
        <div className='text-sm text-slate-400 py-8 text-center'>Carregando...</div>
      ) : data ? (
        <>
          <div className='grid grid-cols-1 sm:grid-cols-3 gap-4'>
            <div className='rounded-xl bg-white border border-slate-100 shadow-sm p-5'>
              <div className='flex items-center gap-2 mb-2'>
                <Wallet className='h-4 w-4 text-teal-500' />
                <span className='text-xs font-semibold uppercase tracking-wider text-slate-400'>Receitas</span>
              </div>
              <p className='text-2xl font-bold text-slate-900'>{BRL.format(moneyForDisplay(data.receitas))}</p>
              <p className='text-xs text-slate-400 mt-1'>Comissões faturadas no mês</p>
            </div>
            <div className='rounded-xl bg-white border border-slate-100 shadow-sm p-5'>
              <div className='flex items-center gap-2 mb-2'>
                <TrendingDown className='h-4 w-4 text-red-500' />
                <span className='text-xs font-semibold uppercase tracking-wider text-slate-400'>Custos</span>
              </div>
              <p className='text-2xl font-bold text-slate-900'>{BRL.format(moneyForDisplay(data.custos))}</p>
            </div>
            <div className='rounded-xl bg-white border border-slate-100 shadow-sm p-5'>
              <div className='flex items-center gap-2 mb-2'>
                <BarChart2 className={`h-4 w-4 ${moneyForDisplay(data.saldo) >= 0 ? 'text-teal-500' : 'text-red-500'}`} />
                <span className='text-xs font-semibold uppercase tracking-wider text-slate-400'>Saldo</span>
              </div>
              <p className={`text-2xl font-bold ${moneyForDisplay(data.saldo) >= 0 ? 'text-teal-700' : 'text-red-600'}`}>
                {BRL.format(moneyForDisplay(data.saldo))}
              </p>
            </div>
          </div>

          <div>
            <h3 className='mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400'>Lançamentos do Mês</h3>
            <DataTable<Lancamento>
              columns={[
                {
                  key: 'tipo',
                  header: 'Tipo',
                  cell: (l) => (
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${TIPO_COLORS[l.tipo] ?? 'bg-slate-100 text-slate-600'}`}>
                      {l.tipo}
                    </span>
                  ),
                },
                { key: 'descricao', header: 'Descrição', cell: (l) => <span className='text-slate-700'>{l.descricao ?? '—'}</span> },
                { key: 'data', header: 'Data', cell: (l) => <span className='text-slate-500'>{fmtDate(l.data)}</span> },
                {
                  key: 'valor',
                  header: 'Valor',
                  className: 'text-right',
                  cell: (l) => <span className='font-semibold text-slate-900'>{BRL.format(moneyForDisplay(l.valor))}</span>,
                },
              ]}
              data={data.lancamentos}
              emptyTitle='Nenhum lançamento no período'
              emptyDescription='Registre um lançamento para vê-lo listado aqui.'
            />
          </div>
        </>
      ) : (
        <div className='py-10 text-center text-sm text-slate-400'>Sem dados para o período</div>
      )}

      {showForm && (
        <Modal title='Novo Lançamento' onClose={() => setShowForm(false)}>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <Field label='Tipo'>
              <select value={form.tipo} onChange={(e) => setForm((p) => ({ ...p, tipo: e.target.value }))} className={inputCls}>
                <option value='Custo Fixo'>Custo Fixo</option>
                <option value='Custo Rotativo'>Custo Rotativo</option>
              </select>
            </Field>
            <Field label='Descrição'>
              <input type='text' value={form.descricao} onChange={(e) => setForm((p) => ({ ...p, descricao: e.target.value }))} className={inputCls} />
            </Field>
            <Field label='Valor (R$)'>
              <InputMoney value={form.valor} onChange={(val) => setForm((p) => ({ ...p, valor: val }))} required />
            </Field>
            <Field label='Data'>
              <input type='date' value={form.data} onChange={(e) => setForm((p) => ({ ...p, data: e.target.value }))} className={inputCls} />
            </Field>
            <ModalBtns onClose={() => setShowForm(false)} saving={saving} />
          </form>
        </Modal>
      )}
    </div>
  );
}

// ─── Tab: Empresas ────────────────────────────────────────────────────────────

/**
 * Lista de fornecedores para os filtros das abas do Financeiro.
 *
 * O template `financeiro` não tem `fornecedores.ver` — o fetch respondia 403 e
 * o `.catch(() => {})` deixava o filtro vazio, sem nada explicando por quê.
 * Agora nem sequer chamamos a API sem permissão, e a aba decide se monta o
 * filtro. Falha por outro motivo vira mensagem, como nos fetches vizinhos.
 */
function useFornecedoresFiltro() {
  const { hasPermission } = useAuth();
  const podeVer = hasPermission('fornecedores.ver');
  const [fornecedores, setFornecedores] = useState<Fornecedor[]>([]);
  const [fornecedoresError, setFornecedoresError] = useState<string | null>(null);

  useEffect(() => {
    if (!podeVer) return;
    api.get('/fornecedores?limit=100').then((r) => {
      setFornecedores((r.data as { data: Fornecedor[] }).data ?? r.data ?? []);
    }).catch(() => setFornecedoresError('Não foi possível carregar os fornecedores do filtro.'));
  }, [podeVer]);

  return { fornecedores, fornecedoresError, podeVerFornecedores: podeVer };
}

function Faturados() {
  const navigate = useNavigate();
  const [periodo, setPeriodo] = useState<Periodo>({ inicio: currentMonthStart, fim: currentMonthEnd });
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim());
  const [fornecedorUuid, setFornecedorUuid] = useState('');
  const [fornecedorLabel, setFornecedorLabel] = useState('');
  const [fornecedores, setFornecedores] = useState<Array<Pick<Fornecedor, 'uuid' | 'razao_social'>>>([]);
  const [fornecedoresError, setFornecedoresError] = useState<string | null>(null);
  useEffect(() => {
    api.get('/financeiro/faturados/fornecedores')
      .then((response) => setFornecedores((response.data as { data: Array<Pick<Fornecedor, 'uuid' | 'razao_social'>> }).data ?? []))
      .catch(() => setFornecedoresError('Não foi possível carregar os fornecedores do filtro.'));
  }, []);
  const fetcher = useCallback(async ({ page, limit }: { page: number; limit: number }) => {
    const { data } = await api.get<PaginatedResponse<Faturado>>('/financeiro/faturados', {
      params: { page, limit, data_inicio: periodo.inicio, data_fim: periodo.fim, search: debouncedSearch || undefined, fornecedor_uuid: fornecedorUuid || undefined },
    });
    return data;
  }, [periodo, fornecedorUuid, debouncedSearch]);
  const query = usePaginatedQuery<Faturado>({ fetcher });
  const fornecedorFetcher = (term: string, page: number): Promise<AsyncComboboxFetchResult> => Promise.resolve(filterLocalOptions(
    fornecedores.map((fornecedor) => ({ value: fornecedor.uuid, label: fornecedor.razao_social })), term, page,
  ));

  return <div className='space-y-4'>
    <FinanceToolbar>
      <FiltroIntervaloDatas value={periodo} onChange={setPeriodo} />
      <BuscaInput value={search} onChange={setSearch} label='Buscar faturados' placeholder='NF, nº pedido, CNPJ ou razão social' />
      <RelationFilter label='Fornecedor'>
        <AsyncCombobox key={`faturados-${fornecedores.length}`} ariaLabel='Filtrar faturados por fornecedor' value={fornecedorUuid || null} displayValue={fornecedorLabel} onChange={(value, option) => { setFornecedorUuid(value ?? ''); setFornecedorLabel(option?.label ?? ''); }} fetcher={fornecedorFetcher} placeholder='Todos os fornecedores' className={inputCls} />
      </RelationFilter>
    </FinanceToolbar>
    <WriteError message={fornecedoresError} />
    <DataTable<Faturado>
      columns={[
        { key: 'nota', header: 'NF', cell: (row) => <span className='font-mono'>{row.numero_nota}</span> },
        { key: 'data', header: 'Emissão efetiva', cell: (row) => fmtDate(row.data_faturamento) },
        { key: 'pedido', header: 'Pedido', cell: (row) => row.numero_pedido != null ? `#${row.numero_pedido}` : '—' },
        { key: 'cliente', header: 'Cliente', cell: (row) => row.cliente ?? '—' },
        { key: 'fornecedor', header: 'Fornecedor', cell: (row) => row.fornecedor ?? '—' },
        { key: 'valor', header: 'Valor faturado', className: 'text-right', cell: (row) => <span className='font-semibold'>{BRL.format(moneyForDisplay(row.valor))}</span> },
        { key: 'acao', header: 'Ação', cell: (row) => <Can permission='faturamento.ver' fallback='—'><button type='button' onClick={() => navigate(`/faturamento/${row.pedido_uuid}`)} className='rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50'>Ver detalhe</button></Can> },
      ]}
      data={query.data}
      isLoading={query.isLoading}
      error={query.error}
      onRetry={query.reload}
      meta={query.meta ?? undefined}
      onPageChange={query.goToPage}
      emptyTitle='Nenhuma nota faturada no período'
      emptyDescription='Notas parciais e totais aparecem aqui assim que são registradas.'
    />
  </div>;
}

function Empresas() {
  const [periodo, setPeriodo] = useState<Periodo>({ inicio: currentMonthStart, fim: currentMonthEnd });
  const [fornecedorId, setFornecedorId] = useState('');
  const [fornecedorLabel, setFornecedorLabel] = useState('');
  const { fornecedores, fornecedoresError, podeVerFornecedores } = useFornecedoresFiltro();
  const [grupos, setGrupos] = useState<{ fornecedor_id: number; razao_social: string; total_faturado: string; total_comissao: string; registros: Comissao[] }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { search, setSearch, debouncedSearch } = useBusca();
  const novaRequisicao = useRequisicaoAtual();

  const load = useCallback(() => {
    const atual = novaRequisicao();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ data_inicio: periodo.inicio, data_fim: periodo.fim });
    if (fornecedorId) params.set('fornecedor_id', fornecedorId);
    if (debouncedSearch) params.set('search', debouncedSearch);
    api
      .get(`/financeiro/comissoes/por-empresa?${params.toString()}`)
      .then((r) => { if (atual()) setGrupos((r.data as { data: typeof grupos }).data ?? r.data ?? []); })
      .catch(() => { if (atual()) { setGrupos([]); setError('Não foi possível carregar vendas por empresa.'); } })
      .finally(() => { if (atual()) setLoading(false); });
  }, [periodo, fornecedorId, debouncedSearch, novaRequisicao]);

  useEffect(() => { load(); }, [load]);

  const fornecedorFetcher = (term: string, page: number): Promise<AsyncComboboxFetchResult> => Promise.resolve(filterLocalOptions(
    fornecedores.map((fornecedor) => ({ value: String(fornecedor.id), label: fornecedor.razao_social })), term, page,
  ));

  return (
    <div className='space-y-5'>
      <FinanceToolbar>
        <FiltroIntervaloDatas value={periodo} onChange={setPeriodo} />
        <BuscaInput value={search} onChange={setSearch} label='Buscar vendas por empresa' />
        {podeVerFornecedores && (
          <RelationFilter label='Empresa'>
            <AsyncCombobox key={`empresas-${fornecedores.length}`} value={fornecedorId || null} displayValue={fornecedorLabel} onChange={(value, option) => { setFornecedorId(value ?? ''); setFornecedorLabel(option?.label ?? ''); }} fetcher={fornecedorFetcher} ariaLabel='Filtrar por empresa' placeholder='Todas as empresas' />
          </RelationFilter>
        )}
      </FinanceToolbar>
      <WriteError message={fornecedoresError} />
      <WriteError message={error} />
      {loading ? (
        <div className='py-8 text-center text-sm text-slate-400'>Carregando...</div>
      ) : grupos.length === 0 ? (
        <EmptyState
          title={fornecedorId ? 'Esta empresa não teve vendas no período' : 'Nenhuma venda registrada no período'}
          description='Ajuste o período ou os filtros para consultar outras vendas.'
        />
      ) : (
        grupos.map((g) => (
          <div key={g.fornecedor_id} className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='flex items-center gap-2 font-semibold text-slate-900'>
                <Package className='h-4 w-4 text-slate-400' />
                {g.razao_social}
              </h3>
              <div className='text-sm font-medium text-slate-600'>
                Fat: {BRL.format(moneyForDisplay(g.total_faturado))} · Com: {BRL.format(moneyForDisplay(g.total_comissao))}
              </div>
            </div>
            <DataTable<Comissao>
              columns={[
                { key: 'data', header: 'Data', cell: (r) => <span className='text-slate-500'>{fmtDate(r.data_pedido)}</span> },
                { key: 'cliente', header: 'Cliente', cell: (r) => <span className='text-slate-700'>{r.cliente?.razao_social ?? '—'}</span> },
                {
                  key: 'valor_faturado',
                  header: 'Val. Fat.',
                  className: 'text-right',
                  cell: (r) => <span className='font-medium text-slate-900'>{BRL.format(moneyForDisplay(r.valor_faturado))}</span>,
                },
                {
                  key: 'perc',
                  header: '%',
                  className: 'text-right',
                  cell: (r) => <span className='text-slate-500'>{r.perc_comissao ?? '—'}%</span>,
                },
                {
                  key: 'comissao',
                  header: 'Comissão',
                  className: 'text-right',
                  cell: (r) => <span className='font-semibold text-teal-700'>{BRL.format(moneyForDisplay(r.valor_comissao))}</span>,
                },
                { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              ]}
              data={g.registros}
              emptyTitle='Nenhuma venda registrada'
              emptyDescription='Este fornecedor não teve vendas no período selecionado.'
            />
          </div>
        ))
      )}
    </div>
  );
}

// ─── Tab: Comissão ────────────────────────────────────────────────────────────

function ComissaoAlune() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission('financeiro.editar');

  const [periodo, setPeriodo] = useState<Periodo>({ inicio: currentMonthStart, fim: currentMonthEnd });
  const [status, setStatus] = useState('');
  const [fornecedorId, setFornecedorId] = useState('');
  const [fornecedorLabel, setFornecedorLabel] = useState('');
  const [comissoes, setComissoes] = useState<Comissao[]>([]);
  const [resumo, setResumo] = useState({ total: '0.00', faturado: '0.00', pendente: '0.00', pago: '0.00', bloqueado: '0.00' });
  const { fornecedores, fornecedoresError, podeVerFornecedores } = useFornecedoresFiltro();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [percentualAlvo, setPercentualAlvo] = useState<Comissao | null>(null);
  const [percentualValor, setPercentualValor] = useState('');
  const [savingPercentual, setSavingPercentual] = useState(false);
  const [percentualError, setPercentualError] = useState<string | null>(null);

  const [acao, setAcao] = useState<AcaoComissao | null>(null);
  const [dataPagamento, setDataPagamento] = useState('');
  const [savingAcao, setSavingAcao] = useState(false);
  const [acaoError, setAcaoError] = useState<string | null>(null);
  const [ordem, setOrdem] = useState<'asc' | 'desc'>('desc');

  const { search, setSearch, debouncedSearch } = useBusca();
  const novaRequisicao = useRequisicaoAtual();

  const load = useCallback(() => {
    const atual = novaRequisicao();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ data_inicio: periodo.inicio, data_fim: periodo.fim, limit: '100', ordem });
    if (status) params.set('status', status);
    if (fornecedorId) params.set('fornecedor_id', fornecedorId);
    if (debouncedSearch) params.set('search', debouncedSearch);

    // O resumo é do período inteiro: a busca filtra só a lista.
    Promise.all([
      api.get(`/financeiro/comissoes?${params}`),
      api.get(`/financeiro/comissoes/resumo?data_inicio=${periodo.inicio}&data_fim=${periodo.fim}`),
    ])
      .then(([r1, r2]) => {
        if (!atual()) return;
        setComissoes((r1.data as { data: Comissao[] }).data ?? r1.data ?? []);
        setResumo((r2.data as { data: typeof resumo }).data ?? r2.data ?? { total: '0.00', faturado: '0.00', pendente: '0.00', pago: '0.00', bloqueado: '0.00' });
      })
      .catch(() => { if (atual()) setError('Não foi possível carregar comissões.'); })
      .finally(() => { if (atual()) setLoading(false); });
  }, [periodo, status, fornecedorId, debouncedSearch, ordem, novaRequisicao]);

  useEffect(() => { load(); }, [load]);

  function openPercentualDialog(comissao: Comissao) {
    setPercentualAlvo(comissao);
    setPercentualValor(comissao.perc_comissao ?? '');
    setPercentualError(null);
  }

  async function handlePercentualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!percentualAlvo) return;
    if (percentualValor.trim() === '') {
      setPercentualError('Informe o percentual de comissão.');
      return;
    }
    setSavingPercentual(true);
    setPercentualError(null);
    try {
      await api.patch(`/financeiro/comissoes/${percentualAlvo.uuid}/percentual`, {
        perc_comissao: percentualValor,
        version: percentualAlvo.version,
      });
      setPercentualAlvo(null);
      load();
    } catch (requestError) {
      setPercentualError(writeErrorMessage(requestError));
    } finally {
      setSavingPercentual(false);
    }
  }

  function abrirAcao(tipo: AcaoComissao['tipo'], comissao: Comissao) {
    setAcao({ tipo, comissao });
    setDataPagamento('');
    setAcaoError(null);
  }

  const hoje = hojeLocal();
  const dataMinimaPagamento = acao ? dataNf(acao.comissao) : null;
  const dataPagamentoValida = isDataCompleta(dataPagamento)
    && dataPagamento <= hoje
    && (!dataMinimaPagamento || dataPagamento >= dataMinimaPagamento);

  async function confirmarAcao(e: React.FormEvent) {
    e.preventDefault();
    if (!acao || savingAcao) return;
    const { tipo, comissao } = acao;
    // Nada sai no onChange do input: o pagamento só vai com data completa e
    // dentro do intervalo, depois do clique em confirmar.
    if (tipo === 'pagamento' && !dataPagamentoValida) {
      setAcaoError('Informe uma data de pagamento completa, entre a data da NF e hoje.');
      return;
    }
    setSavingAcao(true);
    setAcaoError(null);
    try {
      if (tipo === 'pagamento') {
        await api.patch(`/financeiro/comissoes/${comissao.uuid}/pagamento`, { data_pagamento: dataPagamento, version: comissao.version });
      } else if (tipo === 'atraso') {
        await api.patch(`/financeiro/comissoes/${comissao.uuid}/atraso`, { version: comissao.version });
      } else {
        await api.patch(`/financeiro/comissoes/${comissao.uuid}/estorno`, { version: comissao.version });
      }
      setAcao(null);
      load();
    } catch (requestError) {
      const message = writeErrorMessage(requestError);
      // Versão velha não adianta repetir: fecha, recarrega e avisa na página.
      if ((requestError as { response?: { status?: number } }).response?.status === 409) {
        setAcao(null);
        load();
        setError(message);
      } else {
        setAcaoError(message);
      }
    } finally {
      setSavingAcao(false);
    }
  }

  function acoesDaComissao(c: Comissao): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    if (['faturado', 'bloqueado'].includes(c.status)) {
      items.push({ label: 'Registrar pagamento', icon: CalendarCheck, onSelect: () => abrirAcao('pagamento', c) });
    }
    if (['pendente', 'faturado'].includes(c.status)) {
      items.push({ label: 'Atraso de pagamento', icon: AlertTriangle, danger: true, onSelect: () => abrirAcao('atraso', c) });
    }
    if (c.status === 'pago') {
      items.push({ label: 'Estornar pagamento', icon: Undo2, danger: true, onSelect: () => abrirAcao('estorno', c) });
    }
    return items;
  }

  const fornecedorFetcher = (term: string, page: number): Promise<AsyncComboboxFetchResult> => Promise.resolve(filterLocalOptions(
    fornecedores.map((fornecedor) => ({ value: String(fornecedor.id), label: fornecedor.razao_social })), term, page,
  ));

  return (
    <div className='space-y-5'>
      <FinanceToolbar>
        <FiltroIntervaloDatas value={periodo} onChange={setPeriodo} />
        <BuscaInput value={search} onChange={setSearch} label='Buscar comissões' />
        {podeVerFornecedores && (
          <RelationFilter label='Fornecedor'>
            <AsyncCombobox key={`comissoes-${fornecedores.length}`} value={fornecedorId || null} displayValue={fornecedorLabel} onChange={(value, option) => { setFornecedorId(value ?? ''); setFornecedorLabel(option?.label ?? ''); }} fetcher={fornecedorFetcher} ariaLabel='Filtrar por fornecedor' placeholder='Todos fornecedores' className={`${inputCls} min-h-11`} />
          </RelationFilter>
        )}
        <label className='flex min-w-0 flex-col gap-1 xl:w-36 xl:shrink-0'>
          <span className={labelCls}>Status</span>
          <select aria-label='Filtrar por status' value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} h-11`}>
            <option value=''>Todos status</option>
            <option value='em_aberto'>Em aberto</option>
            <option value='pago'>Pago</option>
            <option value='bloqueado'>Bloqueado</option>
          </select>
        </label>
      </FinanceToolbar>
      <WriteError message={fornecedoresError} />
      <WriteError message={error} />

      {/* Resumo */}
      <div className='grid grid-cols-2 sm:grid-cols-4 gap-3'>
        {[
          { label: 'Total', value: resumo.total, color: 'text-slate-900' },
          { label: 'Em aberto', value: resumo.faturado, color: 'text-amber-700' },
          { label: 'Bloqueado', value: resumo.bloqueado, color: 'text-red-700' },
          { label: 'Pago', value: resumo.pago, color: 'text-teal-700' },
        ].map(({ label, value, color }) => (
          <div key={label} className='rounded-xl bg-white border border-slate-100 shadow-sm p-4'>
            <p className='text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1'>{label}</p>
            <p className={`text-xl font-bold ${color}`}>{BRL.format(moneyForDisplay(value))}</p>
          </div>
        ))}
      </div>

      {/* Tabela */}
      <DataTable<Comissao>
        columns={[
          {
            key: 'origem',
            header: 'Origem',
            cell: (c) =>
              c.nota_fiscal_id != null ? (
                <span className='inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600'>
                  Via nota{c.numero_pedido ? ` · Pedido #${c.numero_pedido}` : ''}
                </span>
              ) : (
                <span className='inline-flex rounded-full bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-400'>Manual</span>
              ),
          },
          {
            key: 'data_nf',
            header: (
              <button
                type='button'
                onClick={() => setOrdem((atual) => (atual === 'desc' ? 'asc' : 'desc'))}
                aria-label={ordem === 'desc' ? 'Ordenar por data NF: mais antigas primeiro' : 'Ordenar por data NF: mais recentes primeiro'}
                className='-mx-1 inline-flex items-center gap-1 whitespace-nowrap rounded px-1 font-semibold hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white'
              >
                Data NF
                {ordem === 'desc' ? <ArrowDown className='h-3.5 w-3.5' aria-hidden /> : <ArrowUp className='h-3.5 w-3.5' aria-hidden />}
              </button>
            ),
            ariaSort: ordem === 'desc' ? 'descending' : 'ascending',
            cell: (c) => <span className='whitespace-nowrap text-slate-500'>{fmtDate(dataNf(c))}</span>,
          },
          { key: 'nf', header: 'NF', cell: (c) => <span className='font-mono text-slate-500'>{c.numero_nfe ?? '—'}</span> },
          { key: 'fornecedor', header: 'Fornecedor', cell: (c) => <span className='text-slate-700'>{c.fornecedor?.razao_social ?? '—'}</span> },
          { key: 'cliente', header: 'Cliente', cell: (c) => <span className='text-slate-700'>{c.cliente?.razao_social ?? '—'}</span> },
          {
            key: 'valor_faturado',
            header: 'Valor faturado',
            className: 'text-right',
            cell: (c) => <span className='text-slate-900'>{BRL.format(moneyForDisplay(c.valor_faturado))}</span>,
          },
          {
            key: 'perc',
            header: '%',
            className: 'text-right',
            cell: (c) => (
              <span className='inline-flex items-center justify-end gap-1'>
                <span className='text-slate-600'>{c.perc_comissao ?? '—'}%</span>
                {canEdit && ['pendente', 'faturado'].includes(c.status) && (
                  <button type='button' aria-label='Editar percentual' onClick={() => openPercentualDialog(c)} className='inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'>
                    <Pencil className='h-3.5 w-3.5' />
                  </button>
                )}
              </span>
            ),
          },
          {
            key: 'comissao',
            header: 'Comissão',
            className: 'text-right',
            cell: (c) => <span className='font-semibold text-teal-700'>{BRL.format(moneyForDisplay(c.valor_comissao))}</span>,
          },
          {
            key: 'status',
            header: 'Status',
            cell: (c) => (
              <span className='flex flex-col items-start gap-1'>
                <CommissionStatusBadge status={c.status} />
                {c.status === 'pago' && c.data_pagamento && (
                  <span className='whitespace-nowrap text-xs text-slate-500'>Pago em {fmtDate(c.data_pagamento)}</span>
                )}
              </span>
            ),
          },
          ...(canEdit
            ? [
                {
                  key: 'acoes',
                  header: 'Ações',
                  cell: (c: Comissao) => {
                    const items = acoesDaComissao(c);
                    return items.length > 0
                      ? <RowMenu label={`Ações da comissão NF ${c.numero_nfe ?? 'sem número'}`} items={items} />
                      : <span className='text-slate-400'>—</span>;
                  },
                },
              ]
            : []),
        ]}
        data={comissoes}
        isLoading={loading}
        emptyTitle='Nenhuma comissão no período'
        emptyDescription='Comissões aparecem aqui conforme pedidos são faturados ou lançados manualmente.'
      />

      {percentualAlvo && (
        <Modal title={`${percentualAlvo.status === 'faturado' ? 'Alterar' : 'Informar'} percentual — ${percentualAlvo.fornecedor?.razao_social ?? 'comissão'}`} onClose={() => setPercentualAlvo(null)}>
          <form onSubmit={handlePercentualSubmit} className='space-y-4'>
            <WriteError message={percentualError} />
            <Field label='% Comissão'>
              <div className='relative'>
                <input
                  type='number'
                  aria-label='Percentual de comissão'
                  step='0.01'
                  min='0'
                  max='100'
                  required
                  value={percentualValor}
                  onChange={(e) => setPercentualValor(e.target.value)}
                  className={`${inputCls} pr-8`}
                />
                <span className='absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 pointer-events-none'>%</span>
              </div>
            </Field>
            <ModalBtns onClose={() => setPercentualAlvo(null)} saving={savingPercentual} />
          </form>
        </Modal>
      )}

      {acao && (
        <Modal
          title={{ pagamento: 'Registrar pagamento', atraso: 'Atraso de pagamento', estorno: 'Estornar pagamento' }[acao.tipo]}
          onClose={() => { if (!savingAcao) setAcao(null); }}
        >
          <form onSubmit={confirmarAcao} className='space-y-4'>
            <WriteError message={acaoError} />
            <p className='text-sm text-slate-600'>
              NF {acao.comissao.numero_nfe ?? 'sem número'} · {acao.comissao.fornecedor?.razao_social ?? '—'} ·{' '}
              <span className='font-semibold text-slate-900'>{BRL.format(moneyForDisplay(acao.comissao.valor_comissao))}</span>
            </p>
            {acao.tipo === 'pagamento' && (
              <Field label='Data de pagamento'>
                <input
                  type='date'
                  required
                  value={dataPagamento}
                  min={dataMinimaPagamento ?? undefined}
                  max={hoje}
                  onChange={(e) => setDataPagamento(e.target.value)}
                  className={inputCls}
                />
              </Field>
            )}
            {acao.tipo === 'pagamento' && acao.comissao.nota_fiscal_id != null && (
              <p className='text-sm text-slate-600'>Se o pedido tiver vendedor, a comissão dele fica liberada na aba Vendedores.</p>
            )}
            {acao.tipo === 'atraso' && (
              <p className='text-sm text-slate-600'>A comissão fica bloqueada e entra na aba Inadimplência.</p>
            )}
            {acao.tipo === 'estorno' && (
              <p className='text-sm text-slate-600'>
                O pagamento de {fmtDate(acao.comissao.data_pagamento)} será desfeito e a comissão volta para em aberto.
              </p>
            )}
            <ModalBtns
              onClose={() => setAcao(null)}
              saving={savingAcao}
              disabled={acao.tipo === 'pagamento' && !dataPagamentoValida}
              danger={acao.tipo !== 'pagamento'}
              submitLabel={{ pagamento: 'Confirmar pagamento', atraso: 'Marcar atraso', estorno: 'Estornar' }[acao.tipo]}
            />
          </form>
        </Modal>
      )}

    </div>
  );
}

// ─── Tab: Vendedores ──────────────────────────────────────────────────────────

const SITUACAO_VENDA: Record<SituacaoVenda, { label: string; cls: string }> = {
  aguardando: { label: 'AGUARDANDO EMPRESA', cls: 'bg-slate-100 text-slate-700' },
  liberada: { label: 'LIBERADA', cls: 'bg-amber-100 text-amber-800' },
  pago: { label: 'PAGO', cls: 'bg-emerald-100 text-emerald-800' },
};

type AcaoVendedor = { tipo: 'percentual' | 'pagamento' | 'estorno'; venda: PrepostoVenda };

/**
 * Comissão do vendedor (preposto) por nota. Nasce "aguardando" com a NF e só
 * é liberada quando a comissão da empresa da mesma nota é paga na aba Comissão;
 * aí o vendedor pode ser pago (lança a saída no Fluxo de Caixa).
 */
function VendedoresComissoes() {
  const { hasPermission } = useAuth();
  const canAlterarPercentual = hasPermission('financeiro.editar');
  const canPagar = hasPermission('financeiro.editar');

  const [periodo, setPeriodo] = useState<Periodo>({ inicio: currentMonthStart, fim: currentMonthEnd });
  const [status, setStatus] = useState<'' | SituacaoVenda>('liberada');
  const [fornecedorId, setFornecedorId] = useState('');
  const [fornecedorLabel, setFornecedorLabel] = useState('');
  const [vendedorKey, setVendedorKey] = useState<string | null>(null);
  const [vendedorLabel, setVendedorLabel] = useState('');
  const { fornecedores, fornecedoresError, podeVerFornecedores } = useFornecedoresFiltro();
  const { search, setSearch, debouncedSearch } = useBusca();

  const [acao, setAcao] = useState<AcaoVendedor | null>(null);
  const [percentual, setPercentual] = useState('');
  const [dataPagamento, setDataPagamento] = useState('');
  const [saving, setSaving] = useState(false);
  const [acaoError, setAcaoError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  const fetcher = useCallback(
    (params: { page: number; limit: number }) => fetchPrepostoVendas({
      ...params,
      data_inicio: periodo.inicio,
      data_fim: periodo.fim,
      status: status || undefined,
      fornecedor_id: fornecedorId ? Number(fornecedorId) : undefined,
      vendedor_tipo: vendedorKey?.split(':', 1)[0] as 'usuario' | 'preposto' | undefined,
      vendedor_uuid: vendedorKey?.split(':')[1],
      search: debouncedSearch || undefined,
    }),
    [periodo, status, fornecedorId, vendedorKey, debouncedSearch],
  );
  const { data, meta, isLoading, error, goToPage, reload } = usePaginatedQuery<PrepostoVenda>({ fetcher });
  const totais = (meta as (typeof meta & { totais?: PrepostoVendasTotais }) | null)?.totais;

  // Relatório = o que a tabela mostra para UM vendedor (o papel leva a assinatura dele).
  const relatorio = useComissaoVendedorPdf();
  const relatorioHintId = useId();
  // `debouncedSearch` já vem aparado: comparar com o texto cru travaria o botão por um espaço no fim.
  const buscaPendente = search.trim() !== debouncedSearch;
  const totalLista = meta?.total ?? 0;
  const motivoSemRelatorio = !vendedorKey
    ? 'Escolha um vendedor para gerar o relatório.'
    : isLoading || buscaPendente ? null
      : error ? 'A lista não carregou. Tente de novo antes de gerar o relatório.'
        : totalLista === 0 ? 'Nenhuma comissão para imprimir com estes filtros.'
          : totalLista > RELATORIO_MAX_LINHAS ? MSG_LIMITE : null;
  const relatorioBloqueado = relatorio.gerando || isLoading || buscaPendente || motivoSemRelatorio != null;
  const limparRelatorio = relatorio.limpar;
  useEffect(() => { limparRelatorio(); }, [periodo, status, fornecedorId, vendedorKey, debouncedSearch, limparRelatorio]);

  function gerarRelatorio() {
    if (relatorioBloqueado || !vendedorKey) return;
    const [tipo, uuid] = vendedorKey.split(':');
    if ((tipo !== 'usuario' && tipo !== 'preposto') || !uuid) return;
    void relatorio.gerar({
      inicio: periodo.inicio,
      fim: periodo.fim,
      vendedor: { tipo, uuid },
      vendedorNome: vendedorLabel,
      status,
      fornecedorId: fornecedorId ? Number(fornecedorId) : undefined,
      fornecedorNome: fornecedorId ? fornecedorLabel : undefined,
      search: debouncedSearch || undefined,
    });
  }

  const hoje = hojeLocal();
  const dataMinima = acao?.venda.data_liberacao ?? acao?.venda.data_faturamento ?? null;
  const dataPagamentoValida = isDataCompleta(dataPagamento) && dataPagamento <= hoje && (!dataMinima || dataPagamento >= dataMinima);

  function abrir(tipo: AcaoVendedor['tipo'], venda: PrepostoVenda) {
    setAcao({ tipo, venda });
    setAcaoError(null);
    setPageError(null);
    if (tipo === 'percentual') setPercentual(String(Number(venda.perc_comissao)));
    if (tipo === 'pagamento') setDataPagamento(hoje);
  }

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    if (!acao || saving) return;
    const { tipo, venda } = acao;
    let request: () => Promise<unknown>;
    if (tipo === 'percentual') {
      const value = Number(percentual.replace(',', '.'));
      if (percentual.trim() === '' || !Number.isFinite(value) || value < 0 || value > 100) {
        setAcaoError('Percentual deve estar entre 0 e 100.');
        return;
      }
      request = () => alterarPercentualVenda(venda.uuid, { perc_comissao: Math.round(value * 100) / 100, version: venda.version });
    } else if (tipo === 'pagamento') {
      if (!dataPagamentoValida) {
        setAcaoError('Informe uma data de pagamento completa, entre o recebimento da empresa e hoje.');
        return;
      }
      request = () => registrarPagamentoVenda(venda.uuid, { data_pagamento: dataPagamento, version: venda.version });
    } else {
      request = () => registrarPagamentoVenda(venda.uuid, { data_pagamento: null, version: venda.version });
    }
    setSaving(true);
    setAcaoError(null);
    try {
      await request();
      setAcao(null);
      reload();
    } catch (requestError) {
      const message = writeErrorMessage(requestError);
      // Versão velha ou situação mudou: repetir não adianta. Fecha, recarrega e avisa.
      if ((requestError as { response?: { status?: number } }).response?.status === 409) {
        setAcao(null);
        reload();
        setPageError(message);
      } else {
        setAcaoError(message);
      }
    } finally {
      setSaving(false);
    }
  }

  function acoesDaVenda(v: PrepostoVenda): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    if (v.situacao !== 'pago' && canAlterarPercentual) {
      items.push({ label: 'Editar percentual', icon: Percent, onSelect: () => abrir('percentual', v) });
    }
    if (v.situacao !== 'pago' && canPagar) {
      items.push({
        label: v.situacao === 'aguardando' ? 'Registrar pagamento (aguardando empresa)' : 'Registrar pagamento',
        icon: CalendarCheck,
        disabled: v.situacao === 'aguardando' || !(moneyForDisplay(v.valor_comissao) > 0),
        onSelect: () => abrir('pagamento', v),
      });
    }
    if (v.situacao === 'pago' && canPagar) {
      items.push({ label: 'Estornar pagamento', icon: Undo2, danger: true, onSelect: () => abrir('estorno', v) });
    }
    return items;
  }

  const fornecedorFetcher = (term: string, page: number): Promise<AsyncComboboxFetchResult> => Promise.resolve(filterLocalOptions(
    fornecedores.map((fornecedor) => ({ value: String(fornecedor.id), label: fornecedor.razao_social })), term, page,
  ));
  const vendedorFetcher = useCallback((term: string): Promise<AsyncComboboxFetchResult> => fetchVendedoresOpcoes({
    search: term.trim() || undefined,
  }).then((options) => ({
    options: options.map((vendedor) => ({
      value: `${vendedor.tipo}:${vendedor.uuid}`,
      label: vendedor.nome,
      description: vendedor.tipo === 'preposto' ? 'Preposto' : 'Usuário',
    })),
    hasMore: false,
  })), []);

  return (
    <div className='space-y-5'>
      <FinanceToolbar>
        <FiltroIntervaloDatas value={periodo} onChange={setPeriodo} />
        <BuscaInput value={search} onChange={setSearch} label='Buscar comissões de vendedores' placeholder='NF, nº pedido, vendedor ou cliente' />
        {podeVerFornecedores && (
          <RelationFilter label='Fornecedor'>
            <AsyncCombobox key={`vendedores-${fornecedores.length}`} value={fornecedorId || null} displayValue={fornecedorLabel} onChange={(value, option) => { setFornecedorId(value ?? ''); setFornecedorLabel(option?.label ?? ''); }} fetcher={fornecedorFetcher} ariaLabel='Filtrar por fornecedor' placeholder='Todos fornecedores' className={`${inputCls} min-h-11`} />
          </RelationFilter>
        )}
        <RelationFilter label='Vendedor'>
          <AsyncCombobox value={vendedorKey} displayValue={vendedorLabel} onChange={(value, option) => { setVendedorKey(value); setVendedorLabel(option?.label ?? ''); }} fetcher={vendedorFetcher} ariaLabel='Filtrar por vendedor' placeholder='Todos vendedores' className={`${inputCls} min-h-11`} />
        </RelationFilter>
        <label className='flex min-w-0 flex-col gap-1 xl:w-44 xl:shrink-0'>
          <span className={labelCls}>Status</span>
          <select aria-label='Filtrar por status' value={status} onChange={(e) => setStatus(e.target.value as '' | SituacaoVenda)} className={`${inputCls} h-11`}>
            <option value=''>Todos status</option>
            <option value='aguardando'>Aguardando empresa</option>
            <option value='liberada'>Liberada</option>
            <option value='pago'>Pago</option>
          </select>
        </label>
        {/* Entra na grade dos filtros, não no slot `action`: assim ocupa a célula
            livre ao lado de Status, alinha pela base dos campos e, na linha única
            do desktop, vai para o fim da linha. */}
        <button
          type='button'
          onClick={gerarRelatorio}
          aria-disabled={relatorioBloqueado}
          aria-busy={relatorio.gerando}
          aria-describedby={motivoSemRelatorio ? relatorioHintId : undefined}
          className={`flex min-h-11 items-center justify-self-end sm:col-start-2 xl:ml-auto gap-2 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${relatorioBloqueado ? 'cursor-not-allowed opacity-50' : 'hover:bg-slate-50'}`}
        >
          {relatorio.gerando ? <Loader2 className='h-4 w-4 animate-spin motion-reduce:animate-none' aria-hidden='true' /> : <Printer className='h-4 w-4' aria-hidden='true' />}
          {relatorio.gerando ? 'Gerando…' : 'Gerar relatório'}
        </button>
      </FinanceToolbar>
      {/* O motivo do bloqueio fica na linha de ajuda, sob o botão: dentro da coluna
          do botão ele empurrava o botão para cima, fora da base dos filtros. */}
      <div className='flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-6'>
        <p className='text-xs text-slate-500'>Aguardando empresa: mês da NF. Liberada ou paga: mês em que a empresa recebeu a comissão.</p>
        {motivoSemRelatorio && <p id={relatorioHintId} className='text-xs text-slate-600 sm:shrink-0 sm:text-right'>{motivoSemRelatorio}</p>}
      </div>
      <WriteError message={fornecedoresError} />
      <WriteError message={pageError} />
      <WriteError message={relatorio.error} />
      {relatorio.warning && (
        <div role='status' className='rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700'>{relatorio.warning}</div>
      )}

      <div className='grid grid-cols-2 sm:grid-cols-4 gap-3'>
        {[
          { label: 'Vendido (notas)', value: totais?.faturado, color: 'text-slate-900' },
          { label: 'Aguardando empresa', value: totais?.comissao_aguardando, color: 'text-slate-700' },
          { label: 'Liberada a pagar', value: totais?.comissao_liberada, color: 'text-amber-700' },
          { label: 'Pago', value: totais?.comissao_paga, color: 'text-teal-700' },
        ].map(({ label, value, color }) => (
          <div key={label} className='rounded-xl bg-white border border-slate-100 shadow-sm p-4'>
            <p className='text-xs font-semibold uppercase tracking-wider text-slate-500 mb-1'>{label}</p>
            <p className={`text-xl font-bold tabular-nums ${color}`}>{BRL.format(moneyForDisplay(value ?? '0'))}</p>
          </div>
        ))}
      </div>

      <DataTable<PrepostoVenda>
        columns={[
          { key: 'data_nf', header: 'Data NF', cell: (v) => <span className='whitespace-nowrap text-slate-500'>{fmtDate(v.data_faturamento)}</span> },
          { key: 'nf', header: 'NF', cell: (v) => <span className='font-mono text-slate-500'>{v.numero_nfe ?? '—'}</span> },
          {
            key: 'pedido',
            header: 'Pedido',
            cell: (v) => (
              <span>
                <span className='font-mono text-slate-700'>{v.pedido.numero_pedido != null ? `#${v.pedido.numero_pedido}` : '—'}</span>
                {v.pedido.cliente && <span className='block text-xs text-slate-500'>{v.pedido.cliente}</span>}
              </span>
            ),
          },
          { key: 'fornecedor', header: 'Fornecedor', cell: (v) => <span className='text-slate-700'>{v.pedido.fornecedor ?? '—'}</span> },
          { key: 'vendedor', header: 'Vendedor', cell: (v) => <span className='font-medium text-slate-900'>{v.vendedor.nome}</span> },
          { key: 'valor', header: 'Valor da nota', className: 'text-right', cell: (v) => <span className='tabular-nums text-slate-900'>{BRL.format(moneyForDisplay(v.valor_faturado))}</span> },
          { key: 'perc', header: '%', className: 'text-right', cell: (v) => <span className='tabular-nums text-slate-600'>{Number(v.perc_comissao).toLocaleString('pt-BR')}%</span> },
          { key: 'comissao', header: 'Comissão', className: 'text-right', cell: (v) => <span className='font-semibold tabular-nums text-teal-700'>{BRL.format(moneyForDisplay(v.valor_comissao))}</span> },
          {
            key: 'status',
            header: 'Status',
            cell: (v) => (
              <span className='flex flex-col items-start gap-1'>
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${SITUACAO_VENDA[v.situacao].cls}`}>{SITUACAO_VENDA[v.situacao].label}</span>
                {v.situacao === 'pago' && v.data_pagamento && <span className='whitespace-nowrap text-xs text-slate-500'>Pago em {fmtDate(v.data_pagamento)}</span>}
                {v.data_liberacao && <span className='whitespace-nowrap text-xs text-slate-500'>Empresa recebeu em {fmtDate(v.data_liberacao)}</span>}
              </span>
            ),
          },
          {
            key: 'acoes',
            header: 'Ações',
            cell: (v) => {
              const items = acoesDaVenda(v);
              return items.length > 0
                ? <RowMenu label={`Ações da comissão de ${v.vendedor.nome} NF ${v.numero_nfe ?? 'sem número'}`} items={items} />
                : <span className='text-slate-400'>—</span>;
            },
          },
        ]}
        data={data}
        isLoading={isLoading}
        error={error}
        onRetry={reload}
        meta={meta ?? undefined}
        onPageChange={goToPage}
        emptyTitle='Nenhuma comissão de vendedor no período'
        emptyDescription='Notas fiscais de pedidos com vendedor aparecem aqui. A comissão é liberada quando a empresa recebe a comissão da nota na aba Comissão.'
      />

      {acao && (
        <Modal
          title={{ percentual: 'Editar percentual', pagamento: 'Registrar pagamento ao vendedor', estorno: 'Estornar pagamento' }[acao.tipo]}
          onClose={() => { if (!saving) setAcao(null); }}
        >
          <form onSubmit={confirmar} className='space-y-4'>
            <WriteError message={acaoError} />
            <p className='text-sm text-slate-600'>
              {acao.venda.vendedor.nome} · NF {acao.venda.numero_nfe ?? 'sem número'} · nota de{' '}
              <span className='font-semibold text-slate-900'>{BRL.format(moneyForDisplay(acao.venda.valor_faturado))}</span>
            </p>
            {acao.tipo === 'percentual' && (
              <Field label='% Comissão'>
                <div className='relative'>
                  <input type='number' aria-label='Percentual de comissão' step='0.01' min='0' max='100' required value={percentual} onChange={(e) => setPercentual(e.target.value)} className={`${inputCls} pr-8`} />
                  <span className='absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 pointer-events-none'>%</span>
                </div>
              </Field>
            )}
            {acao.tipo === 'pagamento' && (
              <>
                <p className='text-sm text-slate-600'>
                  Lança uma saída de <strong>{BRL.format(moneyForDisplay(acao.venda.valor_comissao))}</strong> no Fluxo de Caixa.
                </p>
                <Field label='Data de pagamento'>
                  <input type='date' required value={dataPagamento} min={dataMinima ?? undefined} max={hoje} onChange={(e) => setDataPagamento(e.target.value)} className={inputCls} />
                </Field>
              </>
            )}
            {acao.tipo === 'estorno' && (
              <p className='text-sm text-slate-600'>
                O pagamento de {fmtDate(acao.venda.data_pagamento)} é desfeito e a saída de {BRL.format(moneyForDisplay(acao.venda.valor_comissao))} sai do Fluxo de Caixa.
              </p>
            )}
            <ModalBtns
              onClose={() => setAcao(null)}
              saving={saving}
              disabled={acao.tipo === 'pagamento' && !dataPagamentoValida}
              danger={acao.tipo === 'estorno'}
              submitLabel={{ percentual: 'Salvar', pagamento: 'Confirmar pagamento', estorno: 'Estornar' }[acao.tipo]}
            />
          </form>
        </Modal>
      )}
    </div>
  );
}

/** Comissões e cadastro compartilham a aba, sem misturar operações financeiras com dados pessoais. */
function Vendedores() {
  const { hasPermission } = useAuth();
  const podeVerCadastro = hasPermission('prepostos.ver');
  const [visao, setVisao] = useState<'comissoes' | 'cadastro'>(() =>
    podeVerCadastro && new URLSearchParams(window.location.search).get('visao') === 'cadastro' ? 'cadastro' : 'comissoes');

  function escolherVisao(nova: 'comissoes' | 'cadastro') {
    setVisao(nova);
    const url = new URL(window.location.href);
    url.searchParams.set('aba', 'vendedores');
    if (nova === 'cadastro') url.searchParams.set('visao', 'cadastro');
    else url.searchParams.delete('visao');
    window.history.replaceState(window.history.state, '', url);
  }

  return <section className='space-y-5' aria-label='Vendedores'>
    {podeVerCadastro && <div role='tablist' aria-label='Visões de vendedores' className='flex gap-2 border-b border-slate-200'>
      {(['comissoes', 'cadastro'] as const).map((item) => <button
        key={item} type='button' role='tab' aria-selected={visao === item}
        onClick={() => escolherVisao(item)}
        className={`min-h-11 border-b-2 px-4 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${visao === item ? 'border-primary text-primary' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900'}`}
      >{item === 'comissoes' ? 'Comissões' : 'Cadastro de externos'}</button>)}
    </div>}
    {visao === 'cadastro' && podeVerCadastro ? <PrepostosCadastro /> : <VendedoresComissoes />}
  </section>;
}

// ─── Tab: Parceiros ───────────────────────────────────────────────────────────

function Parceiros() {
  const [periodo, setPeriodo] = useState<Periodo>({ inicio: currentMonthStart, fim: currentMonthEnd });
  const [parceiros, setParceiros] = useState<Parceiro[]>([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{
    nome_parceiro: string; empresa_parceiro: string; data_pedido: string;
    data_faturamento: string; valor_faturado: number | null; percentual_comissao: string;
    valor_comissao: number | null; status: string;
  }>({
    nome_parceiro: '', empresa_parceiro: '', data_pedido: '',
    data_faturamento: '', valor_faturado: null, percentual_comissao: '50',
    valor_comissao: null, status: 'pendente',
  });
  const [saving, setSaving] = useState(false);
  // Identidade estável do lançamento em criação: o retry depois de um erro
  // reenvia o MESMO uuid, e o servidor devolve o registro já criado em vez de
  // criar um segundo. Renova só depois do sucesso.
  const { uuid: uuidDeCriacao, renovar: renovarUuidDeCriacao } = useUuidDeCriacao();
  const [error, setError] = useState<string | null>(null);

  const { search, setSearch, debouncedSearch } = useBusca();
  const novaRequisicao = useRequisicaoAtual();

  const load = useCallback(() => {
    const atual = novaRequisicao();
    setLoading(true);
    setError(null);
    api.get('/financeiro/parceiros', { params: { data_inicio: periodo.inicio, data_fim: periodo.fim, limit: 100, search: debouncedSearch || undefined } })
      .then((r) => { if (atual()) setParceiros((r.data as { data: Parceiro[] }).data ?? r.data ?? []); })
      .catch(() => { if (atual()) { setParceiros([]); setError('Não foi possível carregar parceiros.'); } })
      .finally(() => { if (atual()) setLoading(false); });
  }, [periodo, debouncedSearch, novaRequisicao]);

  useEffect(() => { load(); }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await api.post('/financeiro/parceiros', {
        uuid: uuidDeCriacao,
        nome_parceiro: form.nome_parceiro,
        empresa_parceiro: form.empresa_parceiro || null,
        data_pedido: form.data_pedido,
        data_faturamento: form.data_faturamento || null,
        valor_faturado: form.valor_faturado === null ? undefined : moneyString(form.valor_faturado),
        percentual_comissao: form.percentual_comissao || '50',
        valor_comissao: moneyString(form.valor_comissao),
        status: form.status,
      });
      renovarUuidDeCriacao();
      setShowForm(false);
      load();
    } catch (requestError) {
      setError(writeErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  const grupos = parceiros.reduce<Record<string, { nome: string; empresa: string | null; total: string; items: Parceiro[] }>>((acc, p) => {
    const key = p.nome_parceiro;
    if (!acc[key]) acc[key] = { nome: p.nome_parceiro, empresa: p.empresa_parceiro, total: '0.00', items: [] };
    acc[key].total = sumMoney([acc[key].total, p.valor_comissao]);
    acc[key].items.push(p);
    return acc;
  }, {});

  return (
    <div className='space-y-5'>
      <FinanceToolbar action={(
        <Can permission='financeiro.editar'>
          <BtnPrimary onClick={() => setShowForm(true)}><Plus className='h-4 w-4' />Novo Lançamento</BtnPrimary>
        </Can>
      )}>
        <FiltroIntervaloDatas value={periodo} onChange={setPeriodo} />
        <BuscaInput value={search} onChange={setSearch} label='Buscar parceiros' />
      </FinanceToolbar>
      <WriteError message={error} />

      {loading ? (
        <div className='py-8 text-center text-sm text-slate-400'>Carregando...</div>
      ) : Object.keys(grupos).length === 0 ? (
        <EmptyState title='Nenhum parceiro no período' description='Ajuste o período ou a busca para consultar outros lançamentos.' />
      ) : (
        Object.values(grupos).map((g) => (
          <div key={g.nome} className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='flex items-center gap-2 font-semibold text-slate-900'>
                <User className='h-4 w-4 text-slate-400' />
                {g.nome}
                {g.empresa && <span className='text-xs font-normal text-slate-400'>({g.empresa})</span>}
              </h3>
              <div className='text-sm font-medium text-teal-700'>Total: {BRL.format(moneyForDisplay(g.total))}</div>
            </div>
            <DataTable<Parceiro>
              columns={[
                { key: 'data', header: 'Data', cell: (p) => <span className='text-slate-500'>{fmtDate(p.data_pedido)}</span> },
                { key: 'cliente', header: 'Cliente', cell: (p) => <span className='text-slate-700'>{p.cliente?.razao_social ?? '—'}</span> },
                {
                  key: 'valor_faturado',
                  header: 'Val. Fat.',
                  className: 'text-right',
                  cell: (p) => <span className='text-slate-900'>{BRL.format(moneyForDisplay(p.valor_faturado))}</span>,
                },
                {
                  key: 'perc',
                  header: '%',
                  className: 'text-right',
                  cell: (p) => <span className='text-slate-500'>{p.percentual_comissao}%</span>,
                },
                {
                  key: 'sua_parte',
                  header: 'Sua Parte',
                  className: 'text-right',
                  cell: (p) => <span className='font-semibold text-teal-700'>{BRL.format(moneyForDisplay(p.valor_comissao))}</span>,
                },
                { key: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
              ]}
              data={g.items}
              emptyTitle='Nenhum lançamento'
              emptyDescription='Este parceiro não tem lançamentos no período selecionado.'
            />
          </div>
        ))
      )}

      {showForm && (
        <Modal title='Novo Lançamento — Parceiro' onClose={() => setShowForm(false)}>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <div className='grid grid-cols-2 gap-3'>
              <Field label='Nome do Parceiro'>
                <input type='text' required value={form.nome_parceiro} onChange={(e) => setForm((p) => ({ ...p, nome_parceiro: e.target.value }))} className={inputCls} />
              </Field>
              <Field label='Empresa do Parceiro'>
                <input type='text' value={form.empresa_parceiro} onChange={(e) => setForm((p) => ({ ...p, empresa_parceiro: e.target.value }))} className={inputCls} />
              </Field>
            </div>
            <div className='grid grid-cols-2 gap-3'>
              <Field label='Data do Pedido'>
                <input type='date' required value={form.data_pedido} onChange={(e) => setForm((p) => ({ ...p, data_pedido: e.target.value }))} className={inputCls} />
              </Field>
              <Field label='Data de Faturamento'>
                <input type='date' value={form.data_faturamento} onChange={(e) => setForm((p) => ({ ...p, data_faturamento: e.target.value }))} className={inputCls} />
              </Field>
            </div>
            <div className='grid grid-cols-2 gap-3'>
              <Field label='Valor Faturado'>
                <InputMoney value={form.valor_faturado} onChange={(val) => {
                  const vc = val !== null
                    ? moneyForDisplay(percentageOf(val, form.percentual_comissao || '50'))
                    : null;
                  setForm((p) => ({ ...p, valor_faturado: val, valor_comissao: vc }));
                }} />
              </Field>
              <Field label='% Comissão'>
                <div className='relative'>
                  <input type='number' aria-label='Percentual de comissão' step='0.01' min='0' max='100' value={form.percentual_comissao}
                    onChange={(e) => {
                      const pc = e.target.value;
                      const vc = form.valor_faturado !== null && pc !== ''
                        ? moneyForDisplay(percentageOf(form.valor_faturado, pc))
                        : null;
                      setForm((p) => ({ ...p, percentual_comissao: pc, valor_comissao: vc }));
                    }} className={`${inputCls} pr-8`} />
                  <span className='absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400 pointer-events-none'>%</span>
                </div>
              </Field>
            </div>
            <Field label='Valor Comissão'>
              <InputMoney value={form.valor_comissao} onChange={(val) => setForm((p) => ({ ...p, valor_comissao: val }))} required />
            </Field>
            <Field label='Status'>
              <select value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))} className={inputCls}>
                <option value='pendente'>Pendente</option>
                <option value='faturado'>Faturado</option>
                <option value='pago'>Pago</option>
              </select>
            </Field>
            <ModalBtns onClose={() => setShowForm(false)} saving={saving} />
          </form>
        </Modal>
      )}
    </div>
  );
}

// ─── Tab: Custos ─────────────────────────────────────────────────────────────

function Custos() {
  const [mes, setMes] = useState(now.getMonth() + 1);
  const [ano, setAno] = useState(now.getFullYear());
  const [fixos, setFixos] = useState<Lancamento[]>([]);
  const [rotativos, setRotativos] = useState<Lancamento[]>([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{ tipo: string; descricao: string; valor: number | null; data: string }>({ tipo: 'Custo Fixo', descricao: '', valor: null, data: '' });
  const [saving, setSaving] = useState(false);
  // Identidade estável do lançamento em criação: o retry depois de um erro
  // reenvia o MESMO uuid, e o servidor devolve o registro já criado em vez de
  // criar um segundo. Renova só depois do sucesso.
  const { uuid: uuidDeCriacao, renovar: renovarUuidDeCriacao } = useUuidDeCriacao();
  const [writeError, setWriteError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      api.get(`/financeiro/lancamentos?tipo=Custo%20Fixo&mes=${mes}&ano=${ano}&limit=100`),
      api.get(`/financeiro/lancamentos?tipo=Custo%20Rotativo&mes=${mes}&ano=${ano}&limit=100`),
    ])
      .then(([r1, r2]) => {
        setFixos((r1.data as { data: Lancamento[] }).data ?? r1.data ?? []);
        setRotativos((r2.data as { data: Lancamento[] }).data ?? r2.data ?? []);
      })
      .catch(() => setWriteError('Não foi possível carregar os custos.'))
      .finally(() => setLoading(false));
  }, [mes, ano]);

  useEffect(() => { load(); }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setWriteError(null);
    try {
      await api.post('/financeiro/lancamentos', {
        uuid: uuidDeCriacao,
        tipo: form.tipo,
        descricao: form.descricao || null,
        valor: moneyString(form.valor),
        data: form.data || null,
      });
      renovarUuidDeCriacao();
      setShowForm(false);
      load();
    } catch (requestError) {
      setWriteError(writeErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(uuid: string, version: number) {
    if (!confirm('Remover este custo?')) return;
    setWriteError(null);
    try {
      await api.delete(`/financeiro/lancamentos/${uuid}`, { params: { version } });
    } catch (error) {
      setWriteError(writeErrorMessage(error));
    } finally {
      load();
    }
  }

  const totalFixo = sumMoney(fixos.map((l) => l.valor));
  const totalRotativo = sumMoney(rotativos.map((l) => l.valor));

  function CustoTable({ items, emptyDescription }: { items: Lancamento[]; emptyDescription: string }) {
    return (
      <DataTable<Lancamento>
        columns={[
          { key: 'descricao', header: 'Descrição', cell: (l) => <span className='text-slate-700'>{l.descricao ?? '—'}</span> },
          { key: 'data', header: 'Data', cell: (l) => <span className='text-slate-500'>{fmtDate(l.data)}</span> },
          {
            key: 'valor',
            header: 'Valor',
            className: 'text-right',
            cell: (l) => <span className='font-semibold text-slate-900'>{BRL.format(moneyForDisplay(l.valor))}</span>,
          },
          {
            key: 'acoes',
            header: '',
            className: 'w-10 text-right',
            cell: (l) => (
              <button aria-label={`Remover custo ${l.descricao ?? ''}`} onClick={() => handleDelete(l.uuid, l.version)} className='inline-flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'>
                <Trash2 className='h-4 w-4' />
              </button>
            ),
          },
        ]}
        data={items}
        emptyTitle='Nenhum custo cadastrado'
        emptyDescription={emptyDescription}
      />
    );
  }

  return (
    <div className='space-y-5'>
      <FinanceToolbar action={(
        <Can permission='financeiro.editar'>
          <BtnPrimary onClick={() => setShowForm(true)}><Plus className='h-4 w-4' />Novo Custo</BtnPrimary>
        </Can>
      )}>
        <FiltroMesAno mes={mes} setMes={setMes} ano={ano} setAno={setAno} />
      </FinanceToolbar>

      <WriteError message={writeError} />

      {loading ? (
        <div className='py-8 text-center text-sm text-slate-400'>Carregando...</div>
      ) : (
        <>
          <div className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='flex items-center gap-2 font-semibold text-slate-900'>
                <Pin className='h-4 w-4 text-slate-400' />
                Custo Fixo
              </h3>
              <span className='text-sm font-medium text-red-600'>Total: {BRL.format(moneyForDisplay(totalFixo))}</span>
            </div>
            <CustoTable items={fixos} emptyDescription='Nenhum custo fixo cadastrado.' />
          </div>

          <div className='space-y-2'>
            <div className='flex items-center justify-between'>
              <h3 className='flex items-center gap-2 font-semibold text-slate-900'>
                <RefreshCw className='h-4 w-4 text-slate-400' />
                Custo Rotativo
              </h3>
              <span className='text-sm font-medium text-orange-600'>Total: {BRL.format(moneyForDisplay(totalRotativo))}</span>
            </div>
            <CustoTable items={rotativos} emptyDescription='Nenhum custo rotativo no mês.' />
          </div>

          <div className='rounded-xl bg-slate-50 border border-slate-200 px-5 py-3 text-sm font-medium text-slate-700'>
            Total Custos do Mês: <span className='font-bold text-red-600'>{BRL.format(moneyForDisplay(sumMoney([totalFixo, totalRotativo])))}</span>
            <span className='ml-2 text-xs text-slate-400'>(alimenta Fluxo de Caixa)</span>
          </div>
        </>
      )}

      {showForm && (
        <Modal title='Novo Custo' onClose={() => setShowForm(false)}>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <Field label='Tipo'>
              <select value={form.tipo} onChange={(e) => setForm((p) => ({ ...p, tipo: e.target.value }))} className={inputCls}>
                <option value='Custo Fixo'>Custo Fixo</option>
                <option value='Custo Rotativo'>Custo Rotativo</option>
              </select>
            </Field>
            <Field label='Descrição'>
              <input type='text' required value={form.descricao} onChange={(e) => setForm((p) => ({ ...p, descricao: e.target.value }))} className={inputCls} />
            </Field>
            <Field label='Valor (R$)'>
              <InputMoney value={form.valor} onChange={(val) => setForm((p) => ({ ...p, valor: val }))} required />
            </Field>
            <Field label='Data'>
              <input type='date' value={form.data} onChange={(e) => setForm((p) => ({ ...p, data: e.target.value }))} className={inputCls} />
            </Field>
            <ModalBtns onClose={() => setShowForm(false)} saving={saving} />
          </form>
        </Modal>
      )}
    </div>
  );
}

// ─── Tab: Inadimplência ───────────────────────────────────────────────────────

function InadimplenciaTab() {
  const [items, setItems] = useState<Inadimplencia[]>([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<{ empresa_devedora: string; valor_aberto: number | null; observacao: string }>({ empresa_devedora: '', valor_aberto: null, observacao: '' });
  const [saving, setSaving] = useState(false);
  // Identidade estável do lançamento em criação: o retry depois de um erro
  // reenvia o MESMO uuid, e o servidor devolve o registro já criado em vez de
  // criar um segundo. Renova só depois do sucesso.
  const { uuid: uuidDeCriacao, renovar: renovarUuidDeCriacao } = useUuidDeCriacao();
  const [writeError, setWriteError] = useState<string | null>(null);

  const { search, setSearch, debouncedSearch } = useBusca();
  const novaRequisicao = useRequisicaoAtual();

  const load = useCallback(() => {
    const atual = novaRequisicao();
    setLoading(true);
    setWriteError(null);
    api.get('/financeiro/inadimplencia', { params: { limit: 100, search: debouncedSearch || undefined } })
      .then((r) => { if (atual()) setItems((r.data as { data: Inadimplencia[] }).data ?? r.data ?? []); })
      .catch(() => { if (atual()) { setItems([]); setWriteError('Não foi possível carregar a inadimplência.'); } })
      .finally(() => { if (atual()) setLoading(false); });
  }, [debouncedSearch, novaRequisicao]);

  useEffect(() => { load(); }, [load]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setWriteError(null);
    try {
      await api.post('/financeiro/inadimplencia', {
        uuid: uuidDeCriacao,
        empresa_devedora: form.empresa_devedora,
        valor_aberto: moneyString(form.valor_aberto),
        observacao: form.observacao || null,
      });
      renovarUuidDeCriacao();
      setShowForm(false);
      setForm({ empresa_devedora: '', valor_aberto: null, observacao: '' });
      load();
    } catch (requestError) {
      setWriteError(writeErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(uuid: string, version: number) {
    if (!confirm('Remover este registro?')) return;
    setWriteError(null);
    try {
      await api.delete(`/financeiro/inadimplencia/${uuid}`, { params: { version } });
    } catch (error) {
      setWriteError(writeErrorMessage(error));
    } finally {
      load();
    }
  }

  const total = sumMoney(items.map((i) => i.valor_aberto));

  return (
    <div className='space-y-5'>
      <FinanceToolbar action={(
        <BtnPrimary onClick={() => setShowForm(true)}><Plus className='h-4 w-4' />Registrar</BtnPrimary>
      )}>
        <BuscaInput value={search} onChange={setSearch} label='Buscar inadimplência' />
        {items.length > 0 && (
          <span className='flex min-h-11 items-center text-sm font-medium text-red-600 xl:shrink-0'>
            {debouncedSearch ? 'Total em aberto na busca' : 'Total em aberto'}: {BRL.format(moneyForDisplay(total))}
          </span>
        )}
      </FinanceToolbar>

      <WriteError message={writeError} />

      {loading ? (
        <div className='py-8 text-center text-sm text-slate-400'>Carregando...</div>
      ) : items.length === 0 && debouncedSearch ? (
        <div className='rounded-xl bg-white border border-slate-100 shadow-sm py-14 text-center'>
          <p className='text-slate-600 font-medium'>Nenhum registro encontrado para a busca.</p>
        </div>
      ) : items.length === 0 ? (
        <div className='rounded-xl bg-white border border-slate-100 shadow-sm py-14 text-center'>
          <CheckCircle2 className='mx-auto mb-3 h-8 w-8 text-teal-500' />
          <p className='text-slate-600 font-medium'>Nenhum registro de inadimplência. Parabéns!</p>
        </div>
      ) : (
        <DataTable<Inadimplencia>
          columns={[
            { key: 'cliente', header: 'Cliente', cell: (i) => <span className='text-slate-700'>{i.cliente?.razao_social ?? '—'}</span> },
            { key: 'empresa', header: 'Empresa Devedora', cell: (i) => <span className='text-slate-700'>{i.empresa_devedora ?? '—'}</span> },
            {
              key: 'valor',
              header: 'Valor Aberto',
              className: 'text-right',
              cell: (i) => <span className='font-semibold text-red-600'>{BRL.format(moneyForDisplay(i.valor_aberto))}</span>,
            },
            {
              key: 'observacao',
              header: 'Observação',
              className: 'max-w-xs truncate',
              cell: (i) => <span className='text-slate-500'>{i.observacao ?? '—'}</span>,
            },
            {
              key: 'acoes',
              header: '',
              className: 'w-10 text-right',
              cell: (i) => (
                <button aria-label={`Remover inadimplência de ${i.empresa_devedora ?? 'cliente'}`} onClick={() => handleDelete(i.uuid, i.version)} className='inline-flex h-11 w-11 items-center justify-center rounded text-slate-500 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'>
                  <Trash2 className='h-4 w-4' />
                </button>
              ),
            },
          ]}
          data={items}
        />
      )}

      {showForm && (
        <Modal title='Registrar Inadimplência' onClose={() => setShowForm(false)}>
          <form onSubmit={handleSubmit} className='space-y-4'>
            <Field label='Empresa Devedora'>
              <input type='text' required value={form.empresa_devedora} onChange={(e) => setForm((p) => ({ ...p, empresa_devedora: e.target.value }))} className={inputCls} />
            </Field>
            <Field label='Valor em Aberto (R$)'>
              <InputMoney value={form.valor_aberto} onChange={(val) => setForm((p) => ({ ...p, valor_aberto: val }))} required />
            </Field>
            <Field label='Observação'>
              <textarea value={form.observacao} onChange={(e) => setForm((p) => ({ ...p, observacao: e.target.value }))} rows={3} className={`${inputCls} resize-none`} />
            </Field>
            <ModalBtns onClose={() => setShowForm(false)} saving={saving} />
          </form>
        </Modal>
      )}
    </div>
  );
}

// ─── Página principal ─────────────────────────────────────────────────────────

type Tab = 'fluxo-caixa' | 'faturados' | 'empresas' | 'parceiros' | 'comissao' | 'vendedores' | 'custos' | 'inadimplencia';

const TABS: { id: Tab; label: string; permission?: string }[] = [
  { id: 'fluxo-caixa', label: 'Fluxo de Caixa' },
  { id: 'faturados', label: 'Faturados' },
  { id: 'empresas', label: 'Empresas' },
  { id: 'parceiros', label: 'Parceiros' },
  { id: 'comissao', label: 'Comissão' },
  { id: 'vendedores', label: 'Vendedores', permission: 'financeiro.ver' },
  { id: 'custos', label: 'Custos' },
  { id: 'inadimplencia', label: 'Inadimplência' },
];

/** `?aba=vendedores` abre direto na aba (o antigo /prepostos redireciona para cá). */
function abaInicial(): Tab {
  const aba = new URLSearchParams(window.location.search).get('aba');
  return TABS.some((t) => t.id === aba) ? (aba as Tab) : 'fluxo-caixa';
}

export default function Financeiro() {
  const { hasPermission } = useAuth();
  const tabs = TABS.filter((t) => !t.permission || hasPermission(t.permission));
  const [escolhida, setTab] = useState<Tab>(abaInicial);
  const tab = tabs.some((t) => t.id === escolhida) ? escolhida : 'fluxo-caixa';
  // No celular a faixa de abas rola; aberta por link (`?aba=vendedores`), a aba ativa ficava fora de vista.
  const abaAtivaRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { abaAtivaRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [tab]);

  function escolherAba(nova: Tab) {
    setTab(nova);
    const url = new URL(window.location.href);
    url.searchParams.set('aba', nova);
    if (nova !== 'vendedores') url.searchParams.delete('visao');
    window.history.replaceState(window.history.state, '', url);
  }

  return (
    <div className='space-y-5'>
      {/* Tabs navigation */}
      <div className='flex overflow-x-auto border-b border-slate-200'>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={tab === t.id ? abaAtivaRef : undefined}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => escolherAba(t.id)}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
              tab === t.id
                ? 'border-primary text-primary'
                : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Conteúdo da tab ativa */}
      {tab === 'fluxo-caixa' && <FluxoCaixa />}
      {tab === 'faturados' && <Faturados />}
      {tab === 'empresas' && <Empresas />}
      {tab === 'parceiros' && <Parceiros />}
      {tab === 'comissao' && <ComissaoAlune />}
      {tab === 'vendedores' && <Vendedores />}
      {tab === 'custos' && <Custos />}
      {tab === 'inadimplencia' && <InadimplenciaTab />}
    </div>
  );
}
