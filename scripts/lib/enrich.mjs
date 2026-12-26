// Bereitet die Daten für die Seite auf: nur buchbare Angebote, mit Wert/Meile, Relevanz und Kennzeichen.

import { valuePerMile } from './value.mjs';
import { relevance } from './relevance.mjs';
import { isBookable, startsAbroad, validateOffer } from './offers.mjs';
import { daysBetween } from './dates.mjs';

// Gleiches Angebot aus zwei Quellen? Verglichen werden Airline, Abflug, Ziel, Klasse, Reiseart und Buchungsende.
const offerKey = (o, origin) => [
  o.airline?.code, origin, o.destination?.iata, o.cabin, o.tripType, o.bookingPeriod?.to ?? 'offen',
].join('|');

// Blog-Angebote ausblenden, die auch aus einer Primärquelle vorliegen. Im Datenbestand bleiben sie stehen.
// Blogs nennen oft nur das Land („Flughäfen in Deutschland“); dann genügt ein Primärangebot ab diesem Land.
// Kennt nur der Blog Zuzahlung oder Barpreis derselben Strecke, übernimmt das Primärangebot diese Angabe samt Quelle.
export function mergeBlogDuplicates(offers, sources) {
  const primary = new Set(sources.filter((s) => s.type === 'primary').map((s) => s.id));
  const known = new Set();
  for (const o of offers) {
    if (!primary.has(o.sourceId)) continue;
    if (o.origin?.iata) known.add(offerKey(o, o.origin.iata));
    if (o.origin?.country) known.add(offerKey(o, `${o.origin.country}*`));
  }
  const kept = [];
  const prices = new Map();
  for (const o of offers) {
    const key = offerKey(o, o.origin?.iata ?? `${o.origin?.country}*`);
    if (primary.has(o.sourceId) || !known.has(key)) { kept.push(o); continue; }
    const p = prices.get(key) ?? {};
    prices.set(key, { copay: p.copay ?? o.copay, cashPrice: p.cashPrice ?? o.cashPrice });
  }
  return kept.map((o) => {
    const p = primary.has(o.sourceId) && o.origin?.iata ? prices.get(offerKey(o, o.origin.iata)) : null;
    return p ? { ...o, copay: o.copay ?? p.copay ?? null, cashPrice: o.cashPrice ?? p.cashPrice ?? null } : o;
  });
}

export function buildSiteData({ offers, sources, meta, awardChart, config, today, builtAt }) {
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  const shown = [];
  let hiddenInvalid = 0;
  // Erst nach „buchbar“ filtern: Ein abgelaufenes Primärangebot darf kein laufendes Blog-Angebot verdrängen
  const candidates = offers.filter((o) => o.category === 'flight' && isBookable(o, today)); // weitere Kategorien folgen später
  for (const o of mergeBlogDuplicates(candidates, sources)) {
    if (validateOffer(o).length) { hiddenInvalid++; continue; }
    const v = valuePerMile(o, config);
    const rel = relevance(o, v, today, config);
    const src = sourceById.get(o.sourceId);
    shown.push({
      ...o,
      value: v,
      relevance: rel.score,
      relevanceParts: rel.parts,
      startsAbroad: startsAbroad(o),
      remainingDays: o.bookingPeriod?.to ? daysBetween(today, o.bookingPeriod.to) : null,
      sourceWarning: src && src.status !== 'ok' && src.status !== 'not-checked'
        ? { status: src.status, lastSuccess: src.lastSuccess }
        : null,
    });
  }

  const token = config.ai.tokenExpiresOn;
  return {
    builtAt,
    today,
    lastDailyRun: meta.lastDailyRun ?? null,
    lastAiRun: meta.lastAiRun ?? null,
    tokenExpiresInDays: token ? daysBetween(today, token) : null,
    sources: sources.map(({ id, name, type, url, status, lastSuccess, lastAttempt, message, robots }) => (
      { id, name, type, url, status, lastSuccess, lastAttempt, message, robots })),
    valueConfig: config.value,
    offers: shown,
    hiddenInvalid,
    awardChart: awardChart ?? null,
  };
}
