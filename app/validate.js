/* Checks and clean-up for text boxes, shared by the customer page, the owner page and biteFlow.
   The `clean...` functions run while typing (they quietly drop what cannot be valid); the `...Error` functions
   give the message shown under a box. UMD: module.exports in node (tests), window.Validate in the browser. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Validate = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const MAX_NAME = 60, MAX_NOTE = 200, MAX_ITEM_NAME = 80, MAX_PRICE_DIGITS = 5;

  // ---- phone: ten digits ----
  const asciiDigits = s => String(s).replace(/[^0-9]/g, '');
  // A pasted or auto-filled number may carry a country code (+91 / 91) or a leading 0.
  function phoneFromPaste(raw) {
    let d = asciiDigits(raw);
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d.slice(0, 10);
  }
  // `prev` is what the box held before; more than one new character at once means paste or auto-fill.
  function cleanPhone(raw, prev) {
    const bulk = String(raw).length > String(prev || '').length + 1;
    return bulk ? phoneFromPaste(raw) : asciiDigits(raw).slice(0, 10);
  }
  function phoneError(value) {
    const n = asciiDigits(value).length;
    if (!n) return 'Please enter your phone number.';
    return n < 10 ? 'Phone numbers have 10 digits. You have entered ' + n + '.' : '';
  }

  // ---- names: letters (any language), spaces and . ' - ----
  const cleanName = raw => String(raw).replace(/[^\p{L}\p{M}\s.'’-]/gu, '').replace(/\s+/g, ' ').replace(/^\s+/, '').slice(0, MAX_NAME);
  function nameError(value) {
    const t = String(value).trim();
    if (!t) return 'Please tell us your name.';
    const letters = (t.match(/\p{L}/gu) || []).length;
    if (!letters) return 'Please use letters in your name.';
    return letters < 2 ? 'Your name needs at least 2 letters.' : '';
  }

  // ---- free text: no control characters or line breaks, limited length ----
  const cleanText = (raw, max) => String(raw).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s{2,}/g, ' ').replace(/^\s+/, '').slice(0, max);

  // ---- prices: digits and one decimal point, up to 2 decimals ----
  function cleanPrice(raw) {
    const s = String(raw).replace(/[^0-9.]/g, ''), dot = s.indexOf('.');
    let whole = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, '').slice(0, MAX_PRICE_DIGITS);
    const dec = dot < 0 ? null : s.slice(dot + 1).replace(/\./g, '').slice(0, 2);
    if (dot >= 0 && whole === '') whole = '0';
    return dec === null ? whole : whole + '.' + dec;
  }
  function priceError(value) {
    if (value === '' || value === '.') return 'Please enter a price.';
    const n = Number(value);
    return n >= 0 && n <= 99999.99 ? '' : 'Prices go from 0 to 99,999.99.';
  }
  const priceNumber = value => Number(value) || 0;

  // ---- quantities: 1 to 99 ----
  const cleanQty = raw => String(raw).replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '').slice(0, 2);
  function clampQty(value) { const n = parseInt(value, 10); return n >= 1 ? Math.min(n, 99) : 1; }

  const helpers = { MAX_NAME, MAX_NOTE, MAX_ITEM_NAME, phoneFromPaste, cleanPhone, phoneError, cleanName, nameError, cleanText, cleanPrice, priceError, priceNumber, cleanQty, clampQty };
  if (typeof document === 'undefined') return helpers;

  // ---- wiring a text box: clean while typing, show a message under it, optional character counter ----
  function bind(input, { clean, validate, errorEl, counterEl, max }) {
    let last = input.value;
    const show = msg => {
      if (errorEl) errorEl.textContent = msg;
      input.setAttribute('aria-invalid', msg ? 'true' : 'false'); input.classList.toggle('invalid', !!msg);
    };
    const count = () => { if (counterEl) counterEl.textContent = input.value.length + '/' + max; };
    input.addEventListener('input', () => {
      const raw = input.value, pos = input.selectionStart, cleaned = clean(raw, last);
      if (cleaned !== raw) {
        const at = clean(raw.slice(0, pos), '').length;                    // keep the cursor where the person was typing
        input.value = cleaned;
        try { input.setSelectionRange(at, at); } catch (e) { /* some input types have no cursor */ }
      }
      last = input.value; count();
      if (errorEl && errorEl.textContent) show(validate ? validate(input.value) : '');   // an error clears as soon as the box is right
    });
    input.addEventListener('blur', () => { if (validate && input.value !== '') show(validate(input.value)); });
    count();
    return {
      check() { const msg = validate ? validate(input.value) : ''; show(msg); return !msg; },
      clear() { show(''); last = input.value; count(); },
      reset() { last = input.value; count(); }
    };
  }
  return Object.assign(helpers, { bind });
});
