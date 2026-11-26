'use strict';

const SMS_MAX_LENGTH = 160;
const OTHER = '__other__';

const STATUS_LABELS = {
  pending: { text: 'Pendente', tone: 'warn' },
  queued: { text: 'Na fila', tone: 'ok' },
  held_no_balance: { text: 'Retida (sem saldo)', tone: 'warn' },
  rejected: { text: 'Recusada', tone: 'bad' },
  failed: { text: 'Falhou', tone: 'bad' },
};

const DELIVERY_LABELS = {
  Sent: { text: 'Aceita pela operadora', tone: 'warn' },
  Delivered: { text: 'Entregue', tone: 'ok' },
  Undelivered: { text: 'Não entregue', tone: 'bad' },
  Expired: { text: 'Expirada', tone: 'bad' },
  Rejected: { text: 'Rejeitada', tone: 'bad' },
  Invalid: { text: 'Número inválido', tone: 'bad' },
  Blocked: { text: 'Bloqueada', tone: 'bad' },
  Waiting: { text: 'Aguardando', tone: 'warn' },
  Releasing: { text: 'Liberando', tone: 'warn' },
};

const $ = (id) => document.getElementById(id);
const state = { recipients: [], songs: [], agents: [], unsent: [], schedules: [], historyPhone: '', historyOffset: 0 };
const HISTORY_PAGE_SIZE = 50;
let historyRequest = 0;

// ── Chamadas à API ──────────────────────────────────────────────────────

async function api(path, options = {}) {
  const headers = options.body ? { 'content-type': 'application/json' } : {};

  const response = await fetch(`/api${path}`, { ...options, headers });
  const data = await response.json().catch(() => null);

  if (response.status === 401 && !path.startsWith('/auth/')) showLogin();

  if (!response.ok) {
    const message =
      (data && (data.message || (data.issues && data.issues[0] && data.issues[0].message) || data.error)) ||
      (response.status === 429 ? 'Muitas tentativas em pouco tempo. Aguarde um minuto e tente de novo.' : `Erro HTTP ${response.status}`);
    throw new Error(message);
  }
  return data;
}

// ── Utilitários de tela ─────────────────────────────────────────────────

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) node.append(child);
  return node;
}

function showNotice(node, message, tone) {
  node.textContent = message;
  node.className = `notice ${tone}`;
  node.hidden = false;
}

function badge(labels, value) {
  if (!value) return el('span', { className: 'badge muted', textContent: '—' });
  const label = labels[value] || { text: value, tone: 'muted' };
  return el('span', { className: `badge ${label.tone}`, textContent: label.text });
}

function formatDate(value) {
  return new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function formatPhone(phone) {
  const match = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(phone);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : phone;
}

async function withBusy(button, task) {
  button.disabled = true;
  try {
    return await task();
  } finally {
    button.disabled = false;
  }
}

// ── Abas ────────────────────────────────────────────────────────────────

function selectTab(name) {
  for (const tab of document.querySelectorAll('.tabs button')) {
    const active = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', String(active));
    $(`tab-${tab.dataset.tab}`).hidden = !active;
  }
  if (name === 'history') loadHistory();
  if (name === 'schedules') loadSchedules();
  const titles = { history: 'Histórico', catalog: 'Cadastros', agents: 'Agentes', schedules: 'Agendamentos' };
  document.title = `${titles[name] || 'Enviar SMS'} · Painel SMS`;
}

function route() {
  const [page, query = ''] = location.hash.slice(1).split('?');
  state.historyPhone = page === 'history' ? new URLSearchParams(query).get('phone') || '' : '';
  state.historyOffset = 0;
  // Invalida respostas da página anterior, inclusive ao sair do histórico.
  historyRequest++;
  selectTab(['history', 'catalog', 'agents', 'schedules'].includes(page) ? page : 'send');
}

function updateHistoryHeading() {
  const recipient = state.recipients.find((item) => item.phone === state.historyPhone);
  $('history-back').hidden = !state.historyPhone;
  $('history-title').textContent = state.historyPhone ? `Disparos para ${recipient ? recipient.name : formatPhone(state.historyPhone)}` : 'Histórico de envios';
  $('history-subtitle').textContent = state.historyPhone ? `${formatPhone(state.historyPhone)} · Todos os envios para este número, incluindo os feitos manualmente.` : 'Acompanhe suas mensagens e consulte a entrega de cada SMS.';
}

// ── Enviar ──────────────────────────────────────────────────────────────

function fillSendSelects() {
  const recipient = $('send-recipient');
  const previousRecipient = recipient.value;
  recipient.replaceChildren(
    ...state.recipients.map((r) =>
      el('option', { value: r.id, textContent: `${r.name} — ${formatPhone(r.phone)}` }),
    ),
    el('option', { value: OTHER, textContent: 'Outro número…' }),
  );
  const keepOther = previousRecipient === OTHER && $('send-phone').value.trim() !== '';
  const keepRecipient = state.recipients.some((r) => r.id === previousRecipient);
  if (keepOther || keepRecipient) {
    recipient.value = previousRecipient;
  }

  const song = $('send-song');
  const previousSong = song.value;
  song.replaceChildren(
    el('option', { value: '', textContent: 'Sem música' }),
    ...state.songs.map((s) => el('option', { value: s.id, textContent: s.title })),
    el('option', { value: OTHER, textContent: 'Outra URL…' }),
  );
  if ([...song.options].some((o) => o.value === previousSong)) {
    song.value = previousSong;
  }
  updateSendForm();
}

// Mantenha igual a src/domain/song-url.ts.
const YOUTUBE_URL =
  /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})(?![\w-])(\S*)$/i;
