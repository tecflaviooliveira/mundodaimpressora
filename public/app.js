const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const registrationDialog = document.querySelector('#registration-dialog');
const moneyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', timeZone: 'America/Sao_Paulo' });
const longDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const safe = value => String(value ?? '').replace(/[&<>"']/g, chr => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[chr]);
const normalize = value => String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
const matches = (query, values) => normalize(values.join(' ')).includes(normalize(query));
const money = value => moneyFormat.format((value ?? 0) / 100);
const cents = value => Math.round(Number(value || 0) * 100);
const date = value => value ? shortDate.format(new Date(value.length === 10 ? `${value}T12:00:00-03:00` : value)).replace('.', '') : '—';
const timestamp = value => value ? timeFormat.format(new Date(value)) : '—';
const dateText = value => longDate.format(new Date(`${value}T12:00:00-03:00`));
const icon = name => `<i class="ph ph-${name}" aria-hidden="true"></i>`;
const brand = `<div class="brand"><span class="brand-icon">${icon('printer')}</span><div><span class="brand-name">Mundo da Impressora</span><span class="brand-desc">Assistência técnica</span></div></div>`;

const navigation = [
  { label: 'Operação', pages: [
    ['overview', 'Visão geral', 'squares-four'], ['orders', 'Ordens de serviço', 'clipboard-text'],
    ['clients', 'Clientes', 'users'], ['equipment', 'Equipamentos', 'printer'], ['stock', 'Peças e estoque', 'package']
  ] },
  { label: 'Gestão', pages: [
    ['agenda', 'Agenda técnica', 'calendar-blank'], ['contracts', 'Contratos e garantia', 'shield-check'],
    ['finance', 'Financeiro', 'wallet'], ['reports', 'Relatórios', 'chart-bar']
  ] }
];
const pageInfo = new Map(navigation.flatMap(group => group.pages).map(page => [page[0], page]));
const palette = ['#a4aec5', '#9783ed', '#e8aa52', '#ed8381', '#7192e8', '#42b692'];
let state;
let version;
let meta;
let page = 'overview';
let mobile = false;
let photos = [];
let dragged = '';
let submitting = false;
let searchReturn;
const filters = { overview: { query: '', stage: '', view: 'list' }, orders: { query: '', stage: '', view: 'list' } };

const client = id => state.clients.find(record => record.id === id);
const equipment = id => state.equipment.find(record => record.id === id);
const order = id => state.orders.find(record => record.id === id);
const model = item => item && `${item.brand} ${item.model}`;
const orderNumber = record => `OS-${record.number}`;
const total = record => record.labor + record.budget.reduce((sum, line) => sum + line.price * line.quantity, 0);
const initials = value => value.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
const stageChip = stage => `<span class="chip stage-${stage}">${safe(meta.stages[stage])}</span>`;
const chip = (label, color) => `<span class="chip stage-${color}">${safe(label)}</span>`;
const hasLowStock = item => item.amount <= item.minimum;
const currencyField = value => ((value ?? 0) / 100).toFixed(2);
const publicLink = record => `${meta.publicOrigin}/acompanhar/${record.token}`;
const avatar = (value, index = 0) => `<span class="avatar ${['', 'blue', 'green', 'rose', 'gold'][index % 5]}" aria-hidden="true">${safe(initials(value))}</span>`;

function button(label, action, { glyph = '', css = '', id = '', extra = '', type = 'button' } = {}) {
  return `<button type="${type}" class="button ${css}" data-action="${action}" data-id="${safe(id)}" ${extra}>${glyph ? icon(glyph) : ''}${safe(label)}</button>`;
}

function iconButton(label, action, glyph, id = '') {
  return `<button type="button" class="icon-button" title="${safe(label)}" aria-label="${safe(label)}" data-action="${action}" data-id="${safe(id)}">${icon(glyph)}</button>`;
}

const empty = (title, message = '', glyph = 'tray') => `<div class="empty">${icon(glyph)}<strong>${safe(title)}</strong>${message ? `<span>${safe(message)}</span>` : ''}</div>`;
const searchField = (key, value, placeholder) => `<label class="input-with-icon">${icon('magnifying-glass')}<input type="search" data-filter="${key}" value="${safe(value)}" aria-label="${safe(placeholder)}" placeholder="${safe(placeholder)}"></label>`;

function renderShell() {
  const active = state.orders.filter(item => item.stage < 6).length;
  const alerts = state.stock.filter(hasLowStock).length;
  app.innerHTML = `<div class="shell">
    <button type="button" class="mobile-shade ${mobile ? 'open' : ''}" data-action="menu" aria-label="Fechar menu"></button>
    <aside class="sidebar ${mobile ? 'mobile-open' : ''}" aria-label="Menu principal">${brand}
      <nav class="navigation">${navigation.map(group => `<div class="nav-group"><span class="nav-label">${group.label}</span>${group.pages.map(([id, label, glyph]) =>
        `<button class="nav-link" type="button" data-action="navigate" data-id="${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${label}</span></button>`).join('')}</div>`).join('')}
      </nav>
      <div class="side-footer"><div class="workspace-user">${avatar('Equipe Técnica')}<div><strong>Equipe técnica</strong><small>${state.demo ? 'Ambiente de demonstração' : meta.hosted ? 'Espaço de trabalho online' : 'Espaço de trabalho local'}</small></div></div></div>
    </aside>
    <main class="main">
      <header class="topbar"><div class="breadcrumb">
        <button type="button" class="icon-button menu-toggle" data-action="menu" aria-label="Abrir menu" aria-expanded="${mobile}">${icon('list')}</button>
        <span class="desktop-crumb">Área de trabalho</span><span class="desktop-crumb">${icon('caret-right')}</span>
        <span class="crumb-current">${pageInfo.get(page)[1]}</span>
      </div><div class="top-actions">
        <button class="global-search" type="button" data-action="search" aria-label="Buscar no sistema">${icon('magnifying-glass')}<span>Buscar no sistema</span><kbd>Ctrl K</kbd></button>
        <button type="button" class="icon-button" data-action="activity" aria-label="Atividade e alertas${alerts ? ` (${alerts} itens abaixo do mínimo)` : ''}" title="Atividade e alertas">${icon('bell')}${alerts ? '<span class="notification-dot"></span>' : ''}</button>
      </div></header>
      <div class="content" id="content">${renderPage(active)}</div>
    </main>
  </div>`;
}

function heading(title, subtitle, actions = '', eyebrow = '') {
  return `<div class="page-heading"><div>${eyebrow ? `<div class="eyebrow">${icon('calendar-blank')}${safe(eyebrow)}</div>` : ''}<h1>${safe(title)}</h1><p>${safe(subtitle)}</p></div><div class="heading-actions">${actions}</div></div>`;
}

const panelHead = (title, subtitle, actions = '') => `<div class="panel-heading"><div><h2>${safe(title)}</h2>${subtitle ? `<p>${safe(subtitle)}</p>` : ''}</div>${actions}</div>`;
const textButton = (label, action, id = '') => `<button class="text-button" type="button" data-action="${action}" data-id="${safe(id)}">${safe(label)}</button>`;
const metric = (label, value, note, glyph, theme = '', action = '', id = '') => {
  const tag = action ? 'button' : 'div';
  return `<${tag} class="metric" ${action ? `type="button" data-action="${action}" data-id="${safe(id)}"` : ''}>
    <span class="metric-top"><span class="metric-symbol ${theme}">${icon(glyph)}</span></span>
    <span class="metric-label">${safe(label)}</span><strong class="metric-value">${safe(value)}</strong>
    <span class="metric-note">${safe(note)}</span></${tag}>`;
};

function ordersMetric(active) {
  const pending = state.orders.filter(item => [1, 2].includes(item.stage) && !item.approval).length;
  const ready = state.orders.filter(item => item.stage === 5).length;
  const paid = state.charges.filter(item => item.paidAt && localDay(item.paidAt).startsWith(meta.today.slice(0, 7)));
  return `<div class="metric-grid">
    ${metric('OS em aberto', active, 'Em acompanhamento', 'clipboard-text', '', 'orders-filter', 'open')}
    ${metric('Aguardando aprovação', pending, 'Orçamentos enviados', 'hourglass-medium', 'amber', 'orders-filter', 'approval')}
    ${metric('Prontas para retirada', ready, 'Serviços concluídos', 'check-circle', 'teal', 'orders-filter', '5')}
    ${metric('Faturamento no mês', money(paid.reduce((sum, item) => sum + item.total, 0)), 'Pagamentos recebidos', 'currency-circle-dollar', 'blue', 'navigate', 'finance')}
  </div>`;
}

function distribution(active) {
  const counts = meta.stages.slice(0, 6).map((label, stage) => ({
    label, count: state.orders.filter(item => item.stage === stage).length
  }));
  let end = 0;
  const segments = counts.map(({ count }, i) => {
    const start = end;
    end += count / active * 100;
    return `${palette[i]} ${start}% ${end}%`;
  });
  return `<section class="panel">
    ${panelHead('Fila de atendimento', 'Distribuição das ordens em aberto')}
    <div class="donut-flex"><div class="donut" style="--segments:${active ? segments.join(',') : '#edeef6 0% 100%'}" aria-hidden="true"><div class="donut-label"><strong>${active}</strong><span>OS em aberto</span></div></div></div>
    <ul class="legend">${counts.map(({ label, count }, i) => `<li><span class="legend-dot" style="color:${palette[i]}"></span><span>${safe(label)}</span><strong>${count}</strong></li>`).join('')}</ul>
  </section>`;
}

function stockSummary() {
  const low = state.stock.filter(hasLowStock);
  return `<section class="panel">
    ${panelHead('Alerta de estoque', low.length ? `${low.length} ${low.length === 1 ? 'item no mínimo ou abaixo' : 'itens no mínimo ou abaixo'}` : 'Todos os itens acima do mínimo', textButton('Ver estoque', 'navigate', 'stock'))}
    <div class="stock-summary">${low.slice(0, 3).map(item => `<button type="button" class="stock-line" data-action="edit-stock" data-id="${safe(item.id)}">
      <span class="stock-symbol">${icon('package')}</span><span><strong>${safe(item.name)}</strong><small>Mínimo de ${item.minimum} un.</small></span>${chip(`${item.amount} un.`, 2)}
    </button>`).join('')}</div>
  </section>`;
}

function dashboard(active) {
  return `${heading('MUNDO DA IMPRESSORA', 'Acompanhe as ordens e o dia a dia da sua assistência.', button('Nova ordem de serviço', 'new-order', { glyph: 'plus', css: 'primary' }), dateText(meta.today))}
    ${ordersMetric(active)}
    <div class="dashboard-grid">
      <section class="panel is-interactive">
        ${panelHead('Ordens de serviço recentes', 'Consulte e acompanhe os últimos atendimentos.', textButton('Ver todas', 'navigate', 'orders'))}
        ${orderToolbar('overview')}
        <div id="order-display">${orderDisplay('overview')}</div>
      </section>
      <aside class="dashboard-side" aria-label="Resumo operacional">${distribution(active)}${stockSummary()}</aside>
    </div>`;
}

function orderToolbar(key) {
  const item = filters[key];
  return `<div class="toolbar ${key === 'overview' ? 'dashboard-toolbar' : ''}">
    <div class="toolbar-group">${searchField(key, item.query, 'Buscar OS…')}
      <select data-filter="stage" aria-label="Filtrar por status">
        <option value="">Todos os status</option><option value="open" ${item.stage === 'open' ? 'selected' : ''}>Em aberto</option><option value="approval" ${item.stage === 'approval' ? 'selected' : ''}>Orçamentos pendentes</option>
        ${meta.stages.map((label, i) => `<option value="${i}" ${item.stage === String(i) ? 'selected' : ''}>${safe(label)}</option>`).join('')}
      </select>
    </div>
    <div class="segments" aria-label="Visualização">
      <button type="button" data-action="view" data-id="list" aria-pressed="${item.view === 'list'}">${icon('list-bullets')}Lista</button>
      <button type="button" data-action="view" data-id="kanban" aria-pressed="${item.view === 'kanban'}">${icon('columns')}Kanban</button>
    </div>
  </div>`;
}

function orderMatch(item, { stage, query }) {
  if (stage === 'open' && item.stage === 6) return false;
  if (stage === 'approval' && (![1, 2].includes(item.stage) || item.approval)) return false;
  if (stage && !['open', 'approval'].includes(stage) && item.stage !== Number(stage)) return false;
  const machine = equipment(item.equipmentId);
  return matches(query, [orderNumber(item), model(machine), machine.serial, client(item.clientId).name, item.issue, item.technician]);
}

function orderDisplay(key) {
  const { view, stage } = filters[key];
  const records = state.orders.filter(item => orderMatch(item, filters[key])).sort((a, b) => b.number - a.number);
  if (view === 'kanban') return `<div class="kanban" aria-label="Quadro de ordens">${meta.stages.map((label, i) => {
    if (stage && !records.some(item => item.stage === i) && stage !== String(i)) return '';
    const group = records.filter(item => item.stage === i);
    return `<section class="kanban-col" data-stage="${i}" aria-label="${safe(label)}"><div class="kanban-heading">${stageChip(i)}<strong>${group.length}</strong></div>
      ${group.length ? group.map(item => `<button type="button" class="kanban-card" draggable="true" data-action="open-order" data-id="${safe(item.id)}">
        <span class="kanban-id"><span class="row-id">#${item.number}</span>${item.priority !== 'Normal' ? chip(item.priority, 3) : ''}</span>
        <strong>${safe(model(equipment(item.equipmentId)))}</strong><small>${safe(client(item.clientId).name)}</small><small>Previsão ${date(item.due)}</small>
      </button>`).join('') : '<p class="kanban-empty">Nenhuma ordem nesta etapa</p>'}
    </section>`;
  }).join('') || empty('Nenhuma ordem encontrada', 'Experimente ajustar a busca ou o filtro.')}</div>`;
  if (!records.length) return empty('Nenhuma ordem encontrada', 'Experimente ajustar a busca ou abra uma nova OS.', 'clipboard-text');
  const visible = key === 'overview' ? records.slice(0, 6) : records;
  return `<div class="table-wrap"><table class="compact"><thead><tr><th scope="col">OS</th><th scope="col">Equipamento</th><th scope="col" class="secondary-column">Cliente</th><th scope="col">Status</th><th scope="col">Previsão</th><th scope="col" aria-label="Ações"></th></tr></thead>
    <tbody>${visible.map(item => {
      const machine = equipment(item.equipmentId);
      const person = client(item.clientId);
      const late = item.due && item.due < meta.today && item.stage < 5;
      return `<tr data-action="open-order" data-id="${safe(item.id)}">
        <td><span class="row-id">#${item.number}</span></td><td><span class="row-name">${safe(machine.brand)} ${safe(machine.model)}</span><span class="row-secondary">${safe(machine.technology)}</span></td><td class="secondary-column">${safe(person.name)}</td>
        <td>${stageChip(item.stage)}</td><td class="${late ? 'danger-text' : 'muted'}">${date(item.due)}</td>
        <td class="record-actions">${iconButton(`Abrir OS ${item.number}`, 'open-order', 'dots-three', item.id)}</td>
      </tr>`;
    }).join('')}</tbody></table></div>
    <div class="list-footer"><span>Exibindo ${visible.length} de ${records.length} ${records.length === 1 ? 'ordem' : 'ordens'}</span>${key === 'overview' ? textButton('Todas as ordens', 'navigate', 'orders') : ''}</div>`;
}

function orderPage() {
  return `${heading('Ordens de serviço', 'Gerencie os atendimentos da triagem à entrega.', button('Nova ordem de serviço', 'new-order', { css: 'primary', glyph: 'plus' }))}
    <section class="panel is-interactive">${orderToolbar('orders')}<div id="order-display">${orderDisplay('orders')}</div></section>`;
}

async function api(route, body) {
  const response = await fetch(route, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  } : {});
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || 'Não foi possível concluir a operação.'), { status: response.status });
  return result;
}

