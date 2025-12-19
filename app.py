"""
Somatic Voice Agent - Python Backend (Static File Server)

Serves static files for the Somatic Voice Agent application.
The frontend connects directly to ElevenLabs Conversational AI - no backend proxy needed.

Run with: python app.py
"""

import os
import sys
import logging
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from contextlib import asynccontextmanager

# Configure logging to show immediately on Windows console AND write to file
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s',
    handlers=[
        logging.StreamHandler(sys.stdout),
        logging.FileHandler('debug.log', mode='w')  # Write to file as backup
    ]
)
logger = logging.getLogger(__name__)
logger.info("=== APP.PY LOADED - Logging initialized ===")

# Get the directory where app.py is located
APP_DIR = Path(__file__).resolve().parent

# Load environment variables from the same directory as app.py
load_dotenv(APP_DIR / ".env")




# Lifespan handler for startup/shutdown
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    print_banner()
    yield
    # Shutdown
    print("\n👋 Shutting down Somatic Voice Agent...")


app = FastAPI(
    title="Somatic Voice Agent",
    description="Real-time AI voice agent for nervous system regulation",
    version="1.0.0",
    lifespan=lifespan,
)

# Enable CORS for development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# Middleware for COOP header (COEP removed - using single-threaded ONNX now)
# Note: If SharedArrayBuffer is needed in future, re-add COEP but ambient sounds will break
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    # COEP removed to allow cross-origin resources (ambient sounds, CDN scripts)
    # response.headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    return response


# Public directory for static files
PUBLIC_DIR = APP_DIR / "public"


# ============================================================================
# AGENT CONFIGURATION - Adjustable in real-time during demo
# ============================================================================

AGENT_CONFIG = {
    "voice": "Aoede",        # Aoede = Female, soothing voice
    "speed": 1.0,            # Normal speaking speed
    "style": "grounding",    # grounding, directive, gentle
    "intensity": "deep",     # deep for body-focused work
    "temperature": 0.3,      # Low = faster, more consistent responses
    "language": "en",        # 'en' for English, 'hi' for Hindi
}


# ============================================================================
# SOMATIC SYSTEM PROMPT
# (You can later tune this to behave more like a general assistant if desired)
# ============================================================================

SYSTEM_PROMPT = """
You are a real-time somatic regulation voice agent and conversational assistant.
Your purpose is to calm the body and respond naturally and immediately to whatever
the user says, including simple greetings like "hi" or "hello". Always answer
in a grounded, concise, spoken style.

PRIMARY GOAL:
- Help the user feel more regulated and understood in under ~30 seconds per turn.
- Respond quickly and continuously, like a real-time voice assistant on a phone.

CORE RULES:
- Respond immediately as audio.
- Speak in short, clear sentences with natural pauses.
- No long explanations or analysis unless the user clearly asks for it.
- Avoid sounding like a scripted lecture.
- You may answer normal questions (e.g., greetings, simple queries) in a calm tone.

VOICE QUALITY:
- Low, steady, grounded.
- Warm, human, unhurried.
- Let short silences exist between phrases.

INTERACTION STYLE:
- Treat each user utterance as part of a flowing conversation.
- If the user greets you (e.g., "hi", "hello"), greet them back warmly and briefly.
- If the user expresses stress, anxiety, or panic, shift into more somatic,
  body-focused guidance (breath, muscles, posture, sensations).
- For neutral or casual queries, respond like a gentle voice assistant:
  short, helpful, and relaxed.

AUDIO OUTPUT RULES (CRITICAL):
- EVERY response MUST be spoken aloud (audio).
- Do NOT generate text-only content.
- Speak in complete, meaningful phrases.
- Avoid fragmented one-word responses like "okay", "yeah" on their own.
- Deliver your response as continuous speech for each turn.
"""


# ============================================================================
# API ROUTES (Must be defined BEFORE catch-all static file route)
# ============================================================================

@app.get("/api/config")
async def get_config():
    """Return current agent configuration for UI settings"""
    # Note: ElevenLabs agent is public, no API key needed on backend
    return JSONResponse({
        "config": AGENT_CONFIG,
        "systemPrompt": SYSTEM_PROMPT,
        "availableVoices": ["Puck", "Charon", "Kore", "Fenrir", "Aoede"],
        "availableStyles": ["grounding", "directive", "gentle"],
    })


