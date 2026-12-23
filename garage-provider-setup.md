# Garage pilot setup

## Local browser client

1. Run an n8n instance on loopback port 5678. Import [the workflow](garage-n8n-workflow.json). In Garage callback, assign a Header Auth credential with header name `X-Garage-Webhook-Key` and a long random value. Publish in your own test environment. Execution history stores submitted details subject to retention settings.
2. Configure a browser-accessible ElevenLabs agent with [the prompt](garage-elevenlabs-prompt.md). Define a **client tool** named `save_garage_request` that waits for a response. Require strings `name`, `phone`, `service`, `details`, `preference` and boolean `confirmed`. Set confirmed only after explicit permission. The browser uses POST /callback and the local server forwards validated requests to POST /webhook/garage-callback.
3. In an ignored `.env` set `ELEVENLABS_AGENT_ID` and the matching `GARAGE_WEBHOOK_KEY`. Optionally set `GARAGE_WORKFLOW_ID` for a direct execution link. The server also loads local defaults from `.env.garage` and supports an existing `data/garage-secret.txt` when no webhook key is set.
4. From the repository root run the following on a fresh checkout. Building replaces the generated browser bundle.

```sh
npm install
npm run build:garage
npm run garage
```

Open http://127.0.0.1:8791. On Windows, `start-garage-call.cmd` also starts the built client. The optional `start-n8n.cmd` expects preinstalled Windows runtimes in `data/garage-node` and `data/n8n24`. These are excluded. A separately managed local n8n instance works without that launcher.

Leave `GARAGE_PRIVATE_ORIGIN` and `GARAGE_PUBLIC_ORIGIN` blank for local use. They allow HTTPS proxy origins without trailing slashes on loopback ports 8791 and 8792 respectively. The latter requires the private path generated in `data/garage-share-path.txt`. No proxy is installed by these commands. Keep the path private. Anyone with access could consume provider credits.

## Alternative provider-hosted test

For the ElevenLabs dashboard without the local browser client, use a **server webhook tool** with the same name and fields instead. This requires an n8n production webhook reachable over HTTPS. Set POST and store the matching header value as an ElevenLabs secret. Keep the n8n editor private.

For either path use fictional details, ask for a Friday MOT and check the execution after confirming. Repeat while declining permission and check that no new request appears. Live tests may incur provider charges. Telephone routing is outside this repository.
