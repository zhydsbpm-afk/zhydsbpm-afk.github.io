#!/usr/bin/env node
/*
 * Validates n8n/lead-pipeline.workflow.json without an n8n instance.
 *
 *   node n8n/validate.js            # structure + expressions + simulated run of the Code nodes
 *   node n8n/validate.js --no-python  # skip the parity check against python/pipeline.py
 *   node n8n/validate.js other.json   # validate another export (sections 5-6 expect this workflow)
 *
 * What it checks
 *   1. Structure: JSON parses, required top-level keys, every node has a unique id and name,
 *      an n8n type, a numeric typeVersion and an [x, y] position.
 *   2. Connections: every source and target references an existing node; IF nodes have two
 *      outputs; every path from the Webhook ends in a "Respond to Webhook" node.
 *   3. Secrets: credentials are placeholders only; no real-looking keys anywhere in the file.
 *   4. Code + expressions: every Code node compiles; every {{ }} expression compiles and every
 *      $('Node') reference points at an existing node.
 *   5. Simulation: runs the two Code nodes and the IF/HTTP expressions in a sandbox for the sample
 *      leads (with a mocked Anthropic response) and checks the routes and outputs.
 *   6. Parity: compares the results with `python python/pipeline.py --dry-run --json`.
 *
 * It does NOT prove the workflow imports into every n8n version: it was not import-tested
 * against a running n8n instance. Exit code 1 on any failure.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const fileArg = process.argv.slice(2).find((a) => !a.startsWith('--'));
const FILE = fileArg ? path.resolve(fileArg) : path.join(__dirname, 'lead-pipeline.workflow.json');
const Samples = require(path.join(ROOT, 'js', 'samples.js'));

let failures = 0;
let passes = 0;
const ok = (msg) => { passes++; console.log('  ok    ' + msg); };
const fail = (msg) => { failures++; console.log('  FAIL  ' + msg); };
const check = (cond, msg) => (cond ? ok(msg) : fail(msg));
const section = (title) => console.log('\n' + title);

// ---------------------------------------------------------------- 1. structure
section('1. Structure');
const text = fs.readFileSync(FILE, 'utf8');
let wf;
try { wf = JSON.parse(text); ok('valid JSON (' + (text.length / 1024).toFixed(1) + ' KB)'); } catch (e) { fail('JSON parse error: ' + e.message); process.exit(1); }

check(typeof wf.name === 'string' && wf.name.length > 0, 'workflow has a name: "' + wf.name + '"');
check(Array.isArray(wf.nodes) && wf.nodes.length > 0, 'nodes is a non-empty array (' + (wf.nodes || []).length + ')');
check(wf.connections && typeof wf.connections === 'object', 'connections is an object keyed by node name');
check(wf.settings && typeof wf.settings === 'object', 'settings present (executionOrder: ' + (wf.settings || {}).executionOrder + ')');

const byName = new Map();
const ids = new Set();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
wf.nodes.forEach((n, i) => {
  const where = 'node[' + i + '] "' + n.name + '"';
  if (!n.name || byName.has(n.name)) fail(where + ': missing or duplicate name');
  byName.set(n.name, n);
  if (!UUID.test(n.id || '') || ids.has(n.id)) fail(where + ': missing, malformed or duplicate id');
  ids.add(n.id);
  if (!/^(?:n8n-nodes-base|@n8n\/n8n-nodes-langchain)\.[A-Za-z0-9]+$/.test(n.type || '')) fail(where + ': unexpected type ' + n.type);
  if (typeof n.typeVersion !== 'number') fail(where + ': typeVersion must be a number');
  if (!Array.isArray(n.position) || n.position.length !== 2 || !n.position.every(Number.isFinite)) fail(where + ': position must be [x, y]');
  if (!n.parameters || typeof n.parameters !== 'object') fail(where + ': parameters must be an object');
});
const work = wf.nodes.filter((n) => n.type !== 'n8n-nodes-base.stickyNote');
check(byName.size === wf.nodes.length && ids.size === wf.nodes.length, 'node names and ids are unique (' + work.length + ' working nodes + ' + (wf.nodes.length - work.length) + ' sticky notes)');

const expectTypes = [
  ['n8n-nodes-base.webhook', 'Webhook (POST)'],
  ['n8n-nodes-base.code', 'Code'],
  ['n8n-nodes-base.if', 'IF'],
  ['n8n-nodes-base.httpRequest', 'HTTP Request'],
  ['n8n-nodes-base.googleSheets', 'Google Sheets'],
  ['n8n-nodes-base.slack', 'Slack'],
  ['n8n-nodes-base.gmail', 'Gmail'],
  ['n8n-nodes-base.respondToWebhook', 'Respond to Webhook']
];
expectTypes.forEach(([t, label]) => check(work.some((n) => n.type === t), 'has ' + (/^[AEIOU]/.test(label) ? 'an ' : 'a ') + label + ' node'));

const webhook = work.find((n) => n.type === 'n8n-nodes-base.webhook');
check(webhook && webhook.parameters.httpMethod === 'POST', 'webhook accepts POST at /' + (webhook && webhook.parameters.path));
check(webhook && webhook.parameters.responseMode === 'responseNode', 'webhook responds via a Respond to Webhook node');
const sheets = work.find((n) => n.type === 'n8n-nodes-base.googleSheets');
check(sheets && sheets.parameters.operation === 'append', 'Google Sheets operation is "append"');

// ---------------------------------------------------------------- 2. connections
section('2. Connections');
let connOk = true;
const outgoing = {};
Object.entries(wf.connections).forEach(([src, types]) => {
  if (!byName.has(src)) { connOk = false; fail('connection source "' + src + '" is not a node'); return; }
  Object.entries(types).forEach(([type, outputs]) => {
    if (type !== 'main') { connOk = false; fail('"' + src + '" uses connection type ' + type); }
    if (!Array.isArray(outputs)) { connOk = false; fail('"' + src + '".' + type + ' must be an array of outputs'); return; }
    outputs.forEach((targets, outIdx) => {
      (targets || []).forEach((t) => {
        if (!byName.has(t.node)) { connOk = false; fail('"' + src + '" output ' + outIdx + ' -> missing node "' + t.node + '"'); }
        if (t.type !== 'main' || !Number.isInteger(t.index)) { connOk = false; fail('"' + src + '" -> "' + t.node + '" has a bad type/index'); }
        (outgoing[src] = outgoing[src] || []).push({ out: outIdx, to: t.node });
      });
    });
  });
});
check(connOk, 'every connection source and target exists (' + Object.keys(wf.connections).length + ' sources)');

work.filter((n) => n.type === 'n8n-nodes-base.if').forEach((n) => {
  const outs = ((wf.connections[n.name] || {}).main || []);
  check(outs.length === 2 && outs.every((o) => o.length > 0), '"' + n.name + '" has both true and false branches wired');
});

// Reachability and terminal nodes
const reach = new Set([webhook.name]);
const queue = [webhook.name];
while (queue.length) {
  const cur = queue.shift();
  (outgoing[cur] || []).forEach((e) => { if (!reach.has(e.to)) { reach.add(e.to); queue.push(e.to); } });
}
const unreachable = work.filter((n) => !reach.has(n.name)).map((n) => n.name);
check(unreachable.length === 0, 'every working node is reachable from the Webhook' + (unreachable.length ? ': ' + unreachable.join(', ') : ''));
const terminals = work.filter((n) => !(outgoing[n.name] || []).length).map((n) => n);
check(terminals.length > 0 && terminals.every((n) => n.type === 'n8n-nodes-base.respondToWebhook'),
  'every path ends in Respond to Webhook (' + terminals.map((n) => n.name).join(', ') + ')');

// ---------------------------------------------------------------- 3. secrets
section('3. Credentials and secrets');
let credCount = 0;
let credOk = true;
work.forEach((n) => Object.entries(n.credentials || {}).forEach(([type, c]) => {
  credCount++;
  if (!c || !/^REPLACE_/.test(c.id || '') || !c.name) { credOk = false; fail('"' + n.name + '" credential ' + type + ' is not a placeholder'); }
}));
check(credOk, credCount + ' credential references, all placeholders (id REPLACE_...)');
const SECRET_PATTERNS = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{8,}/],
  ['OpenAI key', /\bsk-(?:proj-)?[A-Za-z0-9]{20,}/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Slack webhook', /hooks\.slack\.com\/services\/T[A-Z0-9]+/],
  ['Google OAuth token', /\bya29\.[A-Za-z0-9_-]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['bearer token', /Bearer\s+[A-Za-z0-9._-]{24,}/]
];
const leaks = SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([label]) => label);
check(leaks.length === 0, 'no real-looking secrets in the file' + (leaks.length ? ': ' + leaks.join(', ') : ''));
const claude = work.find((n) => n.type === 'n8n-nodes-base.httpRequest');
const hdrs = ((claude.parameters.headerParameters || {}).parameters || []);
check(claude.parameters.url === 'https://api.anthropic.com/v1/messages' && claude.parameters.method === 'POST', 'AI node POSTs to https://api.anthropic.com/v1/messages');
check(hdrs.some((h) => h.name === 'anthropic-version' && h.value === '2023-06-01'), 'AI node sends anthropic-version: 2023-06-01');
check(claude.parameters.genericAuthType === 'httpHeaderAuth' && claude.credentials && claude.credentials.httpHeaderAuth, 'API key comes from a Header Auth credential (x-api-key), not the node');

// ---------------------------------------------------------------- 4. code + expressions
section('4. Code nodes and expressions');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
work.filter((n) => n.type === 'n8n-nodes-base.code').forEach((n) => {
  try { new AsyncFunction(n.parameters.jsCode); ok('"' + n.name + '" code compiles (' + n.parameters.jsCode.split('\n').length + ' lines)'); } catch (e) { fail('"' + n.name + '" code: ' + e.message); }
});

function collectExpressions(value, where, list) {
  if (typeof value === 'string') { if (value.startsWith('=') && value.includes('{{')) list.push({ where: where, expr: value }); return list; }
  if (Array.isArray(value)) value.forEach((v, i) => collectExpressions(v, where + '[' + i + ']', list));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => collectExpressions(v, where + '.' + k, list));
  return list;
}
function splitExpression(expr) {
  const parts = [];
  const re = /\{\{([\s\S]*?)\}\}/g;
  let m;
  while ((m = re.exec(expr))) parts.push(m[1]);
  return parts;
}
let exprCount = 0;
let exprOk = true;
const nodeRef = /\$\(\s*'([^']+)'\s*\)/g;
work.forEach((n) => {
  collectExpressions(n.parameters, n.name, []).forEach(({ where, expr }) => {
    splitExpression(expr).forEach((body) => {
      exprCount++;
      if (body.includes('{{')) { exprOk = false; fail(where + ': nested "{{" inside an expression'); }
      try { new Function('$json', '$', 'return (' + body + ');'); } catch (e) { exprOk = false; fail(where + ': expression does not compile: ' + e.message); }
      let r;
      while ((r = nodeRef.exec(body))) if (!byName.has(r[1])) { exprOk = false; fail(where + ': references missing node "' + r[1] + '"'); }
    });
  });
  if (n.type === 'n8n-nodes-base.code') {
    let r;
    while ((r = nodeRef.exec(n.parameters.jsCode))) if (!byName.has(r[1])) { exprOk = false; fail(n.name + ' code references missing node "' + r[1] + '"'); }
  }
});
check(exprOk, exprCount + ' {{ }} expressions compile and all $(\'Node\') references exist');

// ---------------------------------------------------------------- 5. simulation
section('5. Simulated run (Code nodes + IF + HTTP body, Anthropic response mocked)');

function evalExpr(expr, ctx) {
  const body = splitExpression(expr)[0];
  return vm.runInNewContext('(' + body + ')', Object.assign({ JSON: JSON }, ctx));
}
async function runCode(nodeName, ctx) {
  const code = byName.get(nodeName).parameters.jsCode;
  const sandbox = Object.assign({ console: console, Date: Date, Math: Math, JSON: JSON, Object: Object }, ctx);
  const result = await vm.runInNewContext('(async () => {\n' + code + '\n})()', sandbox);
  if (!result || typeof result.json !== 'object') throw new Error(nodeName + ' did not return { json }');
  return JSON.parse(JSON.stringify(result.json)); // n8n stores plain JSON between nodes
}
function evalIf(nodeName, ctx) {
  const c = byName.get(nodeName).parameters.conditions.conditions[0];
  const left = evalExpr(c.leftValue, ctx);
  switch (c.operator.operation) {
    case 'true': return left === true;
    case 'gte': return Number(left) >= Number(c.rightValue);
    default: throw new Error('operator ' + c.operator.operation + ' not simulated');
  }
}
const Rules = require(path.join(ROOT, 'js', 'rules.js'));
// Mocked Anthropic response: a thinking block first (as Claude Haiku 5.5 can return), then the JSON text.
function mockClaudeResponse(lead) {
  const q = Rules.qualifyByRules(lead);
  return {
    id: 'msg_mock', type: 'message', role: 'assistant', model: 'claude-haiku-5-5', stop_reason: 'end_turn',
    content: [
      { type: 'thinking', thinking: '', signature: 'mock-signature' },
      { type: 'text', text: JSON.stringify({ intent: q.intent, budget_band: q.budget_band, urgency: q.urgency, score: q.score, reasoning: q.reasoning }) }
    ]
  };
}

const N = {
  clean: 'Clean & Validate', ifDrop: 'IF Spam or Duplicate', claude: 'Claude: Qualify Lead', parse: 'Parse AI JSON',
  ifHot: 'IF Score >= 70', respondDropped: 'Respond: Dropped', respondOk: 'Respond: Processed',
  sheets: 'Google Sheets: Append Lead', slack: 'Slack: Alert Sales', gmail: 'Gmail: Send Reply'
};

async function simulate(raw, staticData, claudeOverride) {
  const route = ['Webhook: New Lead', N.clean];
  const cleaned = await runCode(N.clean, { $json: { headers: {}, params: {}, query: {}, body: raw }, $getWorkflowStaticData: () => staticData });
  const ctxClean = { $json: cleaned, $: () => ({ item: { json: cleaned } }) };
  route.push(N.ifDrop);
  if (evalIf(N.ifDrop, ctxClean)) {
    route.push(N.respondDropped);
    const response = JSON.parse(evalExpr(byName.get(N.respondDropped).parameters.responseBody, ctxClean));
    return { route, cleaned, response };
  }
  route.push(N.claude);
  const request = JSON.parse(evalExpr(byName.get(N.claude).parameters.jsonBody, ctxClean));
  const claudeResponse = claudeOverride ? claudeOverride(cleaned) : mockClaudeResponse(cleaned);
  route.push(N.parse);
  const parsed = await runCode(N.parse, { $json: claudeResponse, $: (name) => ({ item: { json: name === N.clean ? cleaned : null } }) });
  const ctxParsed = { $json: parsed, $: (name) => ({ item: { json: name === N.parse ? parsed : cleaned } }) };
  route.push(N.sheets);
  const sheetValues = {};
  Object.entries(byName.get(N.sheets).parameters.columns.value).forEach(([col, expr]) => { sheetValues[col] = evalExpr(expr, ctxParsed); });
  route.push(N.ifHot);
  const hot = evalIf(N.ifHot, ctxParsed);
  let slackText = null;
  if (hot) { route.push(N.slack); slackText = evalExpr(byName.get(N.slack).parameters.text, ctxParsed); }
  route.push(N.gmail);
  const gmail = byName.get(N.gmail).parameters;
  const email = { to: evalExpr(gmail.sendTo, ctxParsed), subject: evalExpr(gmail.subject, ctxParsed), text: evalExpr(gmail.message, ctxParsed) };
  route.push(N.respondOk);
  const response = JSON.parse(evalExpr(byName.get(N.respondOk).parameters.responseBody, ctxParsed));
  return { route, cleaned, request, parsed, sheetValues, slackText, email, response };
}

(async () => {
  const staticData = {};
  const results = {};
  for (const key of ['hot', 'warm', 'low', 'spam']) {
    try {
      results[key] = await simulate(Samples[key].payload, staticData);
    } catch (e) { fail('simulation of "' + key + '" threw: ' + e.stack); }
  }
  const short = (r) => r.route.slice(2).map((s) => s.replace(/^(\w+)[: ].*$/, '$1')).join(' > ');
  const row = (key) => {
    const r = results[key];
    if (!r) return;
    const q = r.parsed;
    console.log('        ' + Samples[key].label.padEnd(16) + (q ? ('score ' + q.score + ' ' + q.band).padEnd(15) : ('dropped: ' + r.cleaned.drop_reason).padEnd(15)) + ' ' + r.route.slice(3).join(' -> '));
  };
  console.log('        sample          result          route after "IF Spam or Duplicate"');
  ['hot', 'warm', 'low', 'spam'].forEach(row);

  const hot = results.hot;
  if (hot) {
    check(hot.request.model === 'claude-haiku-5-5' && hot.request.max_tokens === 1024, 'HTTP body: model claude-haiku-5-5, max_tokens 1024');
    check(hot.request.output_config && hot.request.output_config.effort === 'low' && hot.request.output_config.format.type === 'json_schema', 'HTTP body: output_config effort low + json_schema format');
    check(!('temperature' in hot.request) && !('top_p' in hot.request) && hot.request.messages.slice(-1)[0].role === 'user', 'HTTP body: no sampling params, no assistant prefill');
    check(hot.request.messages[0].content.includes('<lead>') && hot.request.messages[0].content.includes('"email_domain": "kestrelfreight.co"'), 'HTTP body: lead passed as JSON inside <lead> tags');
    check(hot.cleaned.email === 'priya.raman@kestrelfreight.co' && hot.cleaned.phone === '+13125550147' && hot.cleaned.name === 'Priya Raman', 'Clean & Validate normalizes email, phone (E.164) and name');
    check(hot.parsed.score === 95 && hot.parsed.band === 'hot' && hot.parsed.ai_source === 'claude', 'Parse AI JSON reads the text block after a thinking block (score 95, hot)');
    check(hot.route.includes(N.slack) && hot.slackText.includes('Hot lead - 95/100'), 'hot lead posts the Slack alert');
    check(hot.email.subject.startsWith('Next step on your automation project') && hot.email.to === 'priya.raman@kestrelfreight.co', 'hot lead gets the "book a call" reply');
    check(hot.sheetValues.Score === 95 && hot.sheetValues.Status === 'new' && Object.keys(hot.sheetValues).length === 13, 'sheet row has 13 mapped columns');
    check(hot.response.status === 'processed', 'webhook response: processed');
  }
  if (results.warm) check(results.warm.parsed.band === 'warm' && !results.warm.route.includes(N.slack) && results.warm.email.subject.includes('3 quick questions'), 'warm lead: no Slack, "3 quick questions" reply');
  if (results.low) check(results.low.parsed.band === 'cold' && results.low.cleaned.phone === '' && results.low.email.subject.startsWith('Thanks for getting in touch'), 'low-budget lead: cold, bad phone blanked, starter-kit reply');
  if (results.spam) check(results.spam.cleaned.drop_reason === 'spam' && results.spam.cleaned.spam_score >= 3 && !results.spam.route.includes(N.claude), 'spam dropped before the AI call (spam score ' + results.spam.cleaned.spam_score + ')');

  // Duplicate: the hot lead again, same message
  const dup = await simulate(Samples.hot.payload, staticData);
  check(dup.cleaned.drop_reason === 'duplicate' && dup.response.status === 'dropped', 'resubmitting the hot lead is dropped as a duplicate');
  // Returning contact with a new message is processed, flagged "returning"
  const again = await simulate(Object.assign({}, Samples.hot.payload, { message: Samples.hot.payload.message + ' Also: can you connect Pipedrive later?' }), staticData);
  check(again.parsed && again.sheetValues.Status === 'returning', 'same contact with a new message is processed and flagged "returning"');

  // Failure paths of the AI step: lead is kept, row flagged needs_review
  const failures2 = [
    ['HTTP error item', () => ({ error: { message: '529 overloaded' } })],
    ['refusal', () => ({ stop_reason: 'refusal', content: [] })],
    ['truncated output', () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"intent":"new_pro' }] })],
    ['invalid JSON', () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Sure! Here is the score: 90' }] })],
    ['bad enum value', () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '{"intent":"buy_now","budget_band":"50k+","urgency":"high","score":99,"reasoning":"x"}' }] })]
  ];
  const unhandled = [];
  for (const [label, mk] of failures2) {
    const r = await simulate(Samples.warm.payload, {}, mk);
    if (!(r.parsed && r.parsed.needs_review && r.parsed.ai_source === 'rules_fallback' && r.sheetValues.Status === 'needs_review' && r.response.status === 'processed')) unhandled.push(label);
  }
  check(unhandled.length === 0, 'AI failures (HTTP error, refusal, max_tokens, invalid JSON, bad enum) fall back to rules and flag the row needs_review' + (unhandled.length ? ': not handled: ' + unhandled.join(', ') : ''));
  const clamp = await simulate(Samples.warm.payload, {}, () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: '```json\n{"intent":"new_project","budget_band":"5k-15k","urgency":"medium","score":140,"reasoning":"ok"}\n```' }] }));
  check(clamp.parsed.score === 100 && clamp.parsed.ai_source === 'claude', 'out-of-range score is clamped to 0-100; code fences are tolerated');

  // ---------------------------------------------------------------- 6. parity with Python
  if (!process.argv.includes('--no-python')) {
    section('6. Parity with python/pipeline.py --dry-run');
    let py;
    for (const exe of ['python3', 'python', 'py']) {
      try { py = JSON.parse(execFileSync(exe, [path.join(ROOT, 'python', 'pipeline.py'), '--dry-run', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); break; } catch (e) { py = null; }
    }
    if (!py) {
      console.log('  skip  Python not found');
    } else {
      const map = { 'Hot lead': 'hot', 'Low-budget lead': 'low', 'Spam': 'spam' };
      const fields = ['name', 'email', 'phone', 'email_type', 'spam_score', 'drop_reason', 'dedupe_key', 'message_hash'];
      py.forEach((p) => {
        const js = results[map[p.sample]];
        const diffs = fields.filter((f) => JSON.stringify(js.cleaned[f]) !== JSON.stringify(p.lead[f]));
        if (p.qualification) {
          ['intent', 'budget_band', 'urgency', 'score', 'band', 'reasoning'].forEach((f) => { if (js.parsed[f] !== p.qualification[f]) diffs.push('qualification.' + f); });
          if (js.email.subject !== p.reply.subject || js.email.text !== p.reply.text) diffs.push('reply');
          if ((js.slackText || null) !== (p.slack_text || null)) diffs.push('slack_text');
        }
        check(diffs.length === 0, p.sample + ': n8n and Python agree on cleaning, score, band, reasoning, reply and Slack text' + (diffs.length ? ' (differs: ' + diffs.join(', ') + ')' : ''));
      });
    }
  }

  console.log('\n' + (failures ? 'FAILED: ' + failures + ' problem(s), ' + passes + ' checks passed' : 'PASSED: all ' + passes + ' checks'));
  console.log('Note: structure-validated and simulated only; not import-tested in a running n8n instance.');
  process.exit(failures ? 1 : 0);
})();
