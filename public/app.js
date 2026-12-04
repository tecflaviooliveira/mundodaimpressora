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
const addCalendarDays = (value, days) => {
  const [year, month, day] = value.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return `${result.getUTCFullYear()}-${String(result.getUTCMonth() + 1).padStart(2, '0')}-${String(result.getUTCDate()).padStart(2, '0')}`;
};
const warrantyDate = record => record.finalizedAt ? addCalendarDays(localDay(record.finalizedAt), 90) : '';
const icon = name => `<i class="ph ph-${name}" aria-hidden="true"></i>`;
function brandMarkup(logo = state?.branding?.find(item => item.id === 'primary')?.logo ?? '') {
  return `<div class="brand"><span class="brand-icon ${logo ? 'has-logo' : ''}">${logo ? `<img class="brand-logo" src="${safe(logo)}" alt="Logomarca">` : icon('printer')}</span><div><span class="brand-name">Mundo da Impressora</span><span class="brand-desc">Assistência técnica</span></div></div>`;
}

const navigation = [
  { label: 'Operação', pages: [
    ['overview', 'Visão geral', 'squares-four'], ['orders', 'Ordens de serviço', 'clipboard-text'],
    ['clients', 'Clientes', 'users'], ['equipment', 'Equipamentos', 'printer'], ['stock', 'Peças e estoque', 'package']
  ] },
  { label: 'Gestão', pages: [
    ['agenda', 'Agenda técnica', 'calendar-blank'], ['contracts', 'Contratos e garantia', 'shield-check'],
    ['finance', 'Financeiro', 'wallet'], ['reports', 'Relatórios', 'chart-bar'], ['branding', 'Logomarca', 'image'],
    ['connections', 'Conectar contas', 'link-simple'], ['users', 'Usuários', 'user-gear']
  ] }
];
const pageInfo = new Map(navigation.flatMap(group => group.pages).map(page => [page[0], page]));
const palette = ['#a4aec5', '#9783ed', '#e8aa52', '#ed8381', '#7192e8', '#42b692'];
let state;
let version;
let meta;
let sessionUser;
let managedUsers = [];
let integrations = { gmail: { configured: false, connected: false, missing: [] }, whatsapp: { configured: false, missing: [] } };
let page = 'overview';
let mobile = false;
let photos = [];
let dragged = '';
let submitting = false;
let pendingCompletion = null;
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

function iconButton(label, action, glyph, id = '', extra = '') {
  return `<button type="button" class="icon-button" title="${safe(label)}" aria-label="${safe(label)}" data-action="${action}" data-id="${safe(id)}" ${extra}>${icon(glyph)}</button>`;
}

const empty = (title, message = '', glyph = 'tray') => `<div class="empty">${icon(glyph)}<strong>${safe(title)}</strong>${message ? `<span>${safe(message)}</span>` : ''}</div>`;
const searchField = (key, value, placeholder) => `<label class="input-with-icon">${icon('magnifying-glass')}<input type="search" data-filter="${key}" value="${safe(value)}" aria-label="${safe(placeholder)}" placeholder="${safe(placeholder)}"></label>`;

