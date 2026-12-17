/*
 * Showcase page: runs the pipeline as an interactive simulation in the browser.
 * Cleaning, spam, dedupe, scoring rules and reply templates come from js/rules.js,
 * the same code the n8n Code nodes embed. The AI step is simulated with those rules.
 *
 * URL hash options (for screenshots and screen recordings):
 *   #autorun            load and submit the "Hot lead" sample
 *   #autorun=warm|low|spam
 *   #autorun=all        run all four samples one after another
 *   #static             no animations at all (still screenshots without a run)
 * Query switch:
 *   ?capture=1          frame-by-frame video capture (tools/record-scroll.mjs): the recorder owns
 *                       the scroll, so the run log does not scroll itself to follow the steps
 */
(function () {
  'use strict';

  var R = window.LeadRules;
  var S = window.LeadSamples;
  if (!R || !S) return;

  var doc = document;
  var root = doc.documentElement;
  var hashMatch = /(?:^#|&)autorun(?:=([a-z]+))?/.exec(location.hash);
  var autorun = hashMatch ? (hashMatch[1] || 'hot') : null;
  var staticShot = /(?:^#|&)static\b/.test(location.hash); // #static: no motion, for still screenshots
  var capture = !!autorun || staticShot;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var speed = autorun === 'all' ? 0.45 : 1;
  var recorder = /[?&]capture=1(?:&|$)/.test(location.search);
  if (capture) root.classList.add('is-capture');

  // ------------------------------------------------------------------ helpers
  function h(tag, attrs, children) {
    var el = doc.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style') el.style.cssText = v;
        else el.setAttribute(k, v);
      });
    }
    (children || []).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === 'string' || typeof c === 'number' ? doc.createTextNode(String(c)) : c);
    });
    return el;
  }
  function $(sel, scope) { return (scope || doc).querySelector(sel); }
  function $all(sel, scope) { return Array.prototype.slice.call((scope || doc).querySelectorAll(sel)); }
  function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }
  function fmtMs(ms) { return ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms).toLocaleString('en-US') + ' ms'; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtStamp(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()); }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function jsonBlock(value, extraClass) {
    var code = h('code');
    function add(cls, text) { code.appendChild(cls ? h('span', { class: cls, text: text }) : doc.createTextNode(text)); }
    function walk(v, ind) {
      if (Array.isArray(v)) {
        if (!v.length) { add('p', '[]'); return; }
        add('p', '[\n');
        v.forEach(function (x, i) { add(null, ind + '  '); walk(x, ind + '  '); add('p', i < v.length - 1 ? ',\n' : '\n'); });
        add(null, ind); add('p', ']');
      } else if (v && typeof v === 'object') {
        var keys = Object.keys(v);
        if (!keys.length) { add('p', '{}'); return; }
        add('p', '{\n');
        keys.forEach(function (k, i) {
          add(null, ind + '  '); add('k', JSON.stringify(k)); add('p', ': ');
          walk(v[k], ind + '  ');
          add('p', i < keys.length - 1 ? ',\n' : '\n');
        });
        add(null, ind); add('p', '}');
      } else {
        add(null, JSON.stringify(v));
      }
    }
    walk(value, '');
    return h('pre', { class: 'code ' + (extraClass || '') }, [code]);
  }

  // ------------------------------------------------------------------ state
  var form = $('#lead-form');
  var submitBtn = $('#submit');
  var chips = $all('[data-sample]');
  var runlog = $('.runlog');
  var announcer = $('#announcer');
  var stepEls = {};
  $all('.step').forEach(function (li) { stepEls[li.getAttribute('data-step')] = li; });
  var STEP_ORDER = ['webhook', 'clean', 'ai', 'sheet', 'slack', 'email', 'respond'];
  var STEP_LABEL = { webhook: 'Webhook received', clean: 'Clean, validate and gate', ai: 'AI qualification', sheet: 'Append to Google Sheet', slack: 'Slack alert', email: 'Personalized auto-reply', respond: 'Respond to webhook' };
  var DUR = { webhook: [22, 48], clean: [6, 14], ai: [980, 1650], sheet: [290, 470], slack: [170, 310], email: [240, 430], respond: [3, 8] };
  var MIN_VISIBLE_MS = 340; // short steps stay on screen long enough to read

  var state;
  function freshState() {
    var now = Date.now();
    var seed = [
      { at: now - (5 * 60 + 12) * 60000, row: { 'Name': 'Marcus Lee', 'Email': 'm.lee@ferroanalytics.io', 'Company': 'Ferro Analytics', 'Phone': '+16175550123', 'Intent': 'new_project', 'Budget': '50k+', 'Urgency': 'medium', 'Score': 92, 'Band': 'hot', 'Status': 'new', 'Reasoning': 'Clear automation project, budget $50k+, timeline in the next few months. Signals: business domain, 200+ team. Route to sales today.', 'Source': 'claude' } },
      { at: now - (3 * 60 + 40) * 60000, row: { 'Name': 'Aisha Bello', 'Email': 'aisha@corvidlegal.com', 'Company': 'Corvid Legal', 'Phone': '+12125550164', 'Intent': 'general_question', 'Budget': 'unknown', 'Urgency': 'medium', 'Score': 41, 'Band': 'warm', 'Status': 'new', 'Reasoning': 'General question, no stated budget, timeline in the next few months. Signals: business domain, 11-50 team. Qualify by email first.', 'Source': 'claude' } },
      { at: now - 65 * 60000, row: { 'Name': 'Jonas Weber', 'Email': 'jonas.weber@gmail.com', 'Company': '', 'Phone': '', 'Intent': 'support', 'Budget': 'unknown', 'Urgency': 'low', 'Score': 17, 'Band': 'cold', 'Status': 'new', 'Reasoning': 'Support request, no stated budget, no urgency. Signals: free email address. Nurture with self-serve resources.', 'Source': 'claude' } }
    ];
    return {
      seen: {},
      runs: 0,
      running: false,
      rows: seed.map(function (s) { var r = Object.assign({ 'Received At': fmtStamp(new Date(s.at)) }, s.row); r._old = true; return r; }),
      metrics: { processed: 0, totalMs: 0, hot: 0, blocked: 0 },
      history: []
    };
  }
  state = freshState();

  // ------------------------------------------------------------------ run log UI
  function setStep(name, status, opts) {
    var li = stepEls[name];
    opts = opts || {};
    li.classList.remove('is-running', 'is-done', 'is-dropped', 'is-skipped', 'has-body');
    if (status !== 'queued') li.classList.add('is-' + status);
    $('.step__status', li).textContent = opts.label || status;
    $('.step__time', li).textContent = opts.time != null ? fmtMs(opts.time) : '';
    if (opts.dur) li.style.setProperty('--dur', opts.dur + 'ms');
    var body = $('.step__body', li);
    if (opts.body !== undefined) {
      body.textContent = '';
      if (opts.body) { body.appendChild(opts.body); li.classList.add('has-body'); }
    }
  }
  function resetSteps() {
    STEP_ORDER.forEach(function (n) { setStep(n, 'queued', { body: null }); });
  }
  function announce(text) { announcer.textContent = text; }
  function followStep(name) {
    if (capture || recorder) return;
    var li = stepEls[name];
    var rect = li.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 24 || rect.top < 64) {
      li.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
    }
  }

  function setBusy(busy) {
    state.running = busy;
    submitBtn.disabled = busy;
    submitBtn.textContent = busy ? 'Processing…' : 'Send inquiry';
    chips.forEach(function (c) { c.disabled = busy; });
    runlog.setAttribute('data-state', busy ? 'running' : 'idle');
    runlog.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function updateMetrics() {
    var m = state.metrics;
    $('#m-processed').textContent = m.processed;
    $('#m-avg').textContent = m.processed ? (m.totalMs / m.processed / 1000).toFixed(2) + ' s' : '–';
    $('#m-hot').textContent = m.hot;
    $('#m-blocked').textContent = m.blocked;
  }

  function renderHistory() {
    var list = $('#history');
    var n = state.history.length;
    $('#history-count').textContent = n + (n === 1 ? ' run' : ' runs');
    list.textContent = '';
    if (!n) {
      list.appendChild(h('li', { class: 'history__empty', text: 'No submissions yet. Try a sample lead, then send the same one twice to see the duplicate check.' }));
      return;
    }
    state.history.slice().reverse().forEach(function (e, i) {
      var result = e.drop ? pill('bad', e.drop.toUpperCase()) : pill(e.band, e.band.toUpperCase() + ' ' + e.score);
      list.appendChild(h('li', { class: i === 0 ? 'is-latest' : null }, [
        h('span', { class: 'history__time', text: e.time }),
        h('span', { class: 'history__who', title: e.email }, [e.name || e.email || '(no name)', e.company ? h('span', { text: ' \u00b7 ' + e.company }) : null]),
        result,
        h('span', { class: 'history__ms', text: fmtMs(e.total) })
      ]));
    });
  }

  // ------------------------------------------------------------------ step bodies
  function bodyWebhook(raw) {
    var bytes = JSON.stringify(raw).length;
    return h('div', null, [
      h('p', { class: 'note', style: 'margin:0 0 8px' }, [h('strong', { text: 'POST /webhook/lead-intake' }), ' · application/json · ' + Object.keys(raw).length + ' fields · ' + bytes + ' bytes']),
      jsonBlock(raw, 'code--payload')
    ]);
  }

  function pill(kind, text) { return h('span', { class: 'pill pill--' + kind, text: text }); }

  function bodyClean(raw, c) {
    var rows = [];
    function row(check, input, output, p) { rows.push(h('tr', null, [h('td', { text: check }), h('td', { class: 'mono', text: input }), h('td', { class: 'mono', text: output }), h('td', null, [p])])); }
    var rawName = raw.name || '';
    row('Name', rawName || '(empty)', c.name || '(empty)', c.name !== rawName ? pill('fix', 'fixed') : pill('ok', 'ok'));
    row('Email', JSON.stringify(raw.email || ''), c.email || '(empty)', !c.email_valid ? pill('bad', 'invalid') : (c.email !== raw.email ? pill('fix', 'normalized') : pill('ok', 'ok')));
    row('Phone', raw.phone || '(empty)', c.phone || (c.phone_raw ? 'left blank' : '–'), !c.phone_valid ? pill('warn', 'unparseable') : (c.phone ? pill('fix', 'E.164') : pill('ok', 'optional')));
    row('Email domain', c.email_domain || '–', c.email_type, c.email_type === 'disposable' ? pill('bad', 'disposable') : c.email_type === 'free' ? pill('warn', 'free mail') : pill('ok', 'business'));
    row('Honeypot field', raw.website_url ? JSON.stringify(raw.website_url) : 'empty', c.honeypot_filled ? 'filled' : 'empty', c.honeypot_filled ? pill('bad', 'bot') : pill('ok', 'ok'));
    var links = (c.message.match(/\bhttps?:\/\/\S+|\bwww\.\S+/gi) || []).length;
    row('Links in message', String(links), links >= 2 ? '≥ 2' : '< 2', links >= 2 ? pill('bad', '+2') : pill('ok', 'ok'));
    var phraseReason = c.spam_reasons.filter(function (r) { return r.indexOf('Spam phrases') === 0; })[0];
    row('Spam phrases', phraseReason ? phraseReason.replace('Spam phrases: ', '') : 'none', phraseReason ? 'matched' : '–', phraseReason ? pill('bad', '+2') : pill('ok', 'ok'));
    var dupText = c.is_spam ? 'not checked' : c.is_duplicate ? 'same message < 24 h' : c.returning_contact ? 'returning contact' : 'new contact';
    row('Duplicate check', c.dedupe_key, dupText, c.is_spam ? pill('fix', 'skipped') : c.is_duplicate ? pill('bad', 'duplicate') : c.returning_contact ? pill('warn', 'returning') : pill('ok', 'new'));
    row('Spam score', c.spam_score + ' / threshold ' + R.SPAM_THRESHOLD, c.is_spam ? 'spam' : 'clean', c.is_spam ? pill('bad', 'drop') : pill('ok', 'pass'));

    var table = h('div', { class: 'table-scroll' }, [h('table', { class: 'checks-table checks-table--clean' }, [
      h('thead', null, [h('tr', null, [h('th', { text: 'Check' }), h('th', { text: 'Input' }), h('th', { text: 'Result' }), h('th', { text: '' })])]),
      h('tbody', null, rows)
    ])]);

    var parts = [table];
    if (c.warnings.length && !c.drop) parts.push(h('p', { class: 'note' }, [h('strong', { text: 'Warnings kept on the lead: ' }), c.warnings.join(' · ')]));
    if (c.drop) {
      parts.push(h('div', { class: 'gate gate--drop' }, [h('span', { text: 'IF spam or duplicate' }), h('span', { text: '→' }), h('b', { text: 'true' }), h('span', { text: '· drop and respond' })]));
      if (c.drop_reason === 'spam') {
        parts.push(h('div', { class: 'drop', role: 'note' }, [
          h('p', { class: 'drop__title', style: 'margin:0', text: 'Dropped as spam (score ' + c.spam_score + ', threshold ' + R.SPAM_THRESHOLD + ')' }),
          h('ul', null, c.spam_reasons.map(function (r) { return h('li', { text: r }); })),
          h('p', { text: 'No AI tokens spent, nothing written to the sheet, no Slack ping, no reply. The bot gets a plain 200 so it learns nothing.' })
        ]));
      } else {
        parts.push(h('div', { class: 'drop', role: 'note' }, [
          h('p', { class: 'drop__title', style: 'margin:0', text: 'Dropped as a duplicate submission' }),
          h('ul', null, [h('li', { text: 'Same contact (' + c.dedupe_key + ') sent the same message within 24 hours (first seen ' + fmtStamp(new Date(c.first_seen)) + ').' })]),
          h('p', { text: 'They already got a reply, so they do not get a second one. Change the message or press Reset to run this sample again.' })
        ]));
      }
    } else {
      parts.push(h('div', { class: 'gate gate--pass' }, [h('span', { text: 'IF spam or duplicate' }), h('span', { text: '→' }), h('b', { text: 'false' }), h('span', { text: '· continue to AI qualification' })]));
    }
    return h('div', null, parts);
  }

  function bodyAI(c, q) {
    var bandPill = pill(q.band, q.band.toUpperCase() + (q.band === 'hot' ? ' ≥ ' + R.HOT_THRESHOLD : q.band === 'warm' ? ' ' + R.WARM_THRESHOLD + '–' + (R.HOT_THRESHOLD - 1) : ' < ' + R.WARM_THRESHOLD));
    var meter = h('div', { class: 'meter' + (q.band === 'hot' ? ' meter--hot' : ''), role: 'img', 'aria-label': 'Score ' + q.score + ' out of 100' }, [
      h('i', { style: 'width:' + q.score + '%' }),
      h('span', { style: 'left:' + R.WARM_THRESHOLD + '%' }),
      h('span', { style: 'left:' + R.HOT_THRESHOLD + '%' })
    ]);
    var scoreBox = h('div', { class: 'score' }, [
      h('div', { class: 'lbl', text: 'Lead score' }),
      h('div', { class: 'score__num' }, [String(q.score), h('small', { text: '/100' })]),
      h('div', { class: 'score__band' }, [bandPill]),
      meter,
      h('div', { class: 'meter__ticks', 'aria-hidden': 'true' }, [h('span', { text: '0' }), h('span', { text: '40' }), h('span', { text: '70' }), h('span', { text: '100' })])
    ]);
    function fact(label, value) { return h('div', { class: 'fact' }, [h('span', { class: 'lbl', text: label }), h('span', { class: 'fact__v', text: value })]); }
    var right = h('div', null, [
      h('div', { class: 'facts' }, [fact('Intent', q.intent), fact('Budget band', q.budget_band), fact('Urgency', q.urgency)]),
      h('p', { class: 'reasoning', text: q.reasoning })
    ]);

    var bRows = q.breakdown.map(function (b) {
      return h('tr', null, [h('td', { text: b.factor }), h('td', { class: 'mono', text: b.detail }), h('td', { class: 'pts', text: b.points + ' / ' + b.max })]);
    });
    bRows.push(h('tr', null, [h('td', null, [h('strong', { text: 'Score' })]), h('td', null, []), h('td', { class: 'pts' }, [h('strong', { text: q.score + ' / 100' })])]));
    var breakdown = h('details', { class: 'breakdown' }, [
      h('summary', { text: 'Score breakdown and model output' }),
      h('div', { class: 'table-scroll' }, [h('table', { class: 'checks-table' }, [h('tbody', null, bRows)])]),
      h('p', { class: 'note', text: 'JSON the parse node receives and validates (enums checked, score clamped to 0-100):' }),
      jsonBlock({ intent: q.intent, budget_band: q.budget_band, urgency: q.urgency, score: q.score, reasoning: q.reasoning }, 'code--inline')
    ]);

    return h('div', null, [
      h('div', { class: 'ai' }, [scoreBox, right]),
      h('div', { class: 'simtag' }, [
        h('span', { class: 'pill pill--hot', text: 'SIMULATED' }),
        h('span', null, ['Simulated in this demo: scored in your browser with the transparent rules below. The live version sends the same lead to Claude (', h('code', { text: R.CLAUDE_MODEL }), ', JSON-schema output) or OpenAI, then validates the JSON before using it.'])
      ]),
      breakdown
    ]);
  }

  var SHEET_COLS = ['Received At', 'Name', 'Email', 'Company', 'Phone', 'Intent', 'Budget', 'Urgency', 'Score', 'Band', 'Status', 'Reasoning', 'Source'];
  function bodySheet(newIndex) {
    var letters = h('tr', { class: 'letters' }, [h('th', { class: 'rn', text: '' })].concat(SHEET_COLS.map(function (_, i) { return h('th', { scope: 'col', text: String.fromCharCode(65 + i) }); })));
    var header = h('tr', { class: 'hdr' }, [h('th', { class: 'rn', text: '1' })].concat(SHEET_COLS.map(function (c) { return h('th', { scope: 'col', text: c }); })));
    var rows = state.rows.map(function (r, i) {
      var cls = i === newIndex ? 'is-new' : (r._old ? 'is-old' : '');
      return h('tr', { class: cls || null }, [h('td', { class: 'rn', text: String(i + 2) })].concat(SHEET_COLS.map(function (c) {
        var v = r[c] == null ? '' : String(r[c]);
        return h('td', { class: c === 'Score' ? 'num' : c === 'Reasoning' ? 'reason' : null, title: c === 'Reasoning' ? v : null, text: v });
      })));
    });
    var scroller = h('div', { class: 'sheet', tabindex: '0', role: 'region', 'aria-label': 'Google Sheet preview, Leads tab' }, [
      h('table', null, [h('thead', null, [letters, header]), h('tbody', null, rows)])
    ]);
    var win = h('div', { class: 'win' }, [
      h('div', { class: 'win__bar' }, [h('span', { class: 'sq sq--sheet', 'aria-hidden': 'true' }), h('span', { text: 'Leads – Northwind Signal' }), h('span', { class: 'muted grow', text: 'tab: Leads' })]),
      scroller
    ]);
    setTimeout(function () { scroller.scrollTop = scroller.scrollHeight; }, 0);
    return h('div', null, [
      h('p', { class: 'note', style: 'margin:0 0 8px' }, [h('strong', { text: 'Row ' + (newIndex + 2) + ' appended' }), ' to Leads!A:M · 13 columns mapped in the Google Sheets node']),
      win
    ]);
  }

  function bodySlack(c, q) {
    var now = new Date();
    function field(label, value, cls) { return h('div', { class: cls || null }, [h('b', { text: label }), h('span', { text: value || '–' })]); }
    return h('div', { class: 'win' }, [
      h('div', { class: 'win__bar' }, [h('span', { class: 'sq sq--slack', 'aria-hidden': 'true' }), h('span', { text: '# hot-leads' }), h('span', { class: 'muted grow', text: 'northwind-signal.slack.com' })]),
      h('div', { class: 'slack' }, [
        h('div', { class: 'slack__avatar', 'aria-hidden': 'true', text: 'LP' }),
        h('div', null, [
          h('div', { class: 'slack__who' }, [h('b', { text: 'Lead Pipeline' }), h('span', { class: 'slack__app', text: 'APP' }), h('span', { class: 'slack__time', text: pad(now.getHours()) + ':' + pad(now.getMinutes()) })]),
          h('div', { class: 'slack__card' }, [
            h('div', { class: 'slack__title', text: 'Hot lead · ' + q.score + '/100 – ' + c.name + (c.company ? ', ' + c.company : '') }),
            h('div', { class: 'slack__fields' }, [
              field('Budget', R.BUDGET_LABELS[q.budget_band]),
              field('Urgency', q.urgency),
              field('Intent', q.intent.replace(/_/g, ' ')),
              field('Email', c.email, 'slack__wide'),
              field('Phone', c.phone, 'slack__phone')
            ]),
            h('div', { class: 'slack__quote', text: q.reasoning }),
            h('div', { class: 'slack__btns', 'aria-hidden': 'true' }, [h('span', { text: 'Open in Sheet' }), h('span', { text: 'Reply' })])
          ])
        ])
      ])
    ]);
  }

  function bodyEmail(c, reply) {
    return h('div', { class: 'win' }, [
      h('div', { class: 'win__bar' }, [h('span', { class: 'sq sq--mail', 'aria-hidden': 'true' }), h('span', { text: 'Gmail · sent' }), h('span', { class: 'grow' }, [pill(reply.template, 'template: ' + reply.template)])]),
      h('dl', { class: 'mail__head' }, [
        h('dt', { text: 'From' }), h('dd', { text: 'Maya Okafor <maya@northwind-signal.example>' }),
        h('dt', { text: 'To' }), h('dd', { text: c.name ? c.name + ' <' + c.email + '>' : c.email }),
        h('dt', { text: 'Subject' }), h('dd', { class: 'mail__subject', text: reply.subject })
      ]),
      h('div', { class: 'mail__body', text: reply.text })
    ]);
  }

  function bodyRespond(response) {
    var pre = jsonBlock(response, 'code--inline');
    pre.insertBefore(h('span', { class: 'c', text: 'HTTP/1.1 200 OK\n' }), pre.firstChild);
    return pre;
  }

  // ------------------------------------------------------------------ the run
  function collectPayload() {
    var data = {};
    ['name', 'email', 'phone', 'company', 'team_size', 'budget', 'timeline', 'message', 'website_url'].forEach(function (k) {
      var el = form.elements[k];
      data[k] = el ? el.value : '';
    });
    data.source = 'website-form';
    return data;
  }

  function runPipeline(raw) {
    if (state.running) return Promise.resolve();
    setBusy(true);
    resetSteps();
    state.runs += 1;
    var started = new Date();
    var execId = 'exec_' + R.fnv1a(String(raw.email) + state.runs + started.getTime()).slice(0, 6);
    var rand = mulberry32(parseInt(R.fnv1a(String(raw.email).toLowerCase() + '#' + state.runs), 16));
    function dur(name) { var r = DUR[name]; return Math.round(r[0] + rand() * (r[1] - r[0])); }
    $('#run-id').textContent = execId + ' · ' + fmtStamp(started).slice(11);
    $('#run-status').textContent = 'running';
    $('#run-total').textContent = '…';
    var total = 0;

    function step(name, label) {
      var ms = dur(name);
      setStep(name, 'running', { label: label || 'running', dur: Math.round(Math.max(ms, MIN_VISIBLE_MS) * speed) });
      followStep(name);
      return sleep(Math.max(ms, MIN_VISIBLE_MS) * speed).then(function () { total += ms; return ms; });
    }
    function skip(name, why) { setStep(name, 'skipped', { label: 'skipped', body: h('p', { class: 'skip-line', text: why }) }); }

    var cleaned, q, reply, response;
    return sleep(60 * speed)
      .then(function () { return step('webhook', 'receiving'); })
      .then(function (ms) {
        setStep('webhook', 'done', { time: ms, body: bodyWebhook(raw) });
        announce('Step 1 of 7, webhook received.');
        return step('clean', 'checking');
      })
      .then(function (ms) {
        cleaned = R.cleanAndValidate(raw, state.seen, Date.now());
        if (cleaned.drop) {
          setStep('clean', 'dropped', { label: 'dropped: ' + cleaned.drop_reason, time: ms, body: bodyClean(raw, cleaned) });
          announce('Step 2 of 7: lead dropped as ' + cleaned.drop_reason + '.');
          ['ai', 'sheet', 'slack', 'email'].forEach(function (n) { skip(n, 'Branch not taken: the lead was dropped at step 02.'); });
          return null;
        }
        setStep('clean', 'done', { time: ms, body: bodyClean(raw, cleaned) });
        announce('Step 2 of 7: lead is clean, continuing.');
        return step('ai', 'calling model').then(function (aiMs) {
          q = R.qualifyByRules(cleaned);
          setStep('ai', 'done', { label: 'done · simulated', time: aiMs, body: bodyAI(cleaned, q) });
          announce('Step 3 of 7: score ' + q.score + ', ' + q.band + '.');
          return step('sheet', 'appending');
        }).then(function (sheetMs) {
          var row = R.buildSheetRow(cleaned, Object.assign({ needs_review: false, source: 'simulated' }, q));
          row['Received At'] = fmtStamp(new Date(cleaned.received_at));
          state.rows.push(row);
          setStep('sheet', 'done', { time: sheetMs, body: bodySheet(state.rows.length - 1) });
          announce('Step 4 of 7: row ' + (state.rows.length + 1) + ' appended to the sheet.');
          if (q.score >= R.HOT_THRESHOLD) {
            return step('slack', 'posting').then(function (slackMs) {
              setStep('slack', 'done', { time: slackMs, body: bodySlack(cleaned, q) });
              announce('Step 5 of 7: Slack alert posted to hot-leads.');
            });
          }
          skip('slack', 'IF score ≥ ' + R.HOT_THRESHOLD + ' → false (score ' + q.score + '). No alert: sales is not interrupted for ' + q.band + ' leads.');
          announce('Step 5 of 7: no Slack alert, score below ' + R.HOT_THRESHOLD + '.');
          return null;
        }).then(function () {
          return step('email', 'sending');
        }).then(function (mailMs) {
          reply = R.buildReply(cleaned, q);
          setStep('email', 'done', { time: mailMs, body: bodyEmail(cleaned, reply) });
          announce('Step 6 of 7: ' + reply.template + ' reply sent.');
          return null;
        });
      })
      .then(function () { return step('respond', 'responding'); })
      .then(function (ms) {
        response = cleaned.drop
          ? { status: 'dropped', reason: cleaned.drop_reason }
          : { status: 'processed', score: q.score, band: q.band, needs_review: false };
        setStep('respond', 'done', { time: ms, body: bodyRespond(response) });

        var m = state.metrics;
        m.processed += 1;
        m.totalMs += total;
        if (cleaned.drop) m.blocked += 1;
        else if (q.band === 'hot') m.hot += 1;
        updateMetrics();
        state.history.push({ time: fmtStamp(started).slice(11), name: cleaned.name, email: cleaned.email, company: cleaned.company, drop: cleaned.drop ? cleaned.drop_reason : '', band: q ? q.band : '', score: q ? q.score : 0, total: total });
        renderHistory();
        $('#run-total').textContent = fmtMs(total);
        $('#run-status').textContent = cleaned.drop ? 'dropped (' + cleaned.drop_reason + ')' : 'succeeded · ' + q.band + ' lead';
        announce('Run finished in ' + fmtMs(total) + '. ' + (cleaned.drop ? 'Lead dropped as ' + cleaned.drop_reason + '.' : 'Score ' + q.score + ', ' + q.band + '.'));
        setBusy(false);
      })
      .catch(function (err) {
        $('#run-status').textContent = 'error: ' + err.message;
        setBusy(false);
        throw err;
      });
  }

  // ------------------------------------------------------------------ form + samples
  function fillForm(payload) {
    Object.keys(payload).forEach(function (k) {
      var el = form.elements[k];
      if (!el) return;
      el.value = payload[k];
      if (k !== 'website_url') {
        el.classList.add('filled');
        setTimeout(function () { el.classList.remove('filled'); }, capture ? 0 : 900);
      }
    });
  }

  function runSample(key) {
    if (state.running || !S[key]) return Promise.resolve();
    chips.forEach(function (c) { c.setAttribute('aria-pressed', c.getAttribute('data-sample') === key ? 'true' : 'false'); });
    fillForm(S[key].payload);
    CHECKS.forEach(function (chk) { showFieldError(chk, false); });
    return sleep((capture ? 120 : 450) * speed).then(function () { return runPipeline(collectPayload()); });
  }

  chips.forEach(function (c) {
    c.setAttribute('aria-pressed', 'false');
    c.addEventListener('click', function () { runSample(c.getAttribute('data-sample')); });
  });

  // Inline validation for what a person types: an empty or incomplete form is stopped here, before
  // the pipeline runs (the samples go straight to the webhook, so the spam sample still shows the
  // spam path, as a bot posting to the endpoint would).
  var CHECKS = [
    { name: 'name', ok: function (v) { return v.trim().length >= 2; } },
    { name: 'email', ok: function (v) { return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim()); } },
    { name: 'message', ok: function (v) { return v.trim().length >= 3; } }
  ];
  function showFieldError(chk, bad) {
    var el = form.elements[chk.name], err = $('#' + el.id + '-err');
    if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    if (err) err.hidden = !bad;
  }
  function validateForm() {
    var firstBad = null;
    CHECKS.forEach(function (chk) {
      var bad = !chk.ok(form.elements[chk.name].value);
      showFieldError(chk, bad);
      if (bad && !firstBad) firstBad = form.elements[chk.name];
    });
    return firstBad;
  }
  CHECKS.forEach(function (chk) {
    var el = form.elements[chk.name];
    el.addEventListener('input', function () { if (el.getAttribute('aria-invalid') === 'true' && chk.ok(el.value)) showFieldError(chk, false); });
    el.addEventListener('blur', function () { if (el.getAttribute('aria-invalid') === 'true') showFieldError(chk, !chk.ok(el.value)); });
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (state.running) return;
    var firstBad = validateForm();
    if (firstBad) {
      var missing = CHECKS.filter(function (c) { return !c.ok(form.elements[c.name].value); }).length;
      announce(missing === 1 ? 'One field needs attention before the form can be sent.' : missing + ' fields need attention before the form can be sent.');
      firstBad.focus();
      return;
    }
    chips.forEach(function (c) { c.setAttribute('aria-pressed', 'false'); });
    var runlogTop = runlog.getBoundingClientRect().top;
    if (!capture && !recorder && runlogTop > window.innerHeight * 0.6) runlog.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    runPipeline(collectPayload());
  });

  // A person editing the form is not a bot: clear the honeypot a spam sample filled in.
  form.addEventListener('input', function (e) {
    if (e.isTrusted && e.target.name !== 'website_url') form.elements.website_url.value = '';
  });

  $('#reset').addEventListener('click', function () {
    if (state.running) return;
    state = freshState();
    form.reset();
    CHECKS.forEach(function (chk) { showFieldError(chk, false); });
    chips.forEach(function (c) { c.setAttribute('aria-pressed', 'false'); });
    resetSteps();
    $('#run-id').textContent = 'No run yet';
    $('#run-status').textContent = 'waiting for a submission';
    $('#run-total').textContent = '–';
    updateMetrics();
    renderHistory();
    announce('Session reset.');
  });

  setBusy(false);
  updateMetrics();

  // ------------------------------------------------------------------ workflow diagram: show where it scrolls
  var flowFig = $('.flow'), flowScroll = $('.flow__scroll');
  if (flowFig && flowScroll) {
    var flowEdges = function () {
      var max = flowScroll.scrollWidth - flowScroll.clientWidth;
      flowFig.classList.toggle('can-left', max > 2 && flowScroll.scrollLeft > 2);
      flowFig.classList.toggle('can-right', max > 2 && flowScroll.scrollLeft < max - 2);
      if (max > 2 && flowScroll.scrollLeft > 24) flowFig.classList.add('is-seen');
    };
    flowScroll.addEventListener('scroll', flowEdges, { passive: true });
    window.addEventListener('resize', flowEdges);
    flowEdges();
  }

  // ------------------------------------------------------------------ autorun (screenshots, recordings)
  if (autorun) {
    var queue = autorun === 'all' ? ['hot', 'warm', 'low', 'spam'] : [S[autorun] ? autorun : 'hot'];
    sleep(150).then(function next() {
      var key = queue.shift();
      if (!key) return null;
      return runSample(key).then(function () { return sleep(200 * speed); }).then(next);
    });
  }
})();
