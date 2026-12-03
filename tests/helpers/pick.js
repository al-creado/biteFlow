// Drive the page's own date and time pickers (the browser's date and time boxes are not used).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

async function pickDate(p, buttonSel, key) {
  await p.click(buttonSel);
  const pop = p.locator('.pk-date:not([hidden])');
  const [y, m] = key.split('-').map(Number);
  const [name, year] = (await pop.locator('.pk-title').textContent()).split(' ');
  const diff = (y * 12 + m - 1) - (Number(year) * 12 + MONTHS.indexOf(name));
  for (let i = 0; i < Math.abs(diff); i++) await pop.locator(diff > 0 ? '[data-nav="1"]' : '[data-nav="-1"]').click();
  await pop.locator('[data-date="' + key + '"]').click();
}

async function pickTime(p, buttonSel, hhmm) {
  await p.click(buttonSel);
  const pop = p.locator('.pk-time:not([hidden])');
  const [h24, min] = hhmm.split(':').map(Number);
  await pop.locator('[data-h="' + (h24 % 12 || 12) + '"]').click();
  await pop.locator('[data-m="' + min + '"]').click();
  await pop.locator('[data-pm="' + (h24 >= 12 ? 1 : 0) + '"]').click();
  await pop.locator('.pk-done').click();
}

module.exports = { pickDate, pickTime };