function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === 'error' ? 'warning-circle' : 'check-circle')}<span>${safe(message)}</span>`;
  document.querySelector('#toasts').append(el);
  setTimeout(() => el.remove(), 4700);
}

function syncState(result) {
  state = result.state;
  version = result.version;
  if (result.meta) meta = result.meta;
}

async function execute(command, id, record, expected = version) {
  try {
    const response = await api('/api/actions', { command, id, record, version: expected });
    syncState(response);
    renderShell();
    return response.result;
  } catch (error) {
    if (error.status === 409) await refresh(true).catch(() => {});
    throw error;
  }
}

async function refresh(force = false) {
  const result = await api(force ? '/api/state' : `/api/state?since=${version}`);
  if (result.version !== version || force || meta.today !== result.meta.today) {
    syncState({ state, ...result });
    renderShell();
  }
}

function go(target) {
  if (!pageInfo.has(target)) return;
  mobile = false;
  if (dialog.open) dialog.close();
  if (page !== target) window.scrollTo(0, 0);
  page = target;
  history.replaceState(null, '', target === 'overview' ? '/' : `/#${target}`);
  renderShell();
}

function localDay(value) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
}

const listSearch = {};
let financeFrom = '';
let financeTo = '';
let reportFrom = '';
let reportTo = '';

