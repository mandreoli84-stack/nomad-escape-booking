// Server-only Partner PDF renderer. No database or Telegram side effects.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readTemplate = (name) => readFile(path.join(ROOT, 'templates', name));
function required(data, key) {
  const value = data?.[key];
  if (value === undefined || value === null || String(value).trim() === '') throw new Error(`Missing ${key}`);
  return String(value);
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function money(value) {
  const n = Number(value);

  if (!Number.isFinite(n) || n < 0) {
    throw new Error('Invalid money');
  }

  const formatted = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2
  }).format(n);

  return '€ ' + formatted;
}
function validate(d) {
  for (const k of ['booking_code','guest_name','whatsapp','tour','starts_at','passengers','pickup_location','tour_total','deposit_paid','remaining_balance']) required(d,k);
  if (!/^(VG|VB|VGA|VP|VPGA)-[A-Z0-9-]+$/.test(d.booking_code)) throw new Error('Invalid booking code');
  if (d.booking_code.startsWith('VB-')) required(d,'partner_name');
  if (Math.abs(Number(d.tour_total) - Number(d.deposit_paid) - Number(d.remaining_balance)) > 0.011) throw new Error('Amounts do not balance');
  if (!Number.isInteger(Number(d.passengers)) || Number(d.passengers) < 1) throw new Error('Invalid passengers');
}
function replaceIdText(html,id,value) {
  const escapedId = id; // All field ids are fixed, trusted identifiers.
  const re = new RegExp(`(<([a-z]+)\\b[^>]*\\bid=["']${escapedId}["'][^>]*>)([\\s\\S]*?)(<\\/\\2>)`,'i');
  if (!re.test(html)) throw new Error(`Missing approved template field ${id}`);
  return html.replace(re,(_,open,tag,old,close)=>open+escapeHtml(value)+close);
}
function canaryDate(raw) {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid starts_at');

  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Atlantic/Canary',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);

  const day = Number(formatted.slice(0, 2));
  const suffix = day >= 11 && day <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th');

  return formatted.replace(/^\d{2}/, `${day}${suffix}`);
}
export async function renderBookingConfirmed(d) {
  validate(d);
  let html = (await readTemplate('booking-confirmed-approved.html')).toString('utf8');
  const replacements = {
    'confirmation-booking-code': d.booking_code,
    'confirmation-partner': d.partner_name || '',
    'confirmation-customer': d.guest_name,
    'confirmation-phone': d.whatsapp,
    'confirmation-pickup': d.pickup_location,
    'confirmation-tour': d.tour,
    'confirmation-date-time': canaryDate(d.starts_at),
    'confirmation-people': `${d.passengers} ${Number(d.passengers) === 1 ? 'person' : 'people'}`, 
    'confirmation-total': money(d.tour_total),
    'confirmation-deposit-label': d.booking_code.startsWith('VP-')
      ? 'Paid to Partner'
      : 'Deposit Paid',
    'confirmation-deposit': money(d.deposit_paid),
    'confirmation-balance': money(d.remaining_balance)
  };
  for (const [id,value] of Object.entries(replacements)) html = replaceIdText(html,id,value);
  if (!html.includes('<strong>preferably in cash</strong>')) throw new Error('Approved bold wording missing');
  const browser = await puppeteer.launch({args:chromium.args, executablePath:await chromium.executablePath(),headless:true});
  try {
    const page = await browser.newPage();
    await page.setContent(html,{waitUntil:'load',timeout:30000});

    if (/^(VP|VPGA)-/.test(d.booking_code)) {
      await page.evaluate(() => {
        document.querySelectorAll('.info-note').forEach(note => {
          if (note.textContent.includes('If the minimum number of participants')) {
            note.remove();
          }
        });
      });
    }
    await page.evaluate(() => document.fonts.ready);
    // Match the exact single confirmation card, excluding any hidden data fields.
    // Use explicit paper dimensions rather than Chromium's fixed CSS @page.
    const height = await page.evaluate(() => {
      const app = document.querySelector('.app');
      if (!app) throw new Error('APP_NOT_FOUND');
      const rect = app.getBoundingClientRect();
      return Math.ceil(Math.max(rect.bottom + window.scrollY, app.scrollHeight, document.body.scrollHeight)) + 32;
    });
    const pdf = Buffer.from(await page.pdf({
      width:'430px', height:`${height}px`, printBackground:true,
      preferCSSPageSize:false,
      margin:{top:'0',right:'0',bottom:'0',left:'0'}
    }));
    // Fail the preview rather than silently accepting a split confirmation.
    const parsed = await PDFDocument.load(pdf);
    if (parsed.getPageCount() !== 1) throw new Error(`CONFIRMATION_PDF_HAS_${parsed.getPageCount()}_PAGES`);
    return pdf;
  } finally { await browser.close(); }
}
export async function renderGuestReceipt(d) {
  validate(d);
  const doc = await PDFDocument.create();
  const bg = await doc.embedPng(await readTemplate('guest-receipt-blank.png'));
  const page = doc.addPage([595.28,841.89]);
  page.drawImage(bg,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});

  if (d.booking_code.startsWith('VP-')) {
    const labelFont = await doc.embedFont(StandardFonts.Helvetica);

    // Cover only the original "Deposit Paid" label.
    page.drawRectangle({
      x: 55,
      y: page.getHeight() - 491,
      width: 130,
      height: 19,
      color: rgb(1, 1, 1)
    });
    
    page.drawText('Paid to Partner', {
      x: 70,
      y: page.getHeight() - 486,
      font: labelFont,
      size: 10,
      color: rgb(0, 0, 0)
    });
  }

  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const plain = await doc.embedFont(StandardFonts.Helvetica);
  const positions = {
    guest_name:[245,252],whatsapp:[245,289],booking_code:[245,326],tour:[245,363],
    date_time:[245,400],people:[245,437],deposit:[245,474],balance:[245,511],total:[245,548]
  };
  const vals = {
    guest_name:d.guest_name, whatsapp:d.whatsapp,booking_code:d.booking_code,tour:d.tour,
    date_time:canaryDate(d.starts_at), people:`${d.passengers} ${Number(d.passengers)===1?'person':'people'}`,
    deposit:money(d.deposit_paid),balance:money(d.remaining_balance),total:money(d.tour_total)
  };
  for (const [key,[x,top]] of Object.entries(positions)) {
    const v=String(vals[key]); let size=10;
    while(font.widthOfTextAtSize(v,size)>275 && size>7)size-=0.25;
    page.drawText(v,{x,y:page.getHeight()-top-12.6,font,size,color:rgb(0,0,0)});
  }
  page.drawText(`Issued: ${canaryDate(new Date().toISOString()).split(',')[0]}`,{x:56,y:page.getHeight()-32,font:plain,size:9,color:rgb(.38,.38,.38)});
  return Buffer.from(await doc.save());
}
