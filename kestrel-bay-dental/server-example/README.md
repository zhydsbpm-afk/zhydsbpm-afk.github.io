# Going live: connect Wren to Claude

The demo site answers from a scripted knowledge base (`chat/bot-demo.js`). The live version swaps that for a real AI model. The browser talks to a tiny proxy you host, and only the proxy holds the clinic's API key:

```
Browser widget  ──POST /chat { messages }──▶  Cloudflare Worker  ──▶  Anthropic Messages API
                ◀──────── { reply } ─────────  (key + clinic facts)     (claude-haiku-5-5)
```

`worker.js` is a complete, dependency-free Worker. It:

- keeps `ANTHROPIC_API_KEY` as an encrypted secret, never in the page
- builds the system prompt from the clinic's own facts (`CLINIC_FACTS`)
- accepts only `user`/`assistant` text turns, caps their number and length, and drops the widget's greeting
- allows only your site's origins (CORS) and rate-limits per visitor
- always returns a friendly `reply` the widget can show, even when something fails

Nothing here is deployed, and there is no key in this repository.

## Setup (about 15 minutes)

1. **Create an API key for the clinic.** In the [Anthropic Console](https://console.anthropic.com/), create a key under **API keys**. Use the clinic's own account so usage is billed to them, and set a monthly **spend limit** while you're there.

2. **Install Wrangler and sign in to Cloudflare** (free plan is fine):
   ```bash
   mkdir kestrel-chat && cd kestrel-chat
   npm install --save-dev wrangler
   npx wrangler login
   ```

3. **Add the files.** Copy `worker.js` into `src/worker.js`, then create `wrangler.toml`:
   ```toml
   name = "kestrel-chat"
   main = "src/worker.js"
   compatibility_date = "2026-12-01"

   [vars]
   ALLOWED_ORIGINS = "https://kestrelbay.example,https://www.kestrelbay.example"
   ```
   For rate limiting, also add a [Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) binding named `CHAT_RATE_LIMITER` (for example 20 requests per 60 seconds per IP). Copy the exact config block from that page, because the syntax has changed between Wrangler versions. Without the binding, the Worker still runs; it just skips the per-IP check.

4. **Store the key as a secret.** Paste it when prompted. It is encrypted and never appears in code or logs.
   ```bash
   npx wrangler secret put ANTHROPIC_API_KEY
   ```

5. **Teach it the clinic.** Edit `CLINIC_FACTS` in `worker.js`: hours, prices, insurance, policies, team. The assistant is told to answer only from these facts and to hand anything else to the front desk, so this block is what keeps answers accurate.

6. **Test locally.** Put the key in a `.dev.vars` file (add it to `.gitignore`), add `http://localhost:8787` to `ALLOWED_ORIGINS` while testing, then:
   ```bash
   echo 'ANTHROPIC_API_KEY=sk-ant-...' > .dev.vars
   npx wrangler dev
   curl -s http://localhost:8787/chat -H 'Origin: http://localhost:8787' \
     -H 'Content-Type: application/json' \
     -d '{"messages":[{"role":"user","content":"Are you open Saturday?"}]}'
   ```

7. **Deploy:** `npx wrangler deploy`. You'll get a URL like `https://kestrel-chat.<you>.workers.dev`. Optionally put it on a custom domain such as `chat.kestrelbay.example`.

8. **Point the widget at it.** In `index.html`, replace `<script src="chat/bot-demo.js"></script>` with the snippet below. Update the demo badge text in `widget.js` too.
   ```html
   <script>
     window.KestrelChatConfig = {
       responder: async (message, history) => {
         const messages = history.concat({ role: 'user', text: message })
           .map(m => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.text }));
         const res = await fetch('https://kestrel-chat.YOUR-SUBDOMAIN.workers.dev/chat', {
           method: 'POST',
           headers: { 'Content-Type': 'application/json' },
           body: JSON.stringify({ messages })
         });
         const data = await res.json().catch(() => ({}));
         if (!data.reply) throw new Error('Chat service unavailable');
         return { text: data.reply };
       }
     };
   </script>
   ```
   The widget handles the rest: typing indicator, safe formatting of the reply, error message, saved history.

## Notes for production

- **Model and cost.** `claude-haiku-5-5` is fast and inexpensive for FAQ-style chat. A typical exchange (the ~1,500-token system prompt plus a short conversation) costs a small fraction of a cent. Check current [pricing](https://www.anthropic.com/pricing) before you quote a client. Requests use `effort: "low"` and `max_tokens: 600` to keep replies short and quick.
- **Abuse protection.** Layer it: the origin allowlist, per-IP rate limiting, the message caps in `worker.js`, and the Console spend limit. For busy sites, add [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) before the first message.
- **Privacy.** The Worker doesn't log conversations; keep it that way. A dental clinic's chat should not collect medical details. The system prompt tells the assistant not to ask for them. Bookings are requests that staff confirm. If the clinic needs the assistant to handle health information, get the appropriate agreements (for example a HIPAA BAA) in place first.
- **Real bookings.** To push booking requests into the clinic's inbox or practice-management system, give the model a `request_booking` tool and have the Worker forward the tool's input (email, webhook or CRM API). Keep a human confirming the actual time slot.
- **Other providers.** The widget doesn't care which model answers. The same proxy shape works with OpenAI or any other API, because only `worker.js` changes.
