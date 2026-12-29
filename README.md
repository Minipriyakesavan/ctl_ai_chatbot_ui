# CTL AI — Frontend (ctl-ai-ui)

React SPA for the CTL AI chatbot. Talks to the Flask backend at `https://adaptai.ctleng.com/chatbot-api`.

**Production:** `https://adaptai.ctleng.com`

---

## Stack

| Item | Detail |
|---|---|
| Framework | React 18 |
| Build tool | Create React App |
| Code editor | Monaco Editor (`@monaco-editor/react`) |
| Markdown | `react-markdown` + `remark-gfm` |
| Icons | `lucide-react` |
| Served by | nginx (static `build/` output) |

---

## Project Structure

```
ctl-ai-ui/
├── public/
└── src/
    ├── App.jsx                 # Root component — chat UI, provider/model switching
    ├── services/
    │   └── api.js              # All API endpoint constants, apiFetch wrapper
    └── components/
        ├── ChatHistory.jsx     # Session list sidebar
        ├── FeatureCards.jsx    # Prompt templates (localStorage)
        ├── SettingsModal.jsx   # Temperature control, token usage stats
        ├── UserGuideModal.jsx  # In-app help
        └── button.jsx
```

---

## Setup

```bash
npm install

# Copy env template
cp .env.example .env.development.local
# Edit REACT_APP_API_URL if needed
```

---

## Running

### Development

```bash
npm start
# Opens http://localhost:3000
# API calls go to REACT_APP_API_URL (default: http://localhost:5000)
```

### Production Build

```bash
npm run build
# Output in build/ — copy to nginx web root
```

---

## Environment Variables

| Variable | Description |
|---|---|
| `REACT_APP_API_URL` | Backend API base URL (no trailing slash) |
| `PORT` | Dev server port (default: 3000) |

Production value is set in `.env.production`:
```
REACT_APP_API_URL=https://adaptai.ctleng.com/chatbot-api
```

For the **test** server (`ctlai.ctleng.com`), create `.env.production.local`:
```
REACT_APP_API_URL=https://ctlai.ctleng.com/chatbot-api
```

---

## Features

| Feature | Description |
|---|---|
| Multi-provider chat | Switch between OpenAI, Anthropic, Gemini, Groq per session |
| Streaming responses | Real-time token output via `/ask-stream` (SSE) |
| File upload | Up to 5 files, 25 MB total (PDF, DOCX, Excel, images) |
| Image understanding | Images sent as base64 multimodal parts + OCR fallback |
| Web search | Gemini grounded search triggered inline |
| Code mode | Monaco editor for code-focused conversations |
| File downloads | Download AI-generated PDF, Word, Excel, PPTX files |
| Chat sessions | Named sessions with full history (MongoDB-backed) |
| Prompt templates | Saved prompt shortcuts stored in browser localStorage |
| Token usage | Per-user stats visible in Settings |
| Temperature control | Slider (0.0 – 1.0) synced to backend |

---

## API Endpoints Used

All constants defined in `src/services/api.js`:

| Constant | Endpoint |
|---|---|
| `API.ASK` | `POST /ask` |
| `API.ASK_STREAM` | `POST /ask-stream` |
| `API.UPLOAD_FILE` | `POST /upload-file` |
| `API.WEB_SEARCH` | `POST /web-search` |
| `API.SESSIONS` | `GET /sessions` |
| `API.HISTORY(id)` | `GET /history?session_id=…` |
| `API.AVAILABLE_MODELS` | `GET /available-models` |
| `API.SET_TEMPERATURE` | `POST /set-temperature` |
| `API.TOKEN_USAGE_OVERALL` | `GET /token-usage/overall` |
| `API.AUTH_STATUS` | `GET /auth/status` |

---

## Deployment

```bash
npm run build
```

Copy `build/` to the nginx web root. nginx serves the SPA and proxies `/chatbot-api/` to the Flask backend:

```nginx
location /chatbot-api/ {
    proxy_pass http://127.0.0.1:5000/;
}
```
