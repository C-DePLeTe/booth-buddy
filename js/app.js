// Milestone 1: send one fake sale to the sheet.
const $ = id => document.getElementById(id);

function makeFakeSale() {
  // sv-SE writes dates as 2026-01-15 09:05:00
  const [date, time] = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Manila' }).split(' ');
  const random = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return {
    id: `${date.replaceAll('-', '')}-${time.slice(0, 5).replace(':', '')}-${random}`,
    date,
    time: time.slice(0, 5),
    payment: 'CASH',
    // Starts with = on purpose: the sheet must show it as text, not run it as a formula.
    note: '=1+1 FAKE SALE, SAFE TO DELETE',
    rows: [{ code: '', item: 'SEND TEST', qty: 1, type: 'OTHER', price: 1 }],
  };
}

// The sale is saved on the phone before anything is sent, and keeps its ID,
// so pressing the button again always sends the same sale.
let sale = JSON.parse(localStorage.getItem('fakeSale'));
let sent = localStorage.getItem('fakeSaleSent') === 'yes';

function drawSale() {
  if (sale) $('sale').textContent = `Fake sale ${sale.id}: ${sent ? 'in the sheet' : 'saved on this phone, not sent yet'}`;
}

async function send() {
  const url = $('url').value.trim();
  const key = $('key').value.trim();
  if (!url || !key) {
    $('msg').textContent = 'Paste the script URL and the key first.';
    return;
  }
  localStorage.setItem('url', url);
  localStorage.setItem('key', key);

  if (!sale) {
    sale = makeFakeSale();
    localStorage.setItem('fakeSale', JSON.stringify(sale));
  }
  drawSale();
  $('send').disabled = true;
  $('msg').textContent = 'Sending…';

  try {
    // text/plain avoids an extra browser check that Apps Script doesn't answer.
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ key, action: 'send', sale }),
      signal: AbortSignal.timeout(30000),
    });
    const answer = await response.json();
    if (answer.done) {
      sent = true;
      localStorage.setItem('fakeSaleSent', 'yes');
      $('msg').textContent = answer.added
        ? 'Done. The sale was added to the sheet.'
        : 'Already in the sheet. It was not added again.';
    } else {
      $('msg').textContent = `The sheet refused it: ${answer.error} The sale is still saved on this phone.`;
    }
  } catch {
    $('msg').textContent = 'No answer from the sheet. The sale is still saved on this phone, and it is safe to press again. If you have signal, check the script URL.';
  }
  $('send').disabled = false;
  drawSale();
}

$('url').value = localStorage.getItem('url') ?? '';
$('key').value = localStorage.getItem('key') ?? '';
$('send').onclick = send;
drawSale();
