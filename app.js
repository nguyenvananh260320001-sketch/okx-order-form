/* Phiếu lệnh (Telegram Mini App). Chỉ gom dữ liệu rồi gửi về bot; bot mới là nơi kiểm tra và đặt lệnh. */
(() => {
  const tg = window.Telegram?.WebApp;
  const $ = (id) => document.getElementById(id);

  function readData() {
    try {
      const raw = new URLSearchParams(location.search).get('d').replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))));
    } catch {
      return null;
    }
  }

  const data = readData();
  if (!data?.accounts) {
    $('error').textContent = 'Hãy mở phiếu từ nút trong Telegram.';
    return;
  }

  const swap = data.type === 'SWAP';
  const state = {
    account: data.accounts.demo ? 'demo' : 'live',
    mode: 'market',
    side: swap ? data.hint : 'LONG',
    levTouched: false,
    sending: false,
  };

  const number = (text) => {
    const clean = String(text).trim().replace(',', '.');
    return /^(\d+(\.\d*)?|\.\d+)$/.test(clean) && Number(clean) > 0 ? Number(clean) : null;
  };
  const show = (v) => v.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 7 });
  const info = () => data.accounts[state.account];

  function level(kind, ref) {
    const text = $(kind).value.trim();
    if (!text) return {};
    const percent = text.endsWith('%');
    const n = number(percent ? text.slice(0, -1) : text);
    if (!n) return { error: `${kind.toUpperCase()} không hợp lệ` };
    if (!ref || !state.side) return {};
    const above = (kind === 'tp') === (state.side !== 'SHORT');
    const value = percent ? ref * (1 + ((above ? 1 : -1) * n) / 100) : n;
    if (value <= 0 || (above ? value <= ref : value >= ref)) {
      return { error: `${kind.toUpperCase()} phải ${above ? 'CAO' : 'THẤP'} hơn giá vào` };
    }
    return { value };
  }

  function problem(lev) {
    if (!state.side) return 'Chọn LONG hoặc SHORT';
    if (state.mode === 'trigger') {
      const trigger = number($('triggerPx').value);
      if (!trigger) return 'Nhập giá kích hoạt';
      if (trigger === info().price) return 'Giá kích hoạt phải khác giá hiện tại';
    }
    const usd = number($('usdt').value);
    if (!usd) return 'Nhập số USD';
    if (usd > data.maxUsdt) return `Tối đa ${data.maxUsdt} USD mỗi lệnh`;
    if (swap && !(Number.isInteger(lev) && lev >= 1 && lev <= info().maxLev)) return `Đòn bẩy từ 1 đến ${info().maxLev}`;
    return null;
  }

  function render() {
    for (const group of ['account', 'mode', 'side']) {
      for (const button of $(group).children) button.classList.toggle('on', button.dataset.v === state[group]);
    }
    for (const button of $('account').children) button.disabled = !data.accounts[button.dataset.v];
    const suggested = info().lev[state.side || 'LONG'];
    if (swap && !state.levTouched) $('leverage').value = suggested;
    $('price').textContent = `Giá lúc mở: ${show(info().price)}`;
    $('levLabel').textContent = `Đòn bẩy (gợi ý x${suggested})`;
    $('triggerRow').hidden = state.mode !== 'trigger';

    const ref = state.mode === 'trigger' ? number($('triggerPx').value) : info().price;
    const lev = swap ? number($('leverage').value) : 1;
    let error = problem(lev);
    for (const kind of ['tp', 'sl']) {
      const result = level(kind, ref);
      error = error || result.error;
      let note = kind === 'sl' && !$('sl').value.trim() ? '⚠️ Không có SL' : '';
      if (result.value) {
        const move = ((result.value - ref) / ref) * 100 * (state.side === 'SHORT' ? -1 : 1) * (lev || 1);
        note = `${show(result.value)} (${move >= 0 ? '+' : ''}${move.toFixed(0)}% vốn)`;
      }
      $(`${kind}Info`).textContent = note;
    }
    $('error').textContent = error || '';
    const live = state.account === 'live';
    const submit = $('submit');
    submit.classList.toggle('live', live);
    submit.disabled = Boolean(error) || state.sending;
    submit.textContent = live ? 'ĐẶT LỆNH TIỀN THẬT' : 'Đặt lệnh DEMO';
  }

  function send() {
    if (state.sending) return;
    state.sending = true;
    render();
    // Telegram tự đóng popup sau khi gửi
    tg.sendData(
      JSON.stringify({
        sid: data.sid,
        account: state.account,
        mode: state.mode,
        side: state.side,
        triggerPx: state.mode === 'trigger' ? $('triggerPx').value.trim() : '',
        usdt: $('usdt').value.trim(),
        leverage: swap ? $('leverage').value.trim() : '',
        tp: $('tp').value.trim(),
        sl: $('sl').value.trim(),
      }),
    );
  }

  function submit() {
    if (state.account !== 'live') return send();
    const side = swap ? `${state.side} x${$('leverage').value}` : 'MUA';
    const entry = state.mode === 'trigger' ? `kích hoạt ${$('triggerPx').value}` : 'giá thị trường';
    const noSl = $('sl').value.trim() ? `SL ${$('sl').value}` : 'KHÔNG CÓ SL!';
    return tg.showConfirm(
      `TIỀN THẬT: ${side} ${data.name}\n${$('usdt').value} USD, ${entry}\n${noSl}\nĐặt lệnh?`,
      (ok) => ok && send(),
    );
  }

  $('coin').textContent = data.name;
  $('side').hidden = !swap;
  $('levRow').hidden = !swap;
  if (!swap) $('usdtRow').classList.add('wide');
  $('usdtLabel').textContent = `${swap ? 'Ký quỹ' : 'Số'} USD (≤${data.maxUsdt})`;
  $('tp').value = `${data.tp}%`;
  $('sl').value = `${data.sl}%`;
  for (const amount of [5, 10, 20, 50, 100].filter((v) => v <= data.maxUsdt)) {
    const chip = document.createElement('button');
    chip.textContent = `$${amount}`;
    chip.onclick = () => {
      $('usdt').value = amount;
      render();
    };
    $('usdChips').append(chip);
  }
  for (const group of ['account', 'mode', 'side']) {
    $(group).onclick = (event) => {
      const value = event.target.dataset.v;
      if (value) state[group] = value;
      render();
    };
  }
  document.addEventListener('input', (event) => {
    if (event.target.id === 'leverage') state.levTouched = true;
    render();
  });
  $('submit').onclick = submit;
  tg?.ready();
  tg?.expand();
  render();
})();
