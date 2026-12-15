import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { PrepostoVenda } from '@/services/prepostos.service';
import { totaisDoRelatorio } from '@/lib/comissaoVendedorRelatorio';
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
  // Vendedor à esquerda (altura das duas linhas); período e local/data empilhados à direita.
  infoGrid: { flexDirection: 'row', borderWidth: 0.5, borderColor: '#94a3b8', marginBottom: 10 },
  infoCol: { width: '50%' },
  field: { flexGrow: 1, flexDirection: 'row', borderRightWidth: 0.5, borderBottomWidth: 0.5, borderColor: '#94a3b8' },
  fieldLabel: { width: 62, flexShrink: 0, backgroundColor: '#f1f5f9', borderRightWidth: 0.5, borderRightColor: '#94a3b8', padding: 3, fontFamily: 'Helvetica-Bold', fontSize: 6, color: '#334155' },
  fieldValue: { flex: 1, padding: 3, fontSize: 7.5 },
  // Nome do vendedor é o dado principal do demonstrativo: maior e em negrito,
  // centralizado na altura das duas linhas da coluna da direita.
  vendedorValue: { flex: 1, padding: 3, justifyContent: 'center', fontSize: 11, fontFamily: 'Helvetica-Bold', color: '#0D2B2B' },
  tableHeader: { flexDirection: 'row', backgroundColor: '#176b62', color: '#ffffff', paddingVertical: 5, fontFamily: 'Helvetica-Bold', fontSize: 6.5 },
  row: { flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 0.5, borderBottomColor: '#e2e8f0' },
  rowAlt: { backgroundColor: '#f8fafc' },
  totalRow: { flexDirection: 'row', paddingVertical: 5, borderTopWidth: 1.2, borderTopColor: '#2A9D8F', fontFamily: 'Helvetica-Bold', color: '#0D2B2B' },
  cell: { paddingHorizontal: 3 },
  right: { textAlign: 'right' },
  bold: { fontFamily: 'Helvetica-Bold' },
  // Mesmo quadro do "Valor do pedido" no papel do pedido.
  totalBox: { marginTop: 12, marginLeft: '55%', width: '45%', borderWidth: 0.7, borderColor: '#94a3b8', padding: 8 },
  totalLine: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1.2, borderTopColor: '#2A9D8F', paddingTop: 6, fontSize: 11, fontFamily: 'Helvetica-Bold', color: '#0D2B2B' },
  signatures: { marginTop: 56 },
  signatureRow: { flexDirection: 'row', justifyContent: 'space-between' },
  signature: { width: '44%', borderTopWidth: 0.8, borderTopColor: '#1f2937', paddingTop: 4, alignItems: 'center' },
  signatureName: { fontFamily: 'Helvetica-Bold', fontSize: 8, textAlign: 'center' },
  signatureRole: { marginTop: 1, fontSize: 6.5, color: '#64748b' },
});

// Larguras somam 100%. % COMISSÃO não desce de 9%: abaixo disso o cabeçalho hifeniza ("COMIS-SÃO").
const COLS = { fornecedor: '22%', cliente: '26%', data: '11%', valor: '15%', perc: '9%', comissao: '17%' } as const;

// eslint-disable-next-line react-refresh/only-export-components
export const comissaoVendedorPdfColunas = COLS;

/**
 * Data e hora da emissão sempre no horário de Brasília, qualquer que seja o
 * fuso do computador que gera o papel.
 */
const FUSO_BRASILIA = 'America/Sao_Paulo';
const dataBrasilia = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: FUSO_BRASILIA });
const horaBrasilia = (d: Date, segundos = false) => d.toLocaleTimeString('pt-BR', {
  timeZone: FUSO_BRASILIA, hour: '2-digit', minute: '2-digit', ...(segundos ? { second: '2-digit' } : {}),
});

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
  linhas: PrepostoVenda[];
  emitidoEm: Date;
}

export function ComissaoVendedorPdf({ vendedor, inicio, fim, linhas, emitidoEm }: ComissaoVendedorPdfProps) {
  const totais = totaisDoRelatorio(linhas);
  const w = (key: keyof typeof COLS) => ({ width: COLS[key] });
  const periodo = `${data(inicio)} a ${data(fim)}`;
  const dataHora = `${dataBrasilia(emitidoEm)} às ${horaBrasilia(emitidoEm)}`;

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
        <Text>Emitido em {dataBrasilia(emitidoEm)}, {horaBrasilia(emitidoEm, true)}</Text>
      </View>

      <View style={styles.infoGrid}>
        <View style={styles.infoCol}>
          <View style={styles.field}><Text style={styles.fieldLabel}>VENDEDOR</Text><View style={styles.vendedorValue}><Text>{vendedor}</Text></View></View>
        </View>
        <View style={styles.infoCol}>
          <View style={styles.field}><Text style={styles.fieldLabel}>PERÍODO</Text><Text style={styles.fieldValue}>{periodo}</Text></View>
          <View style={styles.field}><Text style={styles.fieldLabel}>DATA E HORA</Text><Text style={styles.fieldValue}>{dataHora}</Text></View>
        </View>
      </View>

      <View style={styles.tableHeader} fixed>
        <Text style={[styles.cell, w('fornecedor')]}>FORNECEDOR</Text>
        <Text style={[styles.cell, w('cliente')]}>CLIENTE</Text>
        <Text style={[styles.cell, w('data')]}>DATA NF</Text>
        <Text style={[styles.cell, styles.right, w('valor')]}>VALOR NF</Text>
        <Text style={[styles.cell, styles.right, w('perc')]}>% COMISSÃO</Text>
        <Text style={[styles.cell, styles.right, w('comissao')]}>COMISSÃO</Text>
      </View>
      {linhas.map((linha, index) => <View key={linha.uuid} style={index % 2 === 1 ? [styles.row, styles.rowAlt] : styles.row} wrap={false}>
        <Text style={[styles.cell, w('fornecedor')]}>{texto(linha.pedido.fornecedor)}</Text>
        <Text style={[styles.cell, w('cliente')]}>{texto(linha.pedido.cliente)}</Text>
        <Text style={[styles.cell, w('data')]}>{data(linha.data_faturamento)}</Text>
        <Text style={[styles.cell, styles.right, w('valor')]}>{brl(linha.valor_faturado)}</Text>
        <Text style={[styles.cell, styles.right, w('perc')]}>{perc(linha.perc_comissao)}</Text>
        <Text style={[styles.cell, styles.right, styles.bold, w('comissao')]}>{brl(linha.valor_comissao)}</Text>
      </View>)}
      <View style={styles.totalRow} wrap={false}>
        <Text style={[styles.cell, { width: '59%' }]}>TOTAL ({linhas.length} {linhas.length === 1 ? 'nota' : 'notas'})</Text>
        <Text style={[styles.cell, styles.right, w('valor')]}>{brl(totais.valorNotas)}</Text>
      </View>

      {/* A comissão total aparece só aqui, para não repetir a mesma soma na linha TOTAL. */}
      <View style={styles.totalBox} wrap={false}>
        <View style={styles.totalLine}><Text>Valor total</Text><Text>{brl(totais.comissao)}</Text></View>
      </View>

      <View style={styles.signatures} wrap={false}>
        <View style={styles.signatureRow}>
          <View style={styles.signature}><Text style={styles.signatureName}>Renowa Representações</Text><Text style={styles.signatureRole}>Empresa</Text></View>
          <View style={styles.signature}><Text style={styles.signatureName}>{vendedor}</Text><Text style={styles.signatureRole}>Vendedor</Text></View>
        </View>
      </View>
    </Page>
  </Document>;
}