const START_TIME = /[?&#](?:t|start)=(\d+)s?(?![\w-])/i;

function shortenSongUrl(url) {
  const trimmed = url.trim();
  const match = YOUTUBE_URL.exec(trimmed);
  if (!match) return trimmed;
  const start = START_TIME.exec(match[2] || '');
  return `https://youtu.be/${match[1]}${start ? `?t=${start[1]}` : ''}`;
}

function currentSongUrl() {
  const value = $('send-song').value;
  if (value === OTHER) return shortenSongUrl($('send-song-url').value);
  const song = state.songs.find((s) => s.id === value);
  return song ? shortenSongUrl(song.url) : '';
}

function updateSendForm() {
  $('send-phone').hidden = $('send-recipient').value !== OTHER;
  $('send-song-url').hidden = $('send-song').value !== OTHER;
  $('send-phone-label').hidden = $('send-phone').hidden;
  $('send-song-url-label').hidden = $('send-song-url').hidden;

  const body = [$('send-text').value.trim(), currentSongUrl()].filter(Boolean).join(' ');
  const length = [...body].length;
  $('send-preview').textContent = body || 'Sua mensagem aparecerá aqui…';
  $('send-preview').classList.toggle('is-placeholder', !body);
  const recipient = state.recipients.find((item) => item.id === $('send-recipient').value);
  $('preview-recipient').textContent = recipient ? `${recipient.name} · ${formatPhone(recipient.phone)}` : $('send-phone').value.trim() || 'Escolha um destinatário';
  $('send-progress').value = Math.min(length, SMS_MAX_LENGTH);
  $('send-counter').textContent = `${length} / ${SMS_MAX_LENGTH}`;
  $('send-counter').classList.toggle('over', length > SMS_MAX_LENGTH);
  const phoneMissing = $('send-recipient').value === OTHER && $('send-phone').value.trim() === '';
  $('send-submit').disabled = phoneMissing || length === 0 || length > SMS_MAX_LENGTH;
  $('send-validation').textContent = phoneMissing ? 'Informe o celular com DDD para continuar.' : length > SMS_MAX_LENGTH ? `Remova ${length - SMS_MAX_LENGTH} caracteres para enviar em um SMS.` : !length ? 'Escreva uma mensagem ou escolha uma música.' : 'Tudo pronto para enviar em um SMS.';
  $('send-validation').classList.toggle('validation-error', length > SMS_MAX_LENGTH);

  const songUrl = currentSongUrl();
  const budget = SMS_MAX_LENGTH - (songUrl ? [...songUrl].length + 1 : 0);
  $('ai-budget').textContent = `até ${Math.max(budget, 0)} caracteres${songUrl ? ' (descontado o link)' : ''}`;
}

// ── Escrever com IA ─────────────────────────────────────────────────────

let lastGeneratedText = '';

function fillAgentSelect() {
  const select = $('send-agent');
  const previous = select.value;
  select.replaceChildren(...state.agents.map((a) => el('option', { value: a.id, textContent: a.name })));
  if (state.agents.some((a) => a.id === previous)) select.value = previous;
  $('ai-fields').hidden = state.agents.length === 0;
  $('ai-empty').hidden = state.agents.length > 0;
}

function fillGeneratedSelect() {
  const select = $('send-generated');
  const current = $('send-text').value.trim();
  select.replaceChildren(
    el('option', { value: '', textContent: `Escolher entre ${state.unsent.length} ${state.unsent.length === 1 ? 'texto' : 'textos'}…` }),
    ...state.unsent.map((item) => {
      const agent = state.agents.find((a) => a.id === item.agentId);
      const preview = item.text.replace(/\s+/g, ' ');
      return el('option', {
        value: item.id,
        textContent: `${agent ? agent.name : 'Agente'} · ${preview.length > 70 ? `${preview.slice(0, 70)}…` : preview}`,
        title: item.text,
      });
    }),
  );
  const inUse = state.unsent.find((item) => item.text === current);
  select.value = inUse ? inUse.id : '';
  $('ai-generated').hidden = state.unsent.length === 0;
}

async function loadUnsent() {
  try {
    state.unsent = await api('/generations/unsent');
  } catch {
    state.unsent = [];
  }
  fillGeneratedSelect();
}

function useGeneratedText() {
  const select = $('send-generated');
  const chosen = state.unsent.find((item) => item.id === select.value);
  if (!chosen) return;
  const current = $('send-text').value.trim();
  const typedByHand = current && current !== lastGeneratedText && !state.unsent.some((item) => item.text === current);
  if (typedByHand && !confirm('Substituir a mensagem que você escreveu pelo texto escolhido?')) {
    fillGeneratedSelect();
    return;
  }
  $('send-text').value = chosen.text;
  lastGeneratedText = chosen.text;
  $('send-ai-notice').hidden = true;
  updateSendForm();
}

async function generateWithAi() {
  const notice = $('send-ai-notice');
  const current = $('send-text').value.trim();
  if (current && current !== lastGeneratedText && !confirm('Substituir a mensagem que você escreveu pelo texto gerado?')) return;

  const payload = {};
  const instruction = $('send-ai-instruction').value.trim();
  if (instruction) payload.instruction = instruction;
  if ($('send-ai-time').value) payload.sendTime = $('send-ai-time').value;
  const song = $('send-song').value;
  const songUrl = $('send-song-url').value.trim();
  if (song === OTHER && songUrl) payload.songUrl = songUrl;
  else if (song && song !== OTHER) payload.songId = song;

  const button = $('send-ai-generate');
  showNotice(notice, 'Escrevendo…', '');
  button.textContent = 'Gerando…';
  try {
    const generated = await withBusy(button, () =>
      api(`/agents/${$('send-agent').value}/generate`, { method: 'POST', body: JSON.stringify(payload) }),
    );
    $('send-text').value = generated.text;
    lastGeneratedText = generated.text;
    await loadUnsent();
    showNotice(
      notice,
      generated.truncated
        ? `Texto gerado e cortado para caber: ${generated.length} de ${generated.maxLength} caracteres. Revise o final antes de enviar.`
        : `Texto gerado: ${generated.length} de ${generated.maxLength} caracteres. Revise antes de enviar.`,
      generated.truncated ? 'warn' : 'ok',
    );
  } catch (error) {
    showNotice(notice, error.message, 'error');
  } finally {
    button.textContent = 'Gerar mensagem';
  }
  updateSendForm();
}

async function submitSend(event) {
  event.preventDefault();
  const payload = {};

  const recipient = $('send-recipient').value;
  if (recipient === OTHER) payload.to = $('send-phone').value.trim();
  else payload.recipientId = recipient;

  const text = $('send-text').value.trim();
  if (text) payload.text = text;

  const song = $('send-song').value;
  const songUrl = $('send-song-url').value.trim();
  if (song === OTHER && songUrl) payload.songUrl = songUrl;
  else if (song && song !== OTHER) payload.songId = song;

  const result = $('send-result');
  result.hidden = true;
  try {
    const message = await withBusy($('send-submit'), () =>
      api('/messages', { method: 'POST', body: JSON.stringify(payload) }),
    );
    if (message.status === 'queued') {
      showNotice(result, 'SMS aceito e na fila de envio.', 'ok');
      $('send-text').value = '';
    } else if (message.status === 'held_no_balance') {
      showNotice(result, 'Sem saldo: o SMS sai sozinho na próxima recarga.', 'warn');
    } else {
      showNotice(result, `Não enviado: ${message.error || message.status}`, 'error');
    }
    loadBalance();
    loadCatalog().catch(() => {});
    loadUnsent();
  } catch (error) {
    showNotice(result, error.message, 'error');
  }
  updateSendForm();
}

// ── Histórico ───────────────────────────────────────────────────────────

function historyRow(message) {
  const sync = el('button', { type: 'button', className: 'small', textContent: 'Ver entrega' });
  sync.addEventListener('click', () => runHistoryAction(sync, `/messages/${message.id}/sync`));
  const actions = [sync];

  if (message.status === 'pending' || message.status === 'failed') {
    const retry = el('button', { type: 'button', className: 'small', textContent: 'Reenviar' });
    retry.addEventListener('click', () => runHistoryAction(retry, `/messages/${message.id}/retry`));
    actions.push(retry);
  }

  const recipient = state.recipients.find((item) => item.phone === message.phone);
  const statusCell = el('td', {}, [badge(STATUS_LABELS, message.status)]);
  if (message.error) statusCell.append(el('span', { className: 'detail', textContent: message.error }));

  const row = el('tr', {}, [
    el('td', { className: 'nowrap', textContent: formatDate(message.createdAt) }),
    el('td', { className: 'history-recipient' }, [el('strong', { textContent: recipient ? recipient.name : 'Número avulso' }), el('span', { className: 'detail', textContent: formatPhone(message.phone) })]),
    el('td', { className: 'body', textContent: message.body }),
    statusCell,
    el('td', {}, [badge(DELIVERY_LABELS, message.delivery)]),
    el('td', { className: 'actions' }, actions),
  ]);
  ['Data e hora', 'Destinatário', 'Mensagem', 'Envio', 'Entrega', 'Ações'].forEach((label, index) => row.children[index].dataset.label = label);
  return row;
}

async function runHistoryAction(button, path) {
  const notice = $('history-notice');
  notice.hidden = true;
  try {
    await withBusy(button, () => api(path, { method: 'POST' }));
    await loadHistory();
  } catch (error) {
    showNotice(notice, error.message, 'error');
  }
}

async function loadHistory() {
  const request = ++historyRequest;
  const notice = $('history-notice');
  const offset = state.historyOffset;
  updateHistoryHeading();
  notice.hidden = true;
  $('history-empty').hidden = true;
  $('history-body').replaceChildren();
  $('history-summary').textContent = 'Carregando disparos…';
  $('history-prev').disabled = true;
  $('history-next').disabled = true;
  $('history-page').textContent = `Página ${offset / HISTORY_PAGE_SIZE + 1}`;
  const query = new URLSearchParams({ limit: HISTORY_PAGE_SIZE + 1, offset });
  if (state.historyPhone) query.set('phone', state.historyPhone);
  try {
    const messages = await api(`/messages?${query}`);
    if (request !== historyRequest) return;
    const page = messages.slice(0, HISTORY_PAGE_SIZE);
    $('history-body').replaceChildren(...page.map(historyRow));
    $('history-empty').hidden = page.length > 0;
    $('history-summary').textContent = page.length ? `Exibindo disparos ${offset + 1}–${offset + page.length}` : 'Nenhum disparo nesta página';
    $('history-next').disabled = messages.length <= HISTORY_PAGE_SIZE;
  } catch (error) {
    if (request !== historyRequest) return;
    $('history-summary').textContent = 'Não foi possível carregar os disparos.';
    showNotice(notice, `${error.message} Tente novamente em Atualizar.`, 'error');
  } finally {
    if (request === historyRequest) $('history-prev').disabled = offset === 0;
  }
}

// ── Cadastros ───────────────────────────────────────────────────────────

function actionIcon(name) {
  const paths = {
    history: ['M3 11a9 9 0 1 1 2.6 7', 'M3 4v7h7', 'M12 7v5l3 2'],
    edit: ['M16 3a2.1 2.1 0 0 1 3 3L8 17l-4 1 1-4Z', 'm14 5 3 3', 'M12 21H3'],
    remove: ['M3 6h18', 'M9 6V3h6v3', 'm5 6 1 15h12l1-15', 'M10 10v7', 'M14 10v7'],
    external: ['M14 3h7v7', 'm21 3-11 11', 'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5'],
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false', class: 'action-icon' })) svg.setAttribute(key, value);
  for (const d of paths[name]) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

function catalogItem({ title, detail, path, notice, song = false, phone, messageCount = 0 }) {
  const remove = el('button', { type: 'button', className: 'small danger catalog-action', textContent: 'Remover' });
  remove.replaceChildren(actionIcon('remove'));
  remove.title = 'Remover';
  remove.setAttribute('aria-label', `Remover ${title}`);
  remove.addEventListener('click', async () => {
    if (!confirm(`Remover "${title}"? As mensagens já enviadas continuam no histórico.`)) return;
    notice.hidden = true;
    try {
      await withBusy(remove, () => api(path, { method: 'DELETE' }));
      await loadCatalog();
    } catch (error) {
      showNotice(notice, error.message, 'error');
    }
  });

  const icon = el('div', { className: `catalog-avatar${song ? ' song-avatar' : ''}`, textContent: song ? '♫' : title.trim().split(/\s+/).map((part) => [...part][0]).slice(0, 2).join('').toLocaleUpperCase('pt-BR') });
  icon.setAttribute('aria-hidden', 'true');
  const actions = el('div', { className: 'catalog-actions' });
  let subtitle = detail;
  if (song) {
    try {
      const url = new URL(detail);
      subtitle = url.hostname.replace(/^www\./, '');
      if (['https:', 'http:'].includes(url.protocol)) {
        const link = el('a', { className: 'song-link catalog-action', href: url.href, target: '_blank', rel: 'noopener noreferrer', textContent: 'Abrir música' });
        link.replaceChildren(actionIcon('external'));
        link.title = 'Abrir música';
        link.setAttribute('aria-label', `Abrir ${title} em nova aba`);
        actions.append(link);
      }
    } catch { /* Exibe o valor original caso um link antigo seja inválido. */ }
  }
  if (!song && messageCount > 0) {
    const history = el('a', { className: 'song-link history-link catalog-action', href: `#history?phone=${encodeURIComponent(phone)}`, textContent: `Histórico (${messageCount})` });
    history.replaceChildren(actionIcon('history'));
    history.title = `Histórico (${messageCount})`;
    history.setAttribute('aria-label', `Ver ${messageCount} disparos para ${title}`);
    actions.append(history);
  }
  if (!song) {
    const edit = el('button', { type: 'button', className: 'small edit-contact catalog-action', textContent: 'Editar' });
    edit.replaceChildren(actionIcon('edit'));
    edit.title = 'Editar';
    edit.setAttribute('aria-label', `Editar ${title}`);
    edit.addEventListener('click', () => {
      $('recipient-edit-form').dataset.path = path;
      $('recipient-edit-name').value = title;
      $('recipient-edit-phone').value = phone;
      $('recipient-edit-notice').hidden = true;
      $('recipient-edit-dialog').showModal();
      $('recipient-edit-name').focus();
    });
    actions.append(edit);
  }
  actions.append(remove);
  return el('li', {}, [
    icon,
    el('div', { className: 'list-text' }, [
      el('strong', { className: 'item-title', textContent: title }),
      el('span', { className: 'item-detail', textContent: subtitle, title: detail }),
    ]),
    actions,
  ]);
}

let recipientEditBusy = false;
$('recipient-edit-cancel').addEventListener('click', () => $('recipient-edit-dialog').close());
$('recipient-edit-dialog').addEventListener('cancel', (event) => {
  if (recipientEditBusy) event.preventDefault();
});
$('recipient-edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (recipientEditBusy) return;
  const notice = $('recipient-edit-notice');
  notice.hidden = true;
  recipientEditBusy = true;
  const fields = ['recipient-edit-save', 'recipient-edit-cancel', 'recipient-edit-name', 'recipient-edit-phone'];
  fields.forEach((id) => $(id).disabled = true);
  try {
    const updated = await api($('recipient-edit-form').dataset.path, {
      method: 'PUT',
      body: JSON.stringify({ name: $('recipient-edit-name').value.trim(), phone: $('recipient-edit-phone').value.trim() }),
    });
    const index = state.recipients.findIndex((item) => item.id === updated.id);
    if (index !== -1) {
      const previous = state.recipients[index];
      state.recipients[index] = { ...updated, messageCount: previous.phone === updated.phone ? previous.messageCount : 0 };
    }
    $('recipient-edit-dialog').close();
    $('recipient-search').value = '';
    renderCatalog();
    fillSendSelects();
    updateHistoryHeading();
    $('recipient-search').focus();
    showNotice($('recipient-notice'), 'Destinatário atualizado.', 'ok');
    try {
      await loadCatalog();
    } catch {
      showNotice($('recipient-notice'), 'Destinatário salvo. Recarregue a página para atualizar a contagem do histórico.', 'warn');
    }
  } catch (error) {
    showNotice(notice, error.message, 'error');
  } finally {
    recipientEditBusy = false;
    fields.forEach((id) => $(id).disabled = false);
  }
});

function searchText(value) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

function renderCatalog() {
  for (const kind of ['recipient', 'song']) {
    const song = kind === 'song';
    const items = song ? state.songs : state.recipients;
    const query = searchText($(`${kind}-search`).value.trim());
    const digits = query.replace(/\D/g, '');
    const filtered = items.filter((item) =>
      searchText(song ? `${item.title} ${item.url}` : `${item.name} ${formatPhone(item.phone)}`).includes(query) ||
      (!song && digits && /^[\d\s()+-]+$/.test(query) && item.phone.includes(digits)),
    ).sort((a, b) => (song ? a.title : a.name).localeCompare(song ? b.title : b.name, 'pt-BR'));
    $(`${kind}-count`).textContent = items.length;
    $(`${kind}-results`).textContent = `${filtered.length} de ${items.length} ${song ? 'músicas' : 'destinatários'}`;
    $(`${kind}-list`).replaceChildren(...filtered.map((item) => catalogItem({
      title: song ? item.title : item.name,
      detail: song ? item.url : formatPhone(item.phone),
      path: `/${song ? 'songs' : 'recipients'}/${item.id}`,
      notice: $(`${kind}-notice`), song, phone: item.phone, messageCount: item.messageCount,
    })));
    const empty = $(`${kind}-empty`);
    empty.hidden = filtered.length > 0;
    empty.replaceChildren(
      el('strong', { textContent: items.length ? 'Nenhum resultado encontrado' : song ? 'Sua biblioteca começa aqui' : 'Seus contatos ficam aqui' }),
      el('p', { textContent: items.length ? 'Tente outro termo ou limpe a busca.' : song ? 'Adicione uma música para usar nas suas mensagens.' : 'Adicione um destinatário para facilitar seus envios.' }),
    );
  }
}

async function loadCatalog() {
  [state.recipients, state.songs] = await Promise.all([api('/recipients'), api('/songs')]);
  renderCatalog();
  fillSendSelects();
  updateHistoryHeading();
}

async function submitCatalogForm(event, { path, payload, notice, form }) {
  event.preventDefault();
  notice.hidden = true;
  try {
    await withBusy(form.querySelector('button'), () =>
      api(path, { method: 'POST', body: JSON.stringify(payload()) }),
    );
    form.reset();
    await loadCatalog();
    const kind = form.id === 'song-form' ? 'song' : 'recipient';
    $(`${kind}-search`).value = '';
    renderCatalog();
    $(`${kind}-create`).open = false;
    $(`${kind}-create`).querySelector('summary').focus();
    showNotice(notice, kind === 'song' ? 'Música adicionada.' : 'Destinatário adicionado.', 'ok');
  } catch (error) {
    showNotice(notice, error.message, 'error');
  }
}

// ── Agentes ─────────────────────────────────────────────────────────────

function openAgentDialog(agent) {
  $('agent-form').dataset.id = agent ? agent.id : '';
  $('agent-dialog-heading').textContent = agent ? 'Editar agente' : 'Novo agente';
  $('agent-name').value = agent ? agent.name : '';
  $('agent-persona').value = agent ? agent.persona : '';
  $('agent-dialog-notice').hidden = true;
  $('agent-dialog').showModal();
  $('agent-name').focus();
}

function agentItem(agent) {
  const edit = el('button', { type: 'button', className: 'small edit-contact catalog-action', title: 'Editar' }, [actionIcon('edit')]);
  edit.setAttribute('aria-label', `Editar ${agent.name}`);
  edit.addEventListener('click', () => openAgentDialog(agent));

  const history = el('button', { type: 'button', className: 'small edit-contact catalog-action', title: 'Histórico de textos' }, [actionIcon('history')]);
  history.setAttribute('aria-label', `Ver o que ${agent.name} já escreveu`);
  history.addEventListener('click', () => openAgentHistory(agent));

  const remove = el('button', { type: 'button', className: 'small danger catalog-action', title: 'Remover' }, [actionIcon('remove')]);
  remove.setAttribute('aria-label', `Remover ${agent.name}`);
  remove.addEventListener('click', async () => {
    if (!confirm(`Remover o agente "${agent.name}"? O histórico do que ele escreveu também é apagado.`)) return;
    try {
      await withBusy(remove, () => api(`/agents/${agent.id}`, { method: 'DELETE' }));
      await loadAgents();
      showNotice($('agent-notice'), 'Agente removido.', 'ok');
    } catch (error) {
      showNotice($('agent-notice'), error.message, 'error');
    }
  });

  const avatar = el('div', { className: 'catalog-avatar song-avatar', textContent: '✦' });
  avatar.setAttribute('aria-hidden', 'true');
  return el('li', {}, [
    avatar,
    el('div', { className: 'list-text' }, [
      el('strong', { className: 'item-title', textContent: agent.name }),
      el('span', { className: 'item-detail agent-persona', textContent: agent.persona }),
    ]),
    el('div', { className: 'catalog-actions' }, [history, edit, remove]),
  ]);
}

function renderAgents() {
  $('agent-list').replaceChildren(...state.agents.map(agentItem));
  $('agent-results').textContent = state.agents.length === 1 ? '1 agente' : `${state.agents.length} agentes`;
  $('agent-empty').hidden = state.agents.length > 0;
  fillAgentSelect();
}

async function loadAgents() {
  state.agents = await api('/agents');
  renderAgents();
  await loadUnsent();
}

$('agent-new').addEventListener('click', () => openAgentDialog(null));
$('agent-cancel').addEventListener('click', () => $('agent-dialog').close());
$('agent-history-close').addEventListener('click', () => $('agent-history-dialog').close());

function openAgentHistory(agent) {
  $('agent-history-heading').textContent = `O que ${agent.name} já escreveu`;
  $('agent-history-list').replaceChildren();
  $('agent-history-summary').textContent = 'Carregando…';
  $('agent-history-dialog').showModal();
  return renderAgentHistory(agent);
}

async function renderAgentHistory(agent) {
  const list = $('agent-history-list');
  const summary = $('agent-history-summary');
  try {
    const generations = await api(`/agents/${agent.id}/generations`);
    const sent = generations.filter((item) => item.sent).length;
    summary.className = 'field-hint';
    summary.textContent = generations.length
      ? `${generations.length} ${generations.length === 1 ? 'texto gerado' : 'textos gerados'}, ${sent} ${sent === 1 ? 'enviado' : 'enviados'}. O agente compara cada texto novo com todos estes para não se repetir.`
      : 'Este agente ainda não escreveu nada. Os textos gerados aparecem aqui.';
    list.replaceChildren(...generations.map((item) => {
      const remove = el('button', { type: 'button', className: 'small danger catalog-action', title: 'Excluir texto' }, [actionIcon('remove')]);
      remove.setAttribute('aria-label', `Excluir o texto de ${formatDate(item.createdAt)}`);
      remove.addEventListener('click', async () => {
        if (!confirm('Excluir este texto? O agente deixa de lembrar dele e pode voltar a escrever algo parecido.')) return;
        try {
          await withBusy(remove, () => api(`/generations/${item.id}`, { method: 'DELETE' }));
          await Promise.all([renderAgentHistory(agent), loadUnsent()]);
        } catch (error) {
          showNotice(summary, error.message, 'error');
        }
      });
      return el('li', {}, [
        el('div', { className: 'generation-meta' }, [
          el('span', { textContent: formatDate(item.createdAt) + (item.instruction ? ` · ${item.instruction}` : '') }),
          el('span', { className: 'generation-side' }, [
            el('span', { className: `badge ${item.sent ? 'ok' : 'muted'}`, textContent: item.sent ? 'Enviado' : 'Não enviado' }),
            remove,
          ]),
        ]),
        el('p', { className: 'generation-text', textContent: item.text }),
      ]);
    }));
  } catch (error) {
    showNotice(summary, error.message, 'error');
  }
}
$('agent-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = $('agent-form').dataset.id;
  const notice = $('agent-dialog-notice');
  notice.hidden = true;
  try {
    await withBusy($('agent-save'), () =>
      api(id ? `/agents/${id}` : '/agents', {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify({ name: $('agent-name').value.trim(), persona: $('agent-persona').value.trim() }),
      }),
    );
    $('agent-dialog').close();
    await loadAgents();
    showNotice($('agent-notice'), id ? 'Agente atualizado.' : 'Agente criado.', 'ok');
  } catch (error) {
    showNotice(notice, error.message, 'error');
  }
});

// ── Agendamentos ────────────────────────────────────────────────────────

const SCHEDULE_ZONE = 'America/Sao_Paulo';
const WEEKDAY_LABELS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const RUN_LABELS = {
  sent: { text: 'Enviado', tone: 'ok' },
  failed: { text: 'Falhou', tone: 'bad' },
  missed: { text: 'Pulado', tone: 'warn' },
};

function formatBrasilia(value) {
  return new Date(value).toLocaleString('pt-BR', { timeZone: SCHEDULE_ZONE, dateStyle: 'short', timeStyle: 'short' });
}

function todayInBrasilia() {
  return new Date().toLocaleDateString('en-CA', { timeZone: SCHEDULE_ZONE });
}

function scheduleWhen(schedule) {
  if (schedule.date) return `${schedule.date.split('-').reverse().join('/')} às ${schedule.time}`;
  const days = schedule.weekdays;
  const label =
    days.length === 7 ? 'Todos os dias'
    : days.join() === '1,2,3,4,5' ? 'Segunda a sexta'
    : days.join() === '0,6' ? 'Fins de semana'
    : days.map((day) => WEEKDAY_LABELS[day]).join(', ').replace(/^./, (c) => c.toUpperCase());
  return `${label} às ${schedule.time}`;
}

function scheduleItem(schedule) {
  const recipient = state.recipients.find((item) => item.id === schedule.recipientId);
  const song = state.songs.find((item) => item.id === schedule.songId);
  const finished = !schedule.active && schedule.date && schedule.lastRun;

  const status = el('span', { className: 'item-detail' });
  status.textContent = schedule.active && schedule.nextRunAt
    ? `Próximo envio: ${formatBrasilia(schedule.nextRunAt)}`
    : finished ? `Concluído em ${formatBrasilia(schedule.lastRun.ranAt)}` : 'Pausado';
  if (schedule.lastRun) {
    const last = badge(RUN_LABELS, schedule.lastRun.status);
    last.title = schedule.lastRun.detail || `Última execução: ${formatBrasilia(schedule.lastRun.ranAt)}`;
    status.append(' · ', last);
    if (schedule.lastRun.status !== 'sent' && schedule.lastRun.detail) {
      status.append(el('span', { className: 'detail', textContent: schedule.lastRun.detail }));
    }
  }

  const actions = el('div', { className: 'catalog-actions' });
  const act = (icon, title, handler, extra = '') => {
    const button = el('button', { type: 'button', className: `small catalog-action ${extra}`, title }, [actionIcon(icon)]);
    button.setAttribute('aria-label', `${title}: ${recipient ? recipient.name : 'agendamento'}, ${scheduleWhen(schedule)}`);
    button.addEventListener('click', () => handler(button));
    actions.append(button);
  };
  if (!finished) {
    const toggle = el('button', { type: 'button', className: 'small catalog-action schedule-toggle', textContent: schedule.active ? 'Pausar' : 'Retomar' });
    toggle.addEventListener('click', () => scheduleAction(toggle, () =>
      api(`/schedules/${schedule.id}/active`, { method: 'POST', body: JSON.stringify({ active: !schedule.active }) }),
    ));
    actions.append(toggle);
  }
  act('history', 'Execuções', () => openScheduleRuns(schedule));
  act('edit', 'Editar', () => openScheduleDialog(schedule), 'edit-contact');
  act('remove', 'Remover', (button) => {
    if (!confirm('Remover este agendamento? As mensagens já enviadas continuam no histórico.')) return;
    scheduleAction(button, () => api(`/schedules/${schedule.id}`, { method: 'DELETE' }));
  }, 'danger');

  const avatar = el('div', { className: 'catalog-avatar song-avatar', textContent: schedule.date ? '1×' : '↻' });
  avatar.setAttribute('aria-hidden', 'true');
  const content = [schedule.text, song ? `♫ ${song.title}` : ''].filter(Boolean).join(' · ');
  const item = el('li', {}, [
    avatar,
    el('div', { className: 'list-text' }, [
      el('strong', { className: 'item-title', textContent: `${recipient ? recipient.name : 'Destinatário removido'} · ${scheduleWhen(schedule)}` }),
      el('span', { className: 'item-detail schedule-content', textContent: content, title: content }),
      status,
    ]),
    actions,
  ]);
  if (!schedule.active) item.classList.add('is-inactive');
  return item;
}

async function scheduleAction(button, task) {
  const notice = $('schedule-notice');
  notice.hidden = true;
  try {
    await withBusy(button, task);
    await Promise.all([loadSchedules(), loadUnsent()]);
  } catch (error) {
    showNotice(notice, error.message, 'error');
  }
}

async function loadSchedules() {
  try {
    state.schedules = await api('/schedules');
  } catch (error) {
    $('schedule-results').textContent = 'Não foi possível carregar os agendamentos.';
    showNotice($('schedule-notice'), error.message, 'error');
    return;
  }
  const active = state.schedules.filter((item) => item.active).length;
  $('schedule-list').replaceChildren(...state.schedules.map(scheduleItem));
  $('schedule-results').textContent = state.schedules.length
    ? `${active} ${active === 1 ? 'ativo' : 'ativos'} de ${state.schedules.length}`
    : '';
  $('schedule-empty').hidden = state.schedules.length > 0;
}

function scheduleSongUrl() {
  const song = state.songs.find((item) => item.id === $('schedule-song').value);
  return song ? shortenSongUrl(song.url) : '';
}

function updateScheduleForm() {
  const once = $('schedule-repeat').value === 'once';
  $('schedule-date-box').hidden = !once;
  $('schedule-date').required = once;
  $('schedule-weekdays').hidden = once;
  $('schedule-repeat-hint').hidden = once;

  const body = [$('schedule-text').value.trim(), scheduleSongUrl()].filter(Boolean).join(' ');
  const length = [...body].length;
  $('schedule-counter').textContent = `${length} / ${SMS_MAX_LENGTH}`;
  $('schedule-counter').classList.toggle('over', length > SMS_MAX_LENGTH);
  $('schedule-save').disabled = length === 0 || length > SMS_MAX_LENGTH;

  const chosen = state.unsent.find((item) => item.text === $('schedule-text').value.trim());
  $('schedule-generated').value = chosen ? chosen.id : '';
}

function openScheduleDialog(schedule, draft = {}) {
  const form = $('schedule-form');
  form.dataset.id = schedule ? schedule.id : '';
  $('schedule-dialog-heading').textContent = schedule ? 'Editar agendamento' : 'Novo agendamento';
  $('schedule-save').textContent = schedule ? 'Salvar alterações' : 'Agendar';

  $('schedule-recipient').replaceChildren(
    ...state.recipients.map((r) => el('option', { value: r.id, textContent: `${r.name} — ${formatPhone(r.phone)}` })),
  );
  $('schedule-song').replaceChildren(
    el('option', { value: '', textContent: 'Sem música' }),
    ...state.songs.map((s) => el('option', { value: s.id, textContent: s.title })),
  );
  $('schedule-generated').replaceChildren(
    el('option', { value: '', textContent: 'Escolher texto…' }),
    ...state.unsent.map((item) => {
      const agent = state.agents.find((a) => a.id === item.agentId);
      const preview = item.text.replace(/\s+/g, ' ');
      return el('option', { value: item.id, textContent: `${agent ? agent.name : 'Agente'} · ${preview.length > 60 ? `${preview.slice(0, 60)}…` : preview}` });
    }),
  );
  $('schedule-generated-box').hidden = state.unsent.length === 0;

  const source = schedule || draft;
  if (source.recipientId) $('schedule-recipient').value = source.recipientId;
  $('schedule-text').value = source.text || '';
  $('schedule-song').value = source.songId || '';
  $('schedule-repeat').value = schedule && !schedule.date ? 'weekly' : 'once';
  $('schedule-date').value = (schedule && schedule.date) || todayInBrasilia();
  $('schedule-date').min = todayInBrasilia();
  $('schedule-time').value = source.time || '';
  const days = schedule && !schedule.date ? schedule.weekdays : [0, 1, 2, 3, 4, 5, 6];
  for (const box of $('schedule-weekdays').querySelectorAll('input')) box.checked = days.includes(Number(box.value));

  $('schedule-dialog-notice').hidden = true;
  updateScheduleForm();
  $('schedule-dialog').showModal();
}

$('schedule-new').addEventListener('click', () => {
  if (!state.recipients.length) {
    showNotice($('schedule-notice'), 'Cadastre um destinatário antes de agendar.', 'warn');
    return;
  }
  openScheduleDialog(null);
});
$('schedule-cancel').addEventListener('click', () => $('schedule-dialog').close());
for (const id of ['schedule-repeat', 'schedule-song']) $(id).addEventListener('change', updateScheduleForm);
$('schedule-text').addEventListener('input', updateScheduleForm);
$('schedule-generated').addEventListener('change', () => {
  const chosen = state.unsent.find((item) => item.id === $('schedule-generated').value);
  if (chosen) $('schedule-text').value = chosen.text;
  updateScheduleForm();
});

$('schedule-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = $('schedule-form').dataset.id;
  const once = $('schedule-repeat').value === 'once';
  const notice = $('schedule-dialog-notice');
  notice.hidden = true;
  const payload = {
    recipientId: $('schedule-recipient').value,
    songId: $('schedule-song').value || null,
    text: $('schedule-text').value.trim() || null,
    time: $('schedule-time').value,
    date: once ? $('schedule-date').value : null,
    weekdays: once ? [] : [...$('schedule-weekdays').querySelectorAll('input:checked')].map((box) => Number(box.value)),
  };
  try {
    const saved = await withBusy($('schedule-save'), () =>
      api(id ? `/schedules/${id}` : '/schedules', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) }),
    );
    $('schedule-dialog').close();
    await Promise.all([loadSchedules(), loadUnsent()]);
    showNotice($('schedule-notice'), `Agendado. Próximo envio: ${formatBrasilia(saved.nextRunAt)}.`, 'ok');
    if (location.hash !== '#schedules') location.hash = 'schedules';
  } catch (error) {
    showNotice(notice, error.message, 'error');
  }
});