function renderShell() {
  const active = state.orders.filter(item => item.stage < 5).length;
  const alerts = state.stock.filter(hasLowStock).length;
  app.innerHTML = `<div class="shell">
    <button type="button" class="mobile-shade ${mobile ? 'open' : ''}" data-action="menu" aria-label="Fechar menu"></button>
    <aside class="sidebar ${mobile ? 'mobile-open' : ''}" aria-label="Menu principal">${brandMarkup()}
      <nav class="navigation">${navigation.map(group => {
        const pages = group.pages.filter(([id]) => sessionUser?.role === 'admin' || !['finance', 'reports', 'users', 'branding'].includes(id));
        return pages.length ? `<div class="nav-group"><span class="nav-label">${group.label}</span>${pages.map(([id, label, glyph]) =>
          `<button class="nav-link" type="button" data-action="navigate" data-id="${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(glyph)}<span>${label}</span></button>`).join('')}</div>` : '';
      }).join('')}
      </nav>
      <div class="side-footer"><div class="workspace-user">${avatar(sessionUser?.username || 'Usuário')}<div><strong>${safe(sessionUser?.username || 'Usuário')}</strong><small>${sessionUser?.role === 'admin' ? 'Administrador' : 'Técnico'}</small></div>${button('Sair', 'logout', { css: 'plain' })}</div></div>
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
  const pending = state.orders.filter(item => item.stage === 2 && !item.approval).length;
  const ready = state.orders.filter(item => item.stage === 4).length;
  const paid = state.charges.filter(item => item.paidAt && localDay(item.paidAt).startsWith(meta.today.slice(0, 7)));
  return `<div class="metric-grid">
    ${metric('OS em aberto', active, 'Em acompanhamento', 'clipboard-text', '', 'orders-filter', 'open')}
    ${metric('Aguardando aprovação', pending, 'Orçamentos enviados', 'hourglass-medium', 'amber', 'orders-filter', 'approval')}
    ${metric('Prontas para retirada', ready, 'Serviços concluídos', 'check-circle', 'teal', 'orders-filter', '5')}
    ${sessionUser?.role === 'admin' ? metric('Faturamento no mês', money(paid.reduce((sum, item) => sum + item.total, 0)), 'Pagamentos recebidos', 'currency-circle-dollar', 'blue', 'navigate', 'finance') : ''}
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
    <div class="distribution-layout"><div class="donut-flex"><div class="donut" style="--segments:${active ? segments.join(',') : '#edeef6 0% 100%'}" aria-hidden="true"><div class="donut-label"><strong>${active}</strong><span>OS em aberto</span></div></div></div>
      <ul class="legend">${counts.map(({ label, count }, i) => `<li><span class="legend-dot" style="color:${palette[i]}"></span><span>${safe(label)}</span><strong>${count}</strong></li>`).join('')}</ul></div>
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
      <aside class="dashboard-side" aria-label="Alertas da operação">${stockSummary()}</aside>
    </div>
    ${distribution(active)}`;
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
  if (stage === 'open' && item.stage === 5) return false;
  if (stage === 'approval' && (item.stage !== 2 || item.approval)) return false;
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
      const late = item.due && item.due < meta.today && item.stage < 4;
      return `<tr data-action="open-order" data-id="${safe(item.id)}">
        <td><span class="row-id">#${item.number}</span></td><td><span class="row-name">${safe(machine.brand)} ${safe(machine.model)}</span><span class="row-secondary">${safe(machine.technology)}</span></td><td class="secondary-column">${safe(person.name)}</td>
        <td><div class="order-stage-cell">${stageChip(item.stage)}${item.stage === 3 ? button('Fechar', 'close-service', { id: item.id, glyph: 'check', css: 'small' }) : ''}</div></td><td class="${late ? 'danger-text' : 'muted'}">${date(item.due)}</td>
        <td class="record-actions">${recordMenu(`Opções da OS ${item.number}`, item.id, button('Excluir ordem', 'delete-order-prompt', { id: item.id, glyph: 'trash', css: 'record-menu-item', extra: 'role="menuitem"' }))}</td>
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
  if (result.user) sessionUser = result.user;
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
  if (sessionUser?.role !== 'admin' && ['finance', 'reports', 'users', 'branding'].includes(target)) target = 'overview';
  mobile = false;
  if (dialog.open) dialog.close();
  if (page !== target) window.scrollTo(0, 0);
  page = target;
  history.replaceState(null, '', target === 'overview' ? '/' : `/#${target}`);
  if (target === 'users') api('/api/auth/users').then(result => { managedUsers = result.users; renderShell(); }).catch(error => toast(error.message, 'error'));
  renderShell();
  if (target === 'connections') refreshIntegrations().then(() => { if (page === 'connections') renderShell(); });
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
const recordMenu = (label, id, options) => `<div class="record-menu-wrap">${iconButton(label, 'record-menu', 'dots-three', id, 'aria-haspopup="menu" aria-expanded="false"')}<div class="record-menu-popover" role="menu" hidden>${options}</div></div>`;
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
      recordActions(editIcon('client', item.id), recordMenu(`Opções do cliente ${item.name}`, item.id, button('Excluir cliente', 'delete-client-prompt', { id: item.id, glyph: 'trash', css: 'record-menu-item', extra: 'role="menuitem"' })))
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
  const warranties = state.orders.filter(item => item.finalizedAt &&
    matches(q, [orderNumber(item), model(equipment(item.equipmentId)), equipment(item.equipmentId).serial]));
  return `${table(['Contrato', 'Equipamento', 'Início', 'Fim', 'Mensalidade', 'Situação', ''], contracts.map(item => [
    recordName(item.name), safe(model(equipment(item.equipmentId))), date(item.start), date(item.end), money(item.monthly),
    item.end < meta.today ? chip('Encerrado', 0) : item.start > meta.today ? chip('Programado', 4) : chip('Vigente', 5), recordActions(editIcon('contract', item.id))
  ]), 'Nenhum contrato encontrado')}
    ${panelHead('Garantias de reparo', 'Garantias registradas nas ordens concluídas')}
    ${table(['OS', 'Equipamento', 'Cobertura até', 'Situação', ''], warranties.map(item => [
      orderNumber(item), safe(model(equipment(item.equipmentId))), date(warrantyDate(item)), warrantyDate(item) >= meta.today ? chip('Vigente', 5) : chip('Expirada', 0),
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
  if (page === 'branding') return brandingPage();
  if (page === 'connections') return connectionsPage();
  if (page === 'users') return usersPage();
  return directoryPage(page);
}

function usersPage() {
  return `${heading('Usuários', 'Crie contas de técnico. Administradores têm acesso a todas as áreas.')}
    <section class="panel user-create"><h2>Novo usuário técnico</h2><form data-form="create-user" class="form-grid">
      ${input('Usuário', 'username', '', { required: true, extra: 'minlength="3" maxlength="50" autocomplete="username"' })}
      ${input('Senha', 'password', '', { type: 'password', required: true, extra: 'minlength="8" maxlength="200" autocomplete="new-password"' })}
      <button class="button primary full" type="submit">${icon('user-plus')}Criar usuário</button><output class="form-error full" role="alert"></output>
    </form></section>
    <section class="panel" style="margin-top:15px">${panelHead('Contas ativas', 'Acesso ao sistema')}
      ${table(['Usuário', 'Perfil', 'Criado em'], managedUsers.map(user => [safe(user.username), user.role === 'admin' ? 'Administrador' : 'Técnico', date(user.createdAt)]), 'Nenhuma conta cadastrada')}</section>`;
}

function renderAuth(initialized) {
  const setup = !initialized;
  app.innerHTML = `<main class="public-shell"><section class="panel public-card auth-card">${brandMarkup()}
    <h1>${setup ? 'Criar administrador' : 'Acessar o sistema'}</h1>
    <p>${setup ? 'Defina o primeiro usuário administrador. Ele poderá criar as contas dos técnicos.' : 'Entre com seu usuário e senha para continuar.'}</p>
    <form data-auth="${setup ? 'setup' : 'login'}" class="auth-form">
      <label class="field">Usuário<input name="username" required minlength="3" maxlength="50" autocomplete="username"></label>
      <label class="field">Senha<input name="password" type="password" required minlength="8" maxlength="200" autocomplete="${setup ? 'new-password' : 'current-password'}"></label>
      <output class="form-error" role="alert"></output><button class="button primary" type="submit">${setup ? 'Criar administrador' : 'Entrar'}</button>
    </form></section></main>`;
}

function brandingPage() {
  const logo = state.branding?.find(item => item.id === 'primary')?.logo ?? '';
  return `${heading('Logomarca', 'Adicione a identidade visual da assistência nos documentos e no acompanhamento da OS.')}
    <section class="panel logo-settings">
      <div class="logo-preview" id="brand-logo-preview">${logo ? `<img src="${safe(logo)}" alt="Prévia da logomarca">` : `<div>${icon('image')}<span>Nenhuma logomarca selecionada</span></div>`}</div>
      <form data-form="branding" class="logo-settings-form">
        <h2>Logomarca da assistência</h2>
        <p>Escolha um arquivo PNG ou JPG de até 1 MB. A imagem aparecerá no menu, no acompanhamento e nos documentos.</p>
        <label class="field">Selecionar imagem<input type="file" name="logo" data-brand-logo accept="image/png,image/jpeg" required><small>Use uma imagem horizontal ou quadrada, com fundo transparente se desejar.</small></label>
        <output class="form-error" role="alert"></output>
        <div class="logo-settings-actions"><button class="button primary" type="submit" data-brand-submit disabled>${icon('check')}Salvar logomarca</button>${logo ? button('Remover logomarca', 'remove-logo', { css: 'plain', glyph: 'trash' }) : ''}</div>
      </form>
    </section>`;
}

function connectionsPage() {
  const gmail = integrations.gmail ?? {};
  const whatsapp = integrations.whatsapp ?? {};
  const gmailStatus = gmail.connected ? `Conectado${gmail.email ? ` · ${gmail.email}` : ''}` : gmail.configured ? 'Pronto para conectar' : 'Configuração necessária';
  const whatsappStatus = whatsapp.connected ? `Conectado${whatsapp.label ? ` · ${whatsapp.label}` : ''}` : 'Configuração necessária';
  const gmailAction = sessionUser?.role !== 'admin' ? chip('Gerenciado pelo administrador', 0) : gmail.connected
    ? button('Desconectar Gmail', 'disconnect-gmail', { glyph: 'link-break', css: 'plain' })
    : button('Conectar Gmail', 'connect-account', { id: 'gmail', glyph: 'link-simple', css: gmail.configured ? 'primary' : '' });
  const whatsappAction = sessionUser?.role !== 'admin' ? chip('Gerenciado pelo administrador', 0)
    : `${button(whatsapp.configured ? 'Verificar conexão' : 'Adicionar WhatsApp Business', 'connect-account', { id: 'whatsapp', glyph: whatsapp.configured ? 'arrows-clockwise' : 'link-simple', css: 'primary' })}${button(whatsapp.configured ? 'Atualizar acesso' : 'Configurar', 'configure-whatsapp', { glyph: 'gear-six' })}${whatsapp.source === 'app' ? button('Desconectar', 'disconnect-whatsapp', { glyph: 'link-break', css: 'plain' }) : ''}`;
  return `${heading('Conectar contas', 'Conecte os canais usados para falar com seus clientes.')}
    <div class="connection-grid">
      <section class="panel connection-card">
        <div class="connection-icon email">${icon('envelope-simple')}</div>
        <div class="connection-copy"><div class="connection-title"><h2>Gmail</h2>${chip(gmailStatus, gmail.connected ? 5 : gmail.configured ? 4 : 0)}</div>
          <p>Envie orçamentos e ordens de serviço para o e-mail cadastrado do cliente.</p></div>
        <div class="connection-actions">${gmailAction}</div>
      </section>
      <section class="panel connection-card">
        <div class="connection-icon whatsapp">${icon('whatsapp-logo')}</div>
        <div class="connection-copy"><div class="connection-title"><h2>WhatsApp Business</h2>${chip(whatsappStatus, whatsapp.configured ? 5 : 0)}</div>
          <p>Envie o PDF e o link de aprovação para o WhatsApp cadastrado do cliente.</p></div>
        <div class="connection-actions">${whatsappAction}</div>
      </section>
    </div>
    <section class="connection-security">${icon('shield-check')}<p><strong>Conexão segura</strong><br>O Gmail usa autorização OAuth do Google. O WhatsApp usa a Cloud API; o token fica somente no servidor.</p></section>`;
}

function connectAccount(provider) {
  if (provider === 'gmail') {
    const gmail = integrations.gmail ?? {};
    if (sessionUser?.role !== 'admin') return toast('Somente o administrador pode conectar contas.', 'error');
    if (gmail.connected) return toast('O Gmail já está conectado.');
    if (gmail.configured) return location.assign('/api/integrations/google/start');
    const missing = gmail.missing?.length ? gmail.missing.join(', ') : 'GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI e BANCADA_TOKEN_ENCRYPTION_KEY';
    return openDialog('Configurar Gmail OAuth', 'O servidor ainda não está pronto para iniciar a conexão.', `<div class="detail-list"><p>Adicione estas variáveis secretas na hospedagem: <strong>${safe(missing)}</strong>.</p><p>O retorno OAuth esperado é <strong>${safe(`${location.origin}/api/integrations/google/callback`)}</strong>. Depois, este botão abrirá a autorização oficial do Google.</p></div>`, button('Entendi', 'close', { css: 'primary' }), { width: 'narrow' });
  }
  if (provider === 'whatsapp') {
    if (sessionUser?.role !== 'admin') return toast('Somente o administrador pode configurar contas.', 'error');
    const whatsapp = integrations.whatsapp ?? {};
    if (whatsapp.configured) return verifyWhatsAppConnection();
    return configureWhatsApp();
  }
  const configs = {
    outlook: ['Conectar Outlook', 'A conexão do Outlook ainda precisa ser configurada para este sistema. Ela exige autorização segura da Microsoft e configuração do serviço de envio no servidor.'],
    gmail: ['Conectar Gmail', 'A conexão do Gmail precisa ser configurada no servidor.'],
    whatsapp: ['Conectar WhatsApp Business', 'A conexão da WhatsApp Business precisa ser configurada no servidor.']
  };
  const [title, details] = configs[provider] || configs.gmail;
  openDialog(title, 'Nenhuma conta foi conectada.', `<div class="detail-list"><p>${safe(details)}</p><p class="muted">Até a configuração ser concluída, o envio continua abrindo uma mensagem preparada para você anexar o PDF e confirmar o envio.</p></div>`, button('Entendi', 'close', { css: 'primary' }), { width: 'narrow' });
}

function configureWhatsApp() {
  if (sessionUser?.role !== 'admin') return toast('Somente o administrador pode configurar contas.', 'error');
  const connected = Boolean(integrations.whatsapp?.configured);
  openDialog('WhatsApp Business Cloud API', connected ? 'Atualize as credenciais da conta conectada.' : 'Cadastre as credenciais oficiais da WhatsApp Business Cloud API.', `
    <div class="detail-list"><p>Use um token de acesso da Meta com as permissões <strong>whatsapp_business_messaging</strong> e <strong>whatsapp_business_management</strong>, além do ID do telefone cadastrado na Cloud API.</p>
      <p>O token é enviado somente ao servidor, verificado com a Meta e armazenado criptografado. Ele não será mostrado novamente.</p>
      ${integrations.whatsapp?.canStore ? '' : '<p class="notice warning">A hospedagem precisa da chave segura <strong>BANCADA_TOKEN_ENCRYPTION_KEY</strong> antes de salvar o token.</p>'}</div>
    <label class="field">Token de acesso<input name="token" type="password" autocomplete="new-password" ${connected ? 'placeholder="Deixe vazio para manter o token salvo"' : 'required'}></label>
    <label class="field" style="margin-top:12px">ID do telefone da Cloud API<input name="phoneNumberId" inputmode="numeric" autocomplete="off" ${connected ? 'placeholder="Deixe vazio para manter o ID salvo"' : 'required'}></label>`,
    `<button class="button plain" type="button" data-action="close">Cancelar</button><button class="button primary" type="submit">${icon('check')}Salvar e verificar</button>`,
    { width: 'narrow', form: 'whatsapp-connect' });
}

async function refreshIntegrations() {
  try { integrations = await api('/api/integrations/status'); }
  catch { integrations = { gmail: { configured: false, connected: false, missing: [] }, whatsapp: { configured: false, missing: [] } }; }
}

async function verifyWhatsAppConnection() {
  try {
    const result = await api('/api/integrations/whatsapp/verify', {});
    integrations.whatsapp.verified = true;
    renderShell();
    toast(`WhatsApp Business verificado${result.businessName ? `: ${result.businessName}` : ''}${result.phoneNumber ? ` · ${result.phoneNumber}` : ''}.`);
  } catch (error) { toast(error.message, 'error'); }
}

function openDialog(title, subtitle, content, footer = '', options = {}) {
  const { width = '', form = '', id = '', tabs = '', topAction = '', target = dialog } = options;
  target.dataset.version = version;
  target.className = width;
  const tag = form ? 'form' : 'div';
  target.innerHTML = `<${tag} class="dialog-shell" ${form ? `data-form="${form}" data-id="${safe(id)}"` : ''}>
    <header class="dialog-top"><div><h2 id="${target.id}-title">${safe(title)}</h2>${subtitle ? `<p>${safe(subtitle)}</p>` : ''}</div>${iconButton('Fechar', 'close', 'x')}</header>
    ${topAction ? `<div class="dialog-order-actions">${topAction}</div>` : ''}${tabs}<div class="dialog-body">${content}<output class="form-error" role="alert"></output></div>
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
  const warranty = repairs.find(item => warrantyDate(item) >= meta.today);
  const recent = repairs.find(item => {
    const days = (Date.parse(meta.today) - Date.parse(localDay(item.finalizedAt))) / 86400000;
    return days >= 0 && days <= 30;
  });
  return [
    ...contracts.map(item => `Contrato vigente: ${item.name}, até ${date(item.end)}.`),
    warranty ? `Garantia de reparo na ${orderNumber(warranty)} até ${date(warrantyDate(warranty))}.` : '',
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
      ...(r.id ? [partsEditor(r, disabled)] : [])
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
    ['details', 'Atendimento'], ['budget', 'Orçamento'], ['documents', 'Documentos']
  ].map(([key, label]) => `<button type="button" aria-selected="${key === tab}" data-action="order-tab" data-id="${safe(id)}" data-tab="${key}">${label}</button>`).join('')}</div>`;
  const topAction = `<div class="order-stage-actions">${stageChip(item.stage)}${item.stage === 0 ? button('EQUIPAMENTO EM BANCADA', 'start-bench', { id, css: 'bench-button' }) : ''}</div>`;
  const options = { id, tabs, topAction, width: 'wide' };
  let content;
  let footer = button('Fechar', 'close');
  if (tab === 'details') {
    photos = [...item.photos];
    content = orderForm(item);
    if (!item.finalizedAt) {
      options.form = 'order';
      footer = saveFooter(item.stage === 3 ? 'Concluir' : 'Salvar atendimento');
    }
  } else if (tab === 'budget') {
    content = budgetView(item);
    footer = '';
  } else {
    content = documentsView(item);
  }
  openDialog(`Ordem #${item.number}`, `${model(machine)} · ${client(item.clientId).name}`, content, footer, options);
}

