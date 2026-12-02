import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const requiredTextFields = ['market', 'sourceUrl', 'fetchedAt', 'validUntil', 'parser'];
const currencyPricePattern = /^(?:ab\s+)?\d{1,3}(?:\.\d{3})*(?:,\d{2})?\s*€$/i;
const nonOfferNamePattern = /\bverfügbar\s+(?:ab|seit)\b/i;
const dateOnlyPattern = /^(?:(\d{1,2})\.(\d{1,2})\.(\d{4})|(\d{4})-(\d{2})-(\d{2}))$/;
const fetchedAtPattern = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/;

function euroCents(value) {
  const raw = String(value || '').replace(/^ab\s+/i, '').replace(/\s*€\s*$/i, '').trim();
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?$/.test(raw)) return null;
  const [whole, decimal = '00'] = raw.split(',');
  const cents = Number(whole.replace(/\./g, '')) * 100 + Number(decimal);
  return Number.isSafeInteger(cents) ? cents : null;
}

function calendarDateParts(value) {
  const match = String(value || '').trim().match(dateOnlyPattern);
  if (!match) return null;

  return {
    day: Number(match[1] || match[6]),
    month: Number(match[2] || match[5]),
    year: Number(match[3] || match[4]),
  };
}

function isValidCalendarDate(value) {
  const date = calendarDateParts(value);
  if (!date || date.year < 1 || date.month < 1 || date.month > 12) return false;

  const leapYear = date.year % 4 === 0 && (date.year % 100 !== 0 || date.year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return date.day >= 1 && date.day <= daysInMonth[date.month - 1];
}

function dateOrdinal(value) {
  const date = calendarDateParts(value);
  return date ? date.year * 10000 + date.month * 100 + date.day : null;
}

function fetchedAtDateOrdinal(value) {
  const match = String(value || '').trim().match(fetchedAtPattern);
  if (!match) return null;
  const date = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  if (!isValidCalendarDate(`${match[1]}-${match[2]}-${match[3]}`)) return null;
  return date.year * 10000 + date.month * 100 + date.day;
}

function currentDateOrdinal(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
}

function isSecureSourceUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validateOfferSnapshot(snapshot, { now = new Date() } = {}) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('Angebotssnapshot muss ein Objekt sein.');
  }

  const currentMoment = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const currentDate = currentDateOrdinal(now);
  if (currentDate === null) {
    throw new Error('Angebotssnapshot: "now" muss ein gültiger Zeitpunkt sein.');
  }

  for (const field of requiredTextFields) {
    if (typeof snapshot[field] !== 'string' || !snapshot[field].trim()) {
      throw new Error(`Angebotssnapshot ohne gültiges Feld "${field}".`);
    }
  }

  if (!isSecureSourceUrl(snapshot.sourceUrl)) {
    throw new Error('Angebotssnapshot: "sourceUrl" muss eine vollständige HTTPS-Adresse ohne Zugangsdaten sein.');
  }

  if (!isValidCalendarDate(snapshot.validUntil)) {
    throw new Error('Angebotssnapshot: "validUntil" muss ein gültiges Kalenderdatum (TT.MM.JJJJ oder JJJJ-MM-TT) sein.');
  }
  const fetchedAtDate = fetchedAtDateOrdinal(snapshot.fetchedAt);
  if (fetchedAtDate === null) {
    throw new Error('Angebotssnapshot: "fetchedAt" muss ein gültiger ISO-8601-UTC-Zeitpunkt sein.');
  }
  const fetchedAt = new Date(snapshot.fetchedAt);
  const snapshotEndDate = dateOrdinal(snapshot.validUntil);
  if (snapshotEndDate < fetchedAtDate) {
    throw new Error('Angebotssnapshot: "validUntil" liegt vor dem Abrufzeitpunkt.');
  }
  if (fetchedAt.getTime() > currentMoment.getTime()) {
    throw new Error('Angebotssnapshot: "fetchedAt" liegt in der Zukunft.');
  }
  if (snapshotEndDate < currentDate) {
    throw new Error('Angebotssnapshot: "validUntil" ist bereits abgelaufen.');
  }

  if (!Array.isArray(snapshot.offers) || snapshot.offers.length === 0) {
    throw new Error('Leerer Angebotssnapshot wird nicht veröffentlicht.');
  }

  if (snapshot.recognizedCount !== undefined && snapshot.recognizedCount !== snapshot.offers.length) {
    throw new Error('Angebotssnapshot: recognizedCount stimmt nicht mit offers.length überein.');
  }

  const seenOfferKeys = new Map();
  snapshot.offers.forEach((offer, index) => {
    if (!offer || typeof offer !== 'object' || Array.isArray(offer)) {
      throw new Error(`Angebotssnapshot: Angebot ${index + 1} ist ungültig.`);
    }
    for (const field of ['name', 'price', 'validUntil']) {
      if (typeof offer[field] !== 'string' || !offer[field].trim()) {
        throw new Error(`Angebotssnapshot: Angebot ${index + 1} hat kein gültiges Feld "${field}".`);
      }
    }
    if (!isValidCalendarDate(offer.validUntil)) {
      throw new Error(`Angebotssnapshot: Gültigkeitsdatum von Angebot ${index + 1} ist kein gültiges Kalenderdatum.`);
    }
    if (dateOrdinal(offer.validUntil) > snapshotEndDate) {
      throw new Error(`Angebotssnapshot: Gültigkeitsdatum von Angebot ${index + 1} liegt nach dem Snapshot-Ende.`);
    }
    if (dateOrdinal(offer.validUntil) < fetchedAtDate) {
      throw new Error(`Angebotssnapshot: Angebot ${index + 1} ist bereits vor dem Abrufzeitpunkt abgelaufen.`);
    }
    if (dateOrdinal(offer.validUntil) < currentDate) {
      throw new Error(`Angebotssnapshot: Angebot ${index + 1} ist bereits abgelaufen.`);
    }
    if (nonOfferNamePattern.test(offer.name)) {
      throw new Error(`Angebotssnapshot: Angebot ${index + 1} enthält Angebotsmetadaten statt eines Produktnamens.`);
    }
    if (!currencyPricePattern.test(offer.price.trim())) {
      throw new Error(`Angebotssnapshot: Preis von Angebot ${index + 1} ist kein eindeutiger Eurobetrag.`);
    }
    if (offer.regularPrice !== undefined) {
      const regularPrice = String(offer.regularPrice || '').trim();
      const currentCents = euroCents(offer.price);
      const regularCents = euroCents(regularPrice);
      if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?\s*€$/i.test(regularPrice) || regularCents === null || currentCents === null || regularCents <= currentCents) {
        throw new Error(`Angebotssnapshot: regulärer Vergleichspreis von Angebot ${index + 1} ist ungültig oder nicht höher als der Angebotspreis.`);
      }
    }
    const offerKey = [offer.name, offer.price, offer.packSize || '', offer.validUntil]
      .map(value => String(value).trim().replace(/\s+/g, ' ').toLowerCase())
      .join('|');
    const previousIndex = seenOfferKeys.get(offerKey);
    if (previousIndex !== undefined) {
      throw new Error(`Angebotssnapshot: Angebot ${index + 1} dupliziert Angebot ${previousIndex + 1}.`);
    }
    seenOfferKeys.set(offerKey, index);
  });

  return snapshot;
}

export async function writeOfferSnapshot(filePath, snapshot, options = {}) {
  validateOfferSnapshot(snapshot, options);

  const target = resolve(filePath);
  const temporary = resolve(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  await mkdir(dirname(target), { recursive: true });

  try {
    await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }

  return target;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const nowIndex = args.indexOf('--now');
  const now = nowIndex === -1 ? undefined : args[nowIndex + 1];
  if (nowIndex !== -1) args.splice(nowIndex, 2);
  const files = args;
  if (!files.length) {
    throw new Error('Verwendung: node automation/offer-snapshot.mjs <datei.json> ...');
  }

  for (const file of files) {
    const snapshot = JSON.parse(await readFile(resolve(file), 'utf8'));
    const validated = validateOfferSnapshot(snapshot, now === undefined ? {} : { now });
    console.log(`${file}: ${validated.offers.length} gültige Angebote bis ${validated.validUntil}`);
  }
}