$('schedule-runs-close').addEventListener('click', () => $('schedule-runs-dialog').close());

async function openScheduleRuns(schedule) {
  const list = $('schedule-runs-list');
  const summary = $('schedule-runs-summary');
  list.replaceChildren();
  summary.className = 'field-hint';
  summary.textContent = 'Carregando…';
  $('schedule-runs-dialog').showModal();
  try {
    const runs = await api(`/schedules/${schedule.id}/runs`);
    summary.textContent = runs.length
      ? `${runs.length} ${runs.length === 1 ? 'execução' : 'execuções'} · ${scheduleWhen(schedule)}`
      : 'Este agendamento ainda não executou.';
    list.replaceChildren(...runs.map((run) =>
      el('li', {}, [
        el('div', { className: 'generation-meta' }, [
          el('span', { textContent: formatBrasilia(run.ranAt) }),
          badge(RUN_LABELS, run.status),
        ]),
        ...(run.detail ? [el('p', { className: 'generation-text', textContent: run.detail })] : []),
      ]),
    ));
  } catch (error) {
    showNotice(summary, error.message, 'error');
  }
}

$('send-schedule').addEventListener('click', () => {
  if (!state.recipients.length) {
    showNotice($('send-result'), 'Cadastre um destinatário antes de agendar.', 'warn');
    return;
  }
  const recipient = $('send-recipient').value;
  const song = $('send-song').value;
  openScheduleDialog(null, {
    recipientId: recipient !== OTHER ? recipient : '',
    text: $('send-text').value.trim(),
    songId: song && song !== OTHER ? song : '',
    time: $('send-ai-time').value,
  });
});