function completionPreview(id, draft) {
  const item = order(id);
  const machine = equipment(item.equipmentId);
  const person = client(item.clientId);
  const parts = draft.budget.map(line => {
    const stock = state.stock.find(record => record.id === line.stockId);
    return { name: stock?.name ?? 'Peça ou insumo', quantity: line.quantity, price: line.price };
  });
  const totalValue = draft.labor + parts.reduce((sum, line) => sum + line.quantity * line.price, 0);
  return `<article class="service-preview">
    <header><span class="eyebrow">Prévia do PDF</span><h2>${orderNumber(item)}</h2><p>${safe(person.name)} · ${safe(model(machine))} · Série ${safe(machine.serial)}</p></header>
    <section><h3>Serviço</h3>
      <p><strong>Defeito relatado</strong>${safe(draft.issue || 'Não informado')}</p>
      <p><strong>Diagnóstico</strong>${safe(draft.diagnosis || 'Não informado')}</p>
      <p><strong>Procedimentos realizados</strong>${safe(draft.work || 'Não informado')}</p>
    </section>
    <section><h3>Peças e mão de obra</h3>
      ${parts.length ? table(['Peça ou insumo', 'Qtd.', 'Unitário', 'Subtotal'], parts.map(line => [safe(line.name), line.quantity, money(line.price), money(line.quantity * line.price)])) : '<p>Nenhuma peça ou insumo registrado.</p>'}
      <p><strong>Mão de obra</strong>${money(draft.labor)}</p>
      <div class="total-line"><strong>Total</strong><output>${money(totalValue)}</output></div>
    </section>
    <section class="service-preview-warranty"><strong>Garantia do serviço até</strong><span>${date(addCalendarDays(meta.today, 90))}</span></section>
  </article>`;
}

