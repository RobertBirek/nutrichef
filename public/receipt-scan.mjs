const number = value => Number(value.replace(/\s/g, '').replace(',', '.'));
const metadata = /(?:PARAGON|FISKALN|\bNIP\b|\bKASA\b|KASJER|^DATA\b|^CZAS\b|^PTU\b|^VAT\b|^NR\b|^TEL\b|^UL\.|\d{2}-\d{3}|\b\d{4}[-./]\d{2}[-./]\d{2}\b)/i;
const end = /^(?:(?:POD)?SUMA\b|RAZEM\b|SPRZEDA[ŻZ]\s+OP|PODATEK\b|DO ZAP[ŁL]ATY|KWOTA\s+(?:PLN|VAT)|P[ŁL]ATNO[ŚS][ĆC]|RESZTA\b|KARTA\b|GOT[ÓO]WKA\b)/i;
const itemPrice = /(-?\d+(?:[.,]\d{2}))\s*(?:[A-G]|PLN)?\s*$/i;
const details = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(kg|szt\.?|g|ml|l)?\s*[x×*]\s*(\d+(?:[.,]\d{2}))\s*=?\s*$/i;
function receiptDate(text) {
  const match = text.match(/\b(20\d{2})[-./](\d{2})[-./](\d{2})\b/) || text.match(/\b(\d{2})[-./](\d{2})[-./](20\d{2})\b/);
  if (!match) return '';
  const [,a,b,c] = match;
  const iso = a.length === 4 ? [a,b,c].join('-') : [c,b,a].join('-');
  const date = new Date(iso + 'T12:00:00Z');
  return Number.isNaN(+date) || date.toISOString().slice(0,10) !== iso ? '' : iso;
}
export function parseReceiptText(text) {
  const rows = text.split(/\r?\n/).map(row => row.trim().replace(/\s+/g,' ')).filter(Boolean);
  const marker = rows.findIndex(row => /PARAGON\s+FISKALNY/i.test(row));
  const brand = text.match(/\b(Biedronka|Kaufland|Lidl|Auchan|Carrefour|Aldi|Dino|Netto|Delikatesy\s+Centrum|[ŻZ]abka)\b/i);
  const shop = brand?.[0] || rows.slice(0,marker >= 0 ? marker : 3).find(row => !metadata.test(row) && /[A-Za-z]{3}/.test(row) && !itemPrice.test(row)) || '';
  const lines = [];
  const discounts = [];
  const discountRow=/^(?:rabat|opust|obni[żz]ka|zni[żz]ka)\b\s*/i;
  const labelKey=value=>value.toLocaleLowerCase("pl").normalize("NFD").replace(/\p{M}/gu,"").replace(/ł/g,"l")
    .replace(/[^a-z0-9 ]/g,"").trim().replace(/\s+/g," ");
  let previous = '';
  for (const row of rows.slice(marker + 1)) {
    if (end.test(row)) break;
    if (metadata.test(row)) { previous = ''; continue; }
    const price = itemPrice.exec(row);
    if (!price) { previous = row; continue; }
    let prefix = row.slice(0,price.index).trim();
    const detail = details.exec(prefix);
    if (detail) prefix = prefix.slice(0,detail.index).trim();
    const name = prefix || previous;
    previous = '';
    if (discountRow.test(name)) {
      const label=labelKey(name.replace(discountRow,""));
      if (number(price[1])<0 && label && label!=="lacznie") discounts.push({label,cents:Math.round(-number(price[1])*100)});
      continue;
    }
    if (!/[\p{L}]{2}/u.test(name) || number(price[1]) <= 0) continue;
    const quantity = detail ? number(detail[1]) : 1;
    const unit = detail?.[2]?.toLowerCase().replace(/\.$/,'') || (/\bkg\b/i.test(name) ? 'kg' : 'szt');
    if (quantity > 0) lines.push({ name, quantity, unit, ...(unit==="szt" && detail?.[2] ? {unitExplicit:true} : {}), total: number(price[1]) });
  }
  const unmatchedDiscounts=[];
  for (const discount of discounts) {
    const matches=lines.filter(line=>{
      const key=labelKey(line.name);
      return key===discount.label || (discount.label.length>=8 && key.startsWith(discount.label) &&
        (key[discount.label.length]===" " || key.length-discount.label.length<=2));
    });
    if (matches.length!==1 || Math.round(matches[0].total*100)<discount.cents) {
      unmatchedDiscounts.push(discount.cents/100);
      continue;
    }
    const line=matches[0];
    line.total=(Math.round(line.total*100)-discount.cents)/100;
  }
  const totalLine=rows.find(row=>/^(?:SUMA\s+PLN|DO ZAP[ŁL]ATY|RAZEM\s+PLN)\b/i.test(row) && itemPrice.test(row));
  const declaredTotal=totalLine?number(itemPrice.exec(totalLine)[1]):null;
  const receiptNumber=rows.slice(0,Math.max(marker,0)+1).join("\n").match(/\bnr\s*:\s*([0-9]+)\b/i)?.[1] ?? "";
  return {shop,date:receiptDate(text),number:receiptNumber,lines,text,declaredTotal,unmatchedDiscounts};
}
const base = new URL('./ocr/', import.meta.url);
let library;
function loadEngine() {
  if (globalThis.Tesseract) return Promise.resolve(globalThis.Tesseract);
  if (!library) library = new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = new URL('tesseract.min.js',base);
    script.onload = () => resolve(globalThis.Tesseract);
    script.onerror = () => { library = null; script.remove(); reject(new Error('Nie udało się wczytać modułu OCR.')); };
    document.head.append(script);
  });
  return library;
}
async function receiptCanvas(file) {
  if (!(file instanceof Blob) || !file.size) throw new Error('Wybierz zdjęcie paragonu.');
  if (file.size > 30 * 1024 * 1024) throw new Error('Wybierz zdjęcie mniejsze niż 30 MB.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('Nie można odczytać obrazu. Spróbuj pliku JPEG lub PNG.'); }
    const size = Math.min(1, 3600 / Math.max(img.naturalWidth,img.naturalHeight), Math.sqrt(6000000 / (img.naturalWidth * img.naturalHeight)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * size));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * size));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas;
  } finally { URL.revokeObjectURL(url); }
}
export async function beginReceiptScan(file) {
  const canvas = await receiptCanvas(file);
  const engine = await loadEngine();
  let worker;
  try {
    worker = await engine.createWorker('eng', 1, {
      workerPath: new URL('worker.min.js',base).href,
      workerBlobURL: false,
      corePath: new URL('tesseract-core-lstm.js',base).href,
      langPath: base.href.replace(/\/$/,'')
    });
    await worker.setParameters({tessedit_pageseg_mode: '6', preserve_interword_spaces: '1'});
    const { data } = await worker.recognize(canvas);
    return parseReceiptText(data.text);
  } finally {
    canvas.width = canvas.height = 1;
    if (worker) await worker.terminate();
  }
}