const table = (headers, rows, title = 'Nenhum registro encontrado') => rows.length ?
  `<div class="table-wrap"><table><thead><tr>${headers.map(label => `<th scope="col">${safe(label)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : empty(title);
const recordName = (name, sub = '') => `<strong class="row-name">${safe(name)}</strong>${sub ? `<small class="row-secondary">${safe(sub)}</small>` : ''}`;
const recordActions = (...children) => `<div class="record-actions">${children.join('')}</div>`;
const editIcon = (kind, id) => iconButton('Editar cadastro', `edit-${kind}`, 'pencil-simple', id);
const alphabetic = (a, b) => a.name.localeCompare(b.name, 'pt-BR');

const directorySpecs = {
  clients: ['Clientes', 'Gerencie os dados de contato, endereço e faturamento dos clientes.', 'Novo cliente', 'client', 'Buscar por nome, CPF ou CNPJ…'],
  equipment: ['Equipamentos', 'Consulte a ficha da impressora e seu histórico pelo número de série.', 'Novo equipamento', 'equipment', 'Buscar por modelo ou série…'],
  stock: ['Peças e estoque', 'Acompanhe o saldo de peças e insumos e ajuste os níveis mínimos.', 'Novo item', 'stock', 'Buscar por nome ou código…'],
  agenda: ['Agenda técnica', 'Agende visitas externas e consulte a rota de atendimento.', 'Agendar visita', 'visit', 'Buscar cliente ou técnico…'],
  contracts: ['Contratos e garantia', 'Acompanhe contratos de manutenção e garantias de serviço.', 'Novo contrato', 'contract', 'Buscar contrato ou impressora…']
};

function directoryPage(key) {
  const [title, subtitle, add, kind, placeholder] = directorySpecs[key];
  return `${heading(title, subtitle, button(add, `edit-${kind}`, { css: 'primary', glyph: 'plus' }))}
    <section class="panel"><div class="toolbar">${searchField(key, listSearch[key] ?? '', placeholder)}</div><div id="directory-table">${directoryTable(key)}</div></section>`;
}

const mapUrl = (destination, waypoints = []) => {
  const params = new URLSearchParams({ api: '1', destination });
  if (waypoints.length) params.set('waypoints', waypoints.join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
};

function directoryTable(key) {
  const q = listSearch[key];
  if (key === 'clients') return table(['Nome / Razão social', 'CPF / CNPJ', 'Contato', 'Cidade', 'Equipamentos', ''],
    state.clients.filter(item => matches(q, [item.name, item.document, item.email, item.phone, item.city])).sort(alphabetic).map(item => [
      recordName(item.name, item.type), safe(item.document || '—'), recordName(item.phone || item.email || '—', item.phone && item.email),
      safe([item.city, item.uf].filter(Boolean).join(' / ') || '—'), state.equipment.filter(machine => machine.clientId === item.id).length,
      recordActions(editIcon('client', item.id))
    ]), 'Nenhum cliente encontrado');
  if (key === 'equipment') return table(['Equipamento', 'Nº de série', 'Cliente', 'Patrimônio', ''],
    state.equipment.filter(item => matches(q, [model(item), item.serial, item.asset, client(item.clientId).name])).map(item => [
      recordName(model(item), item.technology), `<span class="row-id">${safe(item.serial)}</span>`, safe(client(item.clientId).name), safe(item.asset || '—'),
      recordActions(button('Histórico', 'history', { id: item.id, glyph: 'clock-counter-clockwise', css: 'plain' }), editIcon('equipment', item.id))
    ]), 'Nenhum equipamento encontrado');
  if (key === 'stock') return table(['Item', 'Código', 'Saldo', 'Mínimo', 'Preço unitário', 'Situação', ''],
    state.stock.filter(item => matches(q, [item.name, item.sku, item.type])).sort(alphabetic).map(item => [
      recordName(item.name, item.type), safe(item.sku), `${item.amount} un.`, `${item.minimum} un.`,
      money(item.price), hasLowStock(item) ? chip('Estoque baixo', 2) : chip('Disponível', 5), recordActions(editIcon('stock', item.id))
    ]), 'Nenhum item de estoque encontrado');
  if (key === 'agenda') {
    const visits = state.visits.filter(item => matches(q, [item.technician, client(item.clientId).name, item.address, item.status])).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
    return `${visits.some(item => item.status === 'Agendada') ? `<div class="settings-details"><span class="muted">Rota na sequência dos horários agendados</span>${button('Montar rota', 'route', { glyph: 'map-trifold' })}</div>` : ''}
    ${table(['Visita', 'Cliente', 'Técnico', 'Endereço', 'Status', ''], visits.map(item => [
      recordName(`${date(item.date)} · ${item.time}`, item.equipmentId ? model(equipment(item.equipmentId)) : ''),
      safe(client(item.clientId).name), safe(item.technician), safe(item.address),
      chip(item.status, { Agendada: 4, Realizada: 5, Cancelada: 3 }[item.status]),
      recordActions(`<a class="button plain" target="_blank" rel="noopener noreferrer" href="${safe(mapUrl(item.address))}">${icon('map-pin')}Ver rota</a>`, editIcon('visit', item.id))
    ]), 'Nenhuma visita encontrada')}`;
  }
  const contracts = state.contracts.filter(item => matches(q, [item.name, model(equipment(item.equipmentId)), equipment(item.equipmentId).serial]));
  const warranties = state.orders.filter(item => item.finalizedAt && item.warrantyUntil &&
    matches(q, [orderNumber(item), model(equipment(item.equipmentId)), equipment(item.equipmentId).serial]));
  return `${table(['Contrato', 'Equipamento', 'Início', 'Fim', 'Mensalidade', 'Situação', ''], contracts.map(item => [
    recordName(item.name), safe(model(equipment(item.equipmentId))), date(item.start), date(item.end), money(item.monthly),
    item.end < meta.today ? chip('Encerrado', 0) : item.start > meta.today ? chip('Programado', 4) : chip('Vigente', 5), recordActions(editIcon('contract', item.id))
  ]), 'Nenhum contrato encontrado')}
    ${panelHead('Garantias de reparo', 'Garantias registradas nas ordens concluídas')}
    ${table(['OS', 'Equipamento', 'Cobertura até', 'Situação', ''], warranties.map(item => [
      orderNumber(item), safe(model(equipment(item.equipmentId))), date(item.warrantyUntil), item.warrantyUntil >= meta.today ? chip('Vigente', 5) : chip('Expirada', 0),
      recordActions(iconButton('Abrir OS', 'open-order', 'clipboard-text', item.id))
    ]), 'Nenhuma garantia encontrada')}`;
}

function inPeriod(value, from, to) {
  return !!value && (!from || value >= from) && (!to || value <= to);
}

const period = (key, from, to) => `<div class="toolbar"><div class="toolbar-group">
  <label class="field">De<input type="date" data-filter="${key}-from" value="${safe(from)}"></label>
  <label class="field">Até<input type="date" data-filter="${key}-to" value="${safe(to)}"></label>
  ${button('Limpar período', 'reset-period', { id: key, css: 'plain' })}
</div></div>`;

const printLink = (label, kind, id, glyph = 'printer') => `<a class="button" href="/imprimir/${kind}/${safe(id)}" target="_blank" rel="noopener noreferrer">${icon(glyph)}${safe(label)}</a>`;

function financePage() {
  const filtered = state.charges.filter(item => inPeriod(localDay(item.paidAt || item.openedAt), financeFrom, financeTo));
  const paid = filtered.filter(item => item.status === 'Pago');
  const pending = filtered.filter(item => item.status === 'Pendente');
  const sum = items => items.reduce((value, item) => value + item.total, 0);
  return `${heading('Financeiro', 'Registre recebimentos e acompanhe as comissões das ordens faturadas.')}
    <div class="metric-grid">${metric('Recebido', money(sum(paid)), 'Pagamentos no período', 'currency-circle-dollar', 'teal')}
    ${metric('A receber', money(sum(pending)), 'Cobranças pendentes', 'hourglass-medium', 'amber')}
    ${metric('Comissões', money(paid.reduce((value, item) => value + item.commission, 0)), 'Sobre mão de obra recebida', 'users')}
    ${metric('Cobranças', filtered.length, 'Ordens faturadas no período', 'receipt', 'blue')}</div>
    <section class="panel">${panelHead('Cobranças', 'Gere novas cobranças na aba Documentos das ordens concluídas.')}
    ${period('finance', financeFrom, financeTo)}
    ${table(['OS', 'Cliente', 'Valor', 'Situação', 'Técnico / comissão', ''], filtered.map(item => [
      orderNumber(item), safe(client(item.clientId).name), money(item.total), item.status === 'Pago' ? chip(item.status, 5) : chip(item.status, 2),
      recordName(item.technician || '—', money(item.commission)),
      recordActions(item.status === 'Pago' ? printLink('Recibo', 'cobranca', item.id, 'receipt') : button('Registrar pagamento', 'pay', { id: item.id, glyph: 'check-circle' }))
    ]), 'Nenhuma cobrança no período')}</section>`;
}

function histogram(values, valueText = value => value) {
  if (!values.length) return empty('Sem dados no período', '', 'chart-bar');
  const max = Math.max(...values.map(([, value]) => value), 1);
  return `<div class="chart">${values.map(([label, value]) => `<div class="chart-row">
    <span>${safe(label)}</span><span class="bar" aria-hidden="true"><span style="width:${value / max * 100}%"></span></span><strong>${safe(valueText(value))}</strong>
  </div>`).join('')}</div>`;
}

function reportPage() {
  const records = state.orders.filter(item => inPeriod(item.entry, reportFrom, reportTo));
  const finished = records.filter(item => item.finalizedAt);
  const decisions = records.filter(item => item.approval);
  const approved = decisions.filter(item => item.approval.decision === 'Aprovado').length;
  const average = finished.length ? finished.reduce((sum, item) => sum + Math.max(0, (Date.parse(localDay(item.finalizedAt)) - Date.parse(item.entry)) / 86400000), 0) / finished.length : 0;
  const defects = new Map();
  for (const item of records) {
    const key = `${model(equipment(item.equipmentId))} · ${item.issue}`;
    defects.set(key, (defects.get(key) ?? 0) + 1);
  }
  const monthly = new Map();
  for (const item of state.charges) {
    const paid = item.paidAt && localDay(item.paidAt);
    if (!inPeriod(paid, reportFrom, reportTo)) continue;
    const key = paid.slice(0, 7);
    monthly.set(key, (monthly.get(key) ?? 0) + item.total);
  }
  return `${heading('Relatórios', 'Analise prazos de reparo, aprovações, defeitos e faturamento.')}
    <section class="panel" style="margin-bottom:15px">${period('report', reportFrom, reportTo)}</section>
    <div class="metric-grid">${metric('Ordens abertas', records.length, 'Entradas no período', 'clipboard-text')}
    ${metric('Tempo médio de reparo', finished.length ? `${average.toFixed(1).replace('.', ',')} dias` : '—', 'Da entrada à conclusão', 'clock', 'blue')}
    ${metric('Taxa de aprovação', decisions.length ? `${Math.round(approved / decisions.length * 100)}%` : '—', `${approved} de ${decisions.length} orçamentos decididos`, 'check-circle', 'teal')}
    ${metric('Faturamento', money([...monthly.values()].reduce((sum, value) => sum + value, 0)), 'Pagamentos no período', 'currency-circle-dollar', 'amber')}</div>
    <div class="reports-layout"><section class="panel">${panelHead('Defeitos por modelo', 'Agrupados pelo defeito relatado na entrada')}
      ${histogram([...defects].sort((a, b) => b[1] - a[1]).slice(0, 10))}</section>
    <section class="panel">${panelHead('Recebimentos por mês', 'Valores dos pagamentos registrados')}${histogram([...monthly].sort((a, b) => a[0].localeCompare(b[0])).map(([key, value]) => [key.split('-').reverse().join('/'), value]), money)}</section></div>`;
}

function renderPage(active) {
  if (page === 'overview') return dashboard(active);
  if (page === 'orders') return orderPage();
  if (page === 'finance') return financePage();
  if (page === 'reports') return reportPage();
  return directoryPage(page);
}

function openDialog(title, subtitle, content, footer = '', options = {}) {
  const { width = '', form = '', id = '', tabs = '', target = dialog } = options;
  target.dataset.version = version;
  target.className = width;
  const tag = form ? 'form' : 'div';
  target.innerHTML = `<${tag} class="dialog-shell" ${form ? `data-form="${form}" data-id="${safe(id)}"` : ''}>
    <header class="dialog-top"><div><h2 id="${target.id}-title">${safe(title)}</h2>${subtitle ? `<p>${safe(subtitle)}</p>` : ''}</div>${iconButton('Fechar', 'close', 'x')}</header>
    ${tabs}<div class="dialog-body">${content}<output class="form-error" role="alert"></output></div>
    ${footer ? `<footer class="dialog-foot">${footer}</footer>` : ''}</${tag}>`;
  if (!target.open) target.showModal();
}

const saveFooter = (label = 'Salvar', disabled = false) => button('Cancelar', 'close', { css: 'plain' }) +
  button(label, '', { type: 'submit', css: 'primary', glyph: 'check', extra: disabled ? 'disabled' : '' });
const formGrid = elements => `<div class="form-grid">${elements.join('')}</div>`;
const input = (label, name, value = '', settings = {}) => {
  const { type = 'text', full = false, required = false, hint = '', extra = '', disabled = false } = settings;
  return `<label class="field ${full ? 'full' : ''}">${safe(label)}<input name="${name}" type="${type}" value="${safe(value)}" ${required ? 'required' : ''} ${disabled ? 'disabled' : ''} ${extra}>${hint ? `<small>${safe(hint)}</small>` : ''}</label>`;
};
const amountInput = (label, name, value = '', settings = {}) => input(label, name, value, { type: 'number', extra: 'min="0" step="1"', ...settings });
const priceInput = (label, name, value, settings = {}) => input(label, name, currencyField(value), { type: 'number', extra: 'min="0" max="10000000" step="0.01"', required: true, ...settings });
const textarea = (label, name, value = '', { required = false, disabled = false } = {}) => `<label class="field full">${safe(label)}<textarea name="${name}" maxlength="2000" ${required ? 'required' : ''} ${disabled ? 'disabled' : ''}>${safe(value)}</textarea></label>`;

function select(label, name, values, value = '', settings = {}) {
  const { full = false, required = false, disabled = false, placeholder = 'Selecione', extra = '' } = settings;
  return `<label class="field ${full ? 'full' : ''}">${safe(label)}<select name="${name}" ${required ? 'required' : ''} ${disabled ? 'disabled' : ''} ${extra}>
    ${placeholder ? `<option value="">${safe(placeholder)}</option>` : ''}
    ${values.map(item => {
      const [key, text] = Array.isArray(item) ? item : [item, item];
      return `<option value="${safe(key)}" ${String(key) === String(value) ? 'selected' : ''}>${safe(text)}</option>`;
    }).join('')}</select></label>`;
}

const customerOptions = () => [...state.clients].sort(alphabetic).map(item => [item.id, item.name]);
const equipmentOptions = (clientId = '') => state.equipment.filter(item => !clientId || item.clientId === clientId).map(item => [item.id, `${model(item)} · ${item.serial}`]);
const addressText = item => [item.address, item.district, [item.city, item.uf].filter(Boolean).join(' - '), item.zip].filter(Boolean).join(', ');

function editDirectory(kind, id = '', { context = '', target = dialog } = {}) {
  if ((kind === 'equipment' || kind === 'visit') && !state.clients.length) {
    return prerequisite('Cadastre um cliente', 'Vincule o atendimento ou equipamento a um cliente cadastrado.', 'edit-client', 'Cadastrar cliente');
  }
  if (kind === 'contract' && !state.equipment.length) return prerequisite('Cadastre um equipamento', 'O contrato fica vinculado à ficha da impressora.', 'edit-equipment', 'Cadastrar equipamento');
  const existing = {
    client: state.clients, equipment: state.equipment, stock: state.stock, visit: state.visits, contract: state.contracts
  }[kind].find(item => item.id === id);
  const r = existing ?? {};
  let label;
  let fields;
  if (kind === 'client') {
    label = 'cliente';
    fields = [
      input('Nome / Razão social', 'name', r.name, { required: true, full: true }), select('Tipo de cliente', 'type', ['Pessoa física', 'Pessoa jurídica'], r.type ?? 'Pessoa física', { required: true }),
      input('CPF / CNPJ', 'document', r.document, { extra: 'inputmode="numeric" maxlength="18"' }), input('Telefone / WhatsApp', 'phone', r.phone, { type: 'tel' }),
      input('E-mail', 'email', r.email, { type: 'email' }), input('Endereço, número e complemento', 'address', r.address, { full: true }),
      input('Bairro', 'district', r.district), input('CEP', 'zip', r.zip), input('Cidade', 'city', r.city), input('UF', 'uf', r.uf, { extra: 'maxlength="2"' }),
      textarea('Dados fiscais', 'fiscal', r.fiscal)
    ];
  } else if (kind === 'equipment') {
    label = 'equipamento';
    const customerField = target === registrationDialog
      ? `<div class="full">${recordName(client(context).name, 'Cliente vinculado')}</div><input type="hidden" name="clientId" value="${safe(context)}">`
      : select('Cliente', 'clientId', customerOptions(), r.clientId ?? context, { required: true, full: true });
    fields = [
      customerField,
      input('Marca', 'brand', r.brand, { required: true }), input('Modelo', 'model', r.model, { required: true }),
      input('Número de série', 'serial', r.serial, { required: true }), input('Patrimônio', 'asset', r.asset),
      select('Tecnologia', 'technology', meta.technologies, r.technology, { required: true })
    ];
  } else if (kind === 'stock') {
    label = 'item de estoque';
    fields = [
      input('Nome do item', 'name', r.name, { required: true, full: true }), input('Código / SKU', 'sku', r.sku, { required: true }),
      select('Categoria', 'type', meta.itemTypes, r.type ?? 'Peça', { required: true }),
      amountInput('Saldo (un.)', 'amount', r.amount ?? 0, { required: true }), amountInput('Estoque mínimo (un.)', 'minimum', r.minimum ?? 0, { required: true }),
      priceInput('Preço unitário (R$)', 'price', r.price)
    ];
  } else if (kind === 'visit') {
    label = 'visita técnica';
    fields = [
      select('Cliente', 'clientId', customerOptions(), r.clientId, { required: true, extra: 'data-visit-client' }),
      select('Equipamento', 'equipmentId', r.clientId ? equipmentOptions(r.clientId) : [], r.equipmentId, { placeholder: 'Sem equipamento definido' }),
      input('Técnico', 'technician', r.technician, { required: true }),
      select('Situação', 'status', ['Agendada', 'Realizada', 'Cancelada'], r.status ?? 'Agendada', { required: true }),
      input('Data', 'date', r.date ?? meta.today, { type: 'date', required: true }), input('Hora', 'time', r.time, { type: 'time', required: true }),
      input('Endereço da visita', 'address', r.address, { full: true, required: true }), textarea('Observações', 'notes', r.notes)
    ];
  } else {
    label = 'contrato';
    fields = [
      input('Nome do contrato', 'name', r.name, { full: true, required: true }),
      select('Equipamento', 'equipmentId', equipmentOptions(), r.equipmentId ?? context, { required: true, full: true }),
      input('Início', 'start', r.start ?? meta.today, { type: 'date', required: true }), input('Fim', 'end', r.end, { type: 'date', required: true }),
      priceInput('Mensalidade (R$)', 'monthly', r.monthly), textarea('Escopo da cobertura', 'coverage', r.coverage)
    ];
  }
  const article = kind === 'visit' ? 'Nova' : 'Novo';
  const fromIntake = target === registrationDialog;
  openDialog(`${existing ? 'Editar' : article} ${label}`, fromIntake ? 'Salve para voltar à ordem de serviço.' : '',
    formGrid(fields), saveFooter(fromIntake ? 'Salvar e voltar à OS' : 'Salvar'), { form: kind, id, target });
}

function prerequisite(title, subtitle, action, label) {
  openDialog(title, subtitle, empty(title, '', 'info'), button(label, action, { css: 'primary', glyph: 'plus' }), { width: 'narrow' });
}

const accessories = ['Cabo de força', 'Cabo USB', 'Fonte', 'Cartuchos / toners', 'Bandejas'];
const checks = ['Liga normalmente', 'Puxa papel', 'Falha na impressão', 'Danos físicos', 'Vazamento de tinta'];
const options = (label, name, values, selected = [], disabled = false) => `<fieldset class="form-section full"><legend>${safe(label)}</legend><div class="options">${values.map(value => `<label><input type="checkbox" name="${name}" value="${safe(value)}" ${selected.includes(value) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${safe(value)}</label>`).join('')}</div></fieldset>`;
const notice = (message, variant = '') => `<p class="notice ${variant}">${icon(variant === 'warning' ? 'warning-circle' : 'info')}<span>${safe(message)}</span></p>`;

function coverageFor(machineId, skipId = '') {
  const contracts = state.contracts.filter(item => item.equipmentId === machineId && item.start <= meta.today && item.end >= meta.today);
  const repairs = state.orders.filter(item => item.id !== skipId && item.equipmentId === machineId && item.finalizedAt);
  const warranty = repairs.find(item => item.warrantyUntil >= meta.today);
  const recent = repairs.find(item => {
    const days = (Date.parse(meta.today) - Date.parse(localDay(item.finalizedAt))) / 86400000;
    return days >= 0 && days <= 30;
  });
  return [
    ...contracts.map(item => `Contrato vigente: ${item.name}, até ${date(item.end)}.`),
    warranty ? `Garantia de reparo na ${orderNumber(warranty)} até ${date(warranty.warrantyUntil)}.` : '',
    recent && recent.id !== warranty?.id ? `Reparo nos últimos 30 dias na ${orderNumber(recent)}.` : ''
  ].filter(Boolean).map(message => notice(message, 'warning')).join('');
}

function pictures(disabled = false) {
  return photos.map((photo, index) => `<div class="photo"><img src="${safe(photo)}" alt="Foto da impressora ${index + 1}">${disabled ? '' :
    `<button type="button" aria-label="Remover foto ${index + 1}" data-action="remove-photo" data-id="${index}">${icon('x')}</button>`}</div>`).join('');
}

function intakeEquipmentField(clientId, selected = '') {
  const choices = clientId ? equipmentOptions(clientId) : [];
  let placeholder = 'Selecione o equipamento';
  if (!clientId) placeholder = 'Selecione o cliente primeiro';
  else if (!choices.length) placeholder = 'Nenhum equipamento cadastrado';
  return select('Equipamento', 'equipmentId', choices, selected, {
    required: true, disabled: !choices.length, placeholder, extra: 'data-order-equipment'
  }) + button('Cadastrar equipamento', 'register-order-party', {
    id: 'equipment', glyph: 'plus', css: 'party-action', extra: clientId ? '' : 'disabled'
  });
}

function intakeParties(machine) {
  const options = customerOptions();
  return [
    `<div class="order-party">${select('Cliente', 'clientId', options, machine?.clientId, {
      required: true, disabled: !options.length,
      placeholder: options.length ? 'Selecione o cliente' : 'Nenhum cliente cadastrado', extra: 'data-order-client'
    })}${button('Cadastrar cliente', 'register-order-party', { id: 'client', glyph: 'plus', css: 'party-action' })}</div>`,
    `<div class="order-party" data-intake-equipment>${intakeEquipmentField(machine?.clientId, machine?.id)}</div>`
  ];
}

function updateIntakeSelection(form) {
  const equipmentId = form.elements.equipmentId.value;
  form.querySelector('#coverage').innerHTML = coverageFor(equipmentId);
  form.querySelector('button[type=submit]').disabled = !equipmentId;
}

function updateIntakeEquipment(form, selected = '') {
  form.querySelector('[data-intake-equipment]').innerHTML = intakeEquipmentField(form.elements.clientId.value, selected);
  updateIntakeSelection(form);
}

function returnToIntake(kind, id) {
  const form = dialog.querySelector('form[data-form="order"][data-id=""]');
  if (!dialog.open || !form) return;
  if (kind === 'client') {
    const customerField = form.elements.clientId;
    customerField.replaceChildren(new Option('Selecione o cliente', ''),
      ...customerOptions().map(([key, name]) => new Option(name, key)));
    customerField.value = id;
    customerField.disabled = false;
  }
  updateIntakeEquipment(form, kind === 'equipment' ? id : '');
  dialog.dataset.version = version;
  form.querySelector('.form-error').textContent = '';
  const next = kind === 'client' ? form.querySelector('[data-action="register-order-party"][data-id="equipment"]') : form.elements.equipmentId;
  next.focus();
}

function orderForm(record, selected) {
  const closed = Boolean(record.finalizedAt);
  const r = record;
  const machine = equipment(r.equipmentId ?? selected);
  const disabled = closed;
  const amount = { disabled };
  return formGrid([
    ...(r.id ? [`<div class="full">${recordName(model(machine), `${client(r.clientId).name} · Série ${machine.serial}`)}</div>`] : intakeParties(machine)),
    `<div class="full" id="coverage">${machine ? coverageFor(machine.id, r.id) : ''}</div>`,
    input('Data de entrada', 'entry', r.entry ?? meta.today, { type: 'date', required: true, disabled }),
    input('Previsão de entrega', 'due', r.due, { type: 'date', disabled }),
    select('Urgência', 'priority', meta.priorities, r.priority ?? 'Normal', { required: true, disabled }),
    input('Técnico responsável', 'technician', r.technician, { disabled }),
    textarea('Defeito relatado pelo cliente', 'issue', r.issue, { required: true, disabled }),
    amountInput('Contador de páginas na entrada', 'meterIn', r.meterIn, amount),
    amountInput('Contador de páginas na saída', 'meterOut', r.meterOut, amount),
    options('Acessórios recebidos', 'accessories', accessories, r.accessories, disabled),
    options('Checklist de entrada', 'checks', checks, r.checks, disabled),
    `<fieldset class="form-section full"><legend>Fotos da entrada</legend>
      ${disabled ? '' : `<label class="field"><input data-photos type="file" accept="image/jpeg,image/png,image/webp" multiple aria-label="Anexar fotos"><small>Até 6 fotos JPEG, PNG ou WebP de até 1 MB cada.</small></label>`}
      <div class="photo-grid" id="photo-grid">${pictures(disabled)}</div></fieldset>`,
    `<fieldset class="form-section full"><legend>Laudo técnico</legend>${formGrid([
      textarea('Diagnóstico', 'diagnosis', r.diagnosis, { disabled }), textarea('Procedimentos realizados', 'work', r.work, { disabled }),
      textarea('Recomendações preventivas', 'recommendations', r.recommendations, { disabled }),
      input('Garantia do reparo até', 'warrantyUntil', r.warrantyUntil, { type: 'date', disabled }),
      amountInput('Comissão sobre mão de obra (%)', 'commission', r.commission ?? 0, { extra: 'min="0" max="100" step="1"', disabled })
    ])}</fieldset>`
  ]);
}

function newOrder(selected = '') {
  photos = [];
  openDialog('Nova ordem de serviço', 'Selecione o cliente e o equipamento para registrar a entrada.',
    orderForm({}, selected), saveFooter('Abrir ordem', !equipment(selected)), { form: 'order', width: 'wide' });
}

function showOrder(id, tab = 'details') {
  const item = order(id);
  if (!item) return;
  const machine = equipment(item.equipmentId);
  const tabs = `<div class="modal-tabs" aria-label="Informações da ordem">${[
    ['details', 'Atendimento'], ['service', 'Andamento'], ['budget', 'Orçamento'], ['documents', 'Documentos']
  ].map(([key, label]) => `<button type="button" aria-selected="${key === tab}" data-action="order-tab" data-id="${safe(id)}" data-tab="${key}">${label}</button>`).join('')}</div>`;
  const options = { id, tabs, width: 'wide' };
  let content;
  let footer = button('Fechar', 'close');
  if (tab === 'details') {
    photos = [...item.photos];
    content = orderForm(item);
    if (!item.finalizedAt) {
      options.form = 'order';
      footer = saveFooter('Salvar atendimento');
    }
  } else if (tab === 'service') {
    const allowed = item.stage === 6 ? [6] : item.stage === 5 ? [5, 6] : item.quoteSentAt && !item.approval ? [0, 1, 2, 3, 4, 5] : [0, 3, 4, 5];
    content = `<div class="detail-list">
      <div class="summary-row">${stageChip(item.stage)} ${item.priority !== 'Normal' ? chip(item.priority, 3) : ''}</div>
      <p><strong>Entrada</strong> ${date(item.entry)} · <strong>Previsão</strong> ${date(item.due)} · <strong>Técnico</strong> ${safe(item.technician || 'A definir')}</p>
      ${item.finalizedAt ? `<p><strong>Conclusão</strong> ${timestamp(item.finalizedAt)}</p>` : ''}
      ${item.stage < 6 ? select('Mover para', 'stage', allowed.map(value => [value, meta.stages[value]]), item.stage, { required: true, placeholder: '' }) : ''}
      ${item.stage < 5 ? notice('Ao concluir o serviço, o sistema dará baixa nas peças e insumos do orçamento.', 'warning') : ''}
      </div>`;
    if (item.stage < 6) {
      options.form = 'stage';
      footer = saveFooter('Atualizar status');
    }
  } else if (tab === 'budget') {
    content = budgetView(item);
    if (!item.finalizedAt) {
      options.form = 'budget';
      footer = saveFooter('Salvar orçamento');
    }
  } else {
    content = documentsView(item);
  }
  openDialog(`Ordem #${item.number}`, `${model(machine)} · ${client(item.clientId).name}`, content, footer, options);
}

function budgetLine(line = {}) {
  const stockOptions = state.stock.map(item => [item.id, `${item.name} · ${item.amount} un.`]);
  return `<div class="budget-line">
    ${select('Peça ou insumo', 'stockId', stockOptions, line.stockId, { required: true })}
    ${amountInput('Qtd.', 'quantity', line.quantity ?? 1, { required: true, extra: 'min="1" max="10000" step="1"' })}
    ${priceInput('Unitário (R$)', 'unitPrice', line.price)}
    ${iconButton('Remover item', 'remove-line', 'trash')}
  </div>`;
}

function budgetLinesTable(lines) {
  return lines.length ? table(['Item', 'Qtd.', 'Preço', 'Subtotal'], lines.map(line => [
    safe(line.name), line.quantity, money(line.price), money(line.quantity * line.price)
  ])) : '';
}

function shareControls(item) {
  if (meta.trackingRestricted) return notice('Neste site privado, o link exige uma conta autorizada. Você pode registrar a decisão do cliente nesta tela.', 'warning');
  const person = client(item.clientId);
  const link = publicLink(item);
  const content = `Olá, ${person.name}. O orçamento da ${orderNumber(item)} no valor de ${money(total(item))} está disponível em ${link}`;
  const phone = person.phone.replace(/\D/g, '');
  const whatsapp = phone.length === 10 || phone.length === 11 ? `55${phone}` : phone;
  const href = `https://wa.me/${encodeURIComponent(whatsapp)}?text=${encodeURIComponent(content)}`;
  const email = `mailto:${encodeURIComponent(person.email)}?subject=${encodeURIComponent(`Orçamento ${orderNumber(item)}`)}&body=${encodeURIComponent(content)}`;
  return `<div class="toolbar-group">
    <a class="button" href="${safe(href)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp-logo')}WhatsApp</a>
    <a class="button" href="${safe(email)}">${icon('envelope-simple')}E-mail</a>
    ${button('Copiar link', 'copy-link', { id: item.id, glyph: 'link' })}
  </div>`;
}

function budgetView(item) {
  const approved = item.approval?.decision === 'Aprovado';
  return `<div class="budget-editor">
    ${item.approval ? notice(`Orçamento ${item.approval.decision.toLowerCase()} em ${timestamp(item.approval.at)}.`, approved ? '' : 'warning') : ''}
    ${item.finalizedAt ? `<p class="muted">Mão de obra ${money(item.labor)}</p>${budgetLinesTable(item.budget)}` : `
      <div class="two-col">${priceInput('Mão de obra (R$)', 'labor', item.labor)}</div>
      <div id="budget-lines" class="budget-editor">${item.budget.map(budgetLine).join('')}</div>
      <div>${button('Adicionar peça ou insumo', 'add-line', { glyph: 'plus', extra: state.stock.length ? '' : 'disabled' })}</div>
      ${!state.stock.length ? notice('Cadastre peças ou insumos no estoque para incluí-los no orçamento.') : ''}`}
    <div class="total-line"><strong>Total do orçamento</strong><output id="budget-total">${money(total(item))}</output></div>
    ${!item.finalizedAt && item.approval ? notice('Ao salvar valores ou itens diferentes, será necessário disponibilizar o novo orçamento.') : ''}
    ${!item.approval && !item.finalizedAt && total(item) > 0 && !item.quoteSentAt ?
      `<div>${button('Disponibilizar para aprovação', 'send-quote', { id: item.id, glyph: 'paper-plane-tilt', css: 'secondary' })}</div>` : ''}
    ${item.quoteSentAt && !item.approval ? `${notice(`Orçamento disponível desde ${timestamp(item.quoteSentAt)}. Compartilhe o link salvo com o cliente.`)}
       ${shareControls(item)}<div class="toolbar-group">
        ${button('Registrar aprovação', 'record-decision', { id: item.id, extra: 'data-decision="Aprovado"' })}
        ${button('Registrar recusa', 'record-decision', { id: item.id, extra: 'data-decision="Recusado"' })}</div>` : ''}
    ${item.approval?.decision === 'Recusado' && !item.finalizedAt ? `<div>${button('Reabrir orçamento', 'reopen-quote', { id: item.id })}</div>` : ''}
  </div>`;
}

function documentsView(item) {
  const charge = state.charges.find(record => record.orderId === item.id);
  return `<div class="detail-list">
      <h3 class="subheading">Comprovantes</h3><div class="toolbar-group">${printLink('Comprovante de entrada', 'entrada', item.id)}${printLink('Etiqueta de identificação', 'etiqueta', item.id, 'barcode')}</div>
      <label class="field">Link de acompanhamento<div class="link-box"><input readonly value="${safe(publicLink(item))}" aria-label="Link de acompanhamento">
      ${button('Copiar', 'copy-link', { id: item.id, glyph: 'copy-simple' })}</div></label>
      ${meta.trackingRestricted ? notice('O link de acompanhamento exige acesso autorizado ao site.', 'warning') : ''}
      <h3 class="subheading">Cobrança</h3>
      ${charge ? `<div class="toolbar-group">${chip(charge.status, charge.status === 'Pago' ? 5 : 2)} <strong>${money(charge.total)}</strong>
        ${charge.status === 'Pago' ? printLink('Recibo de pagamento', 'cobranca', charge.id, 'receipt') : button('Registrar pagamento', 'pay', { id: charge.id })}</div>` :
        item.finalizedAt && total(item) > 0 ? `<div>${button('Gerar cobrança', 'invoice', { id: item.id, css: 'primary', glyph: 'receipt' })}</div>` :
          '<p>A cobrança fica disponível após a conclusão de uma OS com valor.</p>'}
    </div>`;
}

function showHistory(id) {
  const machine = equipment(id);
  const records = state.orders.filter(item => item.equipmentId === id).sort((a, b) => b.number - a.number);
  openDialog('Histórico do equipamento', `${model(machine)} · Série ${machine.serial}`, `
    <div class="detail-list">${coverageFor(id)}
    <p><strong>Cliente</strong> ${safe(client(machine.clientId).name)} · <strong>Patrimônio</strong> ${safe(machine.asset || '—')}</p>
    ${table(['OS', 'Entrada', 'Defeito / diagnóstico', 'Peças e insumos', 'Status', ''], records.map(item => [
      orderNumber(item), date(item.entry), recordName(item.issue, item.diagnosis), safe(item.budget.map(line => `${line.quantity} × ${line.name}`).join(', ') || '—'), stageChip(item.stage),
      recordActions(iconButton('Abrir atendimento', 'open-order', 'clipboard-text', item.id))
    ]), 'Nenhuma ordem para este equipamento')}</div>`, button('Nova OS para este equipamento', 'new-order', { id, css: 'primary', glyph: 'plus' }), { width: 'wide' });
}

function activity() {
  const low = state.stock.filter(hasLowStock);
  const alerts = low.map(item => `<button type="button" class="search-result" data-action="edit-stock" data-id="${safe(item.id)}">
    <span class="metric-symbol amber">${icon('package')}</span><span><strong>${safe(item.name)}</strong><small>${item.amount} un. em estoque · mínimo de ${item.minimum} un.</small></span></button>`);
  const events = state.activities.slice(0, 12).map(item => `<div class="activity-item"><span class="metric-symbol">${icon('clipboard-text')}</span><span>
    <strong>OS-${item.number} ${safe(item.text)}</strong><small>${timestamp(item.at)}</small></span></div>`);
  const demo = state.demo ? `<div style="margin-top:14px">${button('Remover dados de demonstração', 'confirm-demo', { css: 'danger' })}</div>` : '';
  openDialog('Atividade e alertas', 'Estoque mínimo e últimas movimentações das ordens.', `
    <h3 class="subheading">Estoque</h3>${alerts.join('') || '<p class="muted">Nenhum item atingiu o nível mínimo.</p>'}
    <h3 class="subheading" style="margin-top:16px">Ordens de serviço</h3>${events.join('') || '<p class="muted">As novas movimentações aparecerão aqui.</p>'}${demo}`, '', { width: 'narrow' });
}

function showPayment(id) {
  const item = state.charges.find(record => record.id === id);
  if (!item) return;
  openDialog('Registrar pagamento', `${orderNumber(item)} · ${money(item.total)}`,
    select('Forma de pagamento', 'method', meta.paymentMethods, 'Pix', { required: true }), saveFooter('Confirmar recebimento'), { width: 'narrow', form: 'payment', id });
}

function routeOptions() {
  const values = state.visits.filter(item => item.status === 'Agendada');
  const technicians = [...new Set(values.map(item => item.technician))].sort();
  if (!technicians.length) return toast('Nenhuma visita agendada.', 'error');
  openDialog('Montar rota', 'As paradas seguem a ordem dos horários agendados.', formGrid([
    input('Data', 'date', values.some(item => item.date === meta.today) ? meta.today : [...values].sort((a, b) => a.date.localeCompare(b.date))[0].date, { type: 'date', required: true }),
    select('Técnico', 'technician', technicians, technicians[0], { required: true }),
    '<div class="route-options full" id="route-preview"></div>'
  ]), '', { form: 'route', width: 'narrow' });
  updateRoute();
}

function updateRoute() {
  const form = dialog.querySelector('[data-form=route]');
  const values = Object.fromEntries(new FormData(form));
  const visits = state.visits.filter(item => item.status === 'Agendada' && item.date === values.date && item.technician === values.technician).sort((a, b) => a.time.localeCompare(b.time));
  const output = form.querySelector('#route-preview');
  if (!visits.length) {
    output.innerHTML = '<p class="muted">Nenhuma visita agendada para este período.</p>';
    return;
  }
  const routes = [];
  for (let i = 0; i < visits.length; i += 4) routes.push(visits.slice(i, i + 4));
  output.innerHTML = visits.map(item => `<p class="muted">${safe(item.time)} · ${safe(client(item.clientId).name)} · ${safe(item.address)}</p>`).join('') +
    routes.map((group, index) => `<div><a class="button primary" target="_blank" rel="noopener noreferrer" href="${safe(mapUrl(group.at(-1).address, group.slice(0, -1).map(item => item.address)))}">${icon('map-trifold')}${routes.length === 1 ? 'Abrir rota' : `Abrir trecho ${index + 1}`}</a></div>`).join('');
}

function searchResults(query) {
  if (!query.trim()) return empty('Busque ordens, clientes ou equipamentos', 'Também é possível usar um número de série.', 'magnifying-glass');
  const make = (title, subtitle, id, action, glyph) => `<button type="button" class="search-result" data-action="${action}" data-id="${safe(id)}">
    <span class="metric-symbol">${icon(glyph)}</span><span><strong>${safe(title)}</strong><small>${safe(subtitle)}</small></span></button>`;
  return [
    ...state.orders.filter(item => orderMatch(item, { query, stage: '' })).slice(0, 5).map(item => make(orderNumber(item), `${model(equipment(item.equipmentId))} · ${client(item.clientId).name}`, item.id, 'open-order', 'clipboard-text')),
    ...state.equipment.filter(item => matches(query, [model(item), item.serial])).slice(0, 4).map(item => make(model(item), item.serial, item.id, 'history', 'printer')),
    ...state.clients.filter(item => matches(query, [item.name, item.document, item.email])).slice(0, 4).map(item => make(item.name, item.type, item.id, 'edit-client', 'users'))
  ].join('') || empty('Nenhum registro encontrado', 'Tente buscar por outro termo.', 'magnifying-glass');
}

function openSearch() {
  searchReturn = document.activeElement;
  openDialog('Buscar no sistema', '', `<div class="search-box">${searchField('global', '', 'Nome, OS, número de série…')}</div><div id="global-results">${searchResults('')}</div>`, '', { width: 'narrow' });
  dialog.querySelector('[data-filter=global]').focus();
}

function calculateBudget(form) {
  return {
    labor: cents(form.elements.labor.value),
    budget: [...form.querySelectorAll('.budget-line')].map(row => ({
      stockId: row.querySelector('[name=stockId]').value,
      quantity: Number(row.querySelector('[name=quantity]').value),
      price: cents(row.querySelector('[name=unitPrice]').value)
    }))
  };
}

function updateTotal() {
  const form = dialog.querySelector('[data-form=budget]');
  form.querySelector('#budget-total').textContent = money(total(calculateBudget(form)));
}

function formError(error, target = dialog) {
  const output = target.querySelector('.form-error');
  if (target.open && output) output.textContent = error.message;
  else toast(error.message, 'error');
}

async function dialogAction(command, id, record, message, tab) {
  if (submitting) return;
  submitting = true;
  try {
    await execute(command, id, record, dialog.open ? Number(dialog.dataset.version) : version);
    if (tab) showOrder(id, tab);
    else if (dialog.open) dialog.close();
    toast(message);
  } catch (error) {
    formError(error);
  } finally {
    submitting = false;
  }
}

async function handleSubmit(event) {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const command = form.dataset.form;
  if (command === 'route' || submitting) return;
  const target = form.closest('dialog');
  const formData = new FormData(form);
  const record = Object.fromEntries(formData);
  const id = form.dataset.id;
  if (command === 'stock') record.price = cents(record.price);
  if (command === 'contract') record.monthly = cents(record.monthly);
  if (command === 'order') {
    if (id) record.equipmentId = order(id).equipmentId;
    record.accessories = formData.getAll('accessories');
    record.checks = formData.getAll('checks');
    record.photos = photos;
  }
  if (command === 'budget') return dialogAction('budget', id, calculateBudget(form), 'Orçamento salvo.', 'budget');
  if (command === 'stage') return dialogAction('stage', id, record, 'Status atualizado.', 'service');
  submitting = true;
  form.querySelector('button[type=submit]').disabled = true;
  try {
    const newId = await execute(command, id, record, Number(target.dataset.version));
    if (target === registrationDialog) {
      target.close();
      returnToIntake(command, newId);
      toast(command === 'client' ? 'Cliente cadastrado e selecionado.' : 'Equipamento cadastrado e selecionado.');
      return;
    }
    if (command === 'order') showOrder(newId, 'service');
    else target.close();
    toast(command === 'payment' ? 'Recebimento registrado.' : command === 'order' && !id ? 'Ordem de serviço aberta.' : 'Cadastro salvo.');
  } catch (error) {
    formError(error, target);
  } finally {
    submitting = false;
    const submit = form.querySelector('button[type=submit]');
    if (submit) submit.disabled = false;
  }
}

async function copyLink(id) {
  const url = publicLink(order(id));
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copiado.');
  } catch {
    const parent = dialog.querySelector('.dialog-body');
    let text = parent.querySelector('input[readonly]');
    if (!text) {
      text = document.createElement('input');
      text.readOnly = true;
      text.value = url;
      text.setAttribute('aria-label', 'Link de acompanhamento');
      parent.append(text);
    }
    text.focus();
    text.select();
    if (document.execCommand('copy')) toast('Link copiado.');
    else toast('Selecione e copie o link exibido.');
  }
}

function handleClick(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id, tab, decision } = target.dataset;
  if (!action) return;
  if (action.startsWith('edit-')) return editDirectory(action.slice(5), id);
  switch (action) {
    case 'navigate':
      if (id === 'orders') filters.orders.stage = '';
      return go(id);
    case 'menu':
      mobile = !mobile;
      renderShell();
      return;
    case 'search': return openSearch();
    case 'activity': return activity();
    case 'close': {
      const layer = target.closest('dialog');
      if (!(layer === registrationDialog && submitting)) layer.close();
      return;
    }
    case 'new-order': return newOrder(id);
    case 'register-order-party': {
      const clientId = target.closest('form').elements.clientId.value;
      if (id === 'equipment' && !clientId) return;
      return editDirectory(id, '', { context: clientId, target: registrationDialog });
    }
    case 'open-order': return showOrder(id);
    case 'order-tab': return showOrder(id, tab);
    case 'history': return showHistory(id);
    case 'orders-filter':
      filters.orders.stage = id;
      filters.orders.query = '';
      return go('orders');
    case 'view':
      filters[page].view = id;
      document.querySelectorAll('.segments [data-action=view]').forEach(item => item.setAttribute('aria-pressed', String(item.dataset.id === id)));
      document.querySelector('#order-display').innerHTML = orderDisplay(page);
      return;
    case 'remove-photo':
      photos.splice(Number(id), 1);
      dialog.querySelector('#photo-grid').innerHTML = pictures();
      return;
    case 'add-line':
      dialog.querySelector('#budget-lines').insertAdjacentHTML('beforeend', budgetLine());
      dialog.querySelector('.budget-line:last-child select').focus();
      return;
    case 'remove-line':
      target.closest('.budget-line').remove();
      return updateTotal();
    case 'send-quote': {
      const record = order(id);
      const calculated = calculateBudget(dialog.querySelector('[data-form=budget]'));
      const lines = record.budget.map(({ stockId, quantity, price }) => ({ stockId, quantity, price }));
      if (calculated.labor !== record.labor || JSON.stringify(calculated.budget) !== JSON.stringify(lines)) return formError(new Error('Salve as alterações do orçamento antes de compartilhar.'));
      return dialogAction('send-quote', id, {}, 'Orçamento disponível para aprovação.', 'budget');
    }
    case 'record-decision':
      return dialogAction('decision', id, { decision }, 'Decisão registrada.', 'budget');
    case 'reopen-quote':
      return dialogAction('reopen-quote', id, {}, 'Orçamento reaberto.', 'budget');
    case 'copy-link': return copyLink(id);
    case 'invoice': return dialogAction('invoice', id, {}, 'Cobrança gerada.', 'documents');
    case 'pay': return showPayment(id);
    case 'route': return routeOptions();
    case 'reset-period':
      if (id === 'finance') financeFrom = financeTo = '';
      else reportFrom = reportTo = '';
      document.querySelector('#content').innerHTML = renderPage();
      return;
    case 'confirm-demo':
      return openDialog('Remover dados de demonstração?', 'Os registros cadastrados por você serão preservados, assim como os exemplos vinculados a eles.',
        notice('Essa remoção é definitiva.', 'warning'), button('Cancelar', 'close') + button('Remover exemplos', 'clear-demo', { css: 'danger' }), { width: 'narrow' });
    case 'clear-demo':
      return dialogAction('clear-demo', '', {}, 'Dados de demonstração removidos.');
    case 'print': return window.print();
    case 'tracking-decision': return trackingDecision(decision);
  }
}

function handleInput(event) {
  const input = event.target;
  const key = input.dataset.filter;
  if (key === 'global') {
    document.querySelector('#global-results').innerHTML = searchResults(input.value);
  } else if (key === 'stage' && filters[page]) {
    filters[page].stage = input.value;
    document.querySelector('#order-display').innerHTML = orderDisplay(page);
  } else if (filters[key]) {
    filters[key].query = input.value;
    document.querySelector('#order-display').innerHTML = orderDisplay(key);
  } else if (directorySpecs[key]) {
    listSearch[key] = input.value;
    document.querySelector('#directory-table').innerHTML = directoryTable(key);
  } else if (input.closest('[data-form=budget]')) {
    if (input.name === 'stockId') {
      const stock = state.stock.find(item => item.id === input.value);
      if (stock) input.closest('.budget-line').querySelector('[name=unitPrice]').value = currencyField(stock.price);
    }
    updateTotal();
  }
}

const readFile = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Não foi possível abrir a foto.'));
  reader.readAsDataURL(file);
});

