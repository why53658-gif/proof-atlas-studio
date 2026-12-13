const ITERATIONS = 400000;
const encoder = new TextEncoder();
const $ = id => document.getElementById(id);
let users = [];
let orders = [];

function base64url(bytes) {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifier(email, password) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('proof-atlas-v1:' + email), iterations: ITERATIONS},
    material,
    256
  );
  return base64url(new Uint8Array(bits));
}

async function api(path, options = {}) {
  const response = await fetch('/api/admin/' + path, {
    ...options,
    headers: {
      ...(options.body ? {'Content-Type': 'application/json'} : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(data.error || '请求失败，请重试。');
  return data;
}

function toast(text, bad) {
  const box = $('toast');
  box.textContent = text;
  box.classList.toggle('bad', Boolean(bad));
  box.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove('show'), 2600);
}

function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
}

function date(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('zh-CN', {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'});
}

function size(bytes) {
  if (!bytes) return '0';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function stat(label, value) {
  return '<div class="stat"><b>' + value + '</b><span>' + label + '</span></div>';
}

function renderStats(summary) {
  $('stats').innerHTML = [
    stat('账号总数', summary.users),
    stat('已停用', summary.disabled),
    stat('7 天内新注册', summary.recent),
    stat('题目记录', summary.records),
    stat('原件数', summary.files),
    stat('占用空间', size(summary.fileBytes + summary.recordBytes))
  ].join('');
}

function renderRows() {
  $('rows').innerHTML = users.map(user => '<tr data-id="' + user.id + '">' +
    '<td class="mail">' + escapeText(user.email) + '</td>' +
    '<td>' + date(user.created) + '</td>' +
    '<td>' + date(user.lastLogin) + '</td>' +
    '<td class="num">' + user.records + '</td>' +
    '<td class="num">' + user.files + ' · ' + size(user.bytes) + '</td>' +
    '<td class="num">' + (user.paid || 0) + ' / ' + (user.bonus || 0) + '</td>' +
    '<td><span class="tag' + (user.disabled ? ' off' : '') + '">' + (user.disabled ? '已停用' : '正常') + '</span></td>' +
    '<td><div class="rowActions">' +
      '<button class="btn" data-act="coins">加币</button>' +
      '<button class="btn" data-act="toggle">' + (user.disabled ? '启用' : '停用') + '</button>' +
      '<button class="btn" data-act="password">重置密码</button>' +
      '<button class="btn danger" data-act="delete">删除</button>' +
    '</div></td></tr>').join('');
}

const STATUS = {pending: '待付款', claimed: '待确认', paid: '已到账', cancelled: '已取消'};

function renderOrders() {
  $('orderRows').innerHTML = orders.length ? orders.map(order => '<tr data-order="' + order.id + '">' +
    '<td class="mail">' + escapeText(order.email) + '</td>' +
    '<td class="mono">' + escapeText(order.code || order.id.replace(/-/g, '').slice(-6).toUpperCase()) + '</td>' +
    '<td>' + escapeText(order.tier) + '</td>' +
    '<td class="num">¥' + (order.cents / 100).toFixed(2) + '</td>' +
    '<td class="num">' + order.coins + (order.bonus ? ' +' + order.bonus : '') + '</td>' +
    '<td><span class="tag' + (order.status === 'cancelled' ? ' off' : '') + '">' + (STATUS[order.status] || order.status) + '</span></td>' +
    '<td>' + date(order.created) + '</td>' +
    '<td><div class="rowActions">' + (order.status === 'paid' || order.status === 'cancelled' ? '' :
      '<button class="btn primary" data-oact="confirm">确认到账</button><button class="btn danger" data-oact="cancel">取消</button>') +
    '</div></td></tr>').join('') : '<tr><td colspan="8" class="hint">暂无订单。</td></tr>';
}

async function settle(id, action) {
  const order = orders.find(item => item.id === id);
  if (!order) return;
  if (action === 'confirm' && !confirm('确认收到 ' + order.email + ' 的 ¥' + (order.cents / 100).toFixed(2) + '？确认后 ' + (order.coins + order.bonus) + ' 币立即到账。')) return;
  await api('orders/' + id + '/' + action, {method: 'POST'});
  toast(action === 'confirm' ? '已确认到账。' : '订单已取消。');
  await load();
}

async function loadQr() {
  const data = await api('pay/qr?kind=wechat').catch(() => ({qr: ''}));
  const img = $('qrWechat');
  if (data.qr) img.src = data.qr; else img.removeAttribute('src');
}

$('orderRows').addEventListener('click', async event => {
  const button = event.target.closest('button[data-oact]');
  if (!button) return;
  button.disabled = true;
  try { await settle(button.closest('tr').dataset.order, button.dataset.oact); }
  catch (error) { toast(error.message || '操作失败。', true); button.disabled = false; }
});

$('fileWechat').addEventListener('change', event => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (file.size > 400000) { toast('图片太大，请压到 400 KB 以内。', true); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      await api('pay/qr?kind=wechat', {method: 'PUT', body: JSON.stringify({qr: String(reader.result)})});
      await loadQr();
      toast('收款码已更新。');
    } catch (error) { toast(error.message || '上传失败。', true); }
  };
  reader.readAsDataURL(file);
});

async function load() {
  const [summary, list, orderList] = await Promise.all([api('summary'), api('users'), api('orders')]);
  users = list.users || [];
  orders = orderList.orders || [];
  renderStats(summary);
  renderRows();
  renderOrders();
  await loadQr();
}

async function coins(id) {
  const user = users.find(item => item.id === id);
  if (!user) return;
  const raw = prompt('给 ' + user.email + ' 调整本金币（正数加、负数减，当前 ' + (user.paid || 0) + '）：', '0');
  if (raw === null) return;
  const paid = Math.trunc(Number(raw));
  if (!Number.isSafeInteger(paid)) return toast('请输入整数。', true);
  const rawBonus = prompt('赠送币调整（当前 ' + (user.bonus || 0) + '，可不填）：', '0');
  const bonus = Math.trunc(Number(rawBonus || 0));
  if (!Number.isSafeInteger(bonus)) return toast('请输入整数。', true);
  const note = prompt('备注（会写进流水，可不填）：', '') || '';
  await api('users/' + id + '/coins', {method: 'POST', body: JSON.stringify({paid, bonus, note})});
  toast('已调整 ' + user.email + ' 的手札币。');
  await load();
}

async function toggle(id) {
  const user = users.find(item => item.id === id);
  if (!user) return;
  const disabled = !user.disabled;
  if (disabled && !confirm('停用 ' + user.email + '？该账号会立刻下线，之后无法登录。')) return;
  await api('users/' + id + '/state', {method: 'POST', body: JSON.stringify({disabled})});
  toast(disabled ? '已停用 ' + user.email : '已启用 ' + user.email);
  await load();
}

async function resetPassword(id) {
  const user = users.find(item => item.id === id);
  if (!user) return;
  const password = prompt('给 ' + user.email + ' 设置新密码（至少 12 位）：');
  if (!password) return;
  if (password.length < 12) return toast('密码至少 12 位。', true);
  if (password !== prompt('再输入一次以确认：')) return toast('两次输入不一致。', true);
  await api('users/' + id + '/password', {method: 'POST', body: JSON.stringify({verifier: await verifier(user.email, password)})});
  toast('密码已重置，原登录会话已失效。');
}

async function remove(id) {
  const user = users.find(item => item.id === id);
  if (!user) return;
  if (!confirm('删除 ' + user.email + ' 及其全部题目、原件？此操作不可撤销。')) return;
  await api('users/' + id, {method: 'DELETE'});
  toast('已删除 ' + user.email);
  await load();
}

$('rows').addEventListener('click', async event => {
  const button = event.target.closest('button[data-act]');
  if (!button) return;
  const id = button.closest('tr').dataset.id;
  button.disabled = true;
  try {
    const action = button.dataset.act;
    if (action === 'toggle') await toggle(id);
    if (action === 'password') await resetPassword(id);
    if (action === 'coins') await coins(id);
    if (action === 'delete') await remove(id);
  } catch (error) {
    toast(error.message || '操作失败，请重试。', true);
  } finally {
    button.disabled = false;
  }
});

$('openCreate').addEventListener('click', () => {
  $('createForm').reset();
  $('createHint').textContent = '';
  $('create').showModal();
  $('newEmail').focus();
});

$('cancelCreate').addEventListener('click', () => $('create').close());

$('createForm').addEventListener('submit', async event => {
  event.preventDefault();
  const email = $('newEmail').value.trim().toLowerCase();
  const password = $('newPassword').value;
  if (password.length < 12) {
    $('createHint').textContent = '密码至少 12 位。';
    return;
  }
  const button = $('submitCreate');
  button.disabled = true;
  try {
    await api('users', {method: 'POST', body: JSON.stringify({email, verifier: await verifier(email, password)})});
    $('create').close();
    toast('已创建 ' + email);
    await load();
  } catch (error) {
    $('createHint').textContent = error.message || '创建失败，请重试。';
  } finally {
    button.disabled = false;
  }
});

load().catch(error => {
  document.querySelector('main').innerHTML = '<p class="hint">' + escapeText(error.message || '加载失败，请刷新页面。') + '</p>';
});
