# Voice Reception

A local browser demo for UK service businesses. It turns enquiries into structured callback requests so staff can follow up without promising a price or booking during the conversation.

Choose a garage, plumbing and heating, electrical or air conditioning profile. Each has its own intake instructions. The garage also has a scripted rehearsal with typed replies and optional browser speech. The separate ElevenLabs pilot sends garage requests to n8n.

## Run without a provider

Use Node.js 22.18+ and a recent Chrome or Edge browser. From the directory containing this README, run the following. The main server uses only Node built-ins.

```sh
node server.mjs
```

Open http://127.0.0.1:8787. Select the garage and use **Test request capture** with fictional details. Check **Staff inbox** for the result. For a conversation, leave **Free garage rehearsal** selected and choose **Start free call**. Browser speech support varies and recognition may use an online service. Use the form for offline testing.

## Architecture

```mermaid
flowchart LR
  UI[HTML and JavaScript] -->|HTTP| Server[Node server]
  Server -->|Validated requests| Inbox[Local JSON inbox]
  Server -->|Optional SDP negotiation| API[OpenAI Realtime]
  UI <-->|WebRTC| API
  Garage[Garage browser client] <-->|Voice| EL[ElevenLabs]
  Garage -->|Client tool| Proxy[Garage server]
  Proxy -->|Authenticated webhook| N[n8n execution history]
```

- `public/` contains the main UI, CSS and browser logic.
- `server.mjs`, `agents.mjs` and `key-store.mjs` handle HTTP, profiles, validation and optional Windows key storage.
- `garage-call.mjs` and `garage-client.js` implement the separate pilot.
- `garage-*.md`, `garage-n8n-workflow.json` and `start-*.cmd` provide setup notes, an importable workflow and Windows launchers.
- `data/` is generated locally and excluded from Git. It can contain private records, keys, logs, runtimes and browser bundles.

## Optional voice configuration

Copy `.env.example` to `.env` only if you have no existing file. Set `OPENAI_API_KEY` for billed Realtime access. The default `REALTIME_MODEL` is `gpt-realtime` and `PORT` defaults to 8787. Run `node --env-file=.env server.mjs`. For a garage call, uncheck rehearsal first. Allow microphone access only when ready to send audio to OpenAI. The app does not save audio. Remembering a key uses Windows PowerShell and DPAPI.

For the separate garage pilot follow [provider setup](garage-provider-setup.md). Only that browser client needs npm dependencies. Live provider sessions may incur charges.

## Local HTTP API

Use the exact loopback origin shown by the server. POST requests require its Origin header.

| Method and route | Purpose |
| --- | --- |
| GET /config | Profiles, fields and voice availability |
| GET /requests | Inbox records, newest first |
| POST /requests?profile=garage | Validate and store a confirmed JSON request |
| POST /voice?profile=garage | Exchange a WebRTC SDP offer for an answer |
| POST /forget-key | Remove the saved local key |

Profile IDs are `garage`, `plumbing`, `electrical` and `cooling`. Example request body for a Friday MOT enquiry

```json
{"name":"Sam","phone":"07700 900123","service":"MOT","details":"","preference":"Friday","confirmed":true}
```

A successful save returns HTTP 201 with `{"id":"<generated UUID>"}`. Missing confirmation or invalid contact fields return HTTP 400. Staff still need to confirm availability.

## Limitations and next steps

Keep the main server on loopback. The inbox has no user accounts and stores contact details in plain JSON. Use fictional data and keep local files out of source control. The garage pilot uses a separate store and exposes its agent ID to its browser clients. No telephone number, live transfer, calendar or staff notifications are included.

Future work could add automated regression tests, record expiry and authenticated staff access.