async function handleChange(event) {
  const element = event.target;
  const key = element.dataset.filter ?? '';
  const form = element.form;
  if (['finance-from', 'finance-to', 'report-from', 'report-to'].includes(key)) {
    if (key === 'finance-from') financeFrom = element.value;
    if (key === 'finance-to') financeTo = element.value;
    if (key === 'report-from') reportFrom = element.value;
    if (key === 'report-to') reportTo = element.value;
    document.querySelector('#content').innerHTML = renderPage();
    document.querySelector(`[data-filter=${key}]`).focus();
  } else if (element.hasAttribute('data-order-client')) {
    updateIntakeEquipment(form);
  } else if (element.hasAttribute('data-order-equipment')) {
    updateIntakeSelection(form);
  } else if (element.hasAttribute('data-visit-client')) {
    form.elements.equipmentId.replaceChildren(new Option('Sem equipamento definido', ''),
      ...equipmentOptions(element.value).filter(([id]) => equipment(id).clientId === element.value).map(([id, text]) => new Option(text, id)));
    form.elements.address.value = element.value ? addressText(client(element.value)) : '';
  } else if (element.hasAttribute('data-photos')) {
    const files = [...element.files];
    element.value = '';
    if (photos.length + files.length > 6 || files.some(file => file.size > 1_048_576 || !/^image\/(jpeg|png|webp)$/.test(file.type))) {
      return formError(new Error('Envie até seis fotos JPEG, PNG ou WebP de até 1 MB cada.'));
    }
    try {
      const next = await Promise.all(files.map(readFile));
      if (!dialog.contains(element) || !dialog.open) return;
      photos.push(...next);
      dialog.querySelector('#photo-grid').innerHTML = pictures();
      dialog.querySelector('.form-error').textContent = '';
    } catch (error) {
      formError(error);
    }
  } else if (form?.dataset.form === 'route') updateRoute();
}