// ── Saldo ───────────────────────────────────────────────────────────────

async function loadBalance() {
  const node = $('balance');
  try {
    const balance = await api('/balance');
    const amount = balance.amount.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    node.textContent = `Saldo: ${amount} (${balance.smsRemaining} SMS)`;
    node.title = 'Saldo na SMS Mais';
  } catch (error) {
    node.textContent = 'Saldo: indisponível';
    node.title = error.message;
  }
}

// ── Inicialização ───────────────────────────────────────────────────────

async function loadAll() {
  loadBalance();
  loadAgents().catch((error) => {
    $('agent-results').textContent = 'Não foi possível carregar os agentes.';
    showNotice($('agent-notice'), error.message, 'error');
  });
  loadSchedules();
  try {
    await loadCatalog();
  } catch (error) {
    showNotice($('send-result'), error.message, 'error');
    for (const kind of ['recipient', 'song']) {
      $(`${kind}-results`).textContent = 'Não foi possível carregar a lista. Recarregue a página para tentar novamente.';
      showNotice($(`${kind}-notice`), error.message, 'error');
    }
  }
}

for (const tab of document.querySelectorAll('.tabs button')) {
  tab.addEventListener('click', () => {
    if (location.hash === `#${tab.dataset.tab}`) route();
    else location.hash = tab.dataset.tab;
  });
}

