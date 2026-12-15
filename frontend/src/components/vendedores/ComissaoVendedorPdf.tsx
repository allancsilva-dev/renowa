import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { PrepostoVenda, SituacaoVenda } from '@/services/prepostos.service';
import { SITUACAO_VENDA_LABEL, totaisDoRelatorio } from '@/lib/comissaoVendedorRelatorio';
import logoRenowa from '@/assets/logo-renowa.png';

/**
 * Papel do demonstrativo de comissão: A4 em pé, mesma faixa e rodapé do papel
 * do pedido. As colunas seguem a ordem que o cliente pediu e o bloco de
 * assinaturas nunca se parte entre páginas.
 */

const styles = StyleSheet.create({
  page: { paddingTop: 80, paddingBottom: 38, paddingHorizontal: 24, fontFamily: 'Helvetica', fontSize: 8, color: '#1f2937' },
  header: { position: 'absolute', top: 20, left: 24, right: 24, height: 54, borderBottomWidth: 1.5, borderBottomColor: '#2A9D8F', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  logo: { width: 104, height: 40, objectFit: 'contain', objectPosition: 'left center' },
  headerInfo: { flex: 1, marginLeft: 16, alignItems: 'flex-end' },
  headerTitle: { fontSize: 11, fontFamily: 'Helvetica-Bold', color: '#0D2B2B' },
  headerSub: { marginTop: 3, fontSize: 8.5, fontFamily: 'Helvetica-Bold', color: '#0D2B2B', textAlign: 'right' },
  footer: { position: 'absolute', bottom: 16, left: 24, right: 24, paddingTop: 5, borderTopWidth: 0.5, borderTopColor: '#cbd5e1', flexDirection: 'row', justifyContent: 'space-between', color: '#64748b', fontSize: 6 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', borderWidth: 0.5, borderColor: '#94a3b8', marginBottom: 4 },
  field: { width: '50%', flexDirection: 'row', borderRightWidth: 0.5, borderBottomWidth: 0.5, borderColor: '#94a3b8' },
  fieldWide: { width: '100%' },
  fieldLabel: { width: 62, flexShrink: 0, backgroundColor: '#f1f5f9', borderRightWidth: 0.5, borderRightColor: '#94a3b8', padding: 3, fontFamily: 'Helvetica-Bold', fontSize: 6, color: '#334155' },
  fieldValue: { flex: 1, padding: 3, fontSize: 7.5 },
  note: { marginBottom: 10, fontSize: 6.5, color: '#64748b' },
  tableHeader: { flexDirection: 'row', backgroundColor: '#176b62', color: '#ffffff', paddingVertical: 5, fontFamily: 'Helvetica-Bold', fontSize: 6.5 },
  row: { flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: '#e2e8f0' },
  rowAlt: { backgroundColor: '#f8fafc' },
  totalRow: { flexDirection: 'row', paddingVertical: 5, borderTopWidth: 1.2, borderTopColor: '#2A9D8F', fontFamily: 'Helvetica-Bold', color: '#0D2B2B' },
  cell: { paddingHorizontal: 3 },
  right: { textAlign: 'right' },
  bold: { fontFamily: 'Helvetica-Bold' },
  breakdown: { marginTop: 10, marginLeft: '55%', width: '45%', borderWidth: 0.7, borderColor: '#94a3b8', padding: 7 },
  breakdownLine: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  signatures: { marginTop: 36 },
  place: { marginBottom: 40, fontSize: 8 },
  signatureRow: { flexDirection: 'row', justifyContent: 'space-between' },
  signature: { width: '44%', borderTopWidth: 0.8, borderTopColor: '#1f2937', paddingTop: 4, alignItems: 'center' },
  signatureName: { fontFamily: 'Helvetica-Bold', fontSize: 8, textAlign: 'center' },
  signatureRole: { marginTop: 1, fontSize: 6.5, color: '#64748b' },
});

// Larguras somam 100% em cada layout; "Situação" só entra com status "Todos".
const COLS_BASE = { fornecedor: '22%', cliente: '26%', data: '11%', situacao: '0%', valor: '15%', perc: '9%', comissao: '17%' } as const;
// 9% e não 8% para % COMISSÃO: em 8% o cabeçalho hifeniza ("COMIS-SÃO"); o 1% saiu de Cliente.
const COLS_TODOS = { fornecedor: '19%', cliente: '21%', data: '10%', situacao: '11%', valor: '14%', perc: '9%', comissao: '16%' } as const;

// eslint-disable-next-line react-refresh/only-export-components
export const comissaoVendedorPdfColunas = { COLS_BASE, COLS_TODOS };

// Intl usa espaço não separável depois de "R$"; troca por espaço comum para a fonte padrão do PDF.
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (value: string) => BRL.format(Number(value)).replace(/\u00a0/g, ' ');
const perc = (value: string) => `${Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;
const data = (value: string | null) => (value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : '—');
const texto = (value: string | null | undefined) => value?.trim() || '—';

export interface ComissaoVendedorPdfProps {
  vendedor: string;
  inicio: string;
  fim: string;
  status: '' | SituacaoVenda;
  fornecedor?: string;
  busca?: string;
  linhas: PrepostoVenda[];
  emitidoEm: Date;
}

export function ComissaoVendedorPdf({ vendedor, inicio, fim, status, fornecedor, busca, linhas, emitidoEm }: ComissaoVendedorPdfProps) {
  const totais = totaisDoRelatorio(linhas);
  const todos = status === '';
  const cols = todos ? COLS_TODOS : COLS_BASE;
  const w = (key: keyof typeof cols) => ({ width: cols[key] });
  const periodo = `${data(inicio)} a ${data(fim)}`;

  return <Document title={`Demonstrativo de comissão — ${vendedor}`} author='Renowa Representações'>
    <Page size='A4' orientation='portrait' style={styles.page} wrap>
      <View style={styles.header} fixed>
        <Image src={logoRenowa} style={styles.logo} />
        <View style={styles.headerInfo}>
          <Text style={styles.headerTitle}>DEMONSTRATIVO DE COMISSÃO</Text>
          <Text style={styles.headerSub}>{vendedor} · {periodo}</Text>
        </View>
      </View>
      <View style={styles.footer} fixed>
        <Text>Demonstrativo de comissão · Renowa Representações — Documento não fiscal</Text>
        <Text render={({ pageNumber, totalPages }) => `Página ${pageNumber} de ${totalPages}`} />
        <Text>Emitido em {emitidoEm.toLocaleString('pt-BR')}</Text>
      </View>

      <View style={styles.infoGrid}>
        <View style={styles.field}><Text style={styles.fieldLabel}>VENDEDOR</Text><Text style={styles.fieldValue}>{vendedor}</Text></View>
        <View style={styles.field}><Text style={styles.fieldLabel}>PERÍODO</Text><Text style={styles.fieldValue}>{periodo}</Text></View>
        <View style={styles.field}><Text style={styles.fieldLabel}>STATUS</Text><Text style={styles.fieldValue}>{todos ? 'Todos' : SITUACAO_VENDA_LABEL[status]}</Text></View>
        <View style={styles.field}><Text style={styles.fieldLabel}>FORNECEDOR</Text><Text style={styles.fieldValue}>{fornecedor || 'Todos'}</Text></View>
        {busca && <View style={[styles.field, styles.fieldWide]}><Text style={styles.fieldLabel}>BUSCA</Text><Text style={styles.fieldValue}>{busca}</Text></View>}
      </View>
      <Text style={styles.note}>Aguardando empresa entra pelo mês da NF; liberada e paga, pelo mês em que a empresa recebeu a comissão.</Text>

      <View style={styles.tableHeader} fixed>
        <Text style={[styles.cell, w('fornecedor')]}>FORNECEDOR</Text>
        <Text style={[styles.cell, w('cliente')]}>CLIENTE</Text>
        <Text style={[styles.cell, w('data')]}>DATA NF</Text>
        {todos && <Text style={[styles.cell, w('situacao')]}>SITUAÇÃO</Text>}
        <Text style={[styles.cell, styles.right, w('valor')]}>VALOR NF</Text>
        <Text style={[styles.cell, styles.right, w('perc')]}>% COMISSÃO</Text>
        <Text style={[styles.cell, styles.right, w('comissao')]}>COMISSÃO</Text>
      </View>
      {linhas.map((linha, index) => <View key={linha.uuid} style={index % 2 === 1 ? [styles.row, styles.rowAlt] : styles.row} wrap={false}>
        <Text style={[styles.cell, w('fornecedor')]}>{texto(linha.pedido.fornecedor)}</Text>
        <Text style={[styles.cell, w('cliente')]}>{texto(linha.pedido.cliente)}</Text>
        <Text style={[styles.cell, w('data')]}>{data(linha.data_faturamento)}</Text>
        {todos && <Text style={[styles.cell, w('situacao')]}>{SITUACAO_VENDA_LABEL[linha.situacao]}</Text>}
        <Text style={[styles.cell, styles.right, w('valor')]}>{brl(linha.valor_faturado)}</Text>
        <Text style={[styles.cell, styles.right, w('perc')]}>{perc(linha.perc_comissao)}</Text>
        <Text style={[styles.cell, styles.right, styles.bold, w('comissao')]}>{brl(linha.valor_comissao)}</Text>
      </View>)}
      <View style={styles.totalRow} wrap={false}>
        <Text style={[styles.cell, { width: `${100 - Number.parseFloat(cols.valor) - Number.parseFloat(cols.perc) - Number.parseFloat(cols.comissao)}%` }]}>TOTAL ({linhas.length} {linhas.length === 1 ? 'nota' : 'notas'})</Text>
        <Text style={[styles.cell, styles.right, w('valor')]}>{brl(totais.valorNotas)}</Text>
        <Text style={[styles.cell, w('perc')]} />
        <Text style={[styles.cell, styles.right, w('comissao')]}>{brl(totais.comissao)}</Text>
      </View>

      {todos && <View style={styles.breakdown} wrap={false}>
        {(['aguardando', 'liberada', 'pago'] as const).map((situacao) => <View key={situacao} style={styles.breakdownLine}>
          <Text>{SITUACAO_VENDA_LABEL[situacao]}</Text><Text>{brl(totais.porSituacao[situacao])}</Text>
        </View>)}
      </View>}

      <View style={styles.signatures} wrap={false}>
        <Text style={styles.place}>Local e data: ______________________________________________</Text>
        <View style={styles.signatureRow}>
          <View style={styles.signature}><Text style={styles.signatureName}>Renowa Representações</Text><Text style={styles.signatureRole}>Empresa</Text></View>
          <View style={styles.signature}><Text style={styles.signatureName}>{vendedor}</Text><Text style={styles.signatureRole}>Vendedor</Text></View>
        </View>
      </View>
    </Page>
  </Document>;
}