function handleDrag() {
  app.addEventListener('dragstart', event => {
    const card = event.target.closest('.kanban-card');
    if (!card) return;
    dragged = card.dataset.id;
    event.dataTransfer.setData('text/plain', dragged);
    event.dataTransfer.effectAllowed = 'move';
  });
  app.addEventListener('dragover', event => {
    const column = event.target.closest('.kanban-col');
    if (!column || !dragged) return;
    event.preventDefault();
    app.querySelectorAll('.kanban-col.over').forEach(item => item.classList.remove('over'));
    column.classList.add('over');
  });
  app.addEventListener('drop', event => {
    const column = event.target.closest('.kanban-col');
    if (!column || !dragged) return;
    event.preventDefault();
    const id = dragged;
    const stage = Number(column.dataset.stage);
    dragged = '';
    column.classList.remove('over');
    if (order(id)?.stage !== stage) dialogAction('stage', id, { stage }, 'Status atualizado.');
  });
  app.addEventListener('dragend', () => {
    dragged = '';
    app.querySelectorAll('.kanban-col.over').forEach(item => item.classList.remove('over'));
  });
}

let trackingRoute;
let trackingRevision;
function renderTracking(record) {
  const quote = record.quote;
  trackingRevision = quote?.revision;
  app.innerHTML = `<main class="public-shell"><article class="panel public-card">
    ${brand}<div><h1>Acompanhar ordem #${record.number}</h1><p>${safe(record.machine)}</p></div>
    <div class="summary-row">${chip(record.stage, ['Aguardando avaliação','Orçamento enviado','Aguardando aprovação','Aguardando peça','Em bancada','Pronto para retirada','Entregue'].indexOf(record.stage))}</div>
    <p>Entrada em <strong>${date(record.entry)}</strong> · Previsão de entrega <strong>${date(record.due)}</strong></p>
    ${quote ? `<h2>Orçamento</h2><p>Mão de obra <strong>${money(quote.labor)}</strong></p>${budgetLinesTable(quote.items)}
      <div class="total-line"><strong>Total</strong><strong>${money(quote.total)}</strong></div>
      ${quote.approval ? notice(`Orçamento ${quote.approval.decision.toLowerCase()} em ${timestamp(quote.approval.at)}.`) : ''}
      ${quote.available ? `<div class="toolbar-group">${button('Aprovar orçamento', 'tracking-decision', { css: 'primary', glyph: 'check', extra: 'data-decision="Aprovado"' })}
      ${button('Recusar', 'tracking-decision', { css: 'danger', extra: 'data-decision="Recusado"' })}</div>` : ''}
    ` : ''}</article></main>`;
}