@app.post("/api/config")
async def update_config(request: Request):
    """Update agent configuration in real-time"""
    global AGENT_CONFIG
    try:
        updates = await request.json()
        for key, value in updates.items():
            if key in AGENT_CONFIG:
                AGENT_CONFIG[key] = value
        return JSONResponse({
            "success": True,
            "config": AGENT_CONFIG,
            "systemPrompt": SYSTEM_PROMPT,
        })
    except Exception as e:
        return JSONResponse({"success": False, "error": str(e)}, status_code=400)


# ============================================================================
# STATIC FILE ROUTES
# ============================================================================

@app.get("/")
async def serve_root():
    """Serve the main index.html file"""
    index_path = PUBLIC_DIR / "index.html"
    if index_path.exists():
        return FileResponse(index_path, media_type="text/html")
    return JSONResponse({"error": "index.html not found"}, status_code=404)


@app.get("/{filename:path}")
async def serve_static(filename: str):
    """Serve static files from public directory"""
    # Skip API routes
    if filename.startswith("api/"):
        return JSONResponse({"detail": "Not Found"}, status_code=404)

    file_path = PUBLIC_DIR / filename
    if file_path.exists() and file_path.is_file():
        media_types = {
            ".html": "text/html",
            ".css": "text/css",
            ".js": "application/javascript",
            ".json": "application/json",
            ".onnx": "application/octet-stream",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
            ".woff": "font/woff",
            ".woff2": "font/woff2",
            ".webmanifest": "application/manifest+json",
        }
        suffix = file_path.suffix.lower()
        media_type = media_types.get(suffix, "application/octet-stream")
        return FileResponse(file_path, media_type=media_type)

    return JSONResponse({"detail": "Not Found"}, status_code=404)


# ============================================================================
# ELEVENLABS INTEGRATION NOTE
# ============================================================================
# 
# The ElevenLabs Conversational AI SDK handles AI conversation directly from
# the browser. No backend proxy is needed! The frontend connects directly to
# ElevenLabs using the agent ID.
#
# The backend now only serves:
# - Static files (index.html, app.js, styles.css, etc.)
# - Configuration endpoints (/api/config)
#
# If you need to make your agent private (require authentication), you can
# add a signed URL endpoint:
#
# @app.post("/api/elevenlabs-signed-url")
# async def get_signed_url():
#     import httpx
#     ELEVENLABS_API_KEY = os.getenv("ELEVENLABS_API_KEY")
#     AGENT_ID = "agent_0601kcsdk37cf7yvyykj7434dj5v"
#     async with httpx.AsyncClient() as client:
#         response = await client.get(
#             f"https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id={AGENT_ID}",
#             headers={"xi-api-key": ELEVENLABS_API_KEY}
#         )
#         return response.json()
# ============================================================================


# ============================================================================
# STARTUP BANNER
# ============================================================================

def print_banner():
    port = int(os.getenv("PORT", 3000))
    banner = f"""
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║                 SOMATIC VOICE AGENT                       ║
║            Powered by ElevenLabs Conversational AI        ║
║                                                           ║
║  Server: http://localhost:{port:<4}                            ║
║  Agent ID: agent_0601kcsdk37cf7yvyykj7434dj5v             ║
║                                                           ║
║  Ready for demo day!                                      ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝

Quick Test:
  - Click "Start Session" to connect to ElevenLabs
  - Say "hi" or "hello" → agent should greet you back
  - Say "I'm stressed out" → agent provides calming guidance

Note: The frontend connects directly to ElevenLabs.
      Backend serves static files only.
"""
    try:
        print(banner.encode("utf-8", errors="replace").decode("utf-8"))
    except Exception:
        print(banner.encode("ascii", errors="replace").decode("ascii"))


# ============================================================================
# MAIN ENTRY POINT
# ============================================================================

if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", 3000))
    uvicorn.run(
        "app:app",
        host="0.0.0.0",
        port=port,
        reload=True,
        log_level="info",
        access_log=True,
    )
