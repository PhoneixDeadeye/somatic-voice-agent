"""Test Gemini API connection"""
import os
import asyncio
import websockets
from dotenv import load_dotenv
from pathlib import Path

# Load environment
load_dotenv(Path(__file__).parent / ".env")

async def test_connection():
    api_key = os.getenv("GEMINI_API_KEY", "")
    print(f"API Key length: {len(api_key)}")
    print(f"API Key first 20 chars: {api_key[:20]}")
    
    url = f"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key={api_key}"
    
    try:
        print(f"\n🌐 Connecting to Gemini...")
        async with websockets.connect(url, ping_interval=20, ping_timeout=20) as ws:
            print("✅ Connected successfully!")
            
            # Send a simple setup message
            setup = {
                "setup": {
                    "model": "models/gemini-2.0-flash-exp"
                }
            }
            import json
            await ws.send(json.dumps(setup))
            print("📤 Sent setup message")
            
            # Wait for response
            response = await asyncio.wait_for(ws.recv(), timeout=10)
            print(f"📥 Received: {response[:200]}")
            
    except websockets.exceptions.InvalidStatusCode as e:
        print(f"❌ Connection failed with status: {e.status_code}")
        print(f"   This usually means: Invalid API key or API not enabled")
    except Exception as e:
        print(f"❌ Error: {e}")
        import traceback
        traceback.print_exc()

if __name__ == "__main__":
    asyncio.run(test_connection())