function quotePdfPreview(item) {
  const machine = equipment(item.equipmentId);
  const person = client(item.clientId);
  return `<article class="service-preview quote-pdf-preview">
    <header><span class="eyebrow">Prévia do PDF · ORÇAMENTO</span><h2>${orderNumber(item)}</h2><p>${safe(person.name)} · ${safe(model(machine))} · Série ${safe(machine.serial)}</p></header>
    <section><h3>Atendimento</h3>
      <p><strong>Defeito relatado</strong>${safe(item.issue || 'Não informado')}</p>
      <p><strong>Diagnóstico</strong>${safe(item.diagnosis || 'Não informado')}</p>
      <p><strong>Procedimentos realizados</strong>${safe(item.work || 'Não informado')}</p>
    </section>
    <section><h3>Peças e mão de obra</h3>
      ${item.budget.length ? table(['Peça ou insumo', 'Qtd.', 'Unitário', 'Subtotal'], item.budget.map(line => [safe(line.name), line.quantity, money(line.price), money(line.quantity * line.price)])) : '<p>Nenhuma peça ou insumo registrado.</p>'}
      <p><strong>Mão de obra</strong>${money(item.labor)}</p>
      <div class="total-line"><strong>Total do orçamento</strong><output>${money(total(item))}</output></div>
    </section>
    <section class="quote-approval-note"><strong>Autorização do serviço</strong><span>O cliente poderá aprovar ou recusar pelo link enviado junto com este PDF.</span></section>
  </article>`;
}

