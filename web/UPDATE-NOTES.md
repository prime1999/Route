# ROUTE web update notes

Everything in this zip is your original `web` project with these changes applied.
Delete this file whenever you like.

## Added (13)
- `lib/route-response.ts`       reads freshness and warnings from ROUTE results
- `lib/chat-progress.ts`       live progress steps (thinking, calling a tool, tool responded, analyzing)
- `lib/chat-stream.ts`         streams progress from the chat API
- `lib/ndjson.ts`              reads that stream in the browser
- `lib/agent/groq-keys.ts`     primary + backup Groq keys
- `app/api/opportunity/route.ts`   full details for one opportunity (calls get_opportunity)
- `components/landing/flow-diagram.tsx`, `freshness-stack.tsx`, `globe.tsx`, `agent-window.tsx`,
  `landing-motion.ts`, `use-in-view.ts`   the new landing page sections
- `.env.example`

## Changed (8)
- `app/api/chat/route.ts`, `lib/agent/route-agent.ts`   streaming, grants, backup keys
- `app/demo/page.tsx`, `app/globals.css`                live progress, freshness chips, warnings, details, grants
- `components/landing/landing.tsx`, `landing.css`       new design
- `app/docs/page.tsx`, `app/docs/architecture/page.tsx` Grants.gov, freshness, new defaults

## Set up
1. Copy `.env.example` to `.env.local` and fill in your keys:
   - `ROUTE_MCP_URL` (the ROUTE server, e.g. http://localhost:3005/mcp)
   - `GROQ_API_KEY` (primary)
   - `GROQ_API_KEY_FALLBACK_1`, `GROQ_API_KEY_FALLBACK_2` (optional, leave blank if you have none)
   Groq's limits are per organization, so use backup keys from different accounts.
2. `npm install` (only needed if node_modules is not already there; no new packages were added)
3. Start the ROUTE server (`npm run dev` in the mcp folder), then `npm run dev` here.
4. Open http://localhost:3000 and http://localhost:3000/demo

## Check
- Landing page: flow diagram, two light cards, agent window, floating "Try the demo" pill
- Demo: send "find AI hackathons and open grants" and watch the live steps; press Details on a card
- Run `npm run build` once and send me any error
