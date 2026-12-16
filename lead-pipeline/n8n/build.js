#!/usr/bin/env node
/*
 * Builds n8n/lead-pipeline.workflow.json.
 *
 * The two Code nodes embed the rule block from js/rules.js (between the RULES markers),
 * so the showcase page, the n8n workflow and python/pipeline.py all run the same rules.
 *
 *   node n8n/build.js      # regenerate the workflow JSON
 *   node n8n/validate.js   # then check it
 *
 * No dependencies. Credentials are placeholders: pick your own in n8n after import.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const rulesSrc = fs.readFileSync(path.join(ROOT, "js", "rules.js"), "utf8").replace(/\r\n/g, "\n");
const Rules = require(path.join(ROOT, 'js', 'rules.js'));
const Samples = require(path.join(ROOT, 'js', 'samples.js'));

const m = rulesSrc.match(/\/\/ ==RULES:BEGIN==\n([\s\S]*?)\n\s*\/\/ ==RULES:END==/);
if (!m) throw new Error('RULES markers not found in js/rules.js');
const RULES_BLOCK = m[1].replace(/^ {2}/gm, ''); // de-indent one level

// Deterministic ids so rebuilding does not churn the diff.
function uuidFor(seed) {
  const h = crypto.createHash('sha1').update('northwind-lead-pipeline:' + seed).digest('hex');
  return [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), ((parseInt(h[16], 16) & 3) | 8).toString(16) + h.slice(17, 20), h.slice(20, 32)].join('-');
}

const N = {
  webhook: 'Webhook: New Lead',
  clean: 'Clean & Validate',
  ifDrop: 'IF Spam or Duplicate',
  respondDropped: 'Respond: Dropped',
  claude: 'Claude: Qualify Lead',
  parse: 'Parse AI JSON',
  sheets: 'Google Sheets: Append Lead',
  ifHot: 'IF Score >= 70',
  slack: 'Slack: Alert Sales',
  gmail: 'Gmail: Send Reply',
  respondOk: 'Respond: Processed'
};

const header = (title) =>
  '// ' + title + '\n' +
  '// Rules generated from js/rules.js v' + Rules.RULES_VERSION + ' by n8n/build.js. Edit the rules there, not here,\n' +
  '// so the showcase page, this workflow and python/pipeline.py stay identical.\n\n';

const cleanCode = header('Clean & Validate: normalize email/phone, spam score, disposable domains, dedupe.') +
  RULES_BLOCK + '\n\n' +
  '// ---- node logic ----\n' +
  '// Dedupe memory lives in workflow static data. n8n saves it only for production\n' +
  '// executions (workflow active), not for manual test runs.\n' +
  "const staticData = $getWorkflowStaticData('global');\n" +
  'staticData.seen = staticData.seen || {};\n' +
  'const raw = $json.body || {};   // the Webhook node puts the POST body under .body\n' +
  'return { json: cleanAndValidate(raw, staticData.seen, Date.now()) };\n';

const parseCode = header('Parse AI JSON: validate the model output, fall back to rules if anything is off, build outputs.') +
  RULES_BLOCK + '\n\n' +
  '// ---- node logic ----\n' +
  "const lead = $('" + N.clean + "').item.json;   // $json here is the Anthropic response, not the lead\n" +
  'const q = parseClaudeResponse($json, lead);       // never reads content[0]: thinking blocks can come first\n' +
  'const reply = buildReply(lead, q);\n' +
  'return {\n' +
  '  json: Object.assign({}, lead, {\n' +
  '    intent: q.intent,\n' +
  '    budget_band: q.budget_band,\n' +
  '    urgency: q.urgency,\n' +
  '    score: q.score,\n' +
  '    band: q.band,\n' +
  '    reasoning: q.reasoning,\n' +
  '    ai_source: q.source,                 // "claude" or "rules_fallback"\n' +
  '    needs_review: q.needs_review,\n' +
  '    review_reason: q.review_reason,\n' +
  '    sheet_row: buildSheetRow(lead, q),\n' +
  '    slack_text: q.score >= HOT_THRESHOLD ? buildSlackText(lead, q) : \'\',\n' +
  '    reply_template: reply.template,\n' +
  '    reply_subject: reply.subject,\n' +
  '    reply_text: reply.text\n' +
  '  })\n' +
  '};\n';

// HTTP body as one expression: JSON.stringify keeps quotes/newlines in the lead's message safe.
// Embedded literals use indented JSON so no "}}" or "{{" appears inside the {{ }} expression.
const leadFields = Object.keys(Rules.claudeLeadFields({}))
  .map((k) => '      ' + k + ': $json.' + k)
  .join(',\n');
const claudeBodyExpr =
  '={{ JSON.stringify({\n' +
  "  model: '" + Rules.CLAUDE_MODEL + "',\n" +
  '  max_tokens: 1024,\n' +
  '  system: ' + JSON.stringify(Rules.CLAUDE_SYSTEM_PROMPT) + ',\n' +
  "  output_config: {\n    effort: 'low',\n    format: {\n      type: 'json_schema',\n      schema: " +
  JSON.stringify(Rules.QUALIFICATION_SCHEMA, null, 2).replace(/\n/g, '\n      ') + '\n    }\n  },\n' +
  '  messages: [\n    {\n      role: \'user\',\n' +
  "      content: 'Qualify this inbound lead.\\n<lead>\\n' + JSON.stringify({\n" + leadFields.replace(/^ {6}/gm, '        ') + '\n      }, null, 2) + \'\\n</lead>\'\n' +
  '    }\n  ]\n}) }}';

const SHEET_COLUMNS = Object.keys(Rules.buildSheetRow({}, {}));

function node(key, type, typeVersion, position, parameters, extra) {
  return Object.assign({ parameters: parameters, id: uuidFor(key), name: N[key] || key, type: type, typeVersion: typeVersion, position: position }, extra || {});
}

function sticky(key, position, width, height, color, content) {
  return { parameters: { content: content, height: height, width: width, color: color }, id: uuidFor('sticky-' + key), name: 'Note: ' + key, type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: position };
}

const nodes = [
  sticky('Overview', [-360, -40], 520, 520, 7,
    '## AI Lead Pipeline (portfolio demo)\n' +
    'Form POST -> clean & validate -> spam/duplicate gate -> Claude qualification (JSON schema output) -> Google Sheet -> Slack alert for score >= 70 -> templated Gmail reply -> webhook response.\n\n' +
    '### Before activating\n' +
    '1. **Claude: Qualify Lead** - create a *Header Auth* credential: name `x-api-key`, value = your Anthropic API key.\n' +
    '2. **Google Sheets** - set the spreadsheet ID; tab `Leads` with the header row listed in the README.\n' +
    '3. **Slack** - pick your channel (default `#hot-leads`).\n' +
    '4. **Gmail** - connect the sending mailbox.\n\n' +
    'Pinned test data on the Webhook = the "Hot lead" sample, so **Test workflow** runs without a real form.\n\n' +
    'Northwind Signal is a fictional company.'),
  sticky('Rules', [200, 120], 420, 300, 5,
    '### Shared rules\nThe two Code nodes embed `js/rules.js` (generated by `n8n/build.js`): disposable domains, spam score (drop at ' + Rules.SPAM_THRESHOLD + '), E.164 phones, dedupe (same contact + same message within 24h).\n\n' +
    'Dedupe memory = workflow static data: saved only in production executions.'),
  sticky('AI step', [640, 600], 440, 260, 4,
    '### AI step\n`' + Rules.CLAUDE_MODEL + '`, `anthropic-version: 2023-06-01`, `output_config.format` = JSON schema, effort `low`.\n\n' +
    'Up to 3 attempts, then continues: **Parse AI JSON** falls back to the transparent rules and marks the row `needs_review`, so a lead is never lost.'),

  node('webhook', 'n8n-nodes-base.webhook', 2, [0, 300],
    { httpMethod: 'POST', path: 'lead-intake', responseMode: 'responseNode', options: {} },
    { webhookId: uuidFor('webhook-id') }),

  node('clean', 'n8n-nodes-base.code', 2, [220, 300],
    { mode: 'runOnceForEachItem', jsCode: cleanCode }),

  node('ifDrop', 'n8n-nodes-base.if', 2.2, [440, 300], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: uuidFor('cond-drop'), leftValue: '={{ $json.drop }}', rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and'
    },
    options: {}
  }),

  node('respondDropped', 'n8n-nodes-base.respondToWebhook', 1.1, [680, 120], {
    respondWith: 'json',
    responseBody: "={{ JSON.stringify({ status: 'dropped', reason: $json.drop_reason, detail: $json.drop_reason === 'spam' ? $json.spam_reasons.join('; ') : 'Same contact and message already received in the last 24h' }) }}",
    options: { responseCode: 200 }
  }),

  node('claude', 'n8n-nodes-base.httpRequest', 4.2, [680, 400], {
    method: 'POST',
    url: 'https://api.anthropic.com/v1/messages',
    authentication: 'genericCredentialType',
    genericAuthType: 'httpHeaderAuth',
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'anthropic-version', value: '2023-06-01' }] },
    sendBody: true,
    specifyBody: 'json',
    jsonBody: claudeBodyExpr,
    options: { timeout: 30000 }
  }, {
    credentials: { httpHeaderAuth: { id: 'REPLACE_WITH_CREDENTIAL_ID', name: 'Anthropic API key (Header Auth: x-api-key)' } },
    retryOnFail: true,
    maxTries: 3,
    waitBetweenTries: 2000,
    onError: 'continueRegularOutput'
  }),

  node('parse', 'n8n-nodes-base.code', 2, [900, 400],
    { mode: 'runOnceForEachItem', jsCode: parseCode }),

  node('sheets', 'n8n-nodes-base.googleSheets', 4.5, [1120, 400], {
    resource: 'sheet',
    operation: 'append',
    documentId: { __rl: true, value: 'REPLACE_WITH_SPREADSHEET_ID', mode: 'id' },
    sheetName: { __rl: true, value: 'Leads', mode: 'name' },
    columns: {
      mappingMode: 'defineBelow',
      value: SHEET_COLUMNS.reduce((acc, c) => { acc[c] = "={{ $json.sheet_row['" + c + "'] }}"; return acc; }, {}),
      matchingColumns: [],
      schema: SHEET_COLUMNS.map((c) => ({ id: c, displayName: c, required: false, defaultMatch: false, display: true, type: c === 'Score' ? 'number' : 'string', canBeUsedToMatch: true }))
    },
    options: {}
  }, {
    credentials: { googleSheetsOAuth2Api: { id: 'REPLACE_WITH_CREDENTIAL_ID', name: 'Google Sheets account' } }
  }),

  node('ifHot', 'n8n-nodes-base.if', 2.2, [1340, 400], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: uuidFor('cond-hot'), leftValue: "={{ $('" + N.parse + "').item.json.score }}", rightValue: Rules.HOT_THRESHOLD, operator: { type: 'number', operation: 'gte' } }],
      combinator: 'and'
    },
    options: {}
  }),

  node('slack', 'n8n-nodes-base.slack', 2.2, [1560, 300], {
    resource: 'message',
    operation: 'post',
    select: 'channel',
    channelId: { __rl: true, value: '#hot-leads', mode: 'name' },
    messageType: 'text',
    text: "={{ $('" + N.parse + "').item.json.slack_text }}",
    otherOptions: { includeLinkToWorkflow: false }
  }, {
    credentials: { slackApi: { id: 'REPLACE_WITH_CREDENTIAL_ID', name: 'Slack account' } },
    onError: 'continueRegularOutput'   // a Slack outage must not block the reply to the lead
  }),

  node('gmail', 'n8n-nodes-base.gmail', 2.1, [1780, 400], {
    resource: 'message',
    operation: 'send',
    sendTo: "={{ $('" + N.parse + "').item.json.email }}",
    subject: "={{ $('" + N.parse + "').item.json.reply_subject }}",
    emailType: 'text',
    message: "={{ $('" + N.parse + "').item.json.reply_text }}",
    options: { appendAttribution: false, senderName: 'Maya Okafor | Northwind Signal', replyTo: 'hello@northwind-signal.example' }
  }, {
    credentials: { gmailOAuth2: { id: 'REPLACE_WITH_CREDENTIAL_ID', name: 'Gmail account' } }
  }),

  node('respondOk', 'n8n-nodes-base.respondToWebhook', 1.1, [2000, 400], {
    respondWith: 'json',
    responseBody: "={{ JSON.stringify({ status: 'processed', score: $('" + N.parse + "').item.json.score, band: $('" + N.parse + "').item.json.band, needs_review: $('" + N.parse + "').item.json.needs_review }) }}",
    options: { responseCode: 200 }
  })
];

const main = (...targets) => targets.map((t) => (t === null ? [] : [].concat(t).map((name) => ({ node: name, type: 'main', index: 0 }))));
const connections = {
  [N.webhook]: { main: main(N.clean) },
  [N.clean]: { main: main(N.ifDrop) },
  [N.ifDrop]: { main: main(N.respondDropped, N.claude) },   // output 0 = true (drop), 1 = false (continue)
  [N.claude]: { main: main(N.parse) },
  [N.parse]: { main: main(N.sheets) },
  [N.sheets]: { main: main(N.ifHot) },
  [N.ifHot]: { main: main(N.slack, N.gmail) },               // true -> Slack -> Gmail, false -> Gmail
  [N.slack]: { main: main(N.gmail) },
  [N.gmail]: { main: main(N.respondOk) }
};

const hot = Samples.hot.payload;
const workflow = {
  name: 'AI Lead Pipeline - Northwind Signal (portfolio demo)',
  nodes: nodes,
  connections: connections,
  active: false,
  settings: { executionOrder: 'v1', saveManualExecutions: true, callerPolicy: 'workflowsFromSameOwner' },
  pinData: {
    [N.webhook]: [{
      json: {
        headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 (form submit)' },
        params: {},
        query: {},
        body: hot,
        webhookUrl: 'https://your-n8n.example.com/webhook-test/lead-intake',
        executionMode: 'test'
      }
    }]
  },
  meta: { templateCredsSetupCompleted: false },
  tags: []
};

const out = path.join(__dirname, 'lead-pipeline.workflow.json');
fs.writeFileSync(out, JSON.stringify(workflow, null, 2) + '\n');
console.log('wrote ' + path.relative(ROOT, out) + ' (' + nodes.length + ' nodes, rules v' + Rules.RULES_VERSION + ')');