async function trackingDecision(decision) {
  if (submitting) return;
  submitting = true;
  app.querySelectorAll('[data-action=tracking-decision]').forEach(item => { item.disabled = true; });
  try {
    renderTracking(await api(trackingRoute, { decision, revision: trackingRevision }));
    toast('Sua decisão foi registrada.');
  } catch (error) {
    toast(error.message, 'error');
    const latest = await api(trackingRoute).catch(() => null);
    if (latest) renderTracking(latest);
    else app.querySelectorAll('[data-action=tracking-decision]').forEach(item => { item.disabled = false; });
  } finally {
    submitting = false;
  }
}

function renderPrint(kind, id) {
  const charge = kind === 'cobranca' ? state.charges.find(item => item.id === id && item.status === 'Pago') : null;
  const item = order(kind === 'cobranca' ? charge?.orderId : id);
  if (!item) throw new Error('Documento indisponível.');
  const machine = equipment(item.equipmentId);
  const person = client(item.clientId);
  let sheet;
  if (kind === 'etiqueta') {
    sheet = `<section class="print-sheet barcode-sheet"><h1>${orderNumber(item)}</h1>
      <p>${safe(model(machine))}<br>Série ${safe(machine.serial)}</p><img src="/api/media/barcode/${safe(item.id)}" alt="Código de barras da ${orderNumber(item)}"></section>`;
  } else if (kind === 'cobranca') {
    sheet = `<section class="print-sheet">${brand}<h1>Recibo de pagamento</h1>
      <p>Recebemos de <strong>${safe(person.name)}</strong> a importância de <strong>${money(charge.total)}</strong> para a ordem de serviço ${orderNumber(item)}.</p>
      <p>Recebimento em ${timestamp(charge.paidAt)} via ${safe(charge.method)}.</p></section>`;
  } else {
    sheet = `<section class="print-sheet">${brand}<h1>Comprovante de entrada · ${orderNumber(item)}</h1>
      <p><strong>Cliente</strong> ${safe(person.name)}<br><strong>Equipamento</strong> ${safe(model(machine))}<br><strong>Série</strong> ${safe(machine.serial)}</p>
      <p><strong>Entrada</strong> ${date(item.entry)} · <strong>Previsão</strong> ${date(item.due)}<br><strong>Contador</strong> ${item.meterIn ?? '—'}</p>
      <p><strong>Defeito relatado</strong> ${safe(item.issue)}<br><strong>Acessórios</strong> ${safe(item.accessories.join(', ') || 'Nenhum registrado')}</p>
      <p class="tracking-hint"><strong>Acompanhe o atendimento</strong><br><a href="${safe(publicLink(item))}">${safe(publicLink(item))}</a></p>
      <img width="120" height="120" src="/api/media/qr/${safe(item.id)}" alt="QR Code para acompanhar a ordem"></section>`;
  }
  app.innerHTML = `<main class="print-shell">${button('Imprimir', 'print', { css: 'primary', glyph: 'printer' })}${sheet}</main>`;
}

