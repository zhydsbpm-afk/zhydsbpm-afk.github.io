/*!
 * Kestrel Bay Dental: "Wren" demo-mode assistant brain.
 *
 * This file is the ONLY place the scripted answers live. The chat widget
 * (widget.js) never imports it directly; it calls whatever function is set as
 * the responder:
 *
 *     respond(message, history) -> Promise<{ text, quickReplies?, meta? }>
 *
 * To go live, replace that responder with a fetch() to your own server
 * (see server-example/worker.js). The widget does not change.
 *
 * How it works
 *   1. Every message is normalized (lower-case, accents and punctuation
 *      stripped, light stemming) and scored against a small intent knowledge
 *      base. Keywords carry weights; multi-word phrases score higher; single
 *      words also fuzzy-match typos (Damerau-Levenshtein, length-aware).
 *   2. Multi-turn flows (booking, hand-off to staff) are stateless: the
 *      current step is stored in the `meta` of the last bot message, which the
 *      widget persists with the conversation. Reloading mid-booking just works.
 *   3. Anything below the confidence threshold falls back to a friendly
 *      "I can connect you with the team" reply.
 *
 * Works in the browser (global `KestrelBot`) and in Node (`require`).
 * Fictional clinic. All names, numbers and prices are invented.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KestrelBot = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 1. Clinic facts: the single source of truth for every answer.
   * ------------------------------------------------------------------ */
  var CLINIC = {
    name: 'Kestrel Bay Dental',
    assistant: 'Wren',
    phone: '(707) 555-0142',
    phoneHref: 'tel:+17075550142',
    afterHours: '(707) 555-0199',
    afterHoursHref: 'tel:+17075550199',
    email: 'hello@kestrelbay.example',
    street: '214 Harbor Lane, Suite 3',
    city: 'Kestrel Bay, CA 95410',
    timeZone: 'America/Los_Angeles',
    // minutes after midnight, clinic-local. index = day of week (0 = Sunday)
    hours: [null, [480, 1080], [480, 1080], [480, 1080], [480, 1080], [480, 900], [540, 780]]
  };

  var DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  var DEFAULT_CHIPS = ['Book an appointment', 'Opening hours', 'Prices', 'Insurance', 'Emergency'];

  /* Services double as the price list and as the booking menu. */
  var SERVICES = [
    { id: 'cleaning', name: 'Checkup & cleaning', price: '**$129** (exam, polish and cleaning)',
      blurb: 'A gentle cleaning with our hygienist plus an exam with your dentist. Most visits take about 50 minutes. We recommend one every six months.',
      keys: { cleaning: 5, clean: 3, checkup: 5, 'check up': 5, exam: 3, examination: 3, hygiene: 3, polish: 3, routine: 2, 'six month': 3 } },
    { id: 'new', name: 'New-patient visit', price: '**$189** (exam, full x-rays and cleaning)',
      blurb: 'Your first visit takes 60 to 75 minutes: a full exam, digital x-rays, a cleaning and an unhurried chat about your goals.',
      keys: { 'new patient': 6, 'first visit': 5, 'first appointment': 5 } },
    { id: 'emergency', name: 'Emergency visit', price: '**$79** for an emergency exam (includes an x-ray)',
      blurb: 'We keep same-day emergency slots every weekday morning for pain, swelling, and broken or knocked-out teeth.',
      keys: { emergency: 5, urgent: 4, toothache: 5, 'tooth ache': 5, 'tooth pain': 5, pain: 3 } },
    { id: 'kids', name: "Kids' visit", price: '**$89** for a checkup & cleaning (under 14)',
      blurb: 'Dr. Hana Sato sees our younger patients. Rooms have ceiling screens, and a parent is always welcome in the room.',
      keys: { kid: 5, kids: 5, child: 5, children: 5, pediatric: 5, paediatric: 5, son: 3, daughter: 3, toddler: 4, baby: 4 } },
    { id: 'whitening', name: 'Teeth whitening', price: '**$349** in-office (about 90 minutes) or **$199** for a custom take-home kit',
      blurb: 'Professional whitening, usually 4 to 8 shades brighter, with a sensitivity-friendly gel. We do a quick checkup first to make sure your teeth are ready.',
      keys: { whitening: 6, whiten: 6, 'teeth whitening': 7, bleach: 4, bleaching: 4, stain: 3, stains: 3, yellow: 3, brighter: 3 } },
    { id: 'aligners', name: 'Clear aligners consult', price: 'from **$3,400** for a full course (the consultation and 3D scan are free)',
      blurb: 'Dr. Daniel Reyes plans clear-aligner treatment with a 3D scan, so no goopy impressions. Most treatments take 6 to 18 months. We do not offer traditional metal braces.',
      keys: { aligner: 6, aligners: 6, 'clear aligners': 7, invisalign: 6, braces: 5, brace: 5, straighten: 5, straightening: 5, crooked: 4, orthodontic: 5, orthodontics: 5, ortho: 4, retainer: 3, overbite: 4, underbite: 4 } },
    { id: 'deep-cleaning', name: 'Deep cleaning (gum care)', price: 'from **$240** per quarter of the mouth',
      blurb: 'Scaling and root planing for gum disease, done with numbing so it stays comfortable. Usually split over two visits.',
      keys: { 'deep cleaning': 8, 'gum disease': 6, gum: 3, gums: 3, periodontal: 5, scaling: 4, 'bleeding gums': 7 } },
    { id: 'filling', name: 'Tooth-colored filling', price: 'from **$165** per tooth',
      blurb: 'Mercury-free, tooth-colored fillings that are usually done in one visit of under an hour.',
      keys: { filling: 5, fillings: 5, cavity: 5, cavities: 5, 'white filling': 6, decay: 4 } },
    { id: 'crown', name: 'Porcelain crown', price: 'from **$1,150** per tooth',
      blurb: 'A natural-looking porcelain crown to protect a cracked or heavily filled tooth. Two visits, with a temporary crown in between.',
      keys: { crown: 5, crowns: 5, cap: 2, onlay: 4 } },
    { id: 'root-canal', name: 'Root canal', price: 'from **$780** (front tooth) to **$1,250** (molar)',
      blurb: 'Modern root canals feel much like a filling. We numb thoroughly and most treatments take one visit.',
      keys: { 'root canal': 7, 'root canals': 7, nerve: 2, endodontic: 5 } },
    { id: 'extraction', name: 'Extraction', price: 'from **$195** (simple extraction)',
      blurb: 'Simple and most wisdom-tooth extractions are done in-house. Deeply impacted wisdom teeth are referred to our oral-surgeon partner nearby.',
      keys: { extraction: 5, extract: 4, 'pull a tooth': 6, pulled: 4, 'wisdom teeth': 7, 'wisdom tooth': 7 } },
    { id: 'implant', name: 'Dental implant', price: 'from **$3,900** including the crown',
      blurb: 'A permanent replacement for a missing tooth. We start with a free 3D-scan consult to check bone and plan the timeline.',
      keys: { implant: 6, implants: 6, 'missing tooth': 6, 'missing teeth': 6, 'replace a tooth': 6 } },
    { id: 'veneers', name: 'Porcelain veneers', price: 'from **$1,100** per tooth',
      blurb: 'Thin porcelain shells to reshape chipped, gappy or worn front teeth. Starts with a smile-design consult and a preview.',
      keys: { veneer: 6, veneers: 6, 'smile makeover': 6, cosmetic: 3 } },
    { id: 'nightguard', name: 'Custom night guard', price: '**$420** (sports mouthguards **$150**)',
      blurb: 'A slim, custom-fitted guard for grinding or clenching, made from a quick 3D scan.',
      keys: { 'night guard': 7, nightguard: 7, grinding: 5, grind: 4, clench: 4, clenching: 4, tmj: 5, bruxism: 5, 'mouth guard': 6, mouthguard: 6, 'sports guard': 6 } },
    { id: 'dentures', name: 'Dentures', price: 'from **$1,800** per arch',
      blurb: 'Comfortable full or partial dentures, with implant-supported options if you want extra stability.',
      keys: { denture: 6, dentures: 6, partial: 2, 'false teeth': 6 } },
    { id: 'sealants', name: 'Sealants & fluoride', price: '**$45** per tooth for sealants, **$35** for fluoride varnish',
      blurb: 'Quick, painless protection for children’s back teeth. Often covered in full by insurance.',
      keys: { sealant: 6, sealants: 6, fluoride: 5 } }
  ];

  /* Services offered as booking chips. */
  var BOOKING_CHIPS = ['Checkup & cleaning', 'New-patient visit', 'Tooth pain / emergency', 'Teeth whitening', "Kids' visit", 'Clear aligners consult', 'Something else'];

  var TEAM = [
    { key: 'okafor', name: 'Dr. Maya Okafor, DDS', role: 'Founder & general dentist', note: 'She opened the practice on Harbor Lane in 2012, explains every step before she starts, and runs the Saturday clinic.' },
    { key: 'reyes', name: 'Dr. Daniel Reyes, DMD', role: 'Family & cosmetic dentistry', note: 'Plans every clear-aligner and veneer case from a 3D scan. Speaks Spanish.' },
    { key: 'sato', name: 'Dr. Hana Sato, DDS', role: "Children's dentistry", note: 'Sees patients from first tooth to teens. Speaks Japanese.' },
    { key: 'mercer', name: 'Leo Mercer, RDH', role: 'Lead hygienist', note: 'Twelve years of cleanings, and the gentlest scaling on the coast (his words, but patients agree).' }
  ];

  /* ------------------------------------------------------------------ *
   * 2. Text helpers: normalizing, stemming, fuzzy matching.
   * ------------------------------------------------------------------ */
  function normalize(s) {
    return String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function stem(w) {
    if (w.length <= 4) return w;
    if (/ies$/.test(w) && w.length > 5) return w.slice(0, -3) + 'y';
    if (/(ss|us|is)$/.test(w)) return w;
    if (/(sh|ch|x)es$/.test(w)) return w.slice(0, -2);
    if (/s$/.test(w)) return w.slice(0, -1);
    return w;
  }

  function analyze(text) {
    var norm = normalize(text);
    var tokens = norm ? norm.split(' ').map(stem) : [];
    return { raw: String(text || ''), norm: norm, tokens: tokens, padded: ' ' + tokens.join(' ') + ' ' };
  }

  // Damerau-Levenshtein (optimal string alignment), with early exit.
  function editDistance(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        }
        if (cur[j] < rowMin) rowMin = cur[j];
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  function fuzzyLimit(len) { return len >= 8 ? 2 : len >= 5 ? 1 : 0; }

  /* Common words that should never be "corrected" into a keyword. */
  var COMMON = ('a about after again all also am an and any anything are as ask at be been before but by can could day did do does doing dont for from get go going good got had has have having he her here hi his how i if im in into is it its just know like look looking make me mine more most much my need next no not now of off ok okay on one only or other our out over please really right said say see she should so some still sure take than that thats the their them then there these they thing think this those to today too try up us very want was way we well were what whats when where which while who why will with would yes yet you your youre yours yourself place price prize plan plane park part dark mark hour four tour pour sour cost most post last fast past best test rest west near hear dear year area care cars card hard yard ward word work worry sorry story store more open opens often even then than week weak cheap check chick clean clear class glass grass mean meant team tea seat sent spent send spend phone phase photo').split(' ');

  /* ------------------------------------------------------------------ *
   * 3. Intent knowledge base.
   *    terms: keyword/phrase -> weight. Phrases (with spaces) match whole
   *    words in order; single words also fuzzy-match typos.
   * ------------------------------------------------------------------ */
  var INTENTS = [
    { id: 'emergency', terms: { emergency: 5, urgent: 4, urgently: 4, toothache: 5, 'tooth ache': 5, 'tooth pain': 5, 'in pain': 5, pain: 3, hurts: 3, hurting: 3, 'really hurts': 5, swollen: 4, swelling: 4, 'swollen face': 6, bleeding: 3, 'wont stop bleeding': 6, broken: 3, broke: 3, chipped: 3, cracked: 3, 'knocked out': 6, abscess: 5, infection: 3, infected: 3, 'lost a filling': 5, 'lost my filling': 5, 'fell out': 4, 'crown fell off': 6, 'same day': 3, asap: 2 } },
    { id: 'bot', terms: { 'are you a bot': 7, 'are you real': 7, 'are you human': 7, 'are you ai': 7, 'are you a robot': 7, 'are you a person': 7, robot: 5, bot: 4, chatbot: 6, 'who are you': 6, 'what are you': 6, 'your name': 5, 'ai': 3, chatgpt: 5, 'chat gpt': 5, claude: 4, openai: 4, 'demo mode': 6, 'how does this work': 6, 'how do you work': 6 } },
    { id: 'cancellation', terms: { cancel: 4, cancellation: 5, 'cancellation policy': 7, reschedule: 6, rescheduling: 6, 'change my appointment': 7, 'move my appointment': 7, 'change my booking': 7, 'running late': 6, late: 2, 'no show': 6, 'cant make it': 6, 'cant come': 5, 'miss my appointment': 6, 'missed appointment': 6, policy: 2 } },
    { id: 'human', terms: { human: 5, person: 3, 'real person': 7, 'speak to': 3, 'talk to': 3, 'speak with': 3, 'talk with': 3, someone: 2, receptionist: 6, 'front desk': 6, agent: 3, representative: 6, operator: 5, 'call me': 5, 'call me back': 7, 'call back': 6, callback: 6, 'contact me': 6, 'get back to me': 6, 'have someone contact me': 8 } },
    { id: 'booking', terms: { book: 4, booking: 4, 'book in': 5, appointment: 4, appointments: 4, appt: 4, schedule: 3, 'make an appointment': 6, 'come in': 2, availability: 4, available: 2, 'next available': 5, opening: 1, slot: 3, slots: 3, 'see a dentist': 4, 'see someone': 3, 'get in': 2, 'fit me in': 6, 'squeeze me in': 6, visit: 1, 'book a visit': 6 } },
    { id: 'hours', terms: { hours: 5, hour: 5, hrs: 5, 'opening hours': 6, 'office hours': 6, open: 3, opened: 2, close: 3, closed: 3, closing: 3, 'what time': 4, 'open now': 6, 'open today': 6, saturday: 2, sunday: 2, saturdays: 2, sundays: 2, weekend: 3, weekends: 3, tonight: 2, 'late night': 3, evening: 1, holiday: 3, holidays: 3, christmas: 4, thanksgiving: 4, 'new year': 4, 'new years': 4, easter: 4, 'bank holiday': 4, 'public holiday': 4 } },
    { id: 'location', terms: { address: 6, located: 5, location: 5, where: 2, 'where are you': 6, 'where is the': 4, 'where is your': 5, directions: 5, direction: 4, map: 3, 'find you': 5, 'get there': 4, 'how do i get': 4, neighborhood: 3, downtown: 2, nearby: 1 } },
    { id: 'parking', terms: { parking: 6, park: 4, car: 2, garage: 4, 'parking lot': 7, lot: 2, 'ev charger': 5, charger: 3, charging: 3, bike: 4, bicycle: 4, bus: 4, transit: 4, train: 3, 'public transport': 5, 'public transportation': 5 } },
    { id: 'prices', terms: { price: 5, prices: 5, pricing: 5, cost: 5, costs: 5, 'how much': 6, fee: 4, fees: 4, rate: 2, rates: 3, charge: 3, expensive: 4, cheap: 4, affordable: 3, 'self pay': 5, quote: 3, estimate: 3, 'price list': 7, dollars: 3 } },
    { id: 'insurance', terms: { insurance: 5, insurances: 5, insured: 4, insurer: 4, ppo: 6, hmo: 6, dmo: 6, coverage: 4, covered: 3, cover: 2, carrier: 3, 'in network': 6, 'out of network': 6, network: 3, benefits: 3, medicaid: 5, 'medi cal': 5, medicare: 5, 'denti cal': 5, claim: 3, claims: 3, deductible: 5, copay: 5, 'co pay': 5, delta: 4, cigna: 5, aetna: 5, metlife: 5, guardian: 4, humana: 5, 'united concordia': 6, 'blue cross': 5, 'blue shield': 5 } },
    { id: 'payment', terms: { 'payment plan': 7, 'payment plans': 7, financing: 6, finance: 5, installment: 5, installments: 5, monthly: 3, 'pay over time': 7, 'pay monthly': 7, afford: 3, membership: 6, 'bay smile': 6, 'no insurance': 8, 'without insurance': 8, 'dont have insurance': 8, 'not insured': 8, uninsured: 8, pay: 2, payment: 3, 'credit card': 5, card: 2, cash: 4, 'apple pay': 6, 'google pay': 6, hsa: 4, fsa: 4, discount: 4, discounts: 4 } },
    { id: 'new_patient', terms: { 'new patient': 6, 'new patients': 6, 'accepting new': 7, 'taking new': 7, 'first visit': 6, 'first appointment': 6, 'first time': 3, bring: 3, 'what to bring': 7, 'what should i bring': 7, forms: 4, form: 2, paperwork: 5, intake: 4, register: 3, 'sign up': 3, 'new here': 5 } },
    { id: 'kids', terms: { kid: 5, kids: 5, child: 5, children: 5, son: 4, daughter: 4, baby: 4, toddler: 5, infant: 5, teen: 3, teenager: 3, family: 3, pediatric: 5, paediatric: 5, 'how old': 3, age: 2, 'first tooth': 6, 'little one': 5, boy: 3, girl: 3, sibling: 4, siblings: 4 } },
    { id: 'services', terms: { services: 6, service: 5, treatments: 5, treatment: 3, 'what do you do': 6, 'what do you offer': 7, offer: 2, procedures: 4, procedure: 3, 'do you do': 2, 'do you offer': 2, 'what can you do': 5 } },
    { id: 'team', terms: { dentist: 3, dentists: 3, doctor: 3, doctors: 3, dr: 3, team: 5, staff: 4, 'who will i see': 7, hygienist: 4, okafor: 6, reyes: 6, sato: 6, mercer: 6, maya: 4, daniel: 4, hana: 4, leo: 4, ivy: 4, qualified: 3, experience: 2, experienced: 3, female: 2, male: 2 } },
    { id: 'anxiety', terms: { nervous: 5, anxious: 5, anxiety: 5, scared: 5, afraid: 5, fear: 4, phobia: 6, 'dental anxiety': 7, sedation: 6, sedate: 5, sedated: 5, 'laughing gas': 7, nitrous: 6, relax: 3, relaxing: 3, gentle: 3, 'hate the dentist': 6, 'hate dentists': 6, numb: 2, 'does it hurt': 5, 'will it hurt': 5, painful: 3, comfortable: 3 } },
    { id: 'contact', terms: { phone: 4, 'phone number': 6, number: 2, call: 3, email: 5, 'e mail': 5, contact: 4, 'contact details': 6, reach: 2, text: 3, 'text you': 5, sms: 4, fax: 4 } },
    { id: 'accessibility', terms: { wheelchair: 6, accessible: 5, accessibility: 6, stairs: 4, steps: 2, elevator: 5, lift: 2, 'step free': 6, ramp: 4, disability: 5, disabled: 4, mobility: 5, walker: 3, 'service animal': 6, 'service dog': 6, deaf: 4, hearing: 3 } },
    { id: 'languages', terms: { spanish: 6, espanol: 6, language: 5, languages: 5, speak: 2, translator: 5, interpreter: 6, mandarin: 5, cantonese: 5, japanese: 5, vietnamese: 5, tagalog: 5, habla: 6, hablan: 6 } },
    { id: 'safety', terms: { sterilize: 6, sterilization: 6, sterilized: 6, 'infection control': 7, covid: 5, mask: 3, masks: 3, safety: 4, safe: 2, radiation: 5, 'x ray': 3, xray: 3, 'x rays': 3, xrays: 3, mercury: 5, amalgam: 5, 'metal free': 5, pregnant: 5, pregnancy: 5 } },
    { id: 'thanks', terms: { thanks: 4, thank: 4, 'thank you': 5, thx: 4, ty: 3, cheers: 3, appreciate: 4, appreciated: 4, 'very helpful': 5, helpful: 2 } },
    { id: 'goodbye', terms: { bye: 4, goodbye: 5, 'see you': 3, 'thats all': 5, 'that is all': 5, 'have a good': 3, 'good night': 4 } },
    { id: 'greeting', terms: { hi: 2, hello: 2, hey: 2, hiya: 2, howdy: 2, 'good morning': 2, 'good afternoon': 2, 'good evening': 2, greetings: 2, yo: 1 } }
  ];

  /* Pre-compile keyword tables once. */
  var VOCAB = Object.create(null);
  COMMON.forEach(function (w) { VOCAB[stem(w)] = true; });

  function compileTerms(terms) {
    var byPhrase = {};
    Object.keys(terms).forEach(function (k) {
      var toks = normalize(k).split(' ').map(stem);
      toks.forEach(function (t) { VOCAB[t] = true; });
      var phrase = ' ' + toks.join(' ') + ' ';
      // "appointment" and "appointments" stem to the same term: count it once.
      if (!byPhrase[phrase] || byPhrase[phrase].weight < terms[k]) byPhrase[phrase] = { words: toks, phrase: phrase, weight: terms[k] };
    });
    return Object.keys(byPhrase).map(function (p) { return byPhrase[p]; });
  }
  INTENTS.forEach(function (it) { it.compiled = compileTerms(it.terms); });
  SERVICES.forEach(function (s) { s.compiled = compileTerms(s.keys); });
  TEAM.forEach(function (m) { VOCAB[m.key] = true; });
  DAY_NAMES.forEach(function (d) { VOCAB[stem(d.toLowerCase())] = true; });

  /* Score an analyzed message against a compiled term list. */
  function scoreTerms(an, compiled) {
    var score = 0, hits = [];
    for (var i = 0; i < compiled.length; i++) {
      var t = compiled[i];
      if (t.words.length > 1 || t.words[0].length < 3) {
        if (an.padded.indexOf(t.phrase) !== -1) { score += t.weight; hits.push(t.phrase.trim()); }
        continue;
      }
      var kw = t.words[0], matched = false;
      for (var j = 0; j < an.tokens.length; j++) {
        var tok = an.tokens[j];
        if (tok === kw) { score += t.weight; hits.push(kw); matched = true; break; }
      }
      if (matched) continue;
      var lim = fuzzyLimit(kw.length);
      if (!lim) continue;
      for (j = 0; j < an.tokens.length; j++) {
        tok = an.tokens[j];
        if (VOCAB[tok] || tok.length < 5 || /\d/.test(tok)) continue; // known words are never "typos"
        if (editDistance(tok, kw, lim) <= lim) { score += t.weight * 0.75; hits.push('~' + kw); break; }
      }
    }
    return { score: score, hits: hits };
  }

  function classify(an) {
    var results = INTENTS.map(function (it, idx) {
      var r = scoreTerms(an, it.compiled);
      return { id: it.id, score: r.score, hits: r.hits, order: idx };
    }).filter(function (r) { return r.score > 0; });
    results.sort(function (a, b) { return b.score - a.score || a.order - b.order; });
    return results;
  }

  function matchService(an) {
    var best = null;
    SERVICES.forEach(function (s, idx) {
      var r = scoreTerms(an, s.compiled);
      if (r.score > 0 && (!best || r.score > best.score)) best = { service: s, score: r.score, order: idx };
    });
    return best && best.score >= 3 ? best : null;
  }

  function scoreOf(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i].score;
    return 0;
  }

  /* ------------------------------------------------------------------ *
   * 4. Time helpers (always in the clinic's own time zone).
   * ------------------------------------------------------------------ */
  var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  function clinicParts(now) {
    var fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: CLINIC.timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
      weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'
    });
    var p = {};
    fmt.formatToParts(now).forEach(function (x) { p[x.type] = x.value; });
    return { y: +p.year, m: +p.month, d: +p.day, dow: WD[p.weekday], minutes: (+p.hour % 24) * 60 + (+p.minute) };
  }

  function fmtTime(mins) {
    var h = Math.floor(mins / 60), m = mins % 60, ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + (m < 10 ? '0' : '') + m + ' ' + ap;
  }

  function hoursLine(dow) {
    var h = CLINIC.hours[dow];
    return h ? fmtTime(h[0]) + ' to ' + fmtTime(h[1]) : 'Closed';
  }

  /* A calendar date in clinic-local terms, represented as a UTC midnight. */
  function dayFromParts(p, offset) { return new Date(Date.UTC(p.y, p.m - 1, p.d + (offset || 0))); }
  function dowOf(date) { return date.getUTCDay(); }
  function labelDate(date, opts) {
    return date.toLocaleDateString('en-US', Object.assign({ timeZone: 'UTC' }, opts || { weekday: 'long', month: 'short', day: 'numeric' }));
  }

  function openStatus(now) {
    var p = clinicParts(now || new Date());
    var today = CLINIC.hours[p.dow];
    if (today && p.minutes >= today[0] && p.minutes < today[1]) {
      return { open: true, text: 'We’re **open right now**, until ' + fmtTime(today[1]) + ' today.', dow: p.dow };
    }
    if (today && p.minutes < today[0]) {
      return { open: false, text: 'We’re closed right now and **open today at ' + fmtTime(today[0]) + '**.', dow: p.dow };
    }
    for (var i = 1; i <= 7; i++) {
      var dow = (p.dow + i) % 7;
      if (CLINIC.hours[dow]) {
        var when = i === 1 ? 'tomorrow' : DAY_NAMES[dow];
        return { open: false, text: 'We’re closed right now and reopen **' + when + ' at ' + fmtTime(CLINIC.hours[dow][0]) + '**.', dow: p.dow };
      }
    }
    return { open: false, text: '', dow: p.dow };
  }

  function nextOpenDays(now, count) {
    var p = clinicParts(now), out = [];
    var startOffset = (CLINIC.hours[p.dow] && p.minutes < CLINIC.hours[p.dow][1] - 60) ? 0 : 1;
    for (var i = startOffset; out.length < count && i < 14; i++) {
      var d = dayFromParts(p, i);
      if (CLINIC.hours[dowOf(d)]) out.push(d);
    }
    return out;
  }

  /* ------------------------------------------------------------------ *
   * 5. Answers.
   * ------------------------------------------------------------------ */
  function tel() { return '[' + CLINIC.phone + '](' + CLINIC.phoneHref + ')'; }
  function mail() { return '[' + CLINIC.email + '](mailto:' + CLINIC.email + ')'; }

  function hoursTable() {
    return [
      '- **Monday to Thursday:** 8:00 AM to 6:00 PM',
      '- **Friday:** 8:00 AM to 3:00 PM',
      '- **Saturday:** 9:00 AM to 1:00 PM',
      '- **Sunday:** Closed'
    ].join('\n');
  }

  function mentionedDay(an) {
    for (var i = 0; i < 7; i++) {
      var n = DAY_NAMES[i].toLowerCase();
      if (an.tokens.indexOf(stem(n)) !== -1 || an.tokens.indexOf(n.slice(0, 3)) !== -1) return i;
    }
    if (an.tokens.indexOf('today') !== -1) return 'today';
    if (an.tokens.indexOf('tomorrow') !== -1) return 'tomorrow';
    return null;
  }

  var ANSWERS = {
    hours: function (ctx) {
      var st = openStatus(ctx.now);
      if (/\b(holiday|holidays|christmas|xmas|thanksgiving|new years?|easter|july 4|fourth of july|memorial day|labor day)\b/.test(ctx.an.norm)) {
        return { text: 'We\u2019re closed on major holidays: **New Year\u2019s Day, Memorial Day, July 4th, Labor Day, Thanksgiving and Christmas Day**, and we close at 1:00 PM on Christmas Eve and New Year\u2019s Eve. Otherwise it\u2019s our usual hours.\n\nExisting patients can reach our on-call line on [' + CLINIC.afterHours + '](' + CLINIC.afterHoursHref + ') over the holidays.',
          chips: ['Opening hours', 'Book an appointment', 'Emergency'] };
      }
      var day = mentionedDay(ctx.an);
      if (day === 'today' || day === 'tomorrow') {
        var dow = (clinicParts(ctx.now).dow + (day === 'tomorrow' ? 1 : 0)) % 7;
        var h = CLINIC.hours[dow];
        return { text: (h ? (day === 'today' ? 'Today' : 'Tomorrow') + ' (' + DAY_NAMES[dow] + ') we’re open **' + hoursLine(dow) + '**.' : 'We’re closed ' + day + ' (' + DAY_NAMES[dow] + ').') + ' ' + st.text,
          chips: ['Book an appointment', 'Where are you?', 'Emergency'] };
      }
      if (typeof day === 'number') {
        var hh = CLINIC.hours[day];
        return { text: hh ? 'On **' + DAY_NAMES[day] + 's** we’re open **' + hoursLine(day) + '**.' + (day === 6 ? ' Saturday mornings fill up quickly, so booking ahead helps.' : '')
          : 'We’re **closed on Sundays**, sorry! We’re open Saturday 9:00 AM to 1:00 PM and from 8:00 AM on Monday.\n\nIf it’s urgent, existing patients can call our after-hours line at [' + CLINIC.afterHours + '](' + CLINIC.afterHoursHref + ').',
          chips: ['Book an appointment', 'Opening hours', 'Emergency'] };
      }
      return { text: 'Here are our opening hours (Pacific time):\n\n' + hoursTable() + '\n\n' + st.text + ' Existing patients can reach our after-hours line on [' + CLINIC.afterHours + '](' + CLINIC.afterHoursHref + ').',
        chips: ['Book an appointment', 'Where are you?', 'Parking'] };
    },
    location: function () {
      return { text: 'You’ll find us at **' + CLINIC.street + ', ' + CLINIC.city + '**, the pale blue building across from Gull Street Park, on the ground floor.\n\nThere’s free patient parking behind the building, and the 14 bus stops a minute away. [See the map](#visit)',
        chips: ['Parking', 'Opening hours', 'Book an appointment'] };
    },
    parking: function () {
      return { text: 'Parking is easy:\n\n- **Free patient lot** behind the building, entered from Gull Street (12 spaces, 2 with EV chargers)\n- **Street parking** on Harbor Lane, 2 hours free\n- **Bike rack** right by the front door\n- **Bus:** the 14 line stops at Harbor & 3rd, about a minute’s walk',
        chips: ['Where are you?', 'Opening hours', 'Accessibility'] };
    },
    prices: function (ctx) {
      var sm = ctx.service;
      if (sm) {
        var s = sm.service;
        return { text: '**' + s.name + ':** ' + s.price + '.\n\n' + s.blurb + '\n\nMost PPO insurance plans cover part of this, and we’ll check your benefits for free before your visit.',
          chips: ['Book ' + bookLabel(s), 'Insurance', 'Payment plans'] };
      }
      return { text: 'Here are our most-asked-about self-pay prices:\n\n- **Checkup & cleaning:** $129\n- **New-patient visit** (exam, x-rays, cleaning): $189\n- **Kids’ checkup** (under 14): $89\n- **Emergency exam:** $79\n- **Tooth-colored filling:** from $165\n- **Whitening:** $349 in-office, $199 take-home\n\nNo insurance? Our **Bay Smile membership** is $29/month and covers two cleanings a year, x-rays and 15% off treatment. [Full price list](#prices)',
        chips: ['Insurance', 'Payment plans', 'Book an appointment'] };
    },
    insurance: function () {
      return { text: 'Yes, we work with most dental insurance:\n\n- **In-network with most major PPO plans.** We file the claims for you\n- **Out-of-network PPO?** We still submit claims, and you’re usually reimbursed directly\n- **State children’s dental program** is accepted for patients under 18\n- We don’t currently accept **HMO/DMO** plans\n\nSend your carrier and member ID before your visit and Ivy, our patient coordinator, will run a **free benefits check** so there are no surprises.',
        chips: ['Book an appointment', 'No insurance?', 'Prices'] };
    },
    payment: function () {
      return { text: 'We keep paying simple:\n\n- **Cards, cash, Apple Pay & Google Pay** are all accepted\n- **HSA/FSA cards** work for nearly everything we do\n- **Bay Smile membership** (no insurance needed): **$29/month** for adults, **$19/month** for kids. It covers two cleanings and exams a year, x-rays, one emergency exam and 15% off treatment\n- **0% payment plans** on treatment over $500, split over 6 or 12 months (subject to approval)',
        chips: ['Prices', 'Insurance', 'Book an appointment'] };
    },
    cancellation: function () {
      return { text: 'Plans change, no problem. Our policy:\n\n- Please give us **24 hours’ notice** to cancel or reschedule\n- Late cancellations and no-shows carry a **$40 fee** (we waive the first one)\n- Running more than 15 minutes late? Call ahead and we’ll do our best, but we may need to rebook\n\nTo change an existing appointment, call or text ' + tel() + ', or I can pass a message to the front desk.',
        chips: ['Talk to a person', 'Book a new time', 'Opening hours'] };
    },
    new_patient: function () {
      return { text: 'Yes, **we’re welcoming new patients**, including whole families.\n\nYour first visit takes 60 to 75 minutes: a full exam, digital x-rays, a cleaning and time to talk through any questions. It’s **$189 self-pay**, or often fully covered by PPO insurance.\n\nPlease bring:\n- A photo ID\n- Your insurance card (if you have one)\n- A list of any medications\n\nWe’ll text you a short online form after booking, so no clipboard in the waiting room.',
        chips: ['Book an appointment', 'Insurance', 'Where are you?'] };
    },
    kids: function () {
      return { text: 'We love seeing kids! **Dr. Hana Sato** leads our children’s dentistry.\n\n- First visit by the **first tooth or first birthday**, whichever comes first\n- Kids’ checkup & cleaning: **$89** (under 14), with sealants and fluoride available\n- Parents are always welcome in the room, and there are ceiling screens for cartoons\n- Booking siblings? We’ll put them **back-to-back** so it’s one trip',
        chips: ["Book a kids' visit", 'Insurance', 'Opening hours'] };
    },
    services: function () {
      return { text: 'We’re a full family practice. The main things we do:\n\n- **Checkups, cleanings & gum care** for all ages\n- **Children’s dentistry** with Dr. Sato\n- **Fillings, crowns, root canals & extractions**\n- **Whitening, veneers & clear aligners**\n- **Implants & dentures**\n- **Same-day emergency care** on weekdays\n\nAsk me about any of these for details and prices. [See all services](#care)',
        chips: ['Prices', 'Teeth whitening', 'Clear aligners', 'Book an appointment'] };
    },
    service_detail: function (ctx) {
      var s = ctx.service.service;
      return { text: '**' + s.name + '**: ' + s.blurb + '\n\nPrice: ' + s.price + '.',
        chips: ['Book ' + bookLabel(s), 'Insurance', 'Payment plans'] };
    },
    team: function (ctx) {
      for (var i = 0; i < TEAM.length; i++) {
        if (ctx.an.tokens.indexOf(TEAM[i].key) !== -1) {
          var m = TEAM[i];
          return { text: '**' + m.name + '**, ' + m.role + '. ' + m.note, chips: ['Meet the team', 'Book an appointment'] };
        }
      }
      return { text: 'Meet the team:\n\n' + TEAM.map(function (m) { return '- **' + m.name + '**, ' + m.role.toLowerCase(); }).join('\n') +
        '\n\nIvy, our patient coordinator, handles insurance and scheduling. [Meet everyone](#people)',
        chips: ['Book an appointment', 'Kids', 'Nervous about the dentist'] };
    },
    anxiety: function () {
      return { text: 'You’re in good company. Lots of our patients felt the same way at first. We go at your pace:\n\n- **Explain-first appointments:** nothing happens without a heads-up\n- A **stop signal** you can use at any time\n- Noise-cancelling headphones, weighted blankets and numbing gel before any injection\n- **Laughing gas** (nitrous oxide, $65) or **oral sedation** for longer treatments\n\nJust mention it when you book and we’ll allow extra time.',
        chips: ['Book an appointment', 'Meet the team', 'Prices'] };
    },
    contact: function () {
      return { text: 'You can reach the front desk by:\n\n- **Phone or text:** ' + tel() + '\n- **Email:** ' + mail() + '\n- **After hours** (existing patients): [' + CLINIC.afterHours + '](' + CLINIC.afterHoursHref + ')\n\nWe reply to messages within one business hour while we’re open.',
        chips: ['Talk to a person', 'Opening hours', 'Book an appointment'] };
    },
    accessibility: function () {
      return { text: 'Our clinic is fully **step-free**: ground-floor entrance, wide doors, an accessible restroom and two accessible parking spaces by the door. Service animals are welcome. If you need extra time, a quieter appointment or any other adjustment, just tell us when you book.',
        chips: ['Parking', 'Book an appointment'] };
    },
    languages: function () {
      return { text: 'We speak **English and Spanish** (Dr. Reyes and our front desk), and Dr. Sato speaks **Japanese**. For any other language we can arrange a free phone interpreter. Just let us know when you book.',
        chips: ['Book an appointment', 'Meet the team'] };
    },
    safety: function () {
      return { text: 'Safety is non-negotiable here:\n\n- Hospital-grade sterilization, with every instrument pouch tracked\n- **Low-dose digital x-rays**, only when clinically needed\n- **Mercury-free**, tooth-colored fillings\n- Pregnant? Routine cleanings are safe and recommended. Just let us know so we can plan around x-rays',
        chips: ['Services', 'Book an appointment'] };
    },
    bot: function () {
      return { text: 'I’m **Wren**, Kestrel Bay Dental’s virtual assistant. Right now I’m running in **demo mode**, so my answers come from a scripted knowledge base.\n\nIn the live version I’d be connected to an AI model (like Claude) through the clinic’s own API key, grounded in the clinic’s real information and able to hand you over to a real person whenever you like.',
        chips: ['Book an appointment', 'Talk to a person', 'Prices'] };
    },
    thanks: function () {
      return { text: 'You’re very welcome! Is there anything else I can help with?', chips: DEFAULT_CHIPS };
    },
    goodbye: function () {
      return { text: 'Thanks for stopping by, and take care of that smile! If anything comes up, I’m right here. You can also call us on ' + tel() + '.', chips: ['Book an appointment', 'Opening hours'] };
    },
    greeting: function () {
      return { text: 'Hi there! How can I help today? I can book a visit or answer questions about hours, prices and insurance.', chips: DEFAULT_CHIPS };
    }
  };

  function emergencyAnswer(ctx) {
    var st = openStatus(ctx.now);
    return {
      text: 'I’m sorry you’re dealing with that. Here’s the fastest way to get help:\n\n' +
        '- **Call us now on ' + tel() + '.** We hold **same-day emergency slots** every weekday morning\n' +
        '- **After hours:** our on-call line is [' + CLINIC.afterHours + '](' + CLINIC.afterHoursHref + ') (existing patients)\n' +
        '- An emergency exam is **$79**, including an x-ray\n\n' +
        st.text + '\n\nIf you have **swelling that affects your breathing or swallowing, a high fever, or a serious injury**, call **911** or go to the nearest emergency room right away.\n\nWould you like me to request an emergency visit?',
      chips: ['Yes, book an emergency visit', 'Opening hours', 'Where are you?'],
      offer: { type: 'booking', service: 'emergency' }
    };
  }

  function bookLabel(s) {
    var map = { cleaning: 'a cleaning', 'new': 'a new-patient visit', emergency: 'an emergency visit', kids: "a kids' visit", whitening: 'whitening', aligners: 'an aligners consult' };
    return map[s.id] || 'a consultation';
  }

  /* ------------------------------------------------------------------ *
   * 6. Booking & hand-off flows (state lives in message meta).
   * ------------------------------------------------------------------ */
  var EXIT_RE = /^(cancel|stop|quit|exit|never ?mind|forget (it|that)|no thanks|no thank you|start over|restart|not now|abort)\b/;
  var YES_RE = /^(y|yes|yeah|yep|yup|sure|ok|okay|please|yes please|sounds good|go ahead|do it|correct|confirm|send|send it|book it|perfect|great|absolutely|definitely|thats right|that is right|looks good|all good)\b/;
  var NO_RE = /^(n|no|nope|nah|not really|no thanks|no thank you)\b/;
  var QUESTION_RE = /\?|^(what|whats|when|where|wheres|how|hows|why|who|do|does|can|could|is|are|will|would|should|which)\b/;

  function looksLikeQuestion(an) { return QUESTION_RE.test(an.raw.trim().toLowerCase()) || QUESTION_RE.test(an.norm); }

  function serviceChoice(an) {
    var n = an.norm;
    if (/^something else|^other\b|^not sure|^none of (these|those)/.test(n)) return { id: 'other', name: 'Something else' };
    if (/\b(tooth )?pain\b|\bemergenc|\burgent|\bhurt|\bbroken|\bswell/.test(n)) return findService('emergency');
    if (/\bnew patient\b|\bfirst (visit|time|appointment)\b/.test(n)) return findService('new');
    var m = matchService(an);
    return m ? m.service : null;
  }

  function findService(id) {
    for (var i = 0; i < SERVICES.length; i++) if (SERVICES[i].id === id) return SERVICES[i];
    return null;
  }

  /* Parse a preferred day. Returns {label, iso?, flexible?} or {error}. */
  function parseDay(an, now) {
    var n = an.norm, p = clinicParts(now), date = null, flexible = false, label;
    var timePref = /\bmorning|\d ?am\b|\bearly\b/.test(n) ? 'morning' : /\bafternoon|\d ?pm\b|\bafter work|\bevening|\blate\b/.test(n) ? 'afternoon' : null;

    if (/\b(asap|earliest|soonest|first available|next available|any ?day|any time|anytime|whenever|doesnt matter|dont mind|flexible|this week|as soon as)\b/.test(n)) {
      flexible = true; label = 'Earliest available';
    } else if (/\bnext week\b/.test(n)) {
      flexible = true; label = 'Any day next week';
    }

    if (!flexible) {
      // explicit dates: 12/20, 12-20, dec 20, december 20th, 20 dec, the 20th
      var m = an.raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
      var month = null, day = null;
      if (m) { month = +m[1]; day = +m[2]; }
      if (!month) {
        var mm = n.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]* (\d{1,2})(?:st|nd|rd|th)?\b/) ||
                 n.match(/\b(\d{1,2})(?:st|nd|rd|th)? (?:of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/);
        if (mm) {
          var mon = isNaN(+mm[1]) ? mm[1] : mm[2];
          day = isNaN(+mm[1]) ? +mm[2] : +mm[1];
          month = MONTHS.indexOf(mon.slice(0, 3)) + 1;
        }
      }
      if (!month) {
        var th = n.match(/\bthe (\d{1,2})(?:st|nd|rd|th)?\b/);
        if (th) { day = +th[1]; month = p.m + (day < p.d ? 1 : 0); }
      }
      if (month && day && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        var y = p.y;
        date = new Date(Date.UTC(y, month - 1, day));
        if (date < dayFromParts(p, 0)) date = new Date(Date.UTC(y + 1, month - 1, day));
        if (date.getUTCMonth() !== month - 1) return { error: 'invalid' };
      }
    }

    if (!flexible && !date) {
      if (/\btoday\b|\btonight\b/.test(n)) date = dayFromParts(p, 0);
      else if (/\b(tomorrow|tmrw|tmr|tomorow|tommorow|tommorrow)\b/.test(n)) date = dayFromParts(p, 1);
      else {
        var target = null;
        var abbr = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, weds: 3, wensday: 3, wenesday: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6 };
        var words = an.norm.split(' ');
        words.forEach(function (w) {
          if (target !== null) return;
          if (abbr.hasOwnProperty(w)) { target = abbr[w]; return; }
          for (var i = 0; i < 7; i++) {
            var full = DAY_NAMES[i].toLowerCase();
            if (w === full || w === full + 's') { target = i; return; }
          }
        });
        if (target === null) {
          words.forEach(function (w) {
            if (target !== null || w.length < 6) return;
            for (var i = 0; i < 7; i++) {
              if (editDistance(w, DAY_NAMES[i].toLowerCase(), 1) <= 1) { target = i; return; }
            }
          });
        }
        if (target !== null) {
          var offset = (target - p.dow + 7) % 7;
          // "Tuesday" said on a Tuesday usually means next week, unless they say "this Tuesday".
          if (offset === 0 && (!/\bthis\b/.test(n) || !CLINIC.hours[target] || p.minutes >= CLINIC.hours[target][1] - 60)) offset = 7;
          date = dayFromParts(p, offset);
        }
      }
    }

    if (flexible) return { label: label + (timePref ? ', ' + timePref + 's' : ''), flexible: true, timePref: timePref };
    if (!date) return null;

    var dow = dowOf(date);
    var isToday = +date === +dayFromParts(p, 0);
    if (!CLINIC.hours[dow]) return { error: 'closed', dow: dow, date: date };
    if (isToday && p.minutes >= CLINIC.hours[dow][1] - 60) return { error: 'too-late' };
    if ((date - dayFromParts(p, 0)) / 864e5 > 120) return { error: 'too-far' };
    if (dow === 6 && timePref === 'afternoon') return { error: 'sat-afternoon', date: date };
    return { label: labelDate(date) + (isToday ? ' (today)' : '') + (timePref ? ', ' + timePref : ''), iso: date.toISOString().slice(0, 10), timePref: timePref };
  }

  function dayChips(now) {
    var p = clinicParts(now);
    var chips = nextOpenDays(now, 4).map(function (d) {
      var diff = Math.round((d - dayFromParts(p, 0)) / 864e5);
      return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : labelDate(d, { weekday: 'short', month: 'short', day: 'numeric' });
    });
    chips.push('Earliest available');
    return chips;
  }

  var NAME_STOP = /^(yes|no|ok|okay|sure|hi|hello|hey|thanks|thank you|maybe|idk|dunno|what|why|test|asdf|none|nothing|na|n a)$/;
  // Words that appear in sentences but not in names ("Book an appointment", "Tell me about aligners").
  var NOT_NAME_WORDS = { a: 1, an: 1, the: 1, me: 1, my: 1, i: 1, you: 1, your: 1, we: 1, is: 1, are: 1, am: 1, it: 1, its: 1, to: 1, for: 1, of: 1, about: 1, with: 1, and: 1, or: 1, on: 1, in: 1, at: 1, how: 1, what: 1, when: 1, where: 1, why: 1, can: 1, do: 1, does: 1, please: 1, book: 1, booking: 1, appointment: 1, tell: 1, want: 1, need: 1, like: 1, have: 1, this: 1, that: 1, not: 1, no: 1, yes: 1 };

  function parseName(raw) {
    var s = String(raw).trim()
      .replace(/^(hi|hello|hey)[,!. ]+/i, '')
      .replace(/^(my name is|my names|my name's|name is|name:|i am|i['\u2019]m|im|it['\u2019]s|its|it is|this is|call me|you can call me)\s+/i, '')
      .replace(/[.!]+$/, '').replace(/\s+/g, ' ').trim();
    if (/[@\d]/.test(s)) return { error: 'contact' };
    if (s.length < 2 || s.length > 60 || NAME_STOP.test(s.toLowerCase())) return { error: 'invalid' };
    if (!/^[\p{L}][\p{L}'’.\- ]*[\p{L}.]$/u.test(s)) return { error: 'invalid' };
    if (s.split(' ').length > 5) return { error: 'invalid' };
    var words = s.toLowerCase().replace(/[.\u2019']/g, '').split(/[\s-]+/);
    for (var w = 0; w < words.length; w++) if (NOT_NAME_WORDS[words[w]]) return { error: 'sentence' };
    if (s === s.toLowerCase() || s === s.toUpperCase()) {
      s = s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, function (m, a, b) { return a + b.toUpperCase(); });
    }
    return { name: s, first: s.split(' ')[0] };
  }

  function parseContact(raw) {
    var s = String(raw).trim(), out = {};
    var emailTok = (s.match(/\S*@\S*/) || [null])[0];
    if (emailTok) {
      var e = emailTok.replace(/^[<(\["']+|[>)\]"',.;:!?]+$/g, '');
      if (/^[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}$/.test(e) && !/\.\./.test(e)) out.email = e.toLowerCase();
      else return { error: 'email', value: e };
    }
    var rest = emailTok ? s.replace(emailTok, ' ') : s;
    var digits = rest.replace(/[^\d+]/g, '');
    var plain = digits.replace(/\+/g, '');
    if (plain.length) {
      if (/[a-z]{3,}/i.test(rest.replace(/\b(phone|cell|mobile|number|or|and|text|call|me|at|on|is|my|its|tel)\b/gi, ''))) {
        if (!out.email && plain.length < 7) return { error: 'unclear' };
      }
      if (plain.length === 10 || (plain.length === 11 && plain[0] === '1')) {
        var d = plain.slice(-10);
        out.phone = '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
      } else if (digits[0] === '+' && plain.length >= 8 && plain.length <= 15) {
        out.phone = '+' + plain;
      } else if (!out.email) {
        return { error: plain.length < 10 ? 'phone-short' : 'phone-long' };
      }
    }
    if (!out.email && !out.phone) return { error: 'missing' };
    return out;
  }

  function contactLabel(c) { return [c.email, c.phone].filter(Boolean).join(' / '); }

  function refCode(data) {
    var s = JSON.stringify(data), h = 7;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return 'KB-' + (1000 + (h % 9000));
  }

  /* Prompts for each booking step. */
  function bookingPrompt(step, st, ctx) {
    var d = st.data;
    switch (step) {
      case 'service':
        return { text: 'I’d be happy to help you book. **What’s the visit for?**', chips: BOOKING_CHIPS };
      case 'day':
        return { text: (d.service ? (d.service.id === 'other' ? 'Got it. ' : 'Great, **' + d.service.name.toLowerCase() + '** it is. ') : '') + '**What day works best for you?** You can also say something like “Tuesday morning”.',
          chips: dayChips(ctx.now) };
      case 'name':
        return { text: (d.day ? 'Noted: **' + d.day.label + '**. ' : '') + 'And **what name should I put the request under?**', chips: [] };
      case 'contact':
        return { text: 'Thanks, ' + d.name.first + '! **What’s the best email or phone number** for the team to confirm your time?', chips: [] };
      case 'confirm':
        return { text: 'Here’s your request. Does everything look right?\n\n' +
          '- **Visit:** ' + serviceLabel(d.service) + '\n' +
          '- **Preferred day:** ' + d.day.label + '\n' +
          '- **Name:** ' + d.name.full + '\n' +
          '- **Contact:** ' + contactLabel(d.contact),
          chips: ['Yes, send it', 'Change something', 'Cancel'] };
      case 'change':
        return { text: 'Sure. **What would you like to change?**', chips: ['Visit type', 'Day', 'Name', 'Contact details'] };
    }
    return { text: '', chips: [] };
  }

  var BOOKING_ORDER = ['service', 'day', 'name', 'contact', 'confirm'];

  function nextStep(st) {
    if (st.returnToConfirm) return 'confirm';
    for (var i = 0; i < BOOKING_ORDER.length; i++) {
      var k = BOOKING_ORDER[i];
      if (k === 'confirm') return 'confirm';
      if (!st.data[k]) return k;
    }
    return 'confirm';
  }

  function goTo(step, st, ctx, prefix) {
    st.step = step;
    var pr = bookingPrompt(step, st, ctx);
    return { text: (prefix ? prefix + '\n\n' : '') + pr.text, chips: pr.chips, flow: st, intent: 'booking:' + step };
  }

  function serviceData(s) { return { id: s.id, name: s.name }; }
  function serviceLabel(svc) { return svc.detail ? 'Other: \u201c' + svc.detail + '\u201d' : svc.name; }

  function startBooking(ctx, preset) {
    var st = { flow: 'booking', step: 'service', data: {} };
    var svc = preset ? findService(preset) : (ctx.an ? serviceChoice(ctx.an) : null);
    if (svc && svc.id !== 'other') st.data.service = serviceData(svc);
    var intro = null;
    if (ctx.an && !preset) {
      var day = parseDay(ctx.an, ctx.now);
      if (day && !day.error) st.data.day = day;
      if (day && day.error === 'closed') intro = 'Just so you know, we’re **closed on Sundays**.';
      else if (day && day.iso && !st.data.service) {
        var dw = new Date(day.iso + 'T00:00:00Z').getUTCDay();
        if (/\(today\)/.test(day.label)) intro = 'We\u2019re open today until **' + fmtTime(CLINIC.hours[dw][1]) + '**.';
        else if (looksLikeQuestion(ctx.an)) intro = 'Yes, we\u2019re open on ' + DAY_NAMES[dw] + 's, **' + hoursLine(dw) + '**.';
        else intro = 'Good news: we\u2019re open **' + day.label.replace(/,\s(morning|afternoon)$/, '') + '**, ' + hoursLine(dw) + '.';
      }
    }
    if (st.data.service && st.data.service.id === 'emergency') {
      intro = 'Let’s get you seen quickly. I’ll request our **next same-day emergency slot**. If you’re in severe pain right now, calling ' + tel() + ' is fastest.';
    }
    if (st.data.service && st.data.service.id === 'emergency' && !st.data.day) {
      st.data.day = { label: 'Earliest emergency slot', flexible: true };
    }
    return goTo(nextStep(st), st, ctx, intro);
  }

  /* Answer an off-topic question mid-flow, then steer back. */
  function interruption(ctx, st, cls) {
    var ans = answerFor(ctx, cls);
    if (!ans && ctx.service) { ans = ANSWERS.service_detail(ctx); ans.intent = 'service:' + ctx.service.service.id; }
    if (!ans) return null;
    var pr = bookingPrompt(st.step, st, ctx);
    var back = st.flow === 'booking' ? '**Back to your booking:** ' : '**Back to your message for the team:** ';
    var prompt = st.flow === 'booking' ? pr.text.replace(/^(Great, \*\*.*?\*\* it is\. |Got it\. |Noted: \*\*.*?\*\*\. )/, '') : handoffPrompt(st.step, st).text;
    return { text: ans.text + '\n\n' + back + prompt, chips: st.flow === 'booking' ? pr.chips : [], flow: st, intent: (ans.intent || 'answer') + '+resume' };
  }

  function strongOther(cls, exclude) {
    var top = cls[0];
    if (!top || top.score < 3) return null;
    if (exclude.indexOf(top.id) !== -1 || CONVERSATIONAL[top.id]) return null;
    return top;
  }

  function continueBooking(ctx, st) {
    var an = ctx.an, cls = ctx.cls, d = st.data;

    switch (st.step) {
      case 'service': {
        var svc = serviceChoice(an);
        if (svc) {
          if (svc.id === 'other') { d.service = { id: 'other', name: 'Something else' }; }
          else d.service = serviceData(svc);
          if (svc.id === 'emergency' && !d.day) d.day = { label: 'Earliest emergency slot', flexible: true };
          var day0 = parseDay(an, ctx.now);
          if (day0 && !day0.error && !d.day) d.day = day0;
          if (svc.id === 'other') { st.step = 'service-detail'; return { text: 'No problem. **In a few words, what would you like to come in for?**', chips: [], flow: st, intent: 'booking:service-detail' }; }
          return goTo(nextStep(st), st, ctx);
        }
        var o = strongOther(cls, ['booking']);
        if (o) return interruption(ctx, st, cls);
        if (/[a-z]{3,}/i.test(an.raw) && an.raw.length <= 120 && !looksLikeQuestion(an)) {
          d.service = { id: 'other', name: 'Other', detail: an.raw.trim().slice(0, 80) };
          return goTo(nextStep(st), st, ctx);
        }
        return goTo('service', st, ctx, 'Sorry, I didn’t quite catch that.');
      }
      case 'service-detail': {
        if (strongOther(cls, ['booking']) && looksLikeQuestion(an)) { st.step = 'service'; return interruption(ctx, st, cls); }
        d.service = { id: 'other', name: 'Other', detail: an.raw.trim().slice(0, 80) };
        return goTo(nextStep(st), st, ctx);
      }
      case 'day': {
        var day = parseDay(an, ctx.now);
        if (day && !day.error) { d.day = day; return goTo(nextStep(st), st, ctx); }
        if (day && day.error === 'closed') {
          return { text: 'We’re **closed on Sundays**, sorry! Would Saturday (9:00 AM to 1:00 PM) or Monday work instead?', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-closed' };
        }
        if (day && day.error === 'too-late') return { text: 'We’re fully wrapped up for today, I’m afraid. How about one of these?', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-late' };
        if (day && day.error === 'sat-afternoon') return { text: 'On Saturdays we’re only open **9:00 AM to 1:00 PM**. Would a Saturday morning or a weekday afternoon suit you?', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-sat' };
        if (day && day.error === 'too-far') return { text: 'Our online requests only go about four months ahead. Could you pick a nearer date?', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-far' };
        if (strongOther(cls, ['booking', 'hours'])) return interruption(ctx, st, cls);
        if (day && day.error === 'invalid') return { text: 'Hmm, that date doesn’t look right. Could you try again, e.g. “Dec 18” or “next Tuesday”?', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-invalid' };
        return { text: 'Sorry, I didn’t catch a day there. Try “Tuesday”, “tomorrow morning” or pick one below.', chips: dayChips(ctx.now), flow: st, intent: 'booking:day-retry' };
      }
      case 'name': {
        if (looksLikeQuestion(an) && (strongOther(cls, ['booking']) || ctx.service)) return interruption(ctx, st, cls);
        if (cls[0] && cls[0].id === 'booking' && cls[0].score >= 4) return { text: 'We\u2019re already on it! Just a couple more details. **What name should I put the request under?**', chips: [], flow: st, intent: 'booking:name-retry' };
        var nm = parseName(an.raw);
        if (nm.error === 'contact') return { text: 'That looks like contact details. I’ll ask for those next! First, **what name should I use?**', chips: [], flow: st, intent: 'booking:name-retry' };
        if (nm.error) {
          if (strongOther(cls, ['booking']) || (nm.error === 'sentence' && ctx.service)) return interruption(ctx, st, cls);
          return { text: 'Sorry, I didn’t catch a name there. **What name should I put the request under?** (First name is fine.)', chips: [], flow: st, intent: 'booking:name-retry' };
        }
        d.name = { full: nm.name, first: nm.first };
        return goTo(nextStep(st), st, ctx);
      }
      case 'contact': {
        var c = parseContact(an.raw);
        if (!c.error) { d.contact = c; return goTo(nextStep(st), st, ctx); }
        if (c.error === 'email') return { text: 'Hmm, **“' + c.value.slice(0, 60) + '”** doesn’t look like a complete email address. Could you double-check it? (For example: name@example.com)', chips: [], flow: st, intent: 'booking:contact-invalid' };
        if (c.error === 'phone-short') return { text: 'That phone number looks a little short. Please include the area code (10 digits), e.g. (707) 555-0123.', chips: [], flow: st, intent: 'booking:contact-invalid' };
        if (c.error === 'phone-long') return { text: 'That number looks a bit long. Could you check it? For international numbers, start with + and the country code.', chips: [], flow: st, intent: 'booking:contact-invalid' };
        if (strongOther(cls, ['booking'])) return interruption(ctx, st, cls);
        return { text: 'I’ll need an **email address or phone number** so the team can confirm your time. Which would you prefer to share?', chips: [], flow: st, intent: 'booking:contact-retry' };
      }
      case 'confirm': {
        var n = an.norm;
        if (/^(change|edit|update|fix|wrong|no\b|not quite|actually)/.test(n) || /\bchange something\b/.test(n)) return goTo('change', st, ctx);
        if (YES_RE.test(n)) {
          var ref = refCode(d);
          var how = d.contact.email && d.contact.phone ? 'email or text' : d.contact.email ? 'email' : 'text';
          return {
            text: 'You’re all set, ' + d.name.first + '! Your request **' + ref + '** is in.\n\n' +
              '- **Visit:** ' + serviceLabel(d.service) + '\n- **Preferred day:** ' + d.day.label + '\n\n' +
              'Our front desk will confirm an exact time by ' + how + ' within one business hour. Anything else I can help with?\n\n' +
              '*Demo mode: no request was actually sent.*',
            chips: ['Where are you?', 'Parking', 'What should I bring?'],
            flow: null, intent: 'booking:done', done: { type: 'booking', ref: ref }
          };
        }
        if (strongOther(cls, ['booking', 'thanks'])) return interruption(ctx, st, cls);
        return goTo('confirm', st, ctx, 'Just say **yes** to send it, or tell me what to change.');
      }
      case 'change': {
        var t = an.norm, target = null;
        if (/\b(service|visit|type|treatment|reason)\b/.test(t)) target = 'service';
        else if (/\b(day|date|time|when)\b/.test(t)) target = 'day';
        else if (/\bname\b/.test(t)) target = 'name';
        else if (/\b(contact|email|phone|number|details)\b/.test(t)) target = 'contact';
        if (!target) {
          if (YES_RE.test(t) || /^(nothing|its fine|all good|looks good)/.test(t)) return goTo('confirm', st, ctx);
          return goTo('change', st, ctx, 'Sorry, which part?');
        }
        delete d[target];
        st.returnToConfirm = true;
        return goTo(target, st, ctx);
      }
    }
    return null;
  }

  function handoffPrompt(step, st) {
    if (step === 'name') return { text: '**What’s your name?**' };
    if (step === 'contact') return { text: 'Thanks, ' + st.data.name.first + '. **What’s the best email or phone number** to reach you?' };
    return { text: '' };
  }

  function startHandoff(ctx, topic) {
    var st = { flow: 'handoff', step: 'name', data: { topic: topic || null } };
    var status = openStatus(ctx.now);
    return {
      text: 'Of course. I’ll pass your message to our front desk team. ' + (status.open ? 'They’re in right now and usually reply within the hour.' : 'They’re out right now but will get back to you first thing when we reopen.') +
        '\n\n' + handoffPrompt('name', st).text + '\n\nIn a hurry? Call ' + tel() + '.',
      chips: [], flow: st, intent: 'handoff:start'
    };
  }

  function continueHandoff(ctx, st) {
    var an = ctx.an, d = st.data;
    if (st.step === 'name') {
      if (looksLikeQuestion(an) && (strongOther(ctx.cls, ['human']) || ctx.service)) return interruption(ctx, st, ctx.cls);
      var nm = parseName(an.raw);
      if (nm.error && (strongOther(ctx.cls, ['human']) || (nm.error === 'sentence' && ctx.service))) { var ir = interruption(ctx, st, ctx.cls); if (ir) return ir; }
      if (nm.error) return { text: 'Sorry, I didn’t catch that. ' + handoffPrompt('name', st).text, chips: [], flow: st, intent: 'handoff:name-retry' };
      d.name = { full: nm.name, first: nm.first };
      st.step = 'contact';
      return { text: handoffPrompt('contact', st).text, chips: [], flow: st, intent: 'handoff:contact' };
    }
    if (st.step === 'contact') {
      var c = parseContact(an.raw);
      if (c.error) {
        var msg = c.error === 'email' ? 'That email address doesn’t look quite right. Could you check it?'
          : c.error === 'phone-short' ? 'That number looks short. Please include the area code.'
          : 'I’ll need an email address or phone number so the team can reach you.';
        return { text: msg, chips: [], flow: st, intent: 'handoff:contact-retry' };
      }
      d.contact = c;
      return {
        text: 'Thanks, ' + d.name.first + '! I’ve passed this to the front desk' + (d.topic ? ', along with your question (“' + d.topic.slice(0, 80) + '”)' : '') +
          '. Someone will reach out at **' + contactLabel(c) + '** within one business hour while we’re open.\n\n*Demo mode: no message was actually sent.*',
        chips: ['Book an appointment', 'Opening hours'], flow: null, intent: 'handoff:done'
      };
    }
    return null;
  }

  /* ------------------------------------------------------------------ *
   * 7. Router.
   * ------------------------------------------------------------------ */
  var COMBINABLE = { hours: 1, location: 1, parking: 1, insurance: 1, payment: 1, cancellation: 1, contact: 1, accessibility: 1, languages: 1, prices: 1, kids: 1, new_patient: 1, anxiety: 1, safety: 1 };
  var CONVERSATIONAL = { greeting: 1, thanks: 1, goodbye: 1 };

  function answerFor(ctx, cls) {
    var top = cls[0];
    if (!top || top.score < 2) return null;
    var id = top.id;
    if (id === 'emergency') { var e = emergencyAnswer(ctx); e.intent = 'emergency'; return e; }
    if (id === 'booking' || id === 'human') return null; // flows, handled by caller
    if (id === 'prices' || ctx.service && (scoreOf(cls, 'prices') >= 3)) { var p = ANSWERS.prices(ctx); p.intent = 'prices'; return p; }
    if (ctx.service && (id === 'services' || ctx.serviceScore > top.score) && id !== 'kids' && !CONVERSATIONAL[id] && id !== 'bot') {
      var s = ANSWERS.service_detail(ctx); s.intent = 'service:' + ctx.service.service.id; return s;
    }
    var fn = ANSWERS[id];
    if (!fn) return null;
    var a = fn(ctx); a.intent = id;
    return a;
  }

  function fallback(ctx) {
    var prev = ctx.last && ctx.last.fallbacks || 0;
    if (prev >= 1) {
      return {
        text: 'Sorry, I’m still not sure I understood. I’m a demo assistant with scripted answers, so the quickest way to get help is our front desk: ' + tel() + ' or ' + mail() + '.\n\nWould you like someone from the team to get back to you?',
        chips: ['Yes, have someone contact me', 'Book an appointment', 'Opening hours'],
        offer: { type: 'handoff', topic: ctx.an.raw }, fallbacks: prev + 1, intent: 'fallback'
      };
    }
    return {
      text: 'Hmm, I don’t have an answer for that one. I’m running in demo mode with scripted answers. I can:\n\n- **Connect you with our front desk** to answer it properly, or\n- Help with **bookings, hours, prices, insurance**, parking and more',
      chips: ['Talk to a person', 'Book an appointment', 'Prices', 'Opening hours'],
      offer: { type: 'handoff', topic: ctx.an.raw }, fallbacks: prev + 1, intent: 'fallback'
    };
  }

  function lastBotMeta(history) {
    if (!history) return null;
    for (var i = history.length - 1; i >= 0; i--) {
      var m = history[i];
      if (m && (m.role === 'bot' || m.role === 'assistant')) return m.meta || null;
    }
    return null;
  }

  function clone(o) { return o ? JSON.parse(JSON.stringify(o)) : o; }

  function finalize(r) {
    var meta = {};
    if (r.flow) {
      meta.flow = r.flow.flow;
      meta.step = r.flow.step;
      meta.data = r.flow.data;
      if (r.flow.returnToConfirm) meta.returnToConfirm = true;
    }
    if (r.offer) meta.offer = r.offer;
    if (r.fallbacks) meta.fallbacks = r.fallbacks;
    if (r.done) meta.done = r.done;
    return { text: r.text, quickReplies: r.chips || [], meta: meta, intent: r.intent || 'unknown' };
  }

  function stateFromMeta(meta) {
    if (!meta || !meta.flow) return null;
    return { flow: meta.flow, step: meta.step, data: clone(meta.data) || {}, returnToConfirm: !!meta.returnToConfirm };
  }

  /**
   * Synchronous core. Returns { text, quickReplies, meta, intent }.
   * history: [{ role: 'user'|'bot', text, meta? }, ...] (oldest first, NOT including `message`)
   * opts.now: Date to treat as "now" (for tests).
   */
  function reply(message, history, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var raw = String(message == null ? '' : message).slice(0, 1000).trim();
    var an = analyze(raw);
    var last = lastBotMeta(history);
    var cls = classify(an);
    var sm = matchService(an);
    var ctx = { now: now, an: an, cls: cls, last: last, service: sm, serviceScore: sm ? sm.score : 0, history: history || [] };

    if (!an.norm) return finalize({ text: 'Could you type that again? I didn’t catch any words.', chips: DEFAULT_CHIPS, intent: 'empty', flow: stateFromMeta(last) });

    var st = stateFromMeta(last);
    if (st) {
      // 1. Leaving the flow always works.
      if (EXIT_RE.test(an.norm) && an.tokens.length <= 6) {
        return finalize({ text: st.flow === 'booking' ? 'No problem, I’ve cancelled that booking request. Nothing was sent. Is there anything else I can help with?' : 'No problem, I won’t pass anything on. What else can I help with?', chips: DEFAULT_CHIPS, intent: st.flow + ':exit' });
      }
      // 2. Emergencies always win.
      if (cls[0] && cls[0].id === 'emergency' && cls[0].score >= 4 && !(st.step === 'service' && st.flow === 'booking')) {
        return finalize(Object.assign(emergencyAnswer(ctx), { intent: 'emergency' }));
      }
      var r = st.flow === 'booking' ? continueBooking(ctx, st) : continueHandoff(ctx, st);
      if (r) return finalize(r);
    }

    // Short yes/no replying to an offer ("Would you like me to...?")
    if (last && last.offer && an.tokens.length <= 8) {
      if (YES_RE.test(an.norm) && !(cls[0] && cls[0].score >= 5 && ['human', 'booking', 'emergency', 'thanks'].indexOf(cls[0].id) === -1)) {
        if (last.offer.type === 'booking') return finalize(startBooking(ctx, last.offer.service));
        if (last.offer.type === 'handoff') return finalize(startHandoff(ctx, last.offer.topic));
      }
      if (NO_RE.test(an.norm) && (!cls[0] || cls[0].score < 3)) {
        return finalize({ text: 'No problem! What else can I help you with?', chips: DEFAULT_CHIPS, intent: 'decline' });
      }
    }

    var top = cls[0];
    var topScore = top ? top.score : 0;

    // Emergencies first, then explicit flows.
    if (top && top.id === 'emergency' && topScore >= 4) return finalize(Object.assign(emergencyAnswer(ctx), { intent: 'emergency' }));
    if (scoreOf(cls, 'bot') >= 5 && top.id === 'bot') return finalize(answerFor(ctx, cls));
    if (scoreOf(cls, 'cancellation') >= 4 && top.id === 'cancellation') return finalize(answerFor(ctx, cls));
    if (top && top.id === 'human' && topScore >= 5) return finalize(startHandoff(ctx, null));
    if (scoreOf(cls, 'booking') >= 4 && (top.id === 'booking' || scoreOf(cls, 'booking') >= topScore - 1) && scoreOf(cls, 'prices') < 5 && scoreOf(cls, 'insurance') < 5 && scoreOf(cls, 'hours') < 5) {
      return finalize(startBooking(ctx));
    }
    // A bare service name ("whitening", "kids") also counts as an answer.
    if ((!top || topScore < 2) && sm) {
      return finalize(Object.assign(ANSWERS.service_detail(ctx), { intent: 'service:' + sm.service.id }));
    }

    if (top && top.id === 'booking' && topScore >= 3) return finalize(startBooking(ctx));
    if (top && top.id === 'human' && topScore >= 3) return finalize(startHandoff(ctx, null));

    // "Do you offer sedation?": the specific topic beats the generic services list.
    if (top && top.id === 'services' && cls[1] && cls[1].score >= 4 && !CONVERSATIONAL[cls[1].id]) {
      cls = [cls[1], top].concat(cls.slice(2)); top = cls[0]; topScore = top.score;
    }
    // Bare "ok" / "yes" / "no" with nothing on offer.
    if ((!top || topScore < 3) && an.tokens.length <= 3 && (YES_RE.test(an.norm) || NO_RE.test(an.norm) || /^(cool|alright|got it|great|nice|fine|k)$/.test(an.norm))) {
      return finalize({ text: 'Great! Is there anything else I can help you with?', chips: DEFAULT_CHIPS, intent: 'ack' });
    }

    var a = answerFor(ctx, cls);
    if (!a) {
      if (sm) return finalize(Object.assign(ANSWERS.service_detail(ctx), { intent: 'service:' + sm.service.id }));
      return finalize(fallback(ctx));
    }

    // Two clear questions in one message ("hours and parking?"): answer both.
    var second = cls[1];
    if (second && second.score >= 4 && COMBINABLE[a.intent] && COMBINABLE[second.id] && second.id !== a.intent) {
      var b = answerFor(ctx, [second]);
      if (b && b.intent !== a.intent) {
        a = { text: a.text + '\n\n' + b.text, chips: a.chips, intent: a.intent + '+' + b.intent, offer: a.offer };
      }
    }
    return finalize(a);
  }

  /** Async responder used by the widget. Swap this for an API call in production. */
  function respond(message, history, opts) {
    return Promise.resolve().then(function () { return reply(message, history, opts); });
  }

  function greeting() {
    return {
      text: 'Hi there! I’m **Wren**, the virtual assistant for Kestrel Bay Dental. I can help you **book a visit**, check our hours and prices, or answer insurance questions.\n\nWhat can I do for you today?',
      quickReplies: DEFAULT_CHIPS.slice(),
      meta: {}
    };
  }

  return {
    respond: respond,
    reply: reply,
    greeting: greeting,
    openStatus: openStatus,
    clinicParts: clinicParts,
    CLINIC: CLINIC,
    SERVICES: SERVICES,
    TEAM: TEAM,
    _internals: { normalize: normalize, analyze: analyze, classify: classify, editDistance: editDistance, parseDay: parseDay, parseName: parseName, parseContact: parseContact, matchService: matchService }
  };
});