$('send-form').addEventListener('submit', submitSend);
$('send-ai-generate').addEventListener('click', generateWithAi);
$('send-generated').addEventListener('change', useGeneratedText);
for (const id of ['send-recipient', 'send-song']) $(id).addEventListener('change', updateSendForm);
for (const id of ['send-text', 'send-song-url', 'send-phone']) $(id).addEventListener('input', updateSendForm);
$('send-text').addEventListener('input', fillGeneratedSelect);

$('history-refresh').addEventListener('click', loadHistory);
$('history-prev').addEventListener('click', () => {
  state.historyOffset = Math.max(0, state.historyOffset - HISTORY_PAGE_SIZE);
  loadHistory();
});
$('history-next').addEventListener('click', () => {
  state.historyOffset += HISTORY_PAGE_SIZE;
  loadHistory();
});
window.addEventListener('hashchange', route);

$('recipient-form').addEventListener('submit', (event) =>
  submitCatalogForm(event, {
    path: '/recipients',
    payload: () => ({ name: $('recipient-name').value, phone: $('recipient-phone').value }),
    notice: $('recipient-notice'),
    form: $('recipient-form'),
  }),
);
$('song-form').addEventListener('submit', (event) =>
  submitCatalogForm(event, {
    path: '/songs',
    payload: () => ({ title: $('song-title').value, url: $('song-url').value }),
    notice: $('song-notice'),
    form: $('song-form'),
  }),
);