async function initialize() {
  document.addEventListener('click', handleClick);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);
  document.addEventListener('submit', handleSubmit);
  const path = location.pathname;
  try {
    if (path.startsWith('/acompanhar/')) {
      trackingRoute = `/api/tracking/${path.split('/').at(-1)}`;
      renderTracking(await api(trackingRoute));
      setInterval(() => {
        if (!document.hidden && !submitting && !app.contains(document.activeElement)) api(trackingRoute).then(renderTracking).catch(() => {});
      }, 12000);
      return;
    }
    syncState(await api('/api/state'));
    if (path.startsWith('/imprimir/')) {
      const [, , kind, id] = path.split('/');
      renderPrint(kind, id);
      return;
    }
    page = pageInfo.has(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
    renderShell();
    handleDrag();
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        if (registrationDialog.open || dialog.open && dialog.querySelector('[data-order-client]')) return;
        openSearch();
      }
    });
    registrationDialog.addEventListener('cancel', event => {
      if (submitting) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (searchReturn?.isConnected) searchReturn.focus();
      searchReturn = null;
    });
    setInterval(() => {
      if (!document.hidden && !dialog.open && !dragged && !document.activeElement?.matches('input,select,textarea')) refresh().catch(() => {});
    }, 9000);
  } catch (error) {
    app.innerHTML = `<main class="public-shell"><section class="panel public-card">${brand}
      ${empty('Não foi possível abrir esta página', error.message, 'warning-circle')}
      <a class="button" href="${safe(path)}">Tentar novamente</a></section></main>`;
  }
}

initialize();
