const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../app/validate.js');

test('a phone box keeps only digits and never more than ten of them', () => {
  assert.equal(V.cleanPhone('98765abc43210123', ''), '9876543210');
  assert.equal(V.cleanPhone('98765 43210', '98765 4321'), '9876543210');             // typing one more digit
  assert.equal(V.cleanPhone('98765432101', '9876543210'), '9876543210');            // an eleventh digit is ignored
  assert.equal(V.cleanPhone('abc', ''), '');
  assert.equal(V.cleanPhone('', '98'), '');
  assert.equal(V.cleanPhone('९८७६५४३२१०', ''), '');                                  // only ordinary digits count
});

test('a number pasted or auto-filled with a country code or leading zero is tidied up', () => {
  assert.equal(V.cleanPhone('+91 98765-43210', ''), '9876543210');
  assert.equal(V.cleanPhone('+919876543210', ''), '9876543210');
  assert.equal(V.cleanPhone('919876543210', ''), '9876543210');
  assert.equal(V.cleanPhone('09876543210', ''), '9876543210');
  assert.equal(V.cleanPhone('(98765) 43210', ''), '9876543210');
  assert.equal(V.cleanPhone('98765 43210 extra 77', ''), '9876543210');             // junk after a full number is dropped
  assert.equal(V.phoneFromPaste('+91 98765 43210'), '9876543210');
  assert.equal(V.phoneFromPaste('00 98765'), '0098765');
});

test('phone errors say what is wrong', () => {
  assert.equal(V.phoneError('9876543210'), '');
  assert.equal(V.phoneError(''), 'Please enter your phone number.');
  assert.equal(V.phoneError('98765'), 'Phone numbers have 10 digits. You have entered 5.');
  assert.equal(V.phoneError('9'), 'Phone numbers have 10 digits. You have entered 1.');
});

test('a name keeps letters, spaces and . \' - and is limited to 60 characters', () => {
  assert.equal(V.cleanName('Priya  Sharma', ''), 'Priya Sharma');                       // double spaces collapse
  assert.equal(V.cleanName('  Priya', ''), 'Priya');                                    // no leading space
  assert.equal(V.cleanName('Priya123 <b>Sharma</b>', ''), 'Priya bSharmab');           // digits and symbols are dropped
  assert.equal(V.cleanName("D'Souza-Rao Jr.", ''), "D'Souza-Rao Jr.");
  assert.equal(V.cleanName('प्रिया शर्मा', ''), 'प्रिया शर्मा');                         // other scripts are fine
  assert.equal(V.cleanName('Priya 😀', ''), 'Priya ');                                  // emoji are dropped
  assert.equal(V.cleanName('x'.repeat(80), ''), 'x'.repeat(60));
  assert.equal(V.MAX_NAME, 60);
});

test('name errors', () => {
  assert.equal(V.nameError('Priya'), '');
  assert.equal(V.nameError('  '), 'Please tell us your name.');
  assert.equal(V.nameError(''), 'Please tell us your name.');
  assert.equal(V.nameError('A'), 'Your name needs at least 2 letters.');
  assert.equal(V.nameError('...'), 'Please use letters in your name.');
  assert.equal(V.nameError('प्रिया'), '');
});

test('free text loses control characters and line breaks, and has a length limit', () => {
  assert.equal(V.cleanText('line one\nline two\tend', 200), 'line one line two end');
  assert.equal(V.cleanText('a\u0000b\u0007c', 200), 'a b c');
  assert.equal(V.cleanText('  spaced   out  ', 200), 'spaced out ');
  assert.equal(V.cleanText('x'.repeat(300), 200).length, 200);
  assert.equal(V.cleanText('keep <this> & "that"', 200), 'keep <this> & "that"');       // ordinary symbols are fine (they are shown as text, never as HTML)
  assert.equal(V.cleanText('', 10), '');
});

test('a price box keeps digits and one decimal point, at most 2 decimals and 5 whole digits', () => {
  assert.equal(V.cleanPrice('12.345'), '12.34');
  assert.equal(V.cleanPrice('-5'), '5');
  assert.equal(V.cleanPrice('abc'), '');
  assert.equal(V.cleanPrice('1e5'), '15');
  assert.equal(V.cleanPrice('123456789'), '12345');
  assert.equal(V.cleanPrice('1.2.3'), '1.23');
  assert.equal(V.cleanPrice('.5'), '0.5');
  assert.equal(V.cleanPrice('007'), '7');
  assert.equal(V.cleanPrice('0'), '0');
  assert.equal(V.cleanPrice('12.'), '12.');                                              // still typing
  assert.equal(V.cleanPrice('₹ 1,200'), '1200');
  assert.equal(V.cleanPrice(''), '');
});

test('price errors', () => {
  assert.equal(V.priceError('60'), '');
  assert.equal(V.priceError('0'), '');
  assert.equal(V.priceError('99999.99'), '');
  assert.equal(V.priceError('12.50'), '');
  assert.equal(V.priceError(''), 'Please enter a price.');
  assert.equal(V.priceError('.'), 'Please enter a price.');
  assert.equal(V.priceError('0.'), '');
  assert.equal(V.priceNumber('12.'), 12); assert.equal(V.priceNumber('0.5'), 0.5); assert.equal(V.priceNumber(''), 0);
});

test('quantities are whole numbers from 1 to 99', () => {
  assert.equal(V.cleanQty('abc'), '');
  assert.equal(V.cleanQty('007'), '7');
  assert.equal(V.cleanQty('150'), '15');
  assert.equal(V.cleanQty('2.5'), '25');
  assert.equal(V.clampQty('0'), 1); assert.equal(V.clampQty(''), 1); assert.equal(V.clampQty('150'), 99); assert.equal(V.clampQty('7'), 7); assert.equal(V.clampQty('-3'), 1);
});
