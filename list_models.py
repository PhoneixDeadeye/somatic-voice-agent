"""List available Gemini models and test which ones support Live API"""
import os
import asyncio
import websockets
from dotenv import load_dotenv
from pathlib import Path
import json

# Load environment
load_dotenv(Path(__file__).parent / ".env")

# Models to test
MODELS_TO_TEST = [
    "models/gemini-2.0-flash-exp",
    "models/gemini-2.0-flash",
    "models/gemini-1.5-flash",
    "models/gemini-1.5-pro",
    "models/gemini-pro",
    "gemini-2.0-flash-exp",
    "gemini-2.0-flash",
]

async def test_model(model_name: str, api_key: str):
    """Test if a model works with Gemini Live API"""
    url = f"wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key={api_key}"
    
    try:
        async with websockets.connect(url, ping_interval=20, ping_timeout=20, open_timeout=5) as ws:
            # Send setup message
            setup = {
                "setup": {
                    "model": model_name
                }
            }
            await ws.send(json.dumps(setup))
            
            # Wait for response
            try:
                response = await asyncio.wait_for(ws.recv(), timeout=3)
                data = json.loads(response)
                
                # Check if there's an error
                if "setupComplete" in data:
                    return True, "✅ SUPPORTED"
                elif "error" in data:
                    return False, f"❌ {data['error'].get('message', 'Unknown error')}"
                else:
                    return True, "✅ Connected (no error)"
                    
            except asyncio.TimeoutError:
                return True, "✅ Connected (timeout waiting for response)"
            except websockets.exceptions.ConnectionClosed as e:
                return False, f"❌ {e.reason}"
                
    except websockets.exceptions.InvalidStatusCode as e:
        return False, f"❌ HTTP {e.status_code}"
    except Exception as e:
        return False, f"❌ {str(e)[:80]}"

async def main():
    api_key = os.getenv("GEMINI_API_KEY", "")
    
    print("=" * 80)
    print("TESTING GEMINI MODELS FOR LIVE API SUPPORT")
    print("=" * 80)
    print(f"\nAPI Key: {api_key[:20]}...\n")
    
    results = []
    
    for model in MODELS_TO_TEST:
        print(f"Testing: {model:<40}", end=" ", flush=True)
        supported, message = await test_model(model, api_key)
        results.append((model, supported, message))
        print(message)
    
    print("\n" + "=" * 80)
    print("SUMMARY")
    print("=" * 80)
    
    supported_models = [m for m, s, _ in results if s]
    unsupported_models = [m for m, s, _ in results if not s]
    
    if supported_models:
        print("\n✅ SUPPORTED MODELS:")
        for model in supported_models:
            print(f"   - {model}")
    
    if unsupported_models:
        print("\n❌ UNSUPPORTED MODELS:")
        for model in unsupported_models:
            print(f"   - {model}")
    
    print("\n" + "=" * 80)

if __name__ == "__main__":
    asyncio.run(main())