function openCompletionPreview(id, record, expectedVersion) {
  pendingCompletion = { id, record, expectedVersion };
  const footer = button('Salvar', 'save-completion', { glyph: 'download' }) +
    button('Enviar para o cliente', 'send-completion', { glyph: 'paper-plane-tilt', css: 'primary' });
  openDialog('Concluir ordem de serviço', 'Confira o PDF antes de salvar ou enviar.', completionPreview(id, record), footer, { width: 'wide' });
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

function partsEditor(record, disabled = false) {
  return `<fieldset class="form-section full parts-entry"><legend>Peças e insumos utilizados</legend>
    ${disabled ? budgetLinesTable(record.budget) || '<p class="muted">Nenhuma peça ou insumo registrado.</p>' : `
      <div id="budget-lines" class="budget-editor">${record.budget.map(budgetLine).join('')}</div>
      <div class="parts-entry-action">${button('Adicionar peça ou insumo', 'add-line', { glyph: 'plus', extra: state.stock.length ? '' : 'disabled' })}</div>
      ${priceInput('Mão de obra (R$)', 'labor', record.labor, { full: true })}
      ${!state.stock.length ? notice('Cadastre peças ou insumos no estoque para incluí-los nesta ordem.') : ''}`}
    ${disabled ? `<p class="muted"><strong>Mão de obra:</strong> ${money(record.labor)}</p>` : ''}
  </fieldset>`;
}

function budgetLinesTable(lines) {
  return lines.length ? table(['Item', 'Qtd.', 'Preço', 'Subtotal'], lines.map(line => [
    safe(line.name), line.quantity, money(line.price), money(line.quantity * line.price)
  ])) : '';
}

async function embedBrandLogo(pdf) {
  const value = state?.branding?.find(item => item.id === 'primary')?.logo;
  if (!value) return null;
  try {
    let bytes;
    let type;
    if (value.startsWith('data:')) {
      const match = value.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/i);
      if (!match) return null;
      type = match[1].toLowerCase();
      bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
    } else {
      const response = await fetch(value);
      if (!response.ok) return null;
      type = response.headers.get('content-type')?.split(';')[0].toLowerCase();
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (type === 'image/png') return await pdf.embedPng(bytes);
    if (type === 'image/jpeg') return await pdf.embedJpg(bytes);
  } catch {}
  return null;
}

function drawBrandLogo(page, image, pageSize, margin) {
  const { width, height } = image.scale(1);
  const scale = Math.min(104 / width, 42 / height, 1);
  page.drawImage(image, {
    x: pageSize[0] - margin - width * scale,
    y: pageSize[1] - 52 - height * scale,
    width: width * scale,
    height: height * scale
  });
}

async function createOrderPdf(item, kind = 'service') {
  const { PDFDocument, StandardFonts, rgb } = await import('/pdf-lib.js');
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageSize = [595.28, 841.89];
  let page;
  let y;
  const margin = 48;
  const contentWidth = pageSize[0] - margin * 2;
  const ink = rgb(0.16, 0.18, 0.25);
  const muted = rgb(0.37, 0.40, 0.49);
  const purple = rgb(0.38, 0.26, 0.78);
  const addPage = () => { page = pdf.addPage(pageSize); y = pageSize[1] - 52; };
  const line = (text, { size = 10, font = regular, color = ink, gap = 15 } = {}) => {
    const words = String(text ?? '').replace(/\s+/g, ' ').trim().split(' ');
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(next, size) > contentWidth) {
        if (y < 52) addPage();
        page.drawText(current, { x: margin, y, size, font, color });
        y -= gap;
        current = word;
      } else current = next;
    }
    if (current) {
      if (y < 52) addPage();
      page.drawText(current, { x: margin, y, size, font, color });
      y -= gap;
    }
  };
  const section = title => {
    y -= 9;
    if (y < 72) addPage();
    line(title.toLocaleUpperCase('pt-BR'), { size: 10, font: bold, color: purple, gap: 18 });
  };
  addPage();
  const logo = await embedBrandLogo(pdf);
  if (logo) drawBrandLogo(page, logo, pageSize, margin);
  line('MUNDO DA IMPRESSORA', { size: 10, font: bold, color: purple, gap: 24 });
  line(`${kind === 'quote' ? 'ORCAMENTO' : 'ORDEM DE SERVICO'} ${orderNumber(item)}`, { size: 19, font: bold, gap: 27 });
  const person = client(item.clientId);
  const machine = equipment(item.equipmentId);
  line(`Cliente: ${person.name}`, { size: 11, font: bold });
  line(`Equipamento: ${model(machine)} | Serie: ${machine.serial}`, { color: muted });
  if (kind === 'service') line(`Conclusao: ${date(localDay(item.finalizedAt))}`, { color: muted });
  section('Atendimento');
  line(`Defeito relatado: ${item.issue || 'Nao informado'}`);
  line(`Diagnostico: ${item.diagnosis || 'Nao informado'}`);
  line(`Procedimentos realizados: ${item.work || 'Nao informado'}`);
  section('Pecas e mao de obra');
  if (item.budget.length) {
    for (const part of item.budget) line(`${part.quantity} x ${part.name} - ${money(part.price)} cada = ${money(part.quantity * part.price)}`);
  } else line('Nenhuma peca ou insumo registrado.', { color: muted });
  line(`Mao de obra: ${money(item.labor)}`);
  line(`Total: ${money(total(item))}`, { size: 13, font: bold, color: purple, gap: 22 });
  if (kind === 'service') {
    section('Garantia');
    line(`Garantia do servico ate ${date(warrantyDate(item))}.`, { size: 11, font: bold });
    line('A garantia cobre o servico descrito nesta ordem.', { color: muted });
  } else {
    section('Autorizacao do servico');
    line('Acesse o link enviado junto com este PDF para aprovar ou recusar o orcamento.');
  }
  return new File([await pdf.save()], `${kind === 'quote' ? 'Orcamento' : 'OS'}-${item.number}.pdf`, { type: 'application/pdf' });
}

async function createEntryPdf(item) {
  const { PDFDocument, StandardFonts, rgb } = await import('/pdf-lib.js');
  const pdf = await PDFDocument.create();
  const pageSize = [595.28, 841.89];
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.16, .18, .25);
  const purple = rgb(.38, .26, .78);
  let page;
  let y;
  const startPage = () => { page = pdf.addPage(pageSize); y = pageSize[1] - 55; };
  const line = (value, font = regular, size = 10, color = ink) => {
    const plain = String(value ?? '—').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[^\x20-\x7E]/g, ' ');
    const words = plain.split(/\s+/);
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(next, size) > pageSize[0] - 96) {
        if (y < 55) startPage();
        page.drawText(current, { x: 48, y, size, font, color });
        y -= 16;
        current = word;
      } else current = next;
    }
    if (current) {
      if (y < 55) startPage();
      page.drawText(current, { x: 48, y, size, font, color });
      y -= 18;
    }
  };
  startPage();
  const logo = await embedBrandLogo(pdf);
  if (logo) drawBrandLogo(page, logo, pageSize, 48);
  line('MUNDO DA IMPRESSORA', bold, 11, purple);
  line(`COMPROVANTE DE ENTRADA ${orderNumber(item)}`, bold, 17);
  line(`Cliente: ${client(item.clientId).name}`, bold, 11);
  const machine = equipment(item.equipmentId);
  line(`Equipamento: ${model(machine)} | Serie: ${machine.serial}`);
  line(`Entrada: ${date(item.entry)} | Previsao: ${date(item.due)}`);
  line(`Contador: ${item.meterIn ?? 'Nao informado'}`);
  y -= 8;
  line('DEFEITO RELATADO', bold, 10, purple);
  line(item.issue || 'Nao informado');
  y -= 8;
  line('ACESSORIOS RECEBIDOS', bold, 10, purple);
  line(item.accessories.join(', ') || 'Nenhum registrado');
  y -= 8;
  line('ACOMPANHE A ORDEM', bold, 10, purple);
  line(publicLink(item));
  return new File([await pdf.save()], `Comprovante-${item.number}.pdf`, { type: 'application/pdf' });
}

