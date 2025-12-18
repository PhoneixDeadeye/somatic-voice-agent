"""
Somatic Voice Agent - Complete Python Backend

Real-time AI voice agent for stress regulation using Google Gemini Live API

Run with: python app.py
"""

import os
import json
import asyncio
from pathlib import Path
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from contextlib import asynccontextmanager
from google import genai
import base64

# Get the directory where app.py is located
APP_DIR = Path(__file__).resolve().parent

# Load environment variables from the same directory as app.py
load_dotenv(APP_DIR / ".env")


# ============================================================================
# HELPER FUNCTIONS
# ============================================================================

def has_valid_api_key() -> bool:
    """Check if a valid Gemini API key is configured"""
    api_key = os.getenv("GEMINI_API_KEY", "")
    return bool(api_key and api_key != "your_gemini_api_key_here" and len(api_key) > 20)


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
    """Return current agent configuration and API key status"""
    has_key = has_valid_api_key()
    api_key = os.getenv("GEMINI_API_KEY", "") if has_key else None
    return JSONResponse({
        "hasApiKey": has_key,
        "apiKey": api_key,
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
# WEBSOCKET ENDPOINT USING GENAI SDK
# ============================================================================

@app.websocket("/api/gemini-proxy")
async def gemini_proxy(websocket: WebSocket):
    """
    WebSocket endpoint that bridges browser audio to Gemini via GenAI SDK.

    - Receives audio/text from browser
    - Streams to Gemini Live
    - Streams back audio + input/output transcripts for real-time UI
    """
    print("🔌 WebSocket endpoint hit - accepting connection...")
    await websocket.accept()
    print("🔌 Client connected to proxy")

    api_key = os.getenv("GEMINI_API_KEY", "")
    if not api_key or api_key == "your_gemini_api_key_here":
        print("❌ API key not configured")
        await websocket.send_text(json.dumps({
            "error": {"message": "API key not configured"}
        }))
        await websocket.close()
        return

    # Initialize GenAI client
    client = genai.Client(api_key=api_key)

    # Model tuned for fast, assistant-like audio
    MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025"


    # Queues: Browser -> Gemini, and Gemini -> Browser
    audio_queue_input: asyncio.Queue = asyncio.Queue(maxsize=20)
    audio_queue_output: asyncio.Queue = asyncio.Queue()

    # Simple FSM tool (kept for compatibility; you can ignore if not needed)
    update_session_state_tool = {
        "function_declarations": [{
            "name": "update_session_state",
            "description": "Transition the user's session state based on their progress.",
            "parameters": {
                "type": "OBJECT",
                "properties": {
                    "next_state": {
                        "type": "STRING",
                        "enum": ["BREATHING", "LISTENING", "CLOSING"],
                        "description": "The next state to transition to.",
                    },
                    "reason": {
                        "type": "STRING",
                        "description": "Why the transition is happening.",
                    },
                },
                "required": ["next_state", "reason"],
            },
        }]
    }

    base_instruction = SYSTEM_PROMPT

    # Language instruction
    language = AGENT_CONFIG.get("language", "en")
    if language == "hi":
        language_instruction = """
LANGUAGE HANDLING RULES (MANDATORY):

Hindi has been explicitly selected by the user. You MUST follow these rules strictly:
1. Interpret the user's speech as Hindi.
2. Think in Hindi.
3. Speak ONLY in Hindi.
4. Use simple, clear everyday Hindi.
5. Do NOT mix English words.
"""
    else:
        language_instruction = """
LANGUAGE HANDLING RULES (MANDATORY - ENGLISH ONLY):

English is the selected language. You MUST follow these rules strictly:
1. ALWAYS respond in English ONLY.
2. Ignore any apparent language switching in the transcription.
3. Your voice output MUST be 100% English words.
4. If unsure what the user said, respond with a short, generic calming phrase in English.
"""

    tool_instruction = """
CRITICAL INSTRUCTION:

You have access to a tool called 'update_session_state'.
You MAY call this tool when helpful, but your primary job is to respond quickly in audio.
"""

    config = {
        "response_modalities": ["AUDIO"],
        "system_instruction": base_instruction + language_instruction + tool_instruction,
        "temperature": AGENT_CONFIG.get("temperature", 0.3),
        "speech_config": {
            "voice_config": {
                "prebuilt_voice_config": {
                    "voice_name": AGENT_CONFIG.get("voice", "Charon")
                }
            }
            # # Enable streaming transcription both ways
            # "input_audio_transcription": {},
            # "output_audio_transcription": {},
        },
        "tools": [update_session_state_tool],
    }

    async def listen_from_client():
        """Receives audio/text from Browser WebSocket and puts it into input queue"""
        try:
            while True:
                data = await websocket.receive_text()
                msg = json.loads(data)

                # Keepalive
                if msg.get("type") == "ping":
                    await websocket.send_text(json.dumps({"type": "pong"}))
                    continue

                # Interrupt from frontend (user starts talking over agent)
                if msg.get("type") == "interrupt":
                    print("⛔ Interruption signal")
                    # Clear output queue to stop playback
                    while not audio_queue_output.empty():
                        try:
                            audio_queue_output.get_nowait()
                            audio_queue_output.task_done()
                        except Exception:
                            break
                    # Gemini Live will be interrupted server-side by new input
                    continue

                # Live config updates (e.g., language/voice)
                if msg.get("type") == "configUpdate":
                    config_data = msg.get("config", {})
                    if "language" in config_data:
                        AGENT_CONFIG["language"] = config_data["language"]
                        print(f"🌐 Language updated to: {AGENT_CONFIG['language']}")
                    if "voice" in config_data:
                        AGENT_CONFIG["voice"] = config_data["voice"]
                        print(f"🎙️ Voice updated to: {AGENT_CONFIG['voice']}")
                    # Note: full config reapply would require a new session
                    continue

                # Ignore setup messages (backend already sets config)
                if "setup" in msg:
                    continue

                # Audio input
                if "realtimeInput" in msg:
                    realtime_input = msg["realtimeInput"]
                    if "mediaChunks" in realtime_input:
                        for chunk in realtime_input["mediaChunks"]:
                            if "data" in chunk:
                                audio_bytes = base64.b64decode(chunk["data"])
                                await audio_queue_input.put({
                                    "type": "audio",
                                    "data": audio_bytes,
                                    "mime_type": "audio/pcm",
                                })

                # Text input (quick phrases etc.)
                if "clientContent" in msg:
                    client_content = msg["clientContent"]
                    turns = client_content.get("turns", [])
                    for turn in turns:
                        parts = turn.get("parts", [])
                        for part in parts:
                            if "text" in part:
                                print(f"📝 Received text from client: {part['text']}")
                                await audio_queue_input.put({
                                    "type": "text",
                                    "text": part["text"],
                                })
        except WebSocketDisconnect:
            print("⚠️ Client disconnected from WebSocket")
        except Exception as e:
            print(f"❌ Error in listen_from_client: {e}")
        finally:
            # Signal other tasks to stop
            await audio_queue_input.put(None)

    async def send_to_gemini(session):
        """Sends audio/text from input queue to Gemini Session"""
        try:
            while True:
                msg = await audio_queue_input.get()
                if msg is None:
                    break  # Exit signal

                msg_type = msg.get("type", "audio")

                if msg_type == "audio":
                    # Stream audio chunk with minimal delay
                    await session.send_realtime_input(
                        audio={
                            "data": msg["data"],
                            "mime_type": msg.get("mime_type", "audio/pcm"),
                        }
                    )
                elif msg_type == "text":
                    # Text turns (e.g., quick buttons)
                    print(f"📤 Sending text to Gemini: {msg['text']}")
                    await session.send_client_content(
                        turns=[{
                            "role": "user",
                            "parts": [{"text": msg["text"]}],
                        }],
                        turn_complete=True,
                    )

                audio_queue_input.task_done()
        except Exception as e:
            print(f"❌ Error in send_to_gemini: {e}")

    async def receive_from_gemini(session):
        """
        Receives streaming responses from Gemini and:
        - pushes audio bytes onto audio_queue_output
        - sends user transcript (inputTranscript) to frontend
        - sends agent transcript (outputTranscript) to frontend
        - sends turnComplete / interrupted flags
        """
        try:
            print("👂 Starting to listen for Gemini responses...")
            async for response in session.receive():
                sc = getattr(response, "server_content", None)

                # Turn complete
                if sc and getattr(sc, "turn_complete", False):
                    print("✅ Gemini turn complete")
                    await websocket.send_text(json.dumps({
                        "serverContent": {"turnComplete": True}
                    }))

                # Interrupted
                if sc and getattr(sc, "interrupted", False):
                    print("⚡ Gemini interrupted")
                    await websocket.send_text(json.dumps({
                        "serverContent": {"interrupted": True}
                    }))

                # Model turn: audio + function calls
                if sc and getattr(sc, "model_turn", None):
                    for part in sc.model_turn.parts:
                        # Audio bytes
                        if getattr(part, "inline_data", None):
                            data = part.inline_data.data
                            if isinstance(data, bytes):
                                print(f"🔊 Audio data received: {len(data)} bytes")
                                await audio_queue_output.put(data)

                        # Tool calls (state machine)
                        if getattr(part, "function_call", None):
                            fc = part.function_call
                            print(f"🛠️ Tool Call detected: {fc.name}({fc.args})")
                            if fc.name == "update_session_state":
                                args = fc.args
                                next_state = args.get("next_state")
                                reason = args.get("reason")
                                # Notify frontend of state change
                                await websocket.send_text(json.dumps({
                                    "type": "STATE_CHANGE",
                                    "state": next_state,
                                    "reason": reason,
                                }))
                                # Acknowledge tool to Gemini
                                await session.send_tool_response(
                                    function_responses=[{
                                        "name": fc.name,
                                        "response": {
                                            "result": "success",
                                            "info": f"State updated to {next_state}",
                                        },
                                    }]
                                )

                # User transcript (what user said) – stream to UI immediately
                if sc and hasattr(sc, "input_transcription"):
                    transcription = sc.input_transcription
                    if transcription:
                        input_text = getattr(transcription, "text", None) or str(transcription)
                        if input_text:
                            print(f"🎤 User said: {input_text}")
                            await websocket.send_text(json.dumps({
                                "serverContent": {"inputTranscript": input_text}
                            }))

                # Agent transcript (what model is saying) – stream subtitles
                if sc and hasattr(sc, "output_transcription"):
                    transcription = sc.output_transcription
                    if transcription:
                        output_text = getattr(transcription, "text", None) or str(transcription)
                        if output_text:
                            print(f"🤖 Agent said: {output_text}")
                            await websocket.send_text(json.dumps({
                                "serverContent": {"outputTranscript": output_text}
                            }))

                # Some SDK versions may put plain text here; you already handle transcripts above
                if getattr(response, "text", None):
                    # Not used for UI, since we rely on audio + transcripts
                    pass

        except Exception as e:
            print(f"❌ Error in receive_from_gemini: {e}")
            # Notify frontend of error
            try:
                await websocket.send_text(json.dumps({
                    "error": {"message": str(e), "source": "gemini_receive"}
                }))
            except Exception:
                pass
        finally:
            # Sentinel to stop sender
            await audio_queue_output.put(None)

    async def send_to_client():
        """Reads from output queue and sends to Browser WebSocket"""
        try:
            while True:
                audio_data = await audio_queue_output.get()
                if audio_data is None:
                    break

                # Encode back to base64 for WebSocket
                audio_b64 = base64.b64encode(audio_data).decode("utf-8")
                await websocket.send_text(json.dumps({
                    "serverContent": {
                        "modelTurn": {
                            "parts": [{
                                "inlineData": {
                                    "mimeType": "audio/pcm",
                                    "data": audio_b64,
                                }
                            }]
                        }
                    }
                }))
                audio_queue_output.task_done()
        except Exception as e:
            print(f"❌ Error in send_to_client: {e}")

    # Main connection loop
    try:
        print(f"🌐 Connecting to Gemini with model: {MODEL}")
        async with client.aio.live.connect(model=MODEL, config=config) as session:
            print("✅ Connected to Gemini Live API via GenAI SDK")

            # Tell frontend that session is ready; it then starts sending audio
            await websocket.send_text(json.dumps({"setupComplete": True}))

            # Run all four tasks concurrently
            if hasattr(asyncio, "TaskGroup"):
                async with asyncio.TaskGroup() as tg:
                    tg.create_task(listen_from_client())
                    tg.create_task(send_to_gemini(session))
                    tg.create_task(receive_from_gemini(session))
                    tg.create_task(send_to_client())
            else:
                await asyncio.gather(
                    listen_from_client(),
                    send_to_gemini(session),
                    receive_from_gemini(session),
                    send_to_client(),
                )
    except Exception as e:
        print(f"❌ Connection error: {e}")
        import traceback
        traceback.print_exc()
    finally:
        print("🧹 Cleaning up connection")
        try:
            await websocket.close()
        except Exception:
            pass


# ============================================================================
# STARTUP BANNER
# ============================================================================

def print_banner():
    port = int(os.getenv("PORT", 3000))
    has_key = has_valid_api_key()
    banner = f"""
╔═══════════════════════════════════════════════════════════╗
║                                                           ║
║                 SOMATIC VOICE AGENT                       ║
║                                                           ║
║  Server: http://localhost:{port:<4}                            ║
║  API Key: {'✓ Configured' if has_key else 'X Missing - add to .env':<35}║
║                                                           ║
║  Ready for demo day!                                      ║
║                                                           ║
╚═══════════════════════════════════════════════════════════╝

Quick Test:
  - Say "hi" or "hello" → it should greet you back immediately.
  - Say "I'm stressed out" → it should shift into calming guidance.

Live Controls (frontend):
  • Voice Speed
  • Response Style (grounding/directive/gentle)
  • Voice Selection (Puck/Charon/Kore/Fenrir/Aoede)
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
