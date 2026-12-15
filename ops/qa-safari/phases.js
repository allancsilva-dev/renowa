/* Fases do roteiro. Injetado depois de qa.js. */
(function () {
  var Q = window.QA;
  if (!Q) return 'qa.js não carregado';
  var st = Q.st, P = Q.phases;
  var sleep = Q.sleep, go = Q.go, ok = Q.ok, note = Q.note, api = Q.api, all = Q.all;
  var fillAll = Q.fillComplete, btn = Q.btnByText, waitFor = Q.waitFor, settle = Q.settle;
  var S = Q.STAMP;

  function num(v) { return v == null ? 0 : Number(v); }
  function round2(v) { return Math.round(v * 100) / 100; }
  function near(a, b, tol) { return Math.abs(num(a) - num(b)) <= (tol == null ? 0.02 : tol); }
  function screenNums() {
    /* todos os números em formato pt-BR visíveis na tela */
    var t = Q.bodyText(), out = [], re = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g, m;
    while ((m = re.exec(t))) out.push(Number(m[0].replace(/\./g, '').replace(',', '.')));
    return out;
  }
  function hasScreenNum(v) { return screenNums().some(function (x) { return near(x, v, 0.02); }); }

  async function screen(path, nome) {
    var arrived = await go(path);
    ok('tela ' + nome + ' (' + path + ') abriu', arrived, location.pathname);
    var e = Q.screenErrors();
    ok('tela ' + nome + ' sem mensagem de erro', !e, e || '');
    var len = Q.bodyText().length;
    ok('tela ' + nome + ' renderizou conteúdo', len > 250, len + ' chars');
    return { path: path, chars: len, erro: e };
  }

  /* ---------------- P0 — baseline ---------------- */
  P.p0 = async function () {
    var me = await api('GET', '/auth/me');
    ok('sessão ativa em /auth/me', me.status === 200, me.status + ' ' + JSON.stringify(me.body && me.body.data && me.body.data.email));
    var h = await api('GET', '/health');
    ok('backend saudável', h.status === 200, h.status);
    st.ids.user = me.body && me.body.data;
    /* Modal de Novidades abre sozinho após atualização e seria pego por
       `Q.dlg()` nas fases seguintes. Fecha aqui, uma vez por rodada. */
    var rn = await api('GET', '/users/me/release-notes');
    ok('estado de novidades responde', rn.status === 200, rn.status + ' ' + JSON.stringify(rn.body && rn.body.data));
    var novidades = await waitFor(function () { return document.querySelector('dialog[open] [data-release-notes]'); }, 3000);
    if (novidades) {
      var entendi = btn(/^Entendi$/);
      if (entendi) entendi.click();
      var fechou = await waitFor(function () { return !document.querySelector('dialog[open] [data-release-notes]'); }, 3000);
      ok('modal de novidades fechado antes das fases', !!fechou);
    } else {
      note('info', 'modal de novidades não estava aberto');
    }
    Q.flush();
    return { stamp: S, email: st.ids.user && st.ids.user.email, roles: st.ids.user && st.ids.user.roles };
  };

  /* ---------------- P1 — transportadora (dialog) ---------------- */
  P.p1 = async function () {
    await screen('/transporte', 'Transporte');
    var nova = btn(/Nova Transportadora/i);
    if (!ok('botão "Nova Transportadora" existe', !!nova)) return 'sem botão';
    nova.click();
    var dlg = await waitFor(function () { return Q.dlg(); }, 6000);
    ok('dialog de transportadora abriu', !!dlg);
    var root = dlg || document;
    var rep = await fillAll(root, { tag: 'transportadora' });
    ok('campos da transportadora preenchidos', rep.length >= 3, rep.length + ' campos');
    ok('nenhum campo ficou vazio (transportadora)', Q.emptyControls(root).length === 0, Q.emptyControls(root).join(', '));
    var s = await Q.submitForm(root);
    ok('submit da transportadora clicou', s.ok, s.why || '');
    await sleep(900); await settle();
    var achou = await waitFor(function () { return Q.bodyText().indexOf(S) >= 0; }, 8000);
    ok('transportadora aparece na lista', !!achou, Q.bodyText().indexOf(S));
    var lista = await api('GET', '/transportadoras?search=' + S);
    var row = lista.body && lista.body.data && lista.body.data[0];
    ok('transportadora persistida na API', !!row, lista.status);
    if (row) { st.ids.transportadora = row.uuid; Q.flush(); }
    var e = Q.screenErrors();
    ok('transporte sem erro após criar', !e, e || '');
    return { uuid: st.ids.transportadora, campos: rep.length };
  };

  /* ---------------- P2 — fornecedor ---------------- */
  P.p2 = async function () {
    await screen('/fornecedores', 'Fornecedores');
    await screen('/fornecedores/novo', 'Fornecedor — novo');
    var rep = await fillAll(document, { tag: 'fornecedor' });
    ok('campos do fornecedor preenchidos', rep.length >= 8, rep.length + ' campos');
    var vazios = Q.emptyControls(document);
    ok('nenhum campo ficou vazio (fornecedor)', vazios.length === 0, vazios.join(', '));
    var s = await Q.submitForm(document);
    ok('submit do fornecedor clicou', s.ok, s.why || '');
    await waitFor(function () { return location.pathname === '/fornecedores'; }, 9000);
    ok('voltou para a lista após salvar fornecedor', location.pathname === '/fornecedores', location.pathname);
    var l = await api('GET', '/fornecedores?search=' + S);
    var row = l.body && l.body.data && l.body.data[0];
    ok('fornecedor persistido na API', !!row, l.status);
    if (row) { st.ids.fornecedor = row.uuid; st.ids.fornecedorNome = row.razao_social; Q.flush(); }
    ok('CNPJ salvo com dígito válido', !!(row && row.cnpj), row && row.cnpj);
    return { uuid: st.ids.fornecedor, campos: rep.length, vazios: vazios };
  };

  /* ---------------- P3 — produto ---------------- */
  P.p3 = async function () {
    await screen('/produtos', 'Produtos');
    await screen('/produtos/novo', 'Produto — novo');
    var rep = await fillAll(document, { tag: 'produto', comboQuery: S });
    ok('campos do produto preenchidos', rep.length >= 4, rep.length + ' campos');
    var combo = rep.filter(function (r) { return r.tipo === 'combobox'; })[0];
    ok('combobox de fornecedor resolveu opção', !combo || !!combo.valor, combo && (combo.valor || combo.erro));
    var vazios = Q.emptyControls(document);
    ok('nenhum campo ficou vazio (produto)', vazios.length === 0, vazios.join(', '));
    var s = await Q.submitForm(document);
    ok('submit do produto clicou', s.ok, s.why || '');
    await waitFor(function () { return location.pathname === '/produtos'; }, 9000);
    var l = await api('GET', '/produtos?search=' + S);
    var row = l.body && l.body.data && l.body.data[0];
    ok('produto persistido na API', !!row, l.status + ' ' + (l.body && l.body.data && l.body.data.length));
    if (row) { st.ids.produto = row.uuid; Q.flush(); }
    ok('produto guardou preço base', !!(row && row.preco_base != null), row && row.preco_base);
    st.ids.produtoCodigo = row && row.codigo; Q.flush();
    return { uuid: st.ids.produto, campos: rep.length, codigo: st.ids.produtoCodigo, vazios: vazios };
  };

  /* ---------------- P3b — foto do produto no catálogo ---------------- */
  /*
   * Substitui a antiga p7b, que anexava foto ao PEDIDO — modelo removido na
   * 0040 (rota `/pedidos/:uuid/fotos` e rádio "Usar no papel" não existem mais).
   * Hoje a foto é do PRODUTO e é reaproveitada por todo pedido que o use.
   *
   * Cobre também o que a verificação do P1-1 rodou solto, fora do repositório:
   * upload que falha depois do produto criado não pode virar produto duplicado
   * na segunda tentativa.
   */
  function porFile(root) { return all('input[type=file]', root)[0]; }

  function escolherArquivo(input, blob, nome) {
    var dt = new DataTransfer();
    dt.items.add(new File([blob], nome, { type: 'image/jpeg' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function registrarExtra(path, label) {
    st.ids.extras = st.ids.extras || [];
    st.ids.extras.push({ path: path, label: label });
    Q.flush();
  }

  P.p3b = async function () {
    if (!st.ids.produto) return 'sem produto';
    var forn = st.ids.fornecedor;
    var out = {};
    /* Estado de uma corrida anterior pode não ter o código: releitura barata. */
    if (!st.ids.produtoCodigo) {
      var p = ((await api('GET', '/produtos/' + st.ids.produto)).body || {}).data;
      st.ids.produtoCodigo = p && p.codigo;
      if (!forn) forn = st.ids.fornecedor = p && p.fornecedor && p.fornecedor.uuid;
      Q.flush();
    }

    /* ---- 1. upload real no produto criado na p3 ---- */
    await go('/produtos/' + st.ids.produto + '/editar');
    var input = porFile(document);
    if (!ok('campo de foto presente na edição do produto', !!input)) return 'sem input de foto';
    /* O aviso É o controle de PII da foto de catálogo (PROB-0083): ela não tem
       titular e nenhuma solicitação de exclusão a alcança. */
    ok('aviso de PII visível junto ao campo de foto',
      /não suba nota fiscal|nota fiscal, documento/i.test(Q.bodyText()));
    escolherArquivo(input, await Q.jpegBlob(S), 'foto-' + S + '.jpg');
    await sleep(2500); await settle();
    var meta = await api('GET', '/produtos/' + st.ids.produto + '/foto');
    ok('foto do produto gravada', meta.status === 200 && !!(meta.body && meta.body.data),
      meta.status + ' ' + meta.text.slice(0, 160));
    var bytes = await fetch('/api/produtos/' + st.ids.produto + '/foto/conteudo', { credentials: 'include' });
    var ct = bytes.headers.get('content-type') || '';
    ok('conteúdo da foto responde 200 como imagem', bytes.status === 200 && /^image\//.test(ct),
      bytes.status + ' ' + ct);
    ok('bytes da foto não vazam em cache compartilhado',
      /private/.test(bytes.headers.get('cache-control') || ''), bytes.headers.get('cache-control'));
    out.foto = meta.body && meta.body.data;

    /* ---- 2. falha do upload no cadastro: não pode duplicar produto ---- */
    var codigoB = 'COD-' + S + '-B';
    await screen('/produtos/novo', 'Produto — novo');
    await fillAll(document, { tag: 'produto-foto-falha', comboQuery: S });
    /* O preenchimento genérico repete `COD-<stamp>`, que a p3 já gastou no mesmo
       fornecedor — e desde a 0041 isso é 409. Um código próprio isola o caso. */
    var campoCodigo = all('input').filter(function (el) {
      return Q.vis(el) && /c[oó]digo/i.test(Q.labelOf(el));
    })[0];
    if (!ok('campo de código encontrado no formulário', !!campoCodigo)) return 'sem campo de código';
    Q.nativeSet(campoCodigo, codigoB);
    escolherArquivo(porFile(document), await Q.jpegBlob(S + 'B'), 'foto-b.jpg');

    var fetchReal = window.fetch;
    var tentativasDeUpload = 0;
    window.fetch = function (url, init) {
      var u = String((url && url.url) || url || '');
      if (/\/produtos\/[^/]+\/foto$/.test(u) && init && /put/i.test(init.method || '')) {
        tentativasDeUpload++;
        return Promise.reject(new TypeError('Load failed'));
      }
      return fetchReal.apply(window, arguments);
    };
    try {
      var s2 = await Q.submitForm(document);
      ok('submit do produto com foto clicou', s2.ok, s2.why || '');
      await sleep(2500); await settle();
      ok('upload foi mesmo tentado e falhou', tentativasDeUpload >= 1, tentativasDeUpload + ' tentativas');
      ok('tela continua no cadastro depois da falha da foto',
        location.pathname === '/produtos/novo', location.pathname);
      ok('banner diz que o produto salvou e a foto não',
        /produto foi salvo, mas a foto não subiu/i.test(Q.bodyText()),
        Q.bodyText().slice(0, 200));
      ok('botão "Tentar enviar a foto" oferecido', !!btn(/Tentar enviar a foto/i));
      ok('botão "Continuar sem a foto" oferecido', !!btn(/Continuar sem a foto/i));
      var apos = ((await api('GET', '/produtos?search=' + codigoB)).body || {}).data || [];
      ok('produto foi criado uma única vez apesar da falha', apos.length === 1, apos.length + ' produtos');
      out.produtoB = apos[0] && apos[0].uuid;
    } finally {
      window.fetch = fetchReal;
    }

    /* Segunda tentativa: mesmo uuid, PATCH + upload. Não pode nascer produto novo. */
    var retry = btn(/Tentar enviar a foto/i);
    if (retry) {
      retry.click();
      await sleep(2500); await settle();
      var depois = ((await api('GET', '/produtos?search=' + codigoB)).body || {}).data || [];
      ok('segunda tentativa não duplicou o produto', depois.length === 1, depois.length + ' produtos');
      if (depois[0]) {
        var f2 = await api('GET', '/produtos/' + depois[0].uuid + '/foto');
        ok('foto subiu na segunda tentativa', f2.status === 200 && !!(f2.body && f2.body.data),
          f2.status + ' ' + f2.text.slice(0, 160));
      }
    }
    if (out.produtoB) registrarExtra('/produtos/' + out.produtoB, 'produto (falha de upload)');

    /* ---- 3. código único por fornecedor (0041) ---- */
    var dup = await api('POST', '/produtos', {
      uuid: crypto.randomUUID(), fornecedor_uuid: forn,
      codigo: st.ids.produtoCodigo, descricao: 'QA dup ' + S,
    });
    ok('mesmo código no mesmo fornecedor é recusado (409)', dup.status === 409,
      dup.status + ' ' + dup.text.slice(0, 200));
    var outroForn = (((await api('GET', '/fornecedores?limit=20')).body || {}).data || [])
      .filter(function (f) { return f.uuid !== forn; })[0];
    if (outroForn) {
      var cross = await api('POST', '/produtos', {
        uuid: crypto.randomUUID(), fornecedor_uuid: outroForn.uuid,
        codigo: st.ids.produtoCodigo, descricao: 'QA cross ' + S,
      });
      ok('mesmo código em OUTRO fornecedor é aceito (201)', cross.status === 201,
        cross.status + ' ' + cross.text.slice(0, 200));
      var criado = cross.body && cross.body.data;
      if (criado) registrarExtra('/produtos/' + criado.uuid, 'produto (outro fornecedor)');
      out.cross = criado && criado.uuid;
    } else {
      note('info', 'sem segundo fornecedor no tenant: caso de código cross-fornecedor não rodou');
    }

    /* ---- 4. replay do MESMO uuid não cria segunda linha ---- */
    var payload = {
      uuid: crypto.randomUUID(), fornecedor_uuid: forn,
      codigo: 'COD-' + S + '-R', descricao: 'QA replay ' + S,
    };
    var a = await api('POST', '/produtos', payload);
    var b = await api('POST', '/produtos', payload);
    ok('replay do mesmo uuid responde 201 nas duas vezes',
      a.status === 201 && b.status === 201, a.status + ' / ' + b.status);
    ok('replay devolve o MESMO registro',
      !!(a.body && b.body && a.body.data && b.body.data && a.body.data.uuid === b.body.data.uuid),
      (a.body && a.body.data && a.body.data.uuid) + ' / ' + (b.body && b.body.data && b.body.data.uuid));
    var replays = ((await api('GET', '/produtos?search=' + payload.codigo)).body || {}).data || [];
    ok('replay não duplicou no catálogo', replays.length === 1, replays.length + ' produtos');
    if (a.body && a.body.data) registrarExtra('/produtos/' + a.body.data.uuid, 'produto (replay de uuid)');
    out.replay = payload.uuid;

    ok('nenhum erro de tela na fase da foto', !Q.screenErrors(), Q.screenErrors() || '');
    Q.flush();
    return out;
  };

  /* ---------------- P4 — cliente ---------------- */
  P.p4 = async function () {
    await screen('/clientes', 'Clientes');
    await screen('/clientes/novo', 'Cliente — novo');
    var rep = await fillAll(document, { tag: 'cliente' });
    ok('campos do cliente preenchidos', rep.length >= 15, rep.length + ' campos');
    var vazios = Q.emptyControls(document);
    ok('nenhum campo ficou vazio (cliente)', vazios.length === 0, vazios.join(', '));
    var transp = rep.filter(function (r) { return /transportadora/i.test(r.campo); })[0];
    ok('select de transportadora ofereceu a criada', !!(transp && transp.valor), transp && (transp.valor || transp.erro));
    var s = await Q.submitForm(document);
    ok('submit do cliente clicou', s.ok, s.why || '');
    await waitFor(function () { return location.pathname === '/clientes'; }, 9000);
    ok('voltou para a lista após salvar cliente', location.pathname === '/clientes', location.pathname);
    var l = await api('GET', '/clientes?search=' + S);
    var row = l.body && l.body.data && l.body.data[0];
    ok('cliente persistido na API', !!row, l.status);
    if (row) { st.ids.cliente = row.uuid; st.ids.clienteNome = row.razao_social; Q.flush(); }
    ok('cliente vinculou transportadora', !!(row && (row.transportadora_uuid || row.transportadora)), row && JSON.stringify(row.transportadora || row.transportadora_uuid));
    return { uuid: st.ids.cliente, campos: rep.length, vazios: vazios };
  };

  /* ---------------- P4b — edição real do cliente ---------------- */
  P.p4b = async function () {
    if (!ok('cliente da p4 disponível para editar', !!st.ids.cliente, st.ids.cliente || '')) return 'sem cliente';
    await screen('/clientes/' + st.ids.cliente + '/editar', 'Cliente — remover transportadora');
    /* virou AsyncCombobox (33d06a8): sem `name`, limpa-se digitando vazio */
    var transportadora = document.querySelector('input[role=combobox][aria-label="Transportadora"]');
    if (!ok('campo Transportadora encontrado na edição', !!transportadora)) return 'sem transportadora';
    await Q.clearCombobox(transportadora);
    var semTransporte = await Q.submitForm(document);
    ok('submit sem transportadora clicou', semTransporte.ok, semTransporte.why || '');
    await waitFor(function () { return location.pathname === '/clientes'; }, 9000);
    var removido = await api('GET', '/clientes/' + st.ids.cliente);
    var clienteSemTransporte = removido.body && removido.body.data;
    ok('cliente ficou sem transportadora',
      removido.status === 200 && clienteSemTransporte && !clienteSemTransporte.transportadora_id && !clienteSemTransporte.transportadora,
      removido.status + ' ' + JSON.stringify(clienteSemTransporte && clienteSemTransporte.transportadora));

    await screen('/clientes/' + st.ids.cliente + '/editar', 'Cliente — editar sem transportadora');
    var contato = document.querySelector('input[name="contato"]');
    if (!ok('campo Contato encontrado na edição', !!contato)) return 'sem contato';
    var novoContato = 'Contato editado ' + S;
    Q.nativeSet(contato, novoContato);
    var s = await Q.submitForm(document);
    ok('submit da edição do cliente clicou', s.ok, s.why || '');
    await waitFor(function () { return location.pathname === '/clientes'; }, 9000);
    ok('voltou para lista após editar cliente', location.pathname === '/clientes', location.pathname);
    var salvo = await api('GET', '/clientes/' + st.ids.cliente);
    var row = salvo.body && salvo.body.data;
    ok('alteração do cliente sem transportadora persistiu',
      salvo.status === 200 && row && row.contato === novoContato && !row.transportadora_id && !row.transportadora,
      salvo.status + ' ' + (row && row.contato) + ' ' + JSON.stringify(row && row.transportadora));
    return { uuid: st.ids.cliente, contato: row && row.contato };
  };

  /* ---------------- P5 — pedido interno ----------------
     A ordem importa: mudar o fornecedor reseta a lista de itens (PedidoForm
     linha 264) e a lista de produtos só chega depois. Então: passe 1 completo,
     passes seguintes sem tocar Fornecedor/Cliente, e conferência do que o
     servidor guardou contra o que foi digitado. */
  P.p5 = async function () {
    await screen('/pedidos', 'Pedidos');
    await screen('/pedidos/novo', 'Pedido interno — novo');
    var rep = await fillAll(document, { tag: 'pedido-cabecalho', comboQuery: S });
    ok('campos do pedido preenchidos (passe 1)', rep.length >= 10, rep.length + ' campos');
    var cli = rep.filter(function (r) { return r.tipo === 'combobox'; })[0];
    ok('cliente selecionado no combobox', !!(cli && cli.valor), cli && (cli.valor || cli.erro));
    await sleep(1500);

    var add = btn(/Adicionar item|Adicionar linha|Novo item/i);
    ok('botão de adicionar item existe', !!add);
    if (add) { add.click(); await sleep(900); }

    /* consolida os itens sem re-tocar fornecedor/cliente */
    var rep2 = await fillAll(document, { tag: 'pedido-itens', comboQuery: S, skip: /Fornecedor|Cliente/i, passes: 2 });
    ok('itens preenchidos', rep2.length > 0, rep2.length + ' campos');

    /* O preenchimento genérico escolhe o MESMO produto em todo item, e o backend
       recusa produto repetido (uq_itens_pedido_produto) mesmo com códigos
       diferentes — BACKLOG-0097. Item 1 fica com o produto (a p8 exige a foto
       dele no papel); os demais viram item manual. */
    var produtos = all('input[role=combobox]').filter(function (el) {
      return Q.vis(el) && /^Buscar produto do item (\d+)$/.test(el.getAttribute('aria-label') || '')
        && el.getAttribute('aria-label') !== 'Buscar produto do item 1';
    });
    for (var pi = 0; pi < produtos.length; pi++) await Q.clearCombobox(produtos[pi]);

    /* códigos distintos por linha: o vínculo automático de foto exige match único */
    var cods = all('input').filter(function (el) {
      return Q.vis(el) && !el.disabled && /^C[oó]digo$/i.test((el.closest('label') && el.closest('label').innerText || '').trim());
    });
    var esperado = [];
    for (var i = 0; i < cods.length; i++) {
      var c = 'QA' + String.fromCharCode(65 + i) + '-' + S;
      var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      cods[i].focus(); setter.call(cods[i], c);
      cods[i].dispatchEvent(new Event('input', { bubbles: true }));
      cods[i].dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      esperado.push(c);
      await sleep(150);
    }
    await sleep(300);
    /* relê a tela: setar o valor não prova que o React guardou */
    var naTela = cods.map(function (el) { return el.value; });
    ok('cada item recebeu código próprio', esperado.length >= 2 && naTela.join('|') === esperado.join('|'),
      'digitado=' + esperado.join(',') + ' tela=' + naTela.join(','));
    ok('form não acusa item repetido', !/já está (no pedido|em outro item)/.test(Q.bodyText()),
      (Q.bodyText().match(/[^\n]*já está (no pedido|em outro item)[^\n]*/) || [''])[0]);
    /* os combobox de produto limpos acima ficam vazios de propósito (item manual) */
    var limpos = produtos.length;
    var vazios = Q.emptyControls(document).filter(function (label) {
      if (label === 'Produto cadastrado' && limpos > 0) { limpos -= 1; return false; }
      return true;
    });
    ok('nenhum campo ficou vazio (pedido interno)', vazios.length === 0, vazios.join(', '));

    var marca = Q.netMark();
    var s = await Q.submitForm(document);
    ok('submit do pedido clicou', s.ok, s.why || '');
    await waitFor(function () { return /^\/pedidos(\/[0-9a-f-]{36})?$/.test(location.pathname); }, 12000);
    var post = Q.lastNet('POST', /\/api\/pedidos$/, marca);
    if (!ok('POST /pedidos respondeu 201', post && post.status === 201, post ? post.status : 'sem POST')) return 'POST falhou';
    var e = Q.screenErrors();
    ok('pedido salvo sem mensagem de erro', !e, e || '');

    /* só o pedido desta rodada: cair em pedido de outra rodada contaminava
       p7c/p9/p14 (BACKLOG-0097) */
    var l = await api('GET', '/pedidos?limit=50&search=' + encodeURIComponent(S));
    var arr = (l.body && l.body.data) || [];
    var row = arr.filter(function (o) { return o.origem !== 'externo' && JSON.stringify(o).indexOf(S) >= 0; })[0];
    ok('pedido interno persistido na API', !!row, l.status + ' n=' + arr.length);
    if (!row) return 'não salvou';
    st.ids.pedido = row.uuid; st.ids.pedidoNumero = row.numero_pedido; Q.flush();

    /* o que o servidor guardou tem de ser o que foi digitado */
    var det = (await api('GET', '/pedidos/' + row.uuid)).body.data;
    var itens = det.itens || [];
    ok('pedido salvou ' + esperado.length + ' itens', itens.length === esperado.length, itens.length + ' itens');
    var codsSalvos = itens.map(function (it) { return it.codigo_manual || (it.produto && it.produto.codigo) || ''; });
    ok('códigos digitados chegaram ao servidor', esperado.every(function (c) { return codsSalvos.indexOf(c) >= 0; }),
      'digitado=[' + esperado.join(',') + '] salvo=[' + codsSalvos.join(',') + ']');
    var it0 = itens[0] || {};
    ok('quantidade digitada (2 caixas) foi salva', num(it0.qtd_caixas) === 2, 'qtd_caixas=' + it0.qtd_caixas);
    ok('unidades digitadas (2) foram salvas', num(it0.qtd_unitaria) === 2, 'qtd_unitaria=' + it0.qtd_unitaria);
    ok('desconto digitado (10%) foi salvo', num(it0.desconto_perc) === 10, 'desconto=' + it0.desconto_perc);
    ok('IPI digitado (10%) foi salvo', num(it0.ipi_perc) === 10, 'ipi=' + it0.ipi_perc);
    st.ids.itemCodigos = esperado; Q.flush();

    /* BACKLOG-0094: CNPJ digitado só com dígitos acha o pedido cujo CNPJ foi gravado com máscara */
    var cnpjCli = (det.cliente && det.cliente.cnpj) || '';
    var digitos = cnpjCli.replace(/\D/g, '');
    if (ok('cliente do pedido tem CNPJ para buscar', digitos.length >= 5, cnpjCli)) {
      var buscas = [digitos, cnpjCli];
      for (var b = 0; b < buscas.length; b++) {
        var r = await api('GET', '/pedidos?limit=50&search=' + encodeURIComponent(buscas[b]));
        var achou = ((r.body && r.body.data) || []).some(function (o) { return o.uuid === row.uuid; });
        ok('busca de Pedidos por CNPJ "' + buscas[b] + '" acha o pedido', achou, r.status + ' gravado=' + cnpjCli);
      }
    }
    return { uuid: row.uuid, numero: row.numero_pedido, itens: itens.length, codigos: esperado, vazios: vazios };
  };

  /* ---------------- P6 — pedido externo ---------------- */
  /* FIX-0036: "Liberar pedido" descartava edição não salva. Só interação de
     tela: cria o pedido pelo menu, edita, salva, "Salvar e liberar", confere no
     detalhe (texto e status na tela) e cancela/exclui pelos botões do detalhe. */
  P.p5b = async function () {
    function field(re) {
      return all('label').filter(function (l) { return Q.vis(l) && re.test(((l.querySelector('span') || l).innerText || '').trim()); })
        .map(function (l) { return l.querySelector('input, textarea, select'); }).filter(Boolean)[0] || null;
    }
    async function pick(re) {
      var el = field(re); if (!el) return 'sem campo';
      el.click(); el.focus();
      var opt = await waitFor(function () { var o = all('[role=option]').filter(Q.vis); return o[0] || null; }, 4000);
      if (!opt) { Q.nativeSet(el, 'a', true); opt = await waitFor(function () { var o = all('[role=option]').filter(Q.vis); return o[0] || null; }, 6000); }
      if (!opt) return 'sem opção';
      var t = (opt.innerText || '').trim().slice(0, 50); opt.click(); await sleep(500); return t;
    }
    function obs() { return field(/^Observações$/); }
    async function detalheMostra(texto) {
      return !!(await waitFor(function () { return /^\/pedidos\/[0-9a-f-]{36}$/.test(location.pathname) && Q.bodyText().indexOf(texto) >= 0; }, 12000));
    }
    async function abrirEdicao() {
      var e = await waitFor(function () { return btn(/^Editar$/); }, 8000);
      if (!e) return false;
      e.click();
      return !!(await waitFor(function () { return /\/editar$/.test(location.pathname) && obs(); }, 10000));
    }
    var out = {};

    /* 1. Criar pelo menu "Novo Pedido" → "Pedido interno" */
    await go('/pedidos');
    var menu = await waitFor(function () { return btn(/Novo Pedido/); }, 8000);
    if (!ok('p5b: menu Novo Pedido', !!menu, '')) return out;
    menu.click();
    var interno = await waitFor(function () { return all('[role=menu] button, [role=menuitem]').filter(function (b) { return /Pedido interno/.test(b.innerText); })[0]; }, 4000);
    interno.click();
    await waitFor(function () { return location.pathname === '/pedidos/novo' && field(/^Cliente/); }, 10000);
    out.cliente = await pick(/^Cliente/);
    out.fornecedor = await pick(/^Fornecedor/);
    ok('p5b: cliente e fornecedor escolhidos na lista', !/^sem/.test(out.cliente) && !/^sem/.test(out.fornecedor), out.cliente + ' / ' + out.fornecedor);
    await sleep(800);
    Q.nativeSet(field(/^Código$/), S + '-OBS');
    Q.nativeSet(field(/^Descrição$/), 'Item ' + S);
    Q.nativeSet(field(/^Caixas$/), '1');
    Q.nativeSet(field(/^Unidades por caixa$/), '1');
    Q.nativeSet(field(/^Preço unitário$/), '10,00');
    Q.nativeSet(obs(), S + ' inicial');
    await sleep(300);
    btn(/^Salvar pedido$/).click();
    ok('p5b: pedido criado e detalhe mostra a observação', await detalheMostra(S + ' inicial'), location.pathname + ' ' + (Q.screenErrors() || ''));
    out.pedido = location.pathname;

    /* 2. Editar → Salvar */
    ok('p5b: abriu edição pelo botão Editar', await abrirEdicao(), location.pathname);
    ok('p5b: edição carrega a observação gravada', obs().value === S + ' inicial', obs().value);
    Q.nativeSet(obs(), S + ' salvo');
    await sleep(300);
    ok('p5b: com edição pendente o botão vira "Salvar e liberar"', !!btn(/^Salvar e liberar$/), '');
    btn(/^Salvar pedido$/).click();
    ok('p5b: Salvar — detalhe mostra a observação nova', await detalheMostra(S + ' salvo'), Q.screenErrors() || '');

    /* 3. Editar → Salvar e liberar (sem clicar em Salvar) */
    ok('p5b: reabriu edição', await abrirEdicao(), location.pathname);
    ok('p5b: sem edição o botão diz "Liberar pedido"', !!btn(/^Liberar pedido$/), '');
    Q.nativeSet(obs(), S + ' liberado');
    await sleep(300);
    var sl = btn(/^Salvar e liberar$/);
    if (!ok('p5b: "Salvar e liberar" presente', !!sl, '')) return out;
    sl.click();
    /* desde 8e2f1b3 (2026-10-09) liberar leva à fila de Faturamento */
    ok('p5b: liberar leva ao Faturamento', !!(await waitFor(function () { return location.pathname === '/faturamento'; }, 12000)), location.pathname + ' ' + (Q.screenErrors() || ''));
    await settle();

    /* 4. Voltar ao detalhe: o texto salvo antes de liberar tem de estar lá */
    await go(out.pedido);
    ok('p5b: detalhe mostra a observação após liberar', await detalheMostra(S + ' liberado'), '');
    ok('p5b: detalhe mostra status Liberado', /Liberado/.test(Q.bodyText()), '');
    ok('p5b: edição reaberta mantém a observação', (await abrirEdicao()) && obs().value === S + ' liberado', obs() && obs().value);
    ok('p5b: edição de pedido liberado mostra aviso de travado', /já foi liberado e não pode mais ser editado/.test(Q.bodyText()), '');
    btn(/^Voltar$/).click();
    await waitFor(function () { return /^\/pedidos\/[0-9a-f-]{36}$/.test(location.pathname); }, 8000);
    await settle();

    /* 5. Limpeza pela tela: cancelar (se preciso) e excluir */
    var cancelar = btn(/^Cancelar pedido$/);
    if (cancelar) { cancelar.click(); await waitFor(function () { return /Cancelado/.test(Q.bodyText()); }, 8000); await settle(); }
    var excluir = await waitFor(function () { var b = btn(/^Excluir pedido$/); return b && !b.disabled ? b : null; }, 6000);
    if (excluir) excluir.click();
    ok('p5b: pedido excluído pela tela', !!(await waitFor(function () { return location.pathname === '/pedidos'; }, 10000)), location.pathname + ' ' + (Q.screenErrors() || ''));
    await settle();
    var busca = field(/Buscar|Pesquisar/) || all('input[type=search], input[placeholder]').filter(Q.vis)[0];
    if (busca) { Q.nativeSet(busca, S, true); await sleep(1500); await settle(); }
    /* Pelo uuid, não pelo stamp: o pedido da p5 (mesmo stamp, cliente "QA Teste S")
       continua vivo e aparece na mesma busca de propósito. */
    var uuidB = String(out.pedido || '').split('/').pop();
    var lista = await api('GET', '/pedidos?limit=50&search=' + encodeURIComponent(S));
    var aindaLa = ((lista.body && lista.body.data) || []).some(function (o) { return o.uuid === uuidB; });
    ok('p5b: listagem não mostra mais o pedido de teste', lista.status === 200 && !aindaLa,
      (busca ? 'buscado ' + S : 'sem campo de busca') + ' uuid=' + uuidB);
    return out;
  };

  P.p6 = async function () {
    await screen('/pedidos/externo/novo', 'Pedido externo — novo');
    var rep = await fillAll(document, { tag: 'pedido-externo', comboQuery: S });
    ok('campos do pedido externo preenchidos', rep.length >= 8, rep.length + ' campos');
    var vazios = Q.emptyControls(document);
    ok('nenhum campo ficou vazio (pedido externo)', vazios.length === 0, vazios.join(', '));
    var s = await Q.submitForm(document);
    ok('submit do pedido externo clicou', s.ok, s.why || '');
    await sleep(1200); await settle();
    var e = Q.screenErrors();
    ok('pedido externo salvo sem erro', !e, e || '');
    var l = await api('GET', '/pedidos?origem=externo&limit=50');
    ok('GET /pedidos?origem=externo responde 200', l.status === 200, l.status + ' ' + (l.status !== 200 ? l.text : ''));
    var arr = (l.body && l.body.data) || [];
    var row = arr.filter(function (o) { return (o.numero_pedido_externo || '').indexOf(S) >= 0; })[0];
    ok('pedido externo persistido na API', !!row, arr.length + ' externos');
    if (row) { st.ids.pedidoExterno = row.uuid; Q.flush(); }

    return { uuid: st.ids.pedidoExterno, campos: rep.length, vazios: vazios };
  };

  /* ---------------- P6b — unicidade do número externo (sem criar tela nova) ---------------- */
  P.p6b = async function () {
    if (!st.ids.pedidoExterno) return 'sem pedido externo';
    var o = (await api('GET', '/pedidos/' + st.ids.pedidoExterno)).body.data;
    var cli = (o.cliente && o.cliente.uuid) || o.cliente_uuid || st.ids.cliente;
    var forn = (o.fornecedor && o.fornecedor.uuid) || o.fornecedor_uuid || st.ids.fornecedor;
    var dup = await api('POST', '/pedidos/externos', {
      uuid: crypto.randomUUID(), cliente_uuid: cli, fornecedor_uuid: forn,
      numero_pedido_externo: o.numero_pedido_externo, sistema_origem: o.sistema_origem || 'ERP-QA', data: Q.today(),
      valor: Number(o.valor || 100),
    });
    ok('mesmo número externo no mesmo fornecedor é recusado (409)', dup.status === 409, dup.status + ' ' + dup.text.slice(0, 200));
    var outro = (await api('GET', '/fornecedores?limit=20')).body.data.filter(function (f) { return f.uuid !== forn; })[0];
    if (outro) {
      var cross = await api('POST', '/pedidos/externos', {
        uuid: crypto.randomUUID(), cliente_uuid: cli, fornecedor_uuid: outro.uuid,
        numero_pedido_externo: o.numero_pedido_externo, sistema_origem: 'ERP-QA', data: Q.today(),
        valor: Number(o.valor || 100),
      });
      ok('mesmo número externo em outro fornecedor é aceito (201)', cross.status === 201, cross.status + ' ' + cross.text.slice(0, 160));
      if (cross.status === 201) { st.ids.pedidoExternoCross = (cross.body && cross.body.data && cross.body.data.uuid) || null; Q.flush(); }
    }
    var f400 = await api('GET', '/pedidos?origem=externa');
    ok('origem fora do enum recusada por mensagem de enum, não por whitelist',
      f400.status === 400 && f400.text.indexOf('should not exist') < 0, f400.status + ' ' + f400.text.slice(0, 200));
    return { dup: dup.status };
  };

  /* ---------------- P7 — detalhe do pedido: fotos, papel, liberar ---------------- */
  P.p7 = async function () {
    if (!st.ids.pedido) return 'sem pedido criado';
    var path = '/pedidos/' + st.ids.pedido;
    await screen(path, 'Pedido — detalhe');

    /* conta: total exibido deve bater com a soma dos itens vinda da API */
    var det = await api('GET', '/pedidos/' + st.ids.pedido);
    var o = det.body && det.body.data;
    ok('GET /pedidos/:uuid responde 200', det.status === 200, det.status);
    if (o) {
      var somaSem = 0, somaCom = 0;
      (o.itens || []).forEach(function (it) {
        var qtd = num(it.qtd_caixas) * num(it.qtd_unitaria);
        var bruto = qtd * num(it.preco_unitario != null ? it.preco_unitario : it.preco);
        var comDesc = bruto * (1 - num(it.desconto_perc) / 100);
        somaSem += comDesc;
        somaCom += comDesc * (1 + num(it.ipi_perc) / 100);
      });
      ok('total s/ imposto da API bate com a soma dos itens', near(o.total_sem_imposto, somaSem, 0.05),
        'api=' + o.total_sem_imposto + ' calc=' + round2(somaSem));
      ok('total c/ imposto da API bate com a soma dos itens', near(o.total_com_imposto, somaCom, 0.05),
        'api=' + o.total_com_imposto + ' calc=' + round2(somaCom));
      ok('total c/ imposto aparece na tela', hasScreenNum(num(o.total_com_imposto)), 'api=' + o.total_com_imposto);
      st.ids.pedidoTotais = { sem: o.total_sem_imposto, com: o.total_com_imposto }; Q.flush();
    }

    return { pedido: st.ids.pedido, totais: st.ids.pedidoTotais };
  };

  /* ---------------- P7c — liberar pedido ---------------- */
  P.p7c = async function () {
    await go('/pedidos/' + st.ids.pedido);
    var lib = btn(/Liberar/i);
    ok('botão Liberar existe no detalhe', !!lib);
    if (lib) {
      ok('botão Liberar habilitado', !lib.disabled);
      lib.click(); await sleep(1800); await settle();
      var d2 = (await api('GET', '/pedidos/' + st.ids.pedido)).body.data;
      ok('pedido passou para liberado', d2.status === 'liberado', String(d2.status));
      ok('detalhe sem erro após liberar', !Q.screenErrors(), Q.screenErrors() || '');
    }
    return { status: 'liberado' };
  };

  /* ---------------- P8 — PDF do pedido ---------------- */
  /*
   * `URL.createObjectURL` NÃO é usado só pelo papel: o Vite em dev cria blob de
   * módulo (`text/javascript`, e `text/css`) ao resolver import dinâmico — e
   * `PedidoDetalhe` carrega o gerador de PDF exatamente assim. Guardar o
   * PRIMEIRO blob fazia a fase asseriar sobre um chunk de JS: "MIME de PDF"
   * falhava, "%PDF" falhava e a contagem de páginas dava 0, sem que o papel
   * tivesse problema nenhum. Por isso o hook ignora os blobs do carregador de
   * módulos — e SÓ eles: qualquer outro tipo continua sendo capturado, para a
   * asserção de MIME poder reprovar de verdade se o app gerar coisa errada.
   */
  function ehBlobDeModulo(b) {
    return !!b && /^(text\/javascript|application\/javascript|text\/css)/.test(b.type || '');
  }

  function armarCapturaPdf() {
    window.__QA_BLOB = null;
    window.__QA_POPUPS = [];
    if (!window.__QA_PDF_HOOK) {
      window.__QA_PDF_HOOK = true;
      var oco = URL.createObjectURL.bind(URL);
      URL.createObjectURL = function (b) {
        try { if (!ehBlobDeModulo(b)) window.__QA_BLOB = b; } catch (e) {}
        return oco(b);
      };
    }
    /* não deixar abrir aba nova: mudaria a aba corrente do Safari e mataria o driver */
    var openOriginal = window.open;
    window.open = function () {
      var fake = { location: { href: '' }, document: { write: function () {} }, close: function () {}, closed: false };
      window.__QA_POPUPS.push(fake);
      return fake;
    };
    return function () { window.open = openOriginal; };
  }

  async function gerarPdf(nome, rotulo) {
    var restaurarOpen = armarCapturaPdf();
    try {
      var b = btn(rotulo || /Gerar PDF|Baixar PDF|Gerar papel/i);
      if (!ok('botão de PDF (' + nome + ') existe', !!b)) return null;
      /* `aria-disabled` cobre o botão que continua focável para ler o motivo do bloqueio. */
      ok('botão de PDF (' + nome + ') habilitado', !b.disabled && b.getAttribute('aria-disabled') !== 'true');
      b.click();
      var blob = await waitFor(function () { return window.__QA_BLOB; }, 30000);
      ok('PDF (' + nome + ') gerou blob', !!blob, blob && (blob.type + ' ' + blob.size + 'B'));
      if (!blob) { note('erro', 'PDF ' + nome + ' não gerou blob em 30s: ' + (Q.screenErrors() || 'sem mensagem')); return null; }
      ok('PDF (' + nome + ') tem MIME de PDF', blob.type === 'application/pdf', blob.type);
      ok('PDF (' + nome + ') não está vazio', blob.size > 4000, blob.size + ' bytes');
      var head = await new Response(blob.slice(0, 8)).text();
      ok('PDF (' + nome + ') começa com %PDF', head.indexOf('%PDF') === 0, JSON.stringify(head));
      var raw = await new Response(blob).text();
      var pages = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
      ok('PDF (' + nome + ') tem ao menos 1 página', pages >= 1, pages + ' páginas');
      /* A foto resolvida do item tem que CHEGAR ao papel. Contar páginas não
         prova isso: o PDF sairia igual, com a célula de FOTO vazia. */
      var imagens = (raw.match(/\/Subtype\s*\/Image/g) || []).length;
      ok('preview abriu em aba nova (window.open interceptado)', (window.__QA_POPUPS || []).length > 0, (window.__QA_POPUPS || []).length + ' popups');
      var e = Q.screenErrors();
      ok('tela sem erro após gerar PDF (' + nome + ')', !e, e || '');
      await waitFor(function () { return !/Gerando\.\.\./.test(Q.bodyText()); }, 15000);
      ok('botão de PDF (' + nome + ') saiu do estado "Gerando..."', !/Gerando\.\.\./.test(Q.bodyText()));
      return { size: blob.size, pages: pages, imagens: imagens };
    } finally {
      restaurarOpen();
    }
  }
  Q.gerarPdf = gerarPdf;

  P.p8 = async function () {
    if (!st.ids.pedido) return 'sem pedido';
    await go('/pedidos/' + st.ids.pedido);
    var r = await gerarPdf('pedido');
    /* O item da p5 usa como fallback a foto de catálogo criada na p3b: o papel
       tem que trazer essa imagem, além do logo do cabeçalho. */
    if (r) {
      ok('papel do pedido traz logo e foto do produto', r.imagens >= 2, r.imagens + ' imagens embutidas');
    }
    st.ids.pdfPedido = r; Q.flush();
    return r;
  };

  /* ---------------- P8b — PDF depois de liberar ---------------- */
  P.p8b = async function () {
    if (!st.ids.pedido) return 'sem pedido';
    await go('/pedidos/' + st.ids.pedido);
    var r = await Q.gerarPdf('pedido liberado');
    st.ids.pdfPedidoLiberado = r; Q.flush();
    return r;
  };

  /* ---------------- P9 — faturamento ---------------- */
  P.p9 = async function () {
    await screen('/faturamento', 'Faturamento');
    /* a busca fica de fora do preenchimento genérico: texto aleatório (ou o CNPJ
       que valueFor gera pelo placeholder) esvaziaria a fila */
    var rep0 = await fillAll(document, { tag: 'faturamento-filtros', skip: /Buscar|pedido, CNPJ/i });
    ok('filtros do faturamento aceitos sem erro', !Q.screenErrors(), Q.screenErrors() || '');
    await sleep(800);

    /* busca pelo número do pedido-alvo e registra a nota NA linha dele */
    var linhaAlvo = null;
    var busca = document.querySelector('input[type=search][aria-label="Buscar pedidos a faturar"]');
    ok('barra de busca do faturamento existe', !!busca);
    var uuidAlvo = st.ids.pedidoLiberado || st.ids.pedido;
    if (busca && uuidAlvo) {
      var pb = (await api('GET', '/pedidos/' + uuidAlvo)).body || {};
      var numAlvo = pb.numero_pedido != null ? pb.numero_pedido : (pb.data || {}).numero_pedido;
      Q.nativeSet(busca, String(numAlvo)); await sleep(1200); await settle();
      var reNum = new RegExp('#' + numAlvo + '(?!\\d)');
      linhaAlvo = all('tbody tr').filter(function (tr) { return Q.vis(tr) && reNum.test(tr.innerText); })[0] || null;
      ok('busca por nº do pedido acha o pedido no faturamento', !!linhaAlvo, '#' + numAlvo);
    }

    /* as ações da linha ficam no menu ⋮ (RowMenu): abre o menu da linha-alvo
       e procura o item dentro do role=menu que ele monta */
    var gatilho = (linhaAlvo || document).querySelector('button[aria-haspopup="menu"]');
    ok('menu de ações da linha existe', !!gatilho, gatilho && gatilho.getAttribute('aria-label'));
    if (gatilho) { gatilho.click(); await sleep(400); }
    var emitir = all('[role=menu] [role=menuitem]').filter(function (b) { return /Registrar nota/i.test(b.innerText); })[0] || null;
    ok('ação de emitir nota existe', !!emitir, emitir && emitir.innerText);
    if (emitir) {
      emitir.click(); await sleep(900); await settle();
      var root = Q.dlg() || document.querySelector('form') || document;
      var percentual = root.querySelector('#perc_comissao');
      ok('percentual de comissão inicia em 5%', !!percentual && Number(percentual.value) === 5, percentual && percentual.value);
      var rep = await fillAll(root, { tag: 'nota-fiscal', comboQuery: S, skip: /% Comissão|perc_comissao/i });
      ok('campos da nota fiscal preenchidos', rep.length >= 3, rep.length + ' campos');
      var vazios = Q.emptyControls(root);
      ok('nenhum campo ficou vazio (nota fiscal)', vazios.length === 0, vazios.join(', '));
      var s = await Q.submitForm(root, /Registrar|Emitir|Salvar|Confirmar/i);
      ok('submit da nota clicou', s.ok, s.why || '');
      await sleep(1500); await settle();
      var e = Q.screenErrors();
      ok('faturamento sem erro após emitir', !e, e || '');
      var alvo = st.ids.pedidoLiberado || st.ids.pedido;
      var nf = await api('GET', '/faturamento/pedidos?limit=20');
      ok('GET /faturamento/pedidos responde 200', nf.status === 200, nf.status);
      var det = await api('GET', '/faturamento/pedidos/' + alvo);
      ok('detalhe de faturamento do pedido responde 200', det.status === 200, det.status);
      var d = det.body && det.body.data;
      var notas = (d && (d.notas || d.notas_fiscais)) || [];
      var comissoes = await api('GET', '/financeiro/comissoes?limit=100&search=' + encodeURIComponent(notas[0] && notas[0].numero_nota || ''));
      var listaComissoes = comissoes.body && (comissoes.body.data || comissoes.body) || [];
      var comissao = listaComissoes.filter(function (c) { return c.nota_fiscal_id === (notas[0] && notas[0].id); })[0] || listaComissoes[0];
      ok('comissão da NF-e mantém 5%', !!comissao && Number(comissao.perc_comissao) === 5, comissao && comissao.perc_comissao);
      ok('comissão da NF-e nasce em aberto', !!comissao && comissao.status === 'faturado', comissao && comissao.status);
      ok('nota fiscal registrada no pedido', notas.length >= 1, notas.length + ' notas');
      if (notas.length) {
        st.ids.nota = notas[0].uuid; Q.flush();
        var somaNotas = notas.reduce(function (a, n) { return a + num(n.valor_total != null ? n.valor_total : n.valor); }, 0);
        var totalPedido = num(d.total_com_imposto != null ? d.total_com_imposto : d.valor_total);
        ok('total faturado é a soma das notas', near(d.total_faturado != null ? d.total_faturado : somaNotas, somaNotas, 0.05),
          'total_faturado=' + d.total_faturado + ' soma=' + round2(somaNotas));
        if (d.divergencia != null) {
          ok('divergência = total do pedido − total faturado', near(num(d.divergencia), totalPedido - somaNotas, 0.05),
            'divergencia=' + d.divergencia + ' calc=' + round2(totalPedido - somaNotas));
        }
        var st2 = (await api('GET', '/pedidos/' + alvo)).body.data.status;
        ok('status do pedido reflete o faturamento', st2 === 'faturado' || st2 === 'parcialmente_faturado', String(st2));
      }
    }
    if (st.ids.pedidoLiberado || st.ids.pedido) {
      var uuidDet = st.ids.pedidoLiberado || st.ids.pedido;
      await screen('/faturamento/' + uuidDet, 'Faturamento — detalhe');
      var num1 = Q.bodyText().length;
      ok('detalhe de faturamento mostra dados', num1 > 400, num1 + ' chars');
    }
    return { nota: st.ids.nota };
  };

  /* ---------------- P10 — SAC ---------------- */
  P.p10 = async function () {
    await screen('/sac', 'SAC');
    await screen('/sac/novo', 'SAC — novo');
    var rep = await fillAll(document, { tag: 'sac', comboQuery: S });
    ok('campos do SAC preenchidos', rep.length >= 6, rep.length + ' campos');
    var vazios = Q.emptyControls(document);
    ok('nenhum campo ficou vazio (SAC)', vazios.length === 0, vazios.join(', '));
    var s = await Q.submitForm(document, /Salvar chamado|Salvar/i);
    ok('submit do SAC clicou', s.ok, s.why || '');
    await sleep(1400); await settle();
    var e = Q.screenErrors();
    ok('SAC salvo sem mensagem de erro', !e, e || '');

    var l = await api('GET', '/sac?limit=50');
    ok('GET /sac responde 200', l.status === 200, l.status);
    var arr = (l.body && l.body.data) || [];
    var row = arr.filter(function (t) { return JSON.stringify(t).indexOf(S) >= 0; })[0] || arr[0];
    ok('chamado SAC persistido na API', !!row, arr.length + ' chamados');
    if (row) { st.ids.sac = row.uuid; st.ids.sacNumero = row.numero_chamado; Q.flush(); }

    var f = await api('GET', '/sac?status=aberto');
    ok('GET /sac?status=aberto responde 200 (whitelist de filtro)', f.status === 200, f.status + ' ' + (f.status !== 200 ? f.text : ''));
    var fx = await api('GET', '/sac?status=inexistente');
    ok('status fora do enum recusado com mensagem de enum', fx.status === 400 && /Status inválido|status/i.test(fx.text) && fx.text.indexOf('should not exist') < 0, fx.status + ' ' + fx.text);

    if (st.ids.sac) {
      await screen('/sac/' + st.ids.sac, 'SAC — detalhe');
      var d = await api('GET', '/sac/' + st.ids.sac);
      var t = d.body && d.body.data;
      if (t) {
        var soma = (t.itens || []).reduce(function (a, it) { return a + num(it.quantidade) * num(it.valor_unitario); }, 0);
        ok('total do SAC bate com a soma dos itens', near(t.total, soma, 0.05), 'api=' + t.total + ' calc=' + round2(soma));
        ok('total do SAC aparece na tela', hasScreenNum(num(t.total)), 'api=' + t.total);
        ok('chamado numerado', !!t.numero_chamado, t.numero_chamado);
      }
      /* transição de status pela tela */
      var andamento = btn(/Em andamento|Iniciar/i);
      if (andamento && !andamento.disabled) {
        andamento.click(); await sleep(1200); await settle();
        var d2 = await api('GET', '/sac/' + st.ids.sac);
        ok('SAC foi para em_andamento pela tela', d2.body && d2.body.data && d2.body.data.status === 'em_andamento', d2.body && d2.body.data && d2.body.data.status);
      } else { note('faltou', 'botão de transição de status do SAC não localizado/habilitado'); }
      var r = await Q.gerarPdf('SAC');
      st.ids.pdfSac = r; Q.flush();
    }
    return { sac: st.ids.sac, numero: st.ids.sacNumero, campos: rep.length, vazios: vazios };
  };

  /* ---------------- P11 — telas de edição ---------------- */
  P.p11 = async function () {
    var alvos = [
      ['/clientes/' + st.ids.cliente + '/editar', 'Cliente — editar', st.ids.cliente],
      ['/fornecedores/' + st.ids.fornecedor + '/editar', 'Fornecedor — editar', st.ids.fornecedor],
      ['/produtos/' + st.ids.produto + '/editar', 'Produto — editar', st.ids.produto],
      ['/pedidos/' + st.ids.pedido + '/editar', 'Pedido — editar', st.ids.pedido],
      ['/pedidos/externo/' + st.ids.pedidoExterno + '/editar', 'Pedido externo — editar', st.ids.pedidoExterno],
      ['/sac/' + st.ids.sac + '/editar', 'SAC — editar', st.ids.sac],
    ].filter(function (a) { return !!a[2]; });
    var out = [];
    for (var i = 0; i < alvos.length; i++) {
      var r = await screen(alvos[i][0], alvos[i][1]);
      var preenchidos = all('input, select, textarea').filter(function (el) { return Q.vis(el) && String(el.value || '').trim() !== ''; }).length;
      ok(alvos[i][1] + ' carregou valores existentes', preenchidos >= 3, preenchidos + ' campos com valor');
      out.push({ tela: alvos[i][1], chars: r.chars, preenchidos: preenchidos, erro: r.erro });
    }
    return out;
  };

  /* ---------------- P12 — sweep das telas restantes + filtros ---------------- */
  P.p12 = async function () {
    var telas = [
      ['/dashboard', 'Dashboard'], ['/clientes', 'Clientes'], ['/pedidos', 'Pedidos'], ['/sac', 'SAC'],
      ['/produtos', 'Produtos'], ['/fornecedores', 'Fornecedores'], ['/transporte', 'Transporte'],
      ['/financeiro', 'Financeiro'], ['/faturamento', 'Faturamento'], ['/configuracoes', 'Configurações'],
      ['/configuracoes/usuarios', 'Config — usuários'], ['/configuracoes/roles', 'Config — perfis'],
      ['/configuracoes/auditoria', 'Config — auditoria'], ['/configuracoes/privacidade', 'Config — privacidade'],
      ['/rota-inexistente-qa', 'Rota inexistente (deve cair no dashboard)'],
    ];
    var out = [];
    for (var i = 0; i < telas.length; i++) {
      var arrived = await go(telas[i][0]);
      var e = Q.screenErrors(), chars = Q.bodyText().length;
      ok('tela ' + telas[i][1] + ' sem mensagem de erro', !e, e || '');
      ok('tela ' + telas[i][1] + ' renderizou', chars > 250, chars + ' chars');
      /* preenche filtros/buscas visíveis da tela e confere que não quebra */
      var filtros = await fillAll(document, { tag: 'filtros ' + telas[i][0] });
      await sleep(900); await settle(5000);
      var e2 = Q.screenErrors();
      ok('filtros de ' + telas[i][1] + ' aceitos sem erro', !e2, e2 || '');
      out.push({ tela: telas[i][1], path: telas[i][0], chars: chars, filtros: filtros.length, erro: e || e2 || null });
    }
    return out;
  };

  /* ---------------- P13 — modais de Financeiro ---------------- */
  P.p13 = async function () {
    await screen('/financeiro', 'Financeiro');
    var abas = all('button, [role=tab]').filter(function (b) { return Q.vis(b) && /receb|pagar|parceir|custo|resumo|fluxo/i.test(b.innerText || ''); });
    var out = [];
    for (var i = 0; i < Math.min(abas.length, 6); i++) {
      var nome = (abas[i].innerText || '').trim().slice(0, 30);
      abas[i].click(); await sleep(900); await settle(6000);
      var e = Q.screenErrors();
      ok('aba financeiro "' + nome + '" sem erro', !e, e || '');
      var novo = btn(/Novo Lançamento|Novo Custo|Nova/i);
      if (novo) {
        novo.click(); await sleep(800); await settle(6000);
        var root = Q.dlg() || document;
        var rep = await fillAll(root, { tag: 'financeiro ' + nome, comboQuery: S });
        ok('modal de "' + nome + '" preencheu campos', rep.length > 0, rep.length + ' campos');
        var vazios = Q.emptyControls(root);
        ok('nenhum campo vazio no modal de "' + nome + '"', vazios.length === 0, vazios.join(', '));
        var fechar = btn(/Cancelar|Fechar/i, root);
        if (fechar) fechar.click();
        await sleep(500);
        out.push({ aba: nome, campos: rep.length, vazios: vazios });
      } else { out.push({ aba: nome, campos: 0, nota: 'sem botão de criação' }); }
      var e3 = Q.screenErrors();
      ok('financeiro "' + nome + '" sem erro após modal', !e3, e3 || '');
    }
    /* abas nunca abertas ficam registradas */
    ok('abas do financeiro percorridas', abas.length > 0, abas.length + ' abas');
    out.push({ aba: 'Comissão', resultado: await comissaoMenu() });
    return out;
  };

  /* Comissão da NF da p9: colunas, ordenação pela Data NF, data com ano pela
     metade recusada e pagar/estornar pelo menu ⋮. Termina em aberto, como a
     p9 deixou — a p14 apaga a nota normalmente. */
  async function comissaoMenu() {
    function hojeLocal() {
      var d = new Date();
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    async function comissaoDaRodada() {
      var r = await api('GET', '/financeiro/comissoes?limit=100&search=' + encodeURIComponent(S));
      var lista = (r.body && (r.body.data || r.body)) || [];
      return lista.filter(function (c) { return c.nota_fiscal_id != null; })[0] || null;
    }
    var c = await comissaoDaRodada();
    ok('p13: comissão da NF da rodada encontrada', !!c, c && c.status);
    if (!c) return 'sem comissão da p9';

    var meio = await api('PATCH', '/financeiro/comissoes/' + c.uuid + '/pagamento', { data_pagamento: '0002-07-20', version: c.version });
    ok('p13: API recusa pagamento com ano pela metade (400)', meio.status === 400, meio.status + ' ' + meio.text.slice(0, 120));
    var futuro = await api('PATCH', '/financeiro/comissoes/' + c.uuid + '/pagamento', { data_pagamento: '2999-01-01', version: c.version });
    ok('p13: API recusa pagamento futuro (400)', futuro.status === 400, futuro.status + ' ' + futuro.text.slice(0, 120));

    var aba = btn(/^Comissão$/);
    ok('p13: aba Comissão', !!aba);
    if (!aba) return 'sem aba';
    aba.click(); await sleep(900); await settle(6000);
    var busca = document.querySelector('input[aria-label="Buscar comissões"]');
    if (busca) { Q.nativeSet(busca, S); await sleep(1200); await settle(); }

    var heads = all('thead th').filter(Q.vis).map(function (th) { return (th.innerText || '').trim(); });
    ok('p13: colunas da comissão na ordem combinada',
      heads.join('|') === 'Origem|Data NF|NF|Fornecedor|Cliente|Valor faturado|%|Comissão|Status|Ações', heads.join('|'));
    var thData = all('thead th').filter(function (th) { return /Data NF/.test(th.innerText || ''); })[0];
    ok('p13: Data NF começa decrescente', thData && thData.getAttribute('aria-sort') === 'descending', thData && thData.getAttribute('aria-sort'));
    var ordenar = thData && thData.querySelector('button');
    if (ordenar) { ordenar.click(); await sleep(900); await settle(); }
    thData = all('thead th').filter(function (th) { return /Data NF/.test(th.innerText || ''); })[0];
    ok('p13: clique em Data NF inverte para crescente', thData && thData.getAttribute('aria-sort') === 'ascending', thData && thData.getAttribute('aria-sort'));
    ok('p13: lista pediu ordem=asc', st.net.some(function (t) { return /\/financeiro\/comissoes\?.*ordem=asc/.test(t.u || ''); }));

    async function menuDaComissao() {
      var g = document.querySelector('button[aria-haspopup="menu"][aria-label^="Ações da comissão NF ' + (c.numero_nfe || 'sem número') + '"]');
      ok('p13: botão ⋮ da comissão', !!g);
      if (!g) return [];
      g.click(); await sleep(400);
      return all('[role=menu] [role=menuitem]').filter(Q.vis);
    }

    var pagar = item(await menuDaComissao(), /Registrar pagamento/);
    ok('p13: menu tem "Registrar pagamento"', !!pagar);
    if (pagar) {
      pagar.click();
      var d1 = await waitFor(function () { return Q.dlg(); }, 6000);
      var data = d1 && d1.querySelector('input[type=date]');
      var confirmar = btn(/Confirmar pagamento/, d1 || document);
      var antes = (await comissaoDaRodada()) || {};
      ['0002-07-20', '0020-07-20', '0202-07-20'].forEach(function (v) { if (data) Q.nativeSet(data, v); });
      await sleep(600);
      ok('p13: confirmar desabilitado com ano pela metade', !!confirmar && confirmar.disabled);
      var depoisMeio = (await comissaoDaRodada()) || {};
      ok('p13: digitar o ano não lança pagamento', depoisMeio.status === antes.status && depoisMeio.version === antes.version, depoisMeio.status);
      if (data) Q.nativeSet(data, hojeLocal());
      await sleep(400);
      if (confirmar && !confirmar.disabled) confirmar.click();
      await sleep(1200); await settle();
    }
    c = await comissaoDaRodada();
    ok('p13: comissão paga com a data de hoje', c && c.status === 'pago' && c.data_pagamento === hojeLocal(), c && JSON.stringify([c.status, c.data_pagamento]));
    ok('p13: tela mostra "Pago em"', /Pago em/.test(Q.bodyText()));

    var estornar = item(await menuDaComissao(), /Estornar pagamento/);
    ok('p13: menu da comissão paga tem "Estornar pagamento"', !!estornar);
    if (estornar) {
      estornar.click();
      var d2 = await waitFor(function () { return Q.dlg(); }, 6000);
      var b2 = btn(/^Estornar$/, d2 || document);
      if (b2) b2.click();
      await sleep(1200); await settle();
    }
    c = await comissaoDaRodada();
    ok('p13: estorno volta a comissão para em aberto', c && c.status === 'faturado' && c.data_pagamento == null, c && JSON.stringify([c.status, c.data_pagamento]));
    var e = Q.screenErrors();
    ok('p13: aba Comissão sem erro', !e, e || '');
    return c && c.status;
  }

  /* ---------------- P15 — vendedores (prepostos) no Financeiro, menu ⋮ do faturamento, ajuste de valor ----------------
     Roda antes da p14 (usa cliente/fornecedor da rodada) e limpa o que cria. */
  function dataOf(r) { return r && r.body && (r.body.data !== undefined ? r.body.data : r.body); }

  async function pedidoExternoLiberado(sufixo, extra) {
    var body = Object.assign({
      uuid: crypto.randomUUID(), cliente_uuid: st.ids.cliente, fornecedor_uuid: st.ids.fornecedor,
      numero_pedido_externo: S + '-' + sufixo, sistema_origem: 'QA ' + S, valor: 1000,
    }, extra || {});
    var c = await api('POST', '/pedidos/externos', body);
    ok('p15: pedido externo ' + sufixo + ' criado', c.status === 201, c.status + ' ' + c.text.slice(0, 160));
    var ped = dataOf(c);
    if (!ped || !ped.uuid) return null;
    var l = await api('PATCH', '/pedidos/' + ped.uuid + '/liberar', { version: ped.version });
    ok('p15: pedido ' + sufixo + ' liberado', l.status === 200, l.status + ' ' + l.text.slice(0, 160));
    return dataOf(l) || ped;
  }

  async function abrirMenuDaLinha(numero) {
    var busca = document.querySelector('input[type=search][aria-label="Buscar pedidos a faturar"]');
    if (busca) { Q.nativeSet(busca, String(numero)); await sleep(1200); await settle(); }
    var re = new RegExp('#' + numero + '(?!\\d)');
    var linha = all('tbody tr').filter(function (tr) { return Q.vis(tr) && re.test(tr.innerText); })[0];
    ok('p15: linha #' + numero + ' na fila', !!linha);
    var gatilho = linha && linha.querySelector('button[aria-haspopup="menu"]');
    ok('p15: botão ⋮ da linha #' + numero, !!gatilho, gatilho && gatilho.getAttribute('aria-label'));
    if (!gatilho) return [];
    gatilho.click(); await sleep(400);
    return all('[role=menu] [role=menuitem]').filter(Q.vis);
  }
  function item(itens, re) { return itens.filter(function (b) { return re.test(b.innerText); })[0] || null; }

  P.p15 = async function () {
    var focado = !!st.vendedoresOnly;
    if (!st.ids.fornecedor) {
      var fornFixture = await api('POST', '/fornecedores', { uuid: crypto.randomUUID(), razao_social: S + ' Fornecedor Vendedores' });
      ok('p15: fornecedor auxiliar criado', fornFixture.status === 201, fornFixture.status + ' ' + fornFixture.text.slice(0, 120));
      st.ids.fornecedor = dataOf(fornFixture) && dataOf(fornFixture).uuid;
      Q.flush();
    }
    if (!st.ids.cliente) {
      var clienteFixture = await api('POST', '/clientes', { uuid: crypto.randomUUID(), razao_social: S + ' Cliente Vendedores' });
      ok('p15: cliente auxiliar criado', clienteFixture.status === 201, clienteFixture.status + ' ' + clienteFixture.text.slice(0, 120));
      st.ids.cliente = dataOf(clienteFixture) && dataOf(clienteFixture).uuid;
      Q.flush();
    }
    if (!st.ids.cliente || !st.ids.fornecedor) return 'sem cliente/fornecedor auxiliar';
    var me = (await api('GET', '/auth/me')).body;
    var roles = (me && me.data && me.data.roles) || [];
    var admin = roles.some(function (r) { return String(r).toUpperCase() === 'ADMIN'; });
    if (!focado) ok('p15: usuário da rodada é ADMIN (Editar valor)', admin, JSON.stringify(roles));

    /* 1. menu lateral: Pedidos acima de Faturamento; Prepostos saiu do menu (virou aba Vendedores do Financeiro) */
    if (!focado) {
      var nav = all('nav a').map(function (a) { return a.innerText.trim(); }).filter(Boolean);
      ok('p15: menu tem Pedidos logo acima de Faturamento', nav.indexOf('Faturamento') - nav.indexOf('Pedidos') === 1, nav.join(' > '));
      ok('p15: menu não tem mais Prepostos', nav.indexOf('Prepostos') < 0, nav.join(' > '));
    }

    /* Data civil de São Paulo: Q.today() é UTC e vira o dia seguinte depois das 21h (backend recusa data futura). */
    var hojeSP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    async function abrirVendedores(visao) {
      await go('/prepostos');
      ok('p15: /prepostos redireciona para /financeiro?aba=vendedores', location.pathname === '/financeiro' && location.search === '?aba=vendedores', location.pathname + location.search);
      ok('p15: Financeiro abriu sem erro', !Q.screenErrors(), Q.screenErrors() || '');
      var abaV = btn(/^Vendedores$/);
      ok('p15: aba Vendedores existe no Financeiro', !!abaV);
      await sleep(400); await settle();
      if (!visao) {
        var filtro = document.querySelector('select[aria-label="Filtrar por status"]');
        if (filtro) Q.nativeSet(filtro, '');
        await sleep(500); await settle();
      }
      if (visao) { var v = btn(new RegExp('^' + visao + '$')); if (v) v.click(); await sleep(500); await settle(); }
    }

    /* 2. cadastro de vendedor pela tela (aba Vendedores → Cadastro) */
    await abrirVendedores('Cadastro de externos');
    var novo = btn(/Novo Vendedor/i);
    if (!ok('p15: botão "Novo Vendedor"', !!novo)) return 'sem botão';
    novo.click();
    var dlg = await waitFor(function () { return Q.dlg(); }, 6000);
    var root = dlg || document;
    Q.nativeSet(root.querySelector('#preposto-nome'), S + ' Preposto');
    Q.nativeSet(root.querySelector('#preposto-documento'), Q.cnpj('11' + S.replace(/\D/g, '') + '0002'));
    Q.nativeSet(root.querySelector('#preposto-percentual'), '3');
    var semContato = await Q.submitForm(root, /^Salvar$/);
    await sleep(250); await settle();
    ok('p15: cadastro exige telefone ou e-mail', semContato.ok && /Informe telefone ou e-mail/.test(Q.bodyText()));
    Q.nativeSet(root.querySelector('#preposto-email'), 'qa.' + S.toLowerCase() + '@exemplo.com');
    Q.nativeSet(root.querySelector('#preposto-documento'), '123');
    var docInvalido = await Q.submitForm(root, /^Salvar$/);
    await sleep(250); await settle();
    ok('p15: cadastro recusa CPF/CNPJ incompleto', docInvalido.ok && /CPF com 11 dígitos ou CNPJ com 14 dígitos/.test(Q.bodyText()));
    Q.nativeSet(root.querySelector('#preposto-documento'), Q.cnpj('11' + S.replace(/\D/g, '') + '0002'));
    var s = await Q.submitForm(root, /^Salvar$/);
    ok('p15: salvar preposto clicou', s.ok, s.why || '');
    await sleep(800); await settle();
    var lp = dataOf(await api('GET', '/prepostos?search=' + S)) || [];
    var preposto = Array.isArray(lp) ? lp[0] : null;
    ok('p15: preposto criado com 3%', !!preposto && Number(preposto.percentual_comissao) === 3, JSON.stringify(preposto && preposto.percentual_comissao));
    ok('p15: preposto aparece na lista', Q.bodyText().indexOf(S + ' Preposto') >= 0);
    if (!preposto) return 'sem preposto';
    st.ids.preposto = preposto.uuid; Q.flush();

    var buscaCadastro = document.querySelector('input[aria-label="Buscar vendedores externos"]');
    if (buscaCadastro) Q.nativeSet(buscaCadastro, S + ' Preposto');
    await sleep(850); await settle();
    ok('p15: busca por nome encontra vendedor externo', Q.bodyText().indexOf(S + ' Preposto') >= 0);
    var acoesCadastro = document.querySelector('button[aria-label="Ações de ' + S + ' Preposto"]');
    if (acoesCadastro) { acoesCadastro.click(); await sleep(250); }
    var verCadastro = item(all('[role=menu] [role=menuitem]').filter(Q.vis), /^Ver$/);
    ok('p15: menu do cadastro tem Ver', !!verCadastro);
    if (verCadastro) {
      verCadastro.click(); await sleep(250);
      var detalheCadastro = Q.dlg();
      ok('p15: detalhe mostra CPF/CNPJ e e-mail', !!detalheCadastro && detalheCadastro.innerText.indexOf(preposto.email) >= 0 && /CPF\/CNPJ/.test(detalheCadastro.innerText));
      var editarCadastro = btn(/^Editar$/, detalheCadastro || document);
      if (editarCadastro) editarCadastro.click();
    }
    var formEdicao = await waitFor(function () { var d = Q.dlg(); return d && d.querySelector('#preposto-telefone') ? d : null; }, 5000);
    ok('p15: formulário de edição abriu', !!formEdicao);
    if (formEdicao) {
      Q.nativeSet(formEdicao.querySelector('#preposto-telefone'), '11988887777');
      Q.nativeSet(formEdicao.querySelector('#preposto-endereco'), 'Rua QA ' + S + ', 10');
      var salvouEdicao = await Q.submitForm(formEdicao, /^Salvar$/);
      ok('p15: edição do vendedor enviada', salvouEdicao.ok, salvouEdicao.why || '');
      await sleep(600); await settle();
      preposto = dataOf(await api('GET', '/prepostos/' + preposto.uuid)) || preposto;
      ok('p15: telefone e endereço persistiram', preposto.telefone && preposto.telefone.replace(/\D/g, '') === '11988887777' && preposto.endereco_completo === 'Rua QA ' + S + ', 10');
    }
    if (buscaCadastro) {
      Q.nativeSet(buscaCadastro, preposto.documento);
      await sleep(850); await settle();
      ok('p15: busca por CPF/CNPJ encontra vendedor externo', !!document.querySelector('button[aria-label="Ações de ' + S + ' Preposto"]'));
      Q.nativeSet(buscaCadastro, preposto.telefone);
      await sleep(850); await settle();
      ok('p15: busca por telefone encontra vendedor externo', !!document.querySelector('button[aria-label="Ações de ' + S + ' Preposto"]'));
      Q.nativeSet(buscaCadastro, preposto.email);
      await sleep(850); await settle();
      ok('p15: busca por e-mail encontra vendedor externo', !!document.querySelector('button[aria-label="Ações de ' + S + ' Preposto"]'));
      Q.nativeSet(buscaCadastro, ''); await sleep(600); await settle();
    }

    /* CPF com telefone como único contato, duplicidade e exclusão pela tela. */
    var baseCpf = ('529' + S.replace(/\D/g, '')).slice(0, 9);
    function digitoCpf(base, pesoInicial) {
      var soma = 0;
      for (var di = 0; di < base.length; di++) soma += Number(base[di]) * (pesoInicial - di);
      var resto = (soma * 10) % 11;
      return String(resto === 10 ? 0 : resto);
    }
    var cpf = baseCpf + digitoCpf(baseCpf, 10);
    cpf += digitoCpf(cpf, 11);
    novo = btn(/Novo Vendedor/i); if (novo) novo.click();
    var dlgCpf = await waitFor(function () { return Q.dlg(); }, 5000);
    ok('p15: formulário de novo vendedor reabre', !!dlgCpf);
    if (dlgCpf) {
      Q.nativeSet(dlgCpf.querySelector('#preposto-nome'), S + ' CPF');
      Q.nativeSet(dlgCpf.querySelector('#preposto-documento'), cpf);
      Q.nativeSet(dlgCpf.querySelector('#preposto-telefone'), '11977776666');
      Q.nativeSet(dlgCpf.querySelector('#preposto-percentual'), '2');
      var cpfSalvo = await Q.submitForm(dlgCpf, /^Salvar$/);
      ok('p15: CPF e telefone sem e-mail enviados', cpfSalvo.ok, cpfSalvo.why || '');
      await sleep(650); await settle();
    }
    var cpfs = dataOf(await api('GET', '/prepostos?search=' + cpf)) || [];
    var prepostoCpf = Array.isArray(cpfs) ? cpfs[0] : null;
    ok('p15: CPF e telefone persistiram sem e-mail', !!prepostoCpf && prepostoCpf.documento === cpf && String(prepostoCpf.telefone || '').replace(/\D/g, '') === '11977776666' && !prepostoCpf.email);
    if (prepostoCpf) {
      st.ids.extras = st.ids.extras || [];
      st.ids.extras.push({ path: '/prepostos/' + prepostoCpf.uuid, label: 'vendedor CPF', versioned: true }); Q.flush();
      novo = btn(/Novo Vendedor/i); if (novo) novo.click();
      var dlgDup = await waitFor(function () { return Q.dlg(); }, 5000);
      if (dlgDup) {
        Q.nativeSet(dlgDup.querySelector('#preposto-nome'), S + ' Duplicado');
        Q.nativeSet(dlgDup.querySelector('#preposto-documento'), cpf);
        Q.nativeSet(dlgDup.querySelector('#preposto-email'), 'dup.' + S.toLowerCase() + '@exemplo.com');
        await Q.submitForm(dlgDup, /^Salvar$/);
        await sleep(450); await settle();
        ok('p15: CPF duplicado mostra conflito', /já existe no cadastro/.test(Q.bodyText()));
        var cancelarDup = btn(/^Cancelar$/, dlgDup); if (cancelarDup) cancelarDup.click();
        await sleep(250);
      }
      var acoesCpf = document.querySelector('button[aria-label="Ações de ' + S + ' CPF"]');
      if (acoesCpf) { acoesCpf.click(); await sleep(250); }
      var excluirCpf = item(all('[role=menu] [role=menuitem]').filter(Q.vis), /^Excluir$/);
      ok('p15: menu do vendedor CPF tem Excluir', !!excluirCpf);
      if (excluirCpf) {
        excluirCpf.click();
        var confirmaCpf = await waitFor(function () { return Q.dlg(); }, 5000);
        var botaoExcluir = btn(/^Excluir$/, confirmaCpf || document);
        if (botaoExcluir) botaoExcluir.click();
        await sleep(600); await settle();
        var cpfRemovido = await api('GET', '/prepostos/' + prepostoCpf.uuid);
        ok('p15: vendedor CPF excluído pela tela', cpfRemovido.status === 404, cpfRemovido.status);
      }
    }

    /* 3. pedido com preposto: tela de edição mostra no campo Vendedor */
    var ped = await pedidoExternoLiberado('P1', { preposto_uuid: preposto.uuid });
    if (!ped) return 'sem pedido';
    st.ids.pedidoPreposto = ped.uuid; Q.flush();
    var det = dataOf(await api('GET', '/pedidos/' + ped.uuid));
    ok('p15: pedido devolve só uuid+nome do preposto', det.preposto && det.preposto.nome === preposto.nome && det.preposto.documento === undefined && det.preposto.percentual_comissao === undefined, JSON.stringify(det.preposto));

    /* 4. faturamento: menu ⋮ com todos os itens, Ver PDF, Editar valor */
    if (!focado) {
    await screen('/faturamento', 'Faturamento');
    var itens = await abrirMenuDaLinha(det.numero_pedido);
    var nomes = itens.map(function (b) { return b.innerText.trim(); });
    ['Ver detalhes', 'Registrar nota', 'Ver PDF', 'Cancelar pedido'].forEach(function (n) {
      ok('p15: menu ⋮ tem "' + n + '"', nomes.indexOf(n) >= 0, nomes.join(', '));
    });
    ok('p15: "Editar valor" ' + (admin ? 'visível para ADMIN' : 'oculto para não-ADMIN'), (nomes.indexOf('Editar valor') >= 0) === admin, nomes.join(', '));

    var restaurar = (function () {
      window.__QA_BLOB = null; window.__QA_POPUPS = [];
      var oco = URL.createObjectURL; var oo = window.open;
      URL.createObjectURL = function (b) { if (b && b.type === 'application/pdf') window.__QA_BLOB = b; return oco.call(URL, b); };
      window.open = function () { var f = { location: { href: '' }, document: { write: function () {} }, close: function () {} }; window.__QA_POPUPS.push(f); return f; };
      return function () { URL.createObjectURL = oco; window.open = oo; };
    })();
    try {
      var verPdf = item(itens, /^Ver PDF$/);
      if (verPdf) verPdf.click();
      var blob = await waitFor(function () { return window.__QA_BLOB; }, 30000);
      ok('p15: Ver PDF pelo ⋮ gerou PDF', !!blob && blob.size > 4000, blob && (blob.type + ' ' + blob.size + 'B'));
      if (blob) {
        var raw = await new Response(blob).text();
        ok('p15: PDF começa com %PDF', raw.indexOf('%PDF') === 0);
      }
    } finally { restaurar(); }
    await waitFor(function () { return !/Gerando PDF/.test(Q.bodyText()); }, 15000);

    if (admin) {
      itens = await abrirMenuDaLinha(det.numero_pedido);
      var editar = item(itens, /^Editar valor$/);
      if (editar) editar.click();
      var d2 = await waitFor(function () { return Q.dlg(); }, 6000);
      var r2 = d2 || document;
      Q.nativeSet(r2.querySelector('#ajuste_valor'), '900,00');
      Q.nativeSet(r2.querySelector('#ajuste_motivo'), 'Ajuste QA ' + S);
      var s2 = await Q.submitForm(r2, /^Salvar valor$/);
      ok('p15: salvar valor clicou', s2.ok, s2.why || '');
      await sleep(1000); await settle();
      var fd = dataOf(await api('GET', '/faturamento/pedidos/' + ped.uuid));
      ok('p15: valor ajustado 900 e original preservado 1000', fd && fd.valor === '900.00' && fd.valor_original === '1000.00', fd && (fd.valor + ' / ' + fd.valor_original));
      ok('p15: ajuste registra motivo e autor', fd && fd.valor_ajustado_motivo === 'Ajuste QA ' + S && !!(fd.valorAjustadoPor && fd.valorAjustadoPor.nome), fd && JSON.stringify(fd.valorAjustadoPor));
      ok('p15: fila mostra selo "Ajustado"', /ajustado/i.test(Q.bodyText()));
    }
    }

    /* 5. nota → venda do preposto (3% da nota) */
    var valorNota = admin && !focado ? 900 : 1000;
    var nota = await api('POST', '/faturamento/pedidos/' + ped.uuid + '/notas', { uuid: crypto.randomUUID(), numero_nota: S + '-NF1', valor: valorNota });
    ok('p15: nota registrada', nota.status === 201, nota.status + ' ' + nota.text.slice(0, 160));
    var fdepois = dataOf(await api('GET', '/faturamento/pedidos/' + ped.uuid));
    ok('p15: nota igual ao valor ajustado conclui o pedido', fdepois && fdepois.status === 'faturado', fdepois && fdepois.status);

    await abrirVendedores();
    var temLinha = await waitFor(function () { return Q.bodyText().indexOf(S + '-NF1') >= 0; }, 8000);
    ok('p15: venda da nota aparece na aba Vendedores', !!temLinha);
    var esperado = round2(valorNota * 0.03);
    ok('p15: comissão = 3% da nota na tela', hasScreenNum(esperado), esperado);
    var vendas = dataOf(await api('GET', '/prepostos/vendas?preposto_uuid=' + preposto.uuid)) || [];
    var venda = vendas[0];
    ok('p15: API da venda com 3%', venda && venda.perc_comissao === '3.00' && near(venda.valor_comissao, esperado), venda && JSON.stringify([venda.perc_comissao, venda.valor_comissao]));

    function linhaDaNota() { return all('tbody tr').filter(function (tr) { return Q.vis(tr) && tr.innerText.indexOf(S + '-NF1') >= 0; })[0]; }
    var buscaVenda = document.querySelector('input[aria-label="Buscar comissões de vendedores"]');
    if (buscaVenda) {
      Q.nativeSet(buscaVenda, S + '-NF1'); await sleep(850); await settle();
      ok('p15: filtro por busca da NF mantém a venda', !!linhaDaNota());
      Q.nativeSet(buscaVenda, S + '-INEXISTENTE'); await sleep(850); await settle();
      ok('p15: busca inexistente esconde a venda', !linhaDaNota());
      Q.nativeSet(buscaVenda, ''); await sleep(850); await settle();
    }
    var statusVenda = document.querySelector('select[aria-label="Filtrar por status"]');
    if (statusVenda) {
      Q.nativeSet(statusVenda, 'aguardando'); await sleep(450); await settle();
      ok('p15: filtro Aguardando mostra a venda', !!linhaDaNota());
      Q.nativeSet(statusVenda, 'liberada'); await sleep(450); await settle();
      ok('p15: filtro Liberada esconde venda aguardando', !linhaDaNota());
      Q.nativeSet(statusVenda, ''); await sleep(450); await settle();
    }
    var filtroVendedor = document.querySelector('input[role=combobox][aria-label="Filtrar por vendedor"]');
    if (filtroVendedor) {
      var vendedorEscolhido = await Q.fillCombobox(filtroVendedor, S + ' Preposto');
      await sleep(450); await settle();
      ok('p15: filtro por vendedor externo mantém a venda', vendedorEscolhido.ok && !!linhaDaNota(), vendedorEscolhido.picked || vendedorEscolhido.why);
      await Q.clearCombobox(filtroVendedor); await sleep(450); await settle();
    }
    var filtroFornecedor = document.querySelector('input[role=combobox][aria-label="Filtrar por fornecedor"]');
    if (filtroFornecedor) {
      var fornecedorEscolhido = await Q.fillCombobox(filtroFornecedor, S);
      await sleep(450); await settle();
      ok('p15: filtro por fornecedor mantém a venda', fornecedorEscolhido.ok && !!linhaDaNota(), fornecedorEscolhido.picked || fornecedorEscolhido.why);
      await Q.clearCombobox(filtroFornecedor); await sleep(450); await settle();
    }
    var filtroInicio = document.querySelector('input[type=date][aria-label="Data inicial"]');
    var filtroFim = document.querySelector('input[type=date][aria-label="Data final"]');
    if (filtroInicio && filtroFim) {
      var fimOriginal = filtroFim.value;
      var anoMes = hojeSP.slice(0, 7).split('-');
      var fimMesAnterior = new Date(Number(anoMes[0]), Number(anoMes[1]) - 1, 0);
      var mesAnterior = fimMesAnterior.getFullYear() + '-' + String(fimMesAnterior.getMonth() + 1).padStart(2, '0');
      Q.nativeSet(filtroInicio, mesAnterior + '-01'); await sleep(350); await settle();
      Q.nativeSet(filtroFim, mesAnterior + '-' + String(fimMesAnterior.getDate()).padStart(2, '0'));
      await sleep(500); await settle();
      ok('p15: período anterior esconde a venda atual', !linhaDaNota());
      Q.nativeSet(filtroFim, fimOriginal); await sleep(500); await settle();
      ok('p15: período restaurado mostra a venda', !!linhaDaNota());
    }

    /* 6. vendedor só libera depois que a empresa recebe a comissão da NF (aba Comissão) */
    ok('p15: venda nasce aguardando a empresa', venda && venda.situacao === 'aguardando', venda && venda.situacao);
    ok('p15: tela mostra "AGUARDANDO EMPRESA"', /AGUARDANDO EMPRESA/.test(Q.bodyText()));
    function linhaVenda() { return all('tbody tr').filter(function (tr) { return Q.vis(tr) && tr.innerText.indexOf(S + '-NF1') >= 0; })[0]; }
    var lv = linhaVenda();
    var g = lv && lv.querySelector('button[aria-haspopup="menu"]');
    if (g) { g.click(); await sleep(400); }
    var bloqueado = item(all('[role=menu] [role=menuitem]').filter(Q.vis), /aguardando empresa/);
    ok('p15: pagamento ao vendedor desabilitado enquanto aguarda', !!bloqueado && bloqueado.disabled, bloqueado && String(bloqueado.disabled));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(300);
    var cedo = await api('PATCH', '/prepostos/vendas/' + venda.uuid + '/pagamento', { data_pagamento: hojeSP, version: venda.version });
    ok('p15: API recusa pagar vendedor antes da empresa receber (409)', cedo.status === 409, cedo.status + ' ' + cedo.text.slice(0, 120));

    var listaCom = dataOf(await api('GET', '/financeiro/comissoes?limit=100&search=' + encodeURIComponent(S + '-NF1'))) || [];
    var comEmpresa = listaCom.filter(function (c) { return c.numero_nfe === S + '-NF1'; })[0];
    ok('p15: comissão da empresa existe para a NF', !!comEmpresa, listaCom.length);
    if (comEmpresa) {
      var pagaEmp = await api('PATCH', '/financeiro/comissoes/' + comEmpresa.uuid + '/pagamento', { data_pagamento: hojeSP, version: comEmpresa.version });
      ok('p15: comissão da empresa paga', pagaEmp.status === 200, pagaEmp.status + ' ' + pagaEmp.text.slice(0, 120));
      comEmpresa = dataOf(pagaEmp) || comEmpresa;
    }
    venda = (dataOf(await api('GET', '/prepostos/vendas?preposto_uuid=' + preposto.uuid)) || [])[0];
    ok('p15: venda liberada para o vendedor', venda && venda.situacao === 'liberada', venda && venda.situacao);

    /* 7. pagar pela tela → saída no Financeiro → trava → estornar */
    await abrirVendedores();
    await waitFor(function () { return !!linhaVenda(); }, 8000);
    ok('p15: tela mostra "LIBERADA"', /LIBERADA/.test(Q.bodyText()));

    /* 7a. "Gerar relatório": demonstrativo do vendedor com o que a tela mostra.
       Sem vendedor fica bloqueado; com o vendedor da rodada gera o PDF e baixa
       `comissao-<vendedor>-<inicio>_<fim>.pdf` (conferido fora com pdftotext). */
    var botaoRelatorio = btn(/^Gerar relatório$/);
    ok('p15: botão "Gerar relatório" existe', !!botaoRelatorio);
    ok('p15: relatório bloqueado sem vendedor', !!botaoRelatorio && botaoRelatorio.getAttribute('aria-disabled') === 'true');
    ok('p15: relatório explica que falta o vendedor', /Escolha um vendedor para gerar o relatório/.test(Q.bodyText()));
    var filtroVendedorRel = document.querySelector('input[role=combobox][aria-label="Filtrar por vendedor"]');
    /* Sem o filtro o PDF não seria testado: falha visível em vez de pular. */
    if (ok('p15: filtro de vendedor existe para o relatório', !!filtroVendedorRel)) {
      var escolhidoRel = await Q.fillCombobox(filtroVendedorRel, S + ' Preposto');
      await sleep(600); await settle();
      ok('p15: vendedor da rodada escolhido para o relatório', escolhidoRel.ok, escolhidoRel.picked || escolhidoRel.why);
      await waitFor(function () { var b = btn(/^Gerar relatório$/); return b && b.getAttribute('aria-disabled') === 'false'; }, 8000);
      var rel = await gerarPdf('relatório de comissão', /^Gerar relatório$/);
      if (rel) ok('p15: relatório tem logo e cabe numa página', rel.imagens >= 1 && rel.pages === 1, rel.imagens + ' imagens, ' + rel.pages + ' páginas');
      st.ids.relatorioComissao = { esperadoComissao: esperado, valorNota: valorNota, vendedor: S + ' Preposto' }; Q.flush();
      await Q.clearCombobox(filtroVendedorRel); await sleep(450); await settle();
    }
    lv = linhaVenda();
    g = lv && lv.querySelector('button[aria-haspopup="menu"]');
    if (g) { g.click(); await sleep(400); }
    var pagar = item(all('[role=menu] [role=menuitem]').filter(Q.vis), /^Registrar pagamento$/);
    ok('p15: menu da venda tem "Registrar pagamento"', !!pagar);
    if (pagar) {
      pagar.click();
      var d3 = await waitFor(function () { return Q.dlg(); }, 6000);
      var s3 = await Q.submitForm(d3 || document, /Confirmar pagamento/);
      ok('p15: confirmar pagamento clicou', s3.ok, s3.why || '');
      await sleep(1000); await settle();
    }
    venda = (dataOf(await api('GET', '/prepostos/vendas?preposto_uuid=' + preposto.uuid)) || [])[0];
    ok('p15: venda paga', venda && venda.status === 'pago', venda && venda.status);
    ok('p15: tela mostra "Pago em"', /Pago em/.test(Q.bodyText()));
    var lanc = dataOf(await api('GET', '/financeiro/lancamentos?limit=100')) || [];
    var mov = lanc.filter(function (m) { return (m.descricao || '').indexOf(S + '-NF1') >= 0; })[0];
    ok('p15: saída "Custo Rotativo" no Financeiro com o valor da comissão', mov && mov.tipo === 'Custo Rotativo' && near(mov.valor, esperado), mov && JSON.stringify([mov.tipo, mov.valor, mov.descricao]));
    if (mov) {
      var delMov = await api('DELETE', '/financeiro/lancamentos/' + mov.uuid + '?version=' + mov.version);
      ok('p15: Financeiro recusa apagar a saída da comissão (409)', delMov.status === 409, delMov.status);
    }
    var notaReg = dataOf(nota);
    var delNota = await api('DELETE', '/faturamento/notas/' + notaReg.uuid + '?version=' + notaReg.version);
    ok('p15: nota com comissão de preposto paga não exclui (409)', delNota.status === 409, delNota.status);
    if (comEmpresa) {
      var estEmp = await api('PATCH', '/financeiro/comissoes/' + comEmpresa.uuid + '/estorno', { version: comEmpresa.version });
      ok('p15: estornar comissão da empresa com vendedor pago é recusado (409)', estEmp.status === 409, estEmp.status + ' ' + estEmp.text.slice(0, 120));
    }

    lv = linhaVenda(); g = lv && lv.querySelector('button[aria-haspopup="menu"]');
    if (g) { g.click(); await sleep(400); }
    var estornar = item(all('[role=menu] [role=menuitem]').filter(Q.vis), /Estornar pagamento/);
    ok('p15: menu da venda paga tem "Estornar pagamento"', !!estornar);
    if (estornar) {
      estornar.click();
      var d4 = await waitFor(function () { return Q.dlg(); }, 6000);
      var b4 = btn(/^Estornar$/, d4 || document);
      if (b4) b4.click();
      await sleep(1200); await settle();
    }
    venda = (dataOf(await api('GET', '/prepostos/vendas?preposto_uuid=' + preposto.uuid)) || [])[0];
    ok('p15: estorno volta a venda para liberada', venda && venda.status === 'pendente' && venda.situacao === 'liberada', venda && (venda.status + '/' + venda.situacao));
    if (comEmpresa) {
      var emp = (dataOf(await api('GET', '/financeiro/comissoes?limit=100&search=' + encodeURIComponent(S + '-NF1'))) || [])
        .filter(function (c) { return c.uuid === comEmpresa.uuid; })[0];
      var estEmp2 = emp && await api('PATCH', '/financeiro/comissoes/' + emp.uuid + '/estorno', { version: emp.version });
      ok('p15: comissão da empresa estornada depois do vendedor', !!estEmp2 && estEmp2.status === 200, estEmp2 && estEmp2.status);
      venda = (dataOf(await api('GET', '/prepostos/vendas?preposto_uuid=' + preposto.uuid)) || [])[0];
      ok('p15: estorno da empresa volta a venda para aguardando', venda && venda.situacao === 'aguardando', venda && venda.situacao);
    }
    if (mov) {
      var movDepois = await api('GET', '/financeiro/lancamentos/' + mov.uuid);
      ok('p15: estorno apaga a saída do Financeiro', movDepois.status === 404, movDepois.status);
    }

    /* 8. cancelar pedido pelo ⋮ (pedido sem nota) */
    var ped2 = focado ? null : await pedidoExternoLiberado('P2');
    if (ped2) {
      st.ids.pedidoCancelar = ped2.uuid; Q.flush();
      await screen('/faturamento', 'Faturamento');
      var it2 = await abrirMenuDaLinha(ped2.numero_pedido);
      var canc = item(it2, /^Cancelar pedido$/);
      if (canc) canc.click();
      var d5 = await waitFor(function () { return Q.dlg(); }, 6000);
      var b5 = btn(/^Cancelar pedido$/, d5 || document);
      ok('p15: diálogo de confirmação do cancelamento', !!b5);
      if (b5) b5.click();
      await sleep(1200); await settle();
      var p2d = dataOf(await api('GET', '/pedidos/' + ped2.uuid));
      ok('p15: pedido cancelado pelo ⋮', p2d && p2d.status === 'cancelado', p2d && p2d.status);
    }

    /* 8. limpeza da fase */
    var limp = [];
    var n1 = dataOf(await api('GET', '/faturamento/pedidos/' + ped.uuid));
    var notas = (n1 && n1.notas) || [];
    for (var i = 0; i < notas.length; i++) {
      limp.push((await api('DELETE', '/faturamento/notas/' + notas[i].uuid + '?version=' + notas[i].version)).status);
    }
    var pedidosFase = [ped.uuid, ped2 && ped2.uuid].filter(Boolean);
    for (var j = 0; j < pedidosFase.length; j++) {
      var cur = dataOf(await api('GET', '/pedidos/' + pedidosFase[j]));
      if (cur) limp.push((await api('DELETE', '/pedidos/' + pedidosFase[j] + '?version=' + cur.version)).status);
    }
    var prep = dataOf(await api('GET', '/prepostos/' + preposto.uuid));
    if (prep) limp.push((await api('DELETE', '/prepostos/' + preposto.uuid + '?version=' + prep.version)).status);
    ok('p15: limpeza da fase (notas, pedidos, preposto)', limp.every(function (c) { return c === 200 || c === 204; }), limp.join(','));
    var sobra = dataOf(await api('GET', '/prepostos?search=' + S)) || [];
    ok('p15: preposto da rodada removido', Array.isArray(sobra) && sobra.length === 0, sobra.length);
    Q.flush();
    return { preposto: preposto.uuid, pedido: ped.uuid, limpeza: limp };
  };

  /* ---------------- P14 — limpeza ---------------- */
  P.p14 = async function () {
    var res = [];
    /* DELETE de pedido e SAC exige ?version= (lock otimista) */
    async function del(path, label, getPath) {
      if (!path) return;
      var q = '';
      if (getPath) {
        var cur = await api('GET', getPath);
        if (cur.status === 404) {
          res.push({ alvo: label, status: 404, corpo: 'já removido' });
          return;
        }
        var v = cur.body && cur.body.data && cur.body.data.version;
        if (v != null) q = '?version=' + v;
      }
      var r = await api('DELETE', path + q);
      res.push({ alvo: label, status: r.status, corpo: r.status >= 400 ? r.text.slice(0, 160) : '' });
    }
    var extras = st.ids.extras || [];
    for (var x = 0; x < extras.length; x++) {
      await del(extras[x].path, extras[x].label || extras[x].path, extras[x].versioned ? extras[x].path : null);
    }
    /* toda nota do pedido, não só a última registrada */
    var pedidosComNota = [st.ids.pedidoLiberado, st.ids.pedido, st.ids.pedidoPreposto].filter(Boolean);
    for (var pi = 0; pi < pedidosComNota.length; pi++) {
      var det = await api('GET', '/faturamento/pedidos/' + pedidosComNota[pi]);
      var notas = (det.body && det.body.data && det.body.data.notas) || [];
      for (var ni = 0; ni < notas.length; ni++) {
        var vendas = (await api('GET', '/prepostos/vendas?search=' + encodeURIComponent(notas[ni].numero_nota))).body;
        var listaVendas = vendas && (vendas.data || vendas) || [];
        if (Array.isArray(listaVendas)) for (var vi = 0; vi < listaVendas.length; vi++) {
          if (listaVendas[vi].status === 'pago') {
            var estV = await api('PATCH', '/prepostos/vendas/' + listaVendas[vi].uuid + '/pagamento', { data_pagamento: null, version: listaVendas[vi].version });
            res.push({ alvo: 'pagamento do vendedor ' + notas[ni].numero_nota, status: estV.status, corpo: estV.status >= 400 ? estV.text.slice(0, 160) : '' });
          }
        }
        var cr = await api('GET', '/financeiro/comissoes?limit=100&search=' + encodeURIComponent(notas[ni].numero_nota));
        var cs = cr.body && (cr.body.data || cr.body) || [];
        if (Array.isArray(cs)) for (var ci = 0; ci < cs.length; ci++) {
          if (cs[ci].numero_nfe === notas[ni].numero_nota && cs[ci].status === 'pago') {
            var estC = await api('PATCH', '/financeiro/comissoes/' + cs[ci].uuid + '/estorno', { version: cs[ci].version });
            res.push({ alvo: 'pagamento da empresa ' + notas[ni].numero_nota, status: estC.status, corpo: estC.status >= 400 ? estC.text.slice(0, 160) : '' });
          }
        }
        var r = await api('DELETE', '/faturamento/notas/' + notas[ni].uuid + '?version=' + notas[ni].version);
        res.push({ alvo: 'nota fiscal ' + notas[ni].numero_nota, status: r.status, corpo: r.status >= 400 ? r.text.slice(0, 160) : '' });
      }
    }
    if (st.ids.sac) await del('/sac/' + st.ids.sac, 'chamado SAC', '/sac/' + st.ids.sac);
    if (st.ids.pedido) await del('/pedidos/' + st.ids.pedido, 'pedido interno', '/pedidos/' + st.ids.pedido);
    if (st.ids.pedidoExterno) await del('/pedidos/' + st.ids.pedidoExterno, 'pedido externo', '/pedidos/' + st.ids.pedidoExterno);
    if (st.ids.pedidoExternoCross) await del('/pedidos/' + st.ids.pedidoExternoCross, 'pedido externo (outro fornecedor)', '/pedidos/' + st.ids.pedidoExternoCross);
    if (st.ids.pedidoPreposto) await del('/pedidos/' + st.ids.pedidoPreposto, 'pedido com vendedor', '/pedidos/' + st.ids.pedidoPreposto);
    if (st.ids.produto) await del('/produtos/' + st.ids.produto, 'produto');
    if (st.ids.cliente) await del('/clientes/' + st.ids.cliente, 'cliente');
    if (st.ids.fornecedor) await del('/fornecedores/' + st.ids.fornecedor, 'fornecedor');
    if (st.ids.transportadora) await del('/transportadoras/' + st.ids.transportadora, 'transportadora');
    /* 404 também é sucesso idempotente: uma rodada interrompida pode ter sido
       limpa manualmente antes de p14 ser repetida. */
    res.forEach(function (r) { ok('limpeza: ' + r.alvo + ' removido', r.status === 200 || r.status === 204 || r.status === 404, r.status + ' ' + r.corpo); });
    var buscas = [
      ['clientes', '/clientes?search=' + S],
      ['fornecedores', '/fornecedores?search=' + S],
      ['produtos', '/produtos?search=' + S],
      ['transportadoras', '/transportadoras?search=' + S],
      ['prepostos', '/prepostos?search=' + S],
      ['pedidos', '/pedidos?search=' + S + '&limit=100'],
      ['SAC', '/sac?search=' + S + '&limit=100'],
    ];
    var sobras = [];
    for (var bi = 0; bi < buscas.length; bi++) {
      var lista = await api('GET', buscas[bi][1]);
      var dados = lista.body && lista.body.data;
      var linhas = Array.isArray(dados) ? dados : dados && Array.isArray(dados.items) ? dados.items : [];
      var encontrou = JSON.stringify(linhas).indexOf(S) >= 0;
      ok('limpeza: stamp ausente em ' + buscas[bi][0], lista.status === 200 && !encontrou,
        lista.status + (encontrou ? ' encontrou ' + S : ''));
      if (encontrou || lista.status !== 200) sobras.push({ alvo: buscas[bi][0], status: lista.status, encontrou: encontrou });
    }
    st.ids.limpeza = res; Q.flush();
    return { removidos: res, sobras: sobras };
  };

  return 'fases: ' + Object.keys(P).join(',');
})();