for (const kind of ['recipient', 'song']) {
  $(`${kind}-search`).addEventListener('input', renderCatalog);
}
// ── Login ───────────────────────────────────────────────────────────────

function showLogin() {
  const dialog = $('login-dialog');
  if (dialog.open) return;
  $('login-notice').hidden = true;
  $('login-password').value = '';
  dialog.showModal();
  $('login-password').focus();
}

$('login-dialog').addEventListener('cancel', (event) => event.preventDefault());

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const notice = $('login-notice');
  notice.hidden = true;
  try {
    await withBusy($('login-submit'), () =>
      api('/auth/login', { method: 'POST', body: JSON.stringify({ password: $('login-password').value }) }),
    );
    $('login-dialog').close();
    $('login-password').value = '';
    $('logout').hidden = false;
    await loadAll();
    route();
  } catch (error) {
    showNotice(notice, error.message, 'error');
    $('login-password').select();
  }
});

$('logout').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  location.reload();
});

async function start() {
  fillSendSelects();
  fillAgentSelect();
  let session = { required: false, authenticated: true };
  try {
    session = await api('/auth/session');
  } catch {
    // API fora do ar: loadAll mostra o erro nas listas.
  }
  $('logout').hidden = !session.required;
  if (session.required && !session.authenticated) {
    showLogin();
    return;
  }
  await loadAll();
  route();
}

start();
