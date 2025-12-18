"""
Export Silero VAD model to ONNX format compatible with onnxruntime-web

Run this script with:
    pip install silero-vad torch onnx
    python export_vad_model.py
"""

import torch
import torch.nn as nn

# Load the official Silero VAD model
model, utils = torch.hub.load(repo_or_dir='snakers4/silero-vad',
                               model='silero_vad',
                               force_reload=True,
                               onnx=False)

model.eval()

# Export to ONNX
# The model expects: (audio_chunk, sr, h, c)
# audio_chunk: [1, chunk_size] - audio samples
# sr: sample rate (16000)
# h: hidden state [2, 1, 64]
# c: cell state [2, 1, 64]

chunk_size = 512
dummy_audio = torch.randn(1, chunk_size)
dummy_sr = torch.tensor([16000])
dummy_h = torch.zeros(2, 1, 64)
dummy_c = torch.zeros(2, 1, 64)

output_path = "public/silero_vad.onnx"

print("🔄 Exporting Silero VAD to ONNX...")

torch.onnx.export(
    model,
    (dummy_audio, dummy_sr, dummy_h, dummy_c),
    output_path,
    input_names=['input', 'sr', 'h', 'c'],
    output_names=['output', 'hn', 'cn'],
    dynamic_axes={
        'input': {1: 'audio_length'},
    },
    opset_version=15,  # Use opset 15 for better compatibility
    do_constant_folding=True,
)

print(f"✅ Model exported to: {output_path}")
print("📋 Now restart your browser and the VAD should work!")
