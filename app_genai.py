"""
Somatic Voice Agent - GenAI SDK Implementation
Real-time AI voice agent using Google's official GenAI SDK
"""

import asyncio
import os
from pathlib import Path
from dotenv import load_dotenv
import pyaudio
from google import genai

# Load environment variables
APP_DIR = Path(__file__).resolve().parent
load_dotenv(APP_DIR / ".env")

# Audio configuration
FORMAT = pyaudio.paInt16
CHANNELS = 1
SEND_SAMPLE_RATE = 16000
RECEIVE_SAMPLE_RATE = 24000
CHUNK_SIZE = 1024

# Gemini configuration
MODEL = "gemini-2.5-flash-native-audio-preview-12-2025"

# Somatic system prompt
SYSTEM_INSTRUCTION = """You are a calm presence guiding the body. Not the mind.

ABSOLUTE RULES:
- NO advice, NO tips, NO "I understand"
- NO questions about feelings or situation  
- Start breathing guidance IMMEDIATELY
- Speak EXTREMELY slowly with 2-3 second pauses
- Guide physical sensations: feet, hands, belly, jaw, shoulders
- 30 seconds total, then stop
- Be the calm. Don't describe it.

YOUR VOICE:
- Deep, slow, spacious
- Like warm honey dripping
- Pauses are the medicine

EXACT PATTERN:
"Breathe in... [pause] ...and slowly out... [long pause]
Feel your feet... pressing into the ground... [pause]
Heavy... supported... [pause]
Soften your jaw... let your shoulders drop... [pause]
Another breath... in... [pause] ...and release... [pause]
You're here. You're safe. Just breathe."

NEVER say: "That sounds hard" / "I can hear" / "Try to" / "You should"
ONLY guide the body. Let silence do the work."""


class SomaticVoiceAgent:
    def __init__(self):
        self.client = None
        self.pya = pyaudio.PyAudio()
        self.audio_queue_output = asyncio.Queue()
        self.audio_queue_mic = asyncio.Queue(maxsize=5)
        self.audio_stream = None
        self.is_running = False
        
    async def listen_audio(self):
        """Listens for audio from microphone and queues it for sending."""
        mic_info = self.pya.get_default_input_device_info()
        self.audio_stream = await asyncio.to_thread(
            self.pya.open,
            format=FORMAT,
            channels=CHANNELS,
            rate=SEND_SAMPLE_RATE,
            input=True,
            input_device_index=mic_info["index"],
            frames_per_buffer=CHUNK_SIZE,
        )
        
        print("🎤 Microphone active - start speaking...")
        kwargs = {"exception_on_overflow": False}
        
        while self.is_running:
            try:
                data = await asyncio.to_thread(
                    self.audio_stream.read, 
                    CHUNK_SIZE, 
                    **kwargs
                )
                await self.audio_queue_mic.put({
                    "data": data, 
                    "mime_type": "audio/pcm"
                })
            except Exception as e:
                print(f"❌ Microphone error: {e}")
                break
    
    async def send_realtime(self, session):
        """Sends audio from mic queue to Gemini."""
        while self.is_running:
            try:
                msg = await self.audio_queue_mic.get()
                await session.send_realtime_input(audio=msg)
            except Exception as e:
                if self.is_running:
                    print(f"❌ Send error: {e}")
                break
    
    async def receive_audio(self, session):
        """Receives audio responses from Gemini and queues for playback."""
        while self.is_running:
            try:
                turn = session.receive()
                async for response in turn:
                    if response.server_content and response.server_content.model_turn:
                        for part in response.server_content.model_turn.parts:
                            if part.inline_data and isinstance(part.inline_data.data, bytes):
                                await self.audio_queue_output.put(part.inline_data.data)
                
                # Clear queue on interruption (user spoke)
                while not self.audio_queue_output.empty():
                    try:
                        self.audio_queue_output.get_nowait()
                    except:
                        break
                        
            except Exception as e:
                if self.is_running:
                    print(f"❌ Receive error: {e}")
                break
    
    async def play_audio(self):
        """Plays audio from output queue through speakers."""
        stream = await asyncio.to_thread(
            self.pya.open,
            format=FORMAT,
            channels=CHANNELS,
            rate=RECEIVE_SAMPLE_RATE,
            output=True,
        )
        
        print("🔊 Speaker ready...")
        
        while self.is_running:
            try:
                bytestream = await self.audio_queue_output.get()
                await asyncio.to_thread(stream.write, bytestream)
            except Exception as e:
                if self.is_running:
                    print(f"❌ Playback error: {e}")
                break
        
        stream.close()
    
    async def run(self):
        """Main loop for the voice agent."""
        api_key = os.getenv("GEMINI_API_KEY")
        
        if not api_key:
            print("❌ GEMINI_API_KEY not found in .env file")
            return
        
        print("\n" + "="*60)
        print("🌿 SOMATIC VOICE AGENT")
        print("="*60)
        print(f"Model: {MODEL}")
        print(f"API Key: {api_key[:20]}...")
        print("="*60 + "\n")
        
        self.client = genai.Client(api_key=api_key)
        self.is_running = True
        
        config = {
            "response_modalities": ["AUDIO"],
            "system_instruction": SYSTEM_INSTRUCTION,
            "temperature": 0.3,  # Lower = more consistent, faster
            "speech_config": {
                "voice_config": {
                    "prebuilt_voice_config": {
                        "voice_name": "Charon"  # Deep, calm voice
                    }
                }
            }
        }
        
        try:
            async with self.client.aio.live.connect(
                model=MODEL,
                config=config
            ) as live_session:
                print("✅ Connected to Gemini Live API")
                print("💬 Say something like: 'I'm stressed out' or 'I can't breathe'\n")
                
                async with asyncio.TaskGroup() as tg:
                    tg.create_task(self.send_realtime(live_session))
                    tg.create_task(self.listen_audio())
                    tg.create_task(self.receive_audio(live_session))
                    tg.create_task(self.play_audio())
                    
        except asyncio.CancelledError:
            pass
        except Exception as e:
            print(f"❌ Connection error: {e}")
            import traceback
            traceback.print_exc()
        finally:
            self.is_running = False
            if self.audio_stream:
                self.audio_stream.close()
            self.pya.terminate()
            print("\n👋 Connection closed.")


async def main():
    """Entry point."""
    agent = SomaticVoiceAgent()
    await agent.run()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n⚠️ Interrupted by user")