function downloadPdf(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function emailSendOption(person, message, item, kind, subject) {
  if (!person.email) return missingClientContact(person, 'E-mail');
  if (integrations.gmail?.connected) {
    return button('Enviar pelo Gmail', 'send-integrated-document', { id: item.id, glyph: 'envelope-simple', extra: `data-provider="gmail" data-kind="${kind}"` });
  }
  const email = `mailto:${encodeURIComponent(person.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`;
  return `<a class="button" href="${safe(email)}">${icon('envelope-simple')}E-mail · ${safe(person.email)}</a>`;
}

function serviceSendOptions(item) {
  const person = client(item.clientId);
  const message = `Olá, ${person.name}. Segue o PDF da ${orderNumber(item)}. O serviço está pronto para retirada e a garantia vai até ${date(warrantyDate(item))}.`;
  const subject = `Ordem de serviço ${orderNumber(item)}`;
  return `<p>Os destinos usam os contatos do cliente vinculado a esta OS. O PDF foi salvo no computador; anexe-o antes de enviar.</p><div class="send-channel-stack">
    ${whatsappSendOption(person, message, item, 'service')}
    ${emailSendOption(person, message, item, 'service', subject)}
  </div>`;
}

function entryReceiptSendOptions(item) {
  const person = client(item.clientId);
  const message = `Olá, ${person.name}. Segue o comprovante de entrada da ${orderNumber(item)}. Acompanhe o atendimento por este link: ${publicLink(item)}`;
  const subject = `Comprovante de entrada ${orderNumber(item)}`;
  return `<p>Os destinos usam os contatos do cliente vinculado a esta OS. O comprovante em PDF foi baixado; se o envio oficial não estiver conectado, anexe-o manualmente. O link de acompanhamento já está no texto.</p><div class="send-channel-stack">
    ${whatsappSendOption(person, message, item, 'entry')}
    ${emailSendOption(person, message, item, 'entry', subject)}
  </div>`;
}

function whatsappSendOption(person, message, item, kind) {
  const number = person.phone || '';
  if (!number.trim()) return missingClientContact(person, 'WhatsApp');
  if (integrations.whatsapp?.configured) {
    return button('Enviar PDF pelo WhatsApp Business', 'send-integrated-document', { id: item.id, glyph: 'whatsapp-logo', css: 'primary', extra: `data-provider="whatsapp" data-kind="${kind}"` });
  }
  const digits = number.replace(/\D/g, '');
  const phone = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  const url = `https://wa.me/${encodeURIComponent(phone)}?text=${encodeURIComponent(message)}`;
  return `<a class="button primary" href="${safe(url)}" target="_blank" rel="noopener noreferrer">${icon('whatsapp-logo')}Enviar pelo WhatsApp · ${safe(number)}</a>`;
}

function missingClientContact(person, channel) {
  return `<div class="missing-contact">${notice(`${channel} não cadastrado para o cliente desta OS.`)}${button('Atualizar contato do cliente', 'edit-client', { id: person.id, glyph: 'pencil-simple' })}</div>`;
}

async function sendIntegratedDocument(provider, id, kind) {
  if (submitting) return;
  const item = order(id);
  const person = client(item.clientId);
  const message = kind === 'quote'
    ? `Olá, ${person.name}. Segue o orçamento em PDF da ${orderNumber(item)} no valor de ${money(total(item))}. Acesse o link para aprovar ou recusar o serviço: ${publicLink(item)}`
    : kind === 'entry'
      ? `Olá, ${person.name}. Segue o comprovante de entrada da ${orderNumber(item)}. Acompanhe o atendimento por este link: ${publicLink(item)}`
      : `Olá, ${person.name}. Segue o PDF da ${orderNumber(item)}. O serviço está pronto para retirada e a garantia vai até ${date(warrantyDate(item))}.`;
  const subject = kind === 'quote' ? `Orçamento ${orderNumber(item)}` : kind === 'entry' ? `Comprovante de entrada ${orderNumber(item)}` : `Ordem de serviço ${orderNumber(item)}`;
  submitting = true;
  try {
    const file = kind === 'entry' ? await createEntryPdf(item) : await createOrderPdf(item, kind === 'quote' ? 'quote' : 'service');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    const result = await api(`/api/integrations/${provider}/send`, {
      to: provider === 'gmail' ? person.email : person.phone,
      subject, text: message, pdfName: file.name, pdfBase64: btoa(binary)
    });
    if (dialog.open) dialog.close();
    toast(provider === 'gmail' ? 'PDF enviado pelo Gmail.' : 'PDF enviado pelo WhatsApp Business.');
    return result;
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    submitting = false;
  }
}

async function sendEntryReceipt(id) {
  try {
    const item = order(id);
    downloadPdf(await createEntryPdf(item));
    openDialog('Enviar comprovante de entrada', `${orderNumber(item)} · ${client(item.clientId).name}`,
      entryReceiptSendOptions(item), button('Fechar', 'close'), { width: 'narrow' });
  } catch (error) {
    toast(`Não foi possível preparar o comprovante: ${error.message}`, 'error');
  }
}

async function finishOrderFromPreview(send) {
  if (!pendingCompletion || submitting) return;
  submitting = true;
  const pending = pendingCompletion;
  try {
    const current = order(pending.id);
    const pdfOrder = {
      ...current, ...pending.record, finalizedAt: new Date().toISOString(), warrantyUntil: addCalendarDays(meta.today, 90),
      budget: pending.record.budget.map(part => {
        const stock = state.stock.find(entry => entry.id === part.stockId);
        return { ...part, name: stock?.name ?? 'Peça ou insumo', type: stock?.type ?? '' };
      })
    };
    const file = await createOrderPdf(pdfOrder);
    await execute('order', pending.id, pending.record, pending.expectedVersion);
    pending.expectedVersion = version;
    await execute('stage', pending.id, { stage: 4 }, version);
    pendingCompletion = null;
    const item = order(pending.id);
    downloadPdf(file);
    if (send) {
      openDialog('Enviar PDF para o cliente', `${orderNumber(item)} · ${client(item.clientId).name}`,
        serviceSendOptions(item), button('Fechar', 'close'), { width: 'narrow' });
    } else {
      showOrder(pending.id, 'details');
      toast('OS concluída e PDF salvo.');
    }
  } catch (error) {
    formError(error);
  } finally {
    submitting = false;
  }
}

function sendOptions(item) {
  if (meta.trackingRestricted) return notice('O link de acompanhamento exige acesso autorizado neste site.');
  const person = client(item.clientId);
  const link = publicLink(item);
  const content = `Olá, ${person.name}. Segue o orçamento em PDF da ${orderNumber(item)} no valor de ${money(total(item))}. Acesse o link para aprovar ou recusar o serviço: ${link}`;
  return `<div class="send-channel-stack">
    ${whatsappSendOption(person, content, item, 'quote')}
    ${emailSendOption(person, content, item, 'quote', `Orçamento ${orderNumber(item)}`)}
  </div>`;
}

function budgetView(item) {
  return `<section class="budget-ready">
    ${quotePdfPreview(item)}
    ${item.approval ? notice(`Orçamento ${item.approval.decision.toLowerCase()} em ${timestamp(item.approval.at)}.`) : ''}
    ${button('Enviar PDF para o cliente', 'send-quote', { id: item.id, glyph: 'paper-plane-tilt', css: 'primary', extra: total(item) > 0 && !item.finalizedAt && !item.approval && !meta.trackingRestricted ? '' : 'disabled' })}
  </section>`;
}

function openSendQuote(id) {
  const item = order(id);
  openDialog('Enviar orçamento', `${orderNumber(item)} · ${client(item.clientId).name}`,
    sendOptions(item), button('Fechar', 'close'), { width: 'narrow' });
}

async function sendQuote(id) {
  if (submitting) return;
  submitting = true;
  try {
    if (!order(id).quoteSentAt) await execute('send-quote', id, {});
    const file = await createOrderPdf(order(id), 'quote');
    downloadPdf(file);
    showOrder(id, 'budget');
    openSendQuote(id);
  } catch (error) {
    formError(error);
  } finally {
    submitting = false;
  }
}

function documentsView(item) {
  const charge = state.charges.find(record => record.orderId === item.id);
  return `<div class="detail-list">
      <h3 class="subheading">Comprovantes</h3><div class="toolbar-group">${printLink('Comprovante de entrada', 'entrada', item.id)}${printLink('Etiqueta de identificação', 'etiqueta', item.id, 'barcode')}</div>
      <label class="field">Link de acompanhamento<div class="link-box"><input readonly value="${safe(publicLink(item))}" aria-label="Link de acompanhamento">
      ${button('Copiar', 'copy-link', { id: item.id, glyph: 'copy-simple' })}</div></label>
      ${meta.trackingRestricted ? notice('O link de acompanhamento exige acesso autorizado ao site.', 'warning') : ''}
      ${sessionUser?.role === 'admin' ? `
      <h3 class="subheading">Cobrança</h3>
      ${charge ? `<div class="toolbar-group">${chip(charge.status, charge.status === 'Pago' ? 5 : 2)} <strong>${money(charge.total)}</strong>
        ${charge.status === 'Pago' ? printLink('Recibo de pagamento', 'cobranca', charge.id, 'receipt') : button('Registrar pagamento', 'pay', { id: charge.id })}</div>` :
        item.finalizedAt && total(item) > 0 ? `<div>${button('Gerar cobrança', 'invoice', { id: item.id, css: 'primary', glyph: 'receipt' })}</div>` :
          '<p>A cobrança fica disponível após a conclusão de uma OS com valor.</p>'}` : ''}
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
    labor: form.elements.labor ? cents(form.elements.labor.value) : order(form.dataset.id).labor,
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

function confirmOrderDeletion(id) {
  const item = order(id);
  if (!item) return;
  const hasCharge = state.charges.some(charge => charge.orderId === id);
  const message = hasCharge
    ? notice('Esta OS tem uma cobrança vinculada e não pode ser excluída, para preservar o histórico financeiro.', 'warning')
    : notice('A exclusão é permanente e remove os dados e as atividades desta OS.', 'warning');
  const footer = button('Cancelar', 'close', { css: 'plain' }) +
    button('Excluir ordem', 'delete-order', { id, glyph: 'trash', css: 'danger', extra: hasCharge ? 'disabled' : '' });
  openDialog(`Excluir ${orderNumber(item)}?`, `${model(equipment(item.equipmentId))} · ${client(item.clientId).name}`, message, footer, { width: 'narrow' });
}

function confirmClientDeletion(id) {
  const item = client(id);
  if (!item) return;
  const hasLinks = state.equipment.some(record => record.clientId === id) ||
    state.orders.some(record => record.clientId === id) ||
    state.visits.some(record => record.clientId === id) ||
    state.charges.some(record => record.clientId === id);
  const message = hasLinks
    ? notice('Este cliente possui O.S., equipamentos, visitas ou cobranças vinculadas. Resolva esses vínculos antes de excluir.', 'warning')
    : notice('A exclusão é permanente e remove os dados deste cliente.', 'warning');
  const footer = button('Cancelar', 'close', { css: 'plain' }) +
    button('Excluir cliente', 'delete-client', { id, glyph: 'trash', css: 'danger', extra: hasLinks ? 'disabled' : '' });
  openDialog(`Excluir ${item.name}?`, item.type, message, footer, { width: 'narrow' });
}

function closeRecordMenus(except = null) {
  document.querySelectorAll('.record-menu-popover:not([hidden])').forEach(menu => {
    const wrap = menu.closest('.record-menu-wrap');
    if (wrap === except) return;
    menu.hidden = true;
    wrap?.querySelector('[data-action="record-menu"]')?.setAttribute('aria-expanded', 'false');
  });
}

async function handleSubmit(event) {
  const authForm = event.target.closest('form[data-auth]');
  if (authForm) {
    event.preventDefault();
    const output = authForm.querySelector('.form-error');
    const values = Object.fromEntries(new FormData(authForm));
    try { await api(`/api/auth/${authForm.dataset.auth}`, values); location.reload(); }
    catch (error) { output.textContent = error.message; }
    return;
  }
  const usersForm = event.target.closest('form[data-form="create-user"]');
  if (usersForm) {
    event.preventDefault();
    const output = usersForm.querySelector('.form-error');
    const values = Object.fromEntries(new FormData(usersForm));
    try {
      await api('/api/auth/users', { ...values, role: 'technician' });
      managedUsers = (await api('/api/auth/users')).users;
      renderShell(); toast('Usuário técnico criado.');
    } catch (error) { output.textContent = error.message; }
    return;
  }
  const whatsappForm = event.target.closest('form[data-form="whatsapp-connect"]');
  if (whatsappForm) {
    event.preventDefault();
    if (submitting) return;
    const output = whatsappForm.querySelector('.form-error');
    const submit = whatsappForm.querySelector('button[type="submit"]');
    submitting = true;
    submit.disabled = true;
    try {
      const result = await api('/api/integrations/whatsapp/connect', Object.fromEntries(new FormData(whatsappForm)));
      await refreshIntegrations();
      dialog.close();
      renderShell();
      toast(`WhatsApp Business conectado${result.businessName ? `: ${result.businessName}` : ''}${result.phoneNumber ? ` · ${result.phoneNumber}` : ''}.`);
    } catch (error) {
      output.textContent = error.message;
    } finally {
      submitting = false;
      if (submit.isConnected) submit.disabled = false;
    }
    return;
  }
  const logoForm = event.target.closest('form[data-form="branding"]');
  if (logoForm) {
    event.preventDefault();
    if (submitting) return;
    const output = logoForm.querySelector('.form-error');
    const submit = logoForm.querySelector('[data-brand-submit]');
    const file = new FormData(logoForm).get('logo');
    if (!(file instanceof File) || !file.size || file.size > 1_048_576 || !/^image\/(png|jpeg)$/.test(file.type)) {
      output.textContent = 'Selecione uma imagem PNG ou JPG de até 1 MB.';
      return;
    }
    submitting = true;
    submit.disabled = true;
    try {
      const logo = await readFile(file);
      await execute('branding', 'primary', { logo });
      toast('Logomarca salva.');
    } catch (error) {
      if (output.isConnected) output.textContent = error.message;
    } finally {
      submitting = false;
      if (submit.isConnected) submit.disabled = false;
    }
    return;
  }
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
    record.labor = cents(record.labor);
    record.budget = [...form.querySelectorAll('.budget-line')].map(row => ({
      stockId: row.querySelector('[name=stockId]').value,
      quantity: Number(row.querySelector('[name=quantity]').value),
      price: cents(row.querySelector('[name=unitPrice]').value)
    }));
  }
  if (command === 'budget') return dialogAction('budget', id, calculateBudget(form), 'Orçamento salvo.', 'budget');
  if (command === 'stage') return dialogAction('stage', id, record, 'Status atualizado.', 'service');
  if (command === 'order' && id && order(id).stage === 3) return openCompletionPreview(id, record, Number(target.dataset.version));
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
    if (command === 'order' && id) {
      showOrder(newId, 'details');
      toast('Atendimento salvo; status mantido.');
    } else if (command === 'order') {
      showOrder(newId, 'details');
      toast('Ordem de serviço aberta.');
    }
    else target.close();
    if (command !== 'order') toast(command === 'payment' ? 'Recebimento registrado.' : 'Cadastro salvo.');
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
  const menuWrap = event.target.closest('.record-menu-wrap');
  closeRecordMenus(menuWrap);
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, id, tab, decision } = target.dataset;
  if (!action) return;
  if (action.startsWith('edit-')) return editDirectory(action.slice(5), id);
  switch (action) {
    case 'logout': return api('/api/auth/logout', {}).then(() => location.reload()).catch(error => toast(error.message, 'error'));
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
    case 'connect-account': return connectAccount(id);
    case 'configure-whatsapp': return configureWhatsApp();
    case 'disconnect-whatsapp':
      return api('/api/integrations/whatsapp/disconnect', {}).then(async () => {
        await refreshIntegrations(); renderShell(); toast('WhatsApp Business desconectado.');
      }).catch(error => toast(error.message, 'error'));
    case 'disconnect-gmail':
      return api('/api/integrations/google/disconnect', {}).then(async () => {
        await refreshIntegrations(); renderShell(); toast('Gmail desconectado.');
      }).catch(error => toast(error.message, 'error'));
    case 'remove-logo': return dialogAction('branding', 'primary', { logo: '' }, 'Logomarca removida.');
    case 'send-integrated-document': return sendIntegratedDocument(target.dataset.provider, id, target.dataset.kind);
    case 'register-order-party': {
      const clientId = target.closest('form').elements.clientId.value;
      if (id === 'equipment' && !clientId) return;
      return editDirectory(id, '', { context: clientId, target: registrationDialog });
    }
    case 'open-order': return showOrder(id);
    case 'order-tab': return showOrder(id, tab);
    case 'record-menu': {
      const menu = target.closest('.record-menu-wrap')?.querySelector('.record-menu-popover');
      if (!menu) return;
      if (!menu.hidden) {
        closeRecordMenus();
        return;
      }
      menu.hidden = false;
      const anchor = target.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      const gap = 5;
      const pad = 8;
      const top = anchor.bottom + bounds.height + gap <= window.innerHeight - pad
        ? anchor.bottom + gap
        : Math.max(pad, anchor.top - bounds.height - gap);
      const left = Math.min(window.innerWidth - bounds.width - pad, Math.max(pad, anchor.right - bounds.width));
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
      target.setAttribute('aria-expanded', 'true');
      return;
    }
    case 'delete-order-prompt':
      closeRecordMenus();
      return confirmOrderDeletion(id);
    case 'delete-order': return dialogAction('delete-order', id, {}, 'Ordem de serviço excluída.');
    case 'delete-client-prompt':
      closeRecordMenus();
      return confirmClientDeletion(id);
    case 'delete-client': return dialogAction('delete-client', id, {}, 'Cliente excluído.');
    case 'start-bench': return dialogAction('stage', id, { stage: 1 }, 'Status atualizado para Equipamento em análise técnica.', 'details');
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
      if (target.closest('[data-form=budget]')) return updateTotal();
      return;
    case 'send-quote': return sendQuote(id);
    case 'close-service': return dialogAction('stage', id, { stage: 4 }, 'Equipamento pronto para ser retirado.');
    case 'save-completion': return finishOrderFromPreview(false);
    case 'send-completion': return finishOrderFromPreview(true);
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
    case 'send-entry': return sendEntryReceipt(id);
    case 'back-orders': return location.assign('/#orders');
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
  } else if (input.closest('[data-form=budget], [data-form=order]') && input.closest('.budget-line')) {
    if (input.name === 'stockId') {
      const stock = state.stock.find(item => item.id === input.value);
      if (stock) input.closest('.budget-line').querySelector('[name=unitPrice]').value = currencyField(stock.price);
    }
    if (input.closest('[data-form=budget]')) updateTotal();
  }
}

const readFile = file => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error('Não foi possível abrir a imagem.'));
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
  } else if (element.hasAttribute('data-brand-logo')) {
    const file = element.files?.[0];
    const logoForm = element.form;
    const output = logoForm?.querySelector('.form-error');
    const submit = logoForm?.querySelector('[data-brand-submit]');
    if (!file) return;
    if (file.size > 1_048_576 || !/^image\/(png|jpeg)$/.test(file.type)) {
      element.value = '';
      if (submit) submit.disabled = true;
      if (output) output.textContent = 'Selecione uma imagem PNG ou JPG de até 1 MB.';
      return;
    }
    try {
      const source = await readFile(file);
      const preview = document.querySelector('#brand-logo-preview');
      if (!preview || !element.isConnected) return;
      preview.innerHTML = `<img src="${safe(source)}" alt="Prévia da logomarca">`;
      if (submit) submit.disabled = false;
      if (output) output.textContent = '';
    } catch (error) {
      if (output) output.textContent = error.message;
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
    ${brandMarkup(record.logo)}<div><h1>Acompanhar ordem #${record.number}</h1><p>${safe(record.machine)}</p></div>
    <div class="summary-row">${chip(record.stage, record.stageIndex)}</div>
    ${record.quoteSentAt && !quote?.approval ? '<p class="tracking-hint">Verifique seu WhatsApp ou a caixa de entrada do e-mail (seu orçamento já foi enviado).</p>' : ''}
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
    sheet = `<section class="print-sheet">${brandMarkup()}<h1>Recibo de pagamento</h1>
      <p>Recebemos de <strong>${safe(person.name)}</strong> a importância de <strong>${money(charge.total)}</strong> para a ordem de serviço ${orderNumber(item)}.</p>
      <p>Recebimento em ${timestamp(charge.paidAt)} via ${safe(charge.method)}.</p></section>`;
  } else {
    sheet = `<section class="print-sheet">${brandMarkup()}<h1>Comprovante de entrada · ${orderNumber(item)}</h1>
      <p><strong>Cliente</strong> ${safe(person.name)}<br><strong>Equipamento</strong> ${safe(model(machine))}<br><strong>Série</strong> ${safe(machine.serial)}</p>
      <p><strong>Entrada</strong> ${date(item.entry)} · <strong>Previsão</strong> ${date(item.due)}<br><strong>Contador</strong> ${item.meterIn ?? '—'}</p>
      <p><strong>Defeito relatado</strong> ${safe(item.issue)}<br><strong>Acessórios</strong> ${safe(item.accessories.join(', ') || 'Nenhum registrado')}</p>
      <p class="tracking-hint"><strong>Acompanhe o atendimento</strong><br><a href="${safe(publicLink(item))}">${safe(publicLink(item))}</a></p>
      <img width="120" height="120" src="/api/media/qr/${safe(item.id)}" alt="QR Code para acompanhar a ordem"></section>`;
  }
  const actions = kind === 'entrada'
    ? button('Enviar', 'send-entry', { glyph: 'paper-plane-tilt', css: 'primary', id: item.id }) + button('Voltar', 'back-orders', { glyph: 'arrow-left' }) + button('Imprimir', 'print', { glyph: 'printer' })
    : button('Imprimir', 'print', { css: 'primary', glyph: 'printer' });
  app.innerHTML = `<main class="print-shell"><div class="print-actions">${actions}</div>${sheet}</main>`;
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
    const auth = await api('/api/auth/status');
    if (!auth.initialized || !auth.user) { renderAuth(auth.initialized); return; }
    sessionUser = auth.user;
    syncState(await api('/api/state'));
    await refreshIntegrations();
    const integrationResult = new URLSearchParams(location.search).get('integration');
    if (integrationResult) {
      history.replaceState(null, '', `${location.pathname}${location.hash}`);
      if (integrationResult === 'gmail-connected') toast('Gmail conectado com autorização do Google.');
      else if (integrationResult === 'gmail-cancelled') toast('A conexão do Gmail foi cancelada.', 'error');
      else toast('Não foi possível concluir a conexão do Gmail. Confira o OAuth do servidor.', 'error');
    }
    if (path.startsWith('/imprimir/')) {
      const [, , kind, id] = path.split('/');
      renderPrint(kind, id);
      return;
    }
    page = pageInfo.has(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
    if (sessionUser.role !== 'admin' && ['finance', 'reports', 'users', 'branding'].includes(page)) page = 'overview';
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
    app.innerHTML = `<main class="public-shell"><section class="panel public-card">${brandMarkup()}
      ${empty('Não foi possível abrir esta página', error.message, 'warning-circle')}
      <a class="button" href="${safe(path)}">Tentar novamente</a></section></main>`;
  }
}

initialize();
