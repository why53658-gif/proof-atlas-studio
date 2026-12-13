const $ = id => document.getElementById(id);
let account = null;
let plans = [];
let order = null;
let timer = 0;

function toast(text, bad) {
  const box = $('toast');
  box.textContent = text;
  box.classList.toggle('bad', Boolean(bad));
  box.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => box.classList.remove('show'), 2600);
}

const money = cents => '¥' + (Number(cents || 0) / 100).toFixed(2);
const pad = value => String(value).padStart(2, '0');

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? {'Content-Type': 'application/json'} : {}),
      ...(account ? {'x-atlas-account': account.id} : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    location.href = '/account';
    throw Error('请重新登录。');
  }
  if (!response.ok) throw Error(data.error || '请求失败，请重试。');
  return data;
}

function balanceText(coins, tier, freeAvailable) {
  $('total').textContent = coins ? coins.total : '—';
  $('split').textContent = coins ? '本金 ' + coins.paid + ' · 赠送 ' + coins.bonus : '';
  const name = tier === 'plus' ? 'plus 档' : tier === 'pro' ? 'pro 档' : tier === 'ultra' ? 'ultra 档' : '未开通档位';
  const free = freeAvailable ? ' · 首单免费 1 次' : '';
  $('tierInfo').textContent = name + free;
}

function planMeta(tier) {
  return tier === 'plus' ? '20 次/小时 · 60 次/天'
    : tier === 'pro' ? '60 次/天 · 小时不限'
    : '不限次数 · 全站每天 5000 次兜底';
}

function renderPlans(wechat) {
  $('plans').innerHTML = plans.map(plan => {
    const ultra = plan.tier === 'ultra';
    return '<div class="plan' + (ultra ? ' ultra' : '') + '">' +
      '<b>' + plan.tier + '</b>' +
      '<div class="price">' + money(plan.cents) + '</div>' +
      '<div class="get">到账 ' + plan.coins + ' 币' + (plan.bonus ? ' · 赠 ' + plan.bonus + ' 币' : '') + '</div>' +
      (ultra ? '<div class="meta">累计满 ¥100 自动升档，再送 500 币（限时）</div>' : '') +
      '<div class="meta">' + planMeta(plan.tier) + '</div>' +
      '<button class="btn primary" data-tier="' + plan.tier + '"' + (wechat ? '' : ' disabled') + '>' + (ultra ? '充值 / 升档' : '购买 ' + plan.tier) + '</button>' +
      '</div>';
  }).join('');
  if (!wechat) $('note').textContent = '管理员还没上传收款码，暂时不能下单。';
}

function updateOrder() {
  if (!order) return;
  $('payAmount').textContent = money(order.cents);
  $('orderId').textContent = order.code || order.id.replace(/-/g, '').slice(-6).toUpperCase();
  const left = Math.max(0, order.expires - Date.now());
  $('countdown').textContent = left ? Math.ceil(left / 60000) + ' 分钟' : '已过期';
  $('orderState').textContent = order.status === 'claimed' ? '待确认' : order.status === 'paid' ? '已到账' : left ? '待付款' : '已过期';
  $('claim').disabled = order.status !== 'pending' || !left;
  const code = order.code || order.id.replace(/-/g, '').slice(-6).toUpperCase();
  $('orderHint').textContent = order.status === 'claimed'
    ? '已提交，管理员核对后自动到账（一般几分钟内）。'
    : '按上方金额付款；微信备注里写「' + code + '」便于对账，不写也能按时间和金额核对。';
}

function stopPoll() {
  clearInterval(timer);
  timer = 0;
}

async function refreshOrder() {
  const data = await api('/api/coins/orders/' + order.id);
  order = data.order;
  updateOrder();
  if (order.status === 'paid') {
    stopPoll();
    toast('已到账：' + (order.coins + order.bonus) + ' 币');
    await loadPlans();
    setTimeout(closeOrder, 1600);
  }
}

async function loadPlans() {
  const data = await api('/api/coins/plans');
  plans = data.plans || [];
  balanceText(data.coins, data.tier, data.freeAvailable);
  renderPlans(Boolean(data.wechat));
}

async function startOrder(tier, yuan) {
  if (!$('qr') || !plans.length) return;
  const body = tier === 'custom' ? {tier: 'custom', yuan} : {tier};
  const data = await api('/api/coins/orders', {method: 'POST', body: JSON.stringify(body)});
  order = data.order;
  $('orderCard').hidden = false;
  const qr = await api('/api/coins/qr?kind=wechat').catch(() => ({qr: ''}));
  const img = $('qr');
  if (qr.qr) {
    img.src = qr.qr;
    img.hidden = false;
    $('qrEmpty').hidden = true;
    if ($('qrTip')) $('qrTip').hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    $('qrEmpty').hidden = false;
    if ($('qrTip')) $('qrTip').hidden = true;
  }
  img.onclick = async () => {
    if (!img.src) return;
    try {
      const blob = await (await fetch(img.src)).blob();
      window.open(URL.createObjectURL(blob), '_blank');
    } catch (e) { toast('点不住的话，长按图片保存到相册再扫'); }
  };
  updateOrder();
  orderPoll();
}

function orderPoll() {
  stopPoll();
  let count = 0;
  timer = setInterval(async () => {
    count += 1;
    if (!order || order.status === 'paid') return stopPoll();
    try { await refreshOrder(); } catch (error) { if (count > 3) stopPoll(); }
  }, 5000);
}

function closeOrder() {
  stopPoll();
  order = null;
  $('orderCard').hidden = true;
}

$('plans').addEventListener('click', async event => {
  const button = event.target.closest('button[data-tier]');
  if (!button) return;
  button.disabled = true;
  try { await startOrder(button.dataset.tier); }
  catch (error) { toast(error.message || '下单失败。', true); button.disabled = false; }
});

$('claim').addEventListener('click', async () => {
  if (!order) return;
  $('claim').disabled = true;
  try {
    const data = await api('/api/coins/orders/' + order.id + '/claim', {method: 'POST'});
    order = data.order;
    updateOrder();
    toast('已提交，等管理员确认。');
  } catch (error) {
    toast(error.message || '提交失败。', true);
    $('claim').disabled = false;
  }
});

$('closeOrder').addEventListener('click', closeOrder);

$('customGo').addEventListener('click', async () => {
  const yuan = Number($('customYuan').value || 0);
  if (!Number.isInteger(yuan) || yuan < 1 || yuan > 500) return toast('填 1–500 的整数元。', true);
  if ($('customGo').disabled) return;
  $('customGo').disabled = true;
  try { await startOrder('custom', yuan); }
  catch (error) { toast(error.message || '下单失败。', true); }
  finally { $('customGo').disabled = false; }
});

(async () => {
  try {
    const status = await api('/api/atlas/status');
    if (!status.authenticated) { location.href = '/account'; return; }
    account = status.account;
    $('who').textContent = account.email;
    await loadPlans();
    if (status.coins) balanceText(status.coins, status.tier, status.freeAvailable);
  } catch (error) {
    $('plans').innerHTML = '<p class="hint">' + (error.message || '加载失败，请刷新页面。') + '</p>';
  }
})();
