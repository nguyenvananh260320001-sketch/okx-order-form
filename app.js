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
  if (data?.v !== 2) {
    $('error').textContent = 'Hãy bấm VÀO LỆNH trên một tín hiệu mới.';
    return;
  }

  const swap = data.type === 'SWAP';
  const state = {
    account: data.accounts.includes('demo') ? 'demo' : 'live',
    mode: data.plan ? 'trigger' : 'market',
    side: swap ? data.hint : 'LONG',
    price: data.price,
    levTouched: false,
    edited: new Set(),
    tpKey: 'tp', // 'tp1' hoặc 'tp' (TP2); mặc định TP2
    sending: false,
    done: false,
  };

  const number = (text) => {
    const clean = String(text).trim().replace(',', '.');
    return /^(\d+(\.\d*)?|\.\d+)$/.test(clean) && Number(clean) > 0 ? Number(clean) : null;
  };
  const show = (v) => v.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 7 });
  const reference = () => (state.mode === 'trigger' ? number($('triggerPx').value) : state.price);

  /** Giá TP1 / TP2 của kèo; chọn ngược chiều thì là % mặc định. */
  function tpValue(key) {
    const plan = data.plan?.side === state.side ? data.plan : null;
    return plan?.[key] ? show(plan[key]) : data[key] ? `${data[key]}%` : '';
  }

  /** Điền Entry / SL / TP đúng như tin tín hiệu; chọn ngược chiều kèo thì dùng % mặc định. Ô đã tự sửa giữ nguyên. */
  function fillDefaults() {
    const plan = data.plan?.side === state.side ? data.plan : null;
    const values = {
      triggerPx: plan ? show(plan.entry) : '',
      tp: tpValue(state.tpKey),
      sl: plan ? show(plan.sl) : `${data.sl}%`,
    };
    // Kèo có tính sẵn vốn ký quỹ theo rủi ro cố định
    if (plan?.usdt) values.usdt = String(Math.min(plan.usdt, data.maxUsdt));
    else if (data.plan?.usdt) values.usdt = '';
    for (const [id, value] of Object.entries(values)) if (!state.edited.has(id)) $(id).value = value;
  }

  /** Đòn bẩy gợi ý theo khoảng cách SL (an toàn: giá thanh lý nằm ngoài SL). */
  function autoSizing(ref) {
    const sl = level('sl', ref).value;
    if (!ref || !sl) return null;
    const dist = Math.abs(sl - ref) / ref;
    if (!swap) return { dist, lev: 1 };
    // Đúng chiều kèo: đòn bẩy an toàn của kèo, SL bị nới rộng thì hạ theo. Ngoài kèo: công thức an toàn 0.65 / SL
    const plan = data.plan?.side === state.side ? data.plan : null;
    const safe = Math.max(1, Math.min(Math.floor(0.65 / dist + 1e-9), 20));
    return { dist, lev: Math.min(plan?.leverage ? Math.min(plan.leverage, safe) : safe, data.maxLev) };
  }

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
      if (trigger === state.price) return 'Giá kích hoạt phải khác giá hiện tại';
    }
    const usd = number($('usdt').value);
    if (!usd) return 'Nhập số USD';
    if (usd > data.maxUsdt) return `Tối đa ${data.maxUsdt} USD mỗi lệnh`;
    if (swap && !(Number.isInteger(lev) && lev >= 1 && lev <= data.maxLev)) return `Đòn bẩy từ 1 đến ${data.maxLev}`;
    if (swap) {
      if (!$('sl').value.trim()) return 'Bắt buộc có SL';
      const sizing = autoSizing(reference());
      if (sizing && sizing.dist * lev > 1.05) return `SL cách ${(sizing.dist * 100).toFixed(2)}%: đòn bẩy tối đa x${Math.max(1, Math.floor(1 / sizing.dist + 0.05))}`;
    }
    return null;
  }

  function render() {
    for (const group of ['account', 'mode', 'side']) {
      for (const button of $(group).children) button.classList.toggle('on', button.dataset.v === state[group]);
    }
    for (const button of $('account').children) button.disabled = !data.accounts.includes(button.dataset.v);
    $('triggerRow').hidden = state.mode !== 'trigger';
    const ref = reference();
    const sizing = autoSizing(ref);
    if (sizing && swap && !state.levTouched) $('leverage').value = sizing.lev;
    // Vốn ký quỹ theo rủi ro cố định: tính lại theo giá vào, SL và đòn bẩy đang chọn (tới khi bạn tự nhập vốn)
    const risk = data.plan?.side === state.side ? data.plan.risk : null;
    const chosen = number($('leverage').value);
    if (risk && sizing && chosen && !state.edited.has('usdt')) {
      $('usdt').value = String(Math.min(Math.ceil((risk / sizing.dist / chosen) * 100) / 100, data.maxUsdt));
    }
    $('price').textContent = `Giá hiện tại: ${show(state.price)}`;
    $('levLabel').textContent = `Đòn bẩy (tối đa x${data.maxLev})`;
    const lev = swap ? number($('leverage').value) : 1;
    const usd = number($('usdt').value);
    const notional = usd && lev ? usd * lev : 0;
    const gain = (kind) => {
      const value = level(kind, ref).value;
      return value && notional ? (notional * Math.abs(value - ref)) / ref : null;
    };
    const loss = gain('sl');
    const profit = gain('tp');
    $('money').textContent = notional
      ? `💼 Lệnh $${+notional.toFixed(2)} | Chạm SL: ${loss ? `-$${loss.toFixed(2)} (${((loss / usd) * 100).toFixed(0)}% vốn)` : 'không giới hạn'} | TP: ${profit ? `+$${profit.toFixed(2)}` : 'không đặt'}`
      : '';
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
    const plan = data.plan?.side === state.side ? data.plan : null;
    const trigger = number($('triggerPx').value);
    // Kèo limit SHORT chờ giá LÊN tới Entry; các kèo còn lại chờ giá XUỐNG tới Entry
    const waitUp = Boolean(plan?.limit) && state.side === 'SHORT';
    const passed = state.mode === 'trigger' && plan && trigger && (waitUp ? trigger <= state.price : trigger >= state.price);
    const warnings = passed ? [`⚠️ Giá đã tới Entry của kèo: lệnh kích hoạt chỉ khớp khi giá quay ${waitUp ? 'XUỐNG' : 'LÊN'} lại mốc này.`] : [];
    if (plan?.expiresAt && state.mode === 'trigger') {
      const left = Math.ceil((plan.expiresAt - Date.now()) / 60000);
      warnings.push(left > 0 ? `⏱ Kèo SMC còn hiệu lực ${left} phút, chưa khớp thì bot tự huỷ.` : '⛔ Kèo SMC đã hết hạn chờ khớp.');
    }
    // Cô lập: ước tính thanh lý ≈ 1/đòn bẩy - ký quỹ duy trì và phí (~0.6%)
    const sizingNow = autoSizing(ref);
    if (swap && !data.cross && lev && sizingNow) {
      const room = Math.max(0, 1 / lev - 0.006);
      if (sizingNow.dist >= room) {
        warnings.push(`☠️ Cô lập x${lev}: giá đi ngược khoảng ${(room * 100).toFixed(1)}% là bị thanh lý, TRƯỚC SL (${(sizingNow.dist * 100).toFixed(1)}%). Mất tối đa vốn lệnh.`);
      }
    }
    $('warn').textContent = warnings.join('\n');
    $('error').textContent = error || '';
    for (const button of $('tpChips').children) {
      const value = tpValue(button.dataset.v);
      button.classList.toggle('on', Boolean(value) && $('tp').value === value);
      // Ghi sẵn giá và % lãi trên vốn lệnh ngay trên nút
      const name = button.dataset.v === 'tp1' ? '🎯 TP1' : '🏆 TP2';
      const price = value.endsWith('%') ? (ref && state.side ? ref * (1 + ((state.side === 'SHORT' ? -1 : 1) * parseFloat(value)) / 100) : null) : number(value);
      const gainPct = price && ref ? (Math.abs(price - ref) / ref) * 100 * (lev || 1) : null;
      button.textContent = price ? `${name}: ${show(price)}${gainPct ? `\n+${gainPct.toFixed(0)}% vốn` : ''}` : `${name}: ${value}`;
    }
    const live = state.account === 'live';
    const submit = $('submit');
    submit.classList.toggle('live', live);
    submit.disabled = Boolean(error) || state.sending || state.done;
    submit.textContent = state.done ? '✅ Đã gửi, xem kết quả trong chat' : state.sending ? 'Đang gửi...' : live ? 'ĐẶT LỆNH TIỀN THẬT' : 'Đặt lệnh DEMO';
  }

  async function send() {
    if (state.sending || state.done) return;
    state.sending = true;
    render();
    const order = {
      instId: data.instId,
      type: data.type,
      account: state.account,
      mode: state.mode,
      side: state.side,
      triggerPx: state.mode === 'trigger' ? $('triggerPx').value.trim() : '',
      usdt: $('usdt').value.trim(),
      leverage: swap ? $('leverage').value.trim() : '',
      tp: $('tp').value.trim(),
      sl: $('sl').value.trim(),
      // Hạn chờ khớp của kèo SMC: chỉ gửi khi đặt đúng chiều kèo
      expiresAt: state.mode === 'trigger' && data.plan?.side === state.side ? data.plan.expiresAt : undefined,
    };
    try {
      // text/plain: gửi thẳng, không cần bước hỏi trước của trình duyệt
      const res = await fetch(data.relay, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ initData: tg.initData, order }) });
      if (!res.ok) throw new Error(res.status);
      state.done = true;
      render();
      setTimeout(() => tg.close(), 900);
    } catch {
      // Không rõ đã tới trạm chưa: không cho bấm lại ngay trong popup này
      state.done = true;
      render();
      $('submit').textContent = 'Chưa chắc đã gửi';
      $('error').textContent = 'Lỗi mạng. Đợi 10 giây xem chat; nếu không có tin thì đóng popup và bấm VÀO LỆNH lại.';
    }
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
  $('usdtLabel').textContent = `${swap ? 'Vốn lệnh' : 'Số'} USD (≤${data.maxUsdt})`;
  fillDefaults();
  for (const amount of [1, 2, 5, 10, 20].filter((v) => v <= data.maxUsdt)) {
    const chip = document.createElement('button');
    chip.textContent = `$${amount}`;
    chip.onclick = () => {
      $('usdt').value = amount;
      state.edited.add('usdt');
      render();
    };
    $('usdChips').append(chip);
  }
  for (const group of ['account', 'mode', 'side']) {
    $(group).onclick = (event) => {
      const value = event.target.dataset.v;
      if (value) state[group] = value;
      if (group === 'side') fillDefaults();
      render();
    };
  }
  document.addEventListener('input', (event) => {
    if (event.target.id === 'leverage') state.levTouched = true;
    state.edited.add(event.target.id);
    render();
  });
  // Link của tín hiệu cũ không có TP1
  $('tpChips').hidden = !data.tp1;
  $('tpChips').onclick = (event) => {
    const key = event.target.dataset.v;
    if (!key) return;
    state.tpKey = key;
    state.edited.delete('tp');
    $('tp').value = tpValue(key);
    render();
  };
  $('submit').onclick = submit;
  tg?.ready();
  tg?.expand();
  render();

  async function refreshPrice() {
    try {
      const res = await fetch(`https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(data.instId)}`);
      const last = Number((await res.json()).data?.[0]?.last);
      if (last > 0) {
        state.price = last;
        render();
      }
    } catch {
      /* giữ giá cũ */
    }
  }
  refreshPrice();
  setInterval(refreshPrice, 4000);
})();
