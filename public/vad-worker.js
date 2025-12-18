/**
 * VAD Worker
 * Runs Silero VAD using ONNX Runtime Web
 * 
 * Input: Float32Array audio chunks (16kHz)
 * Output: { type: 'vad_prob', probability: number }
 * 
 * Compatible with onnx-community/silero-vad model
 */

// Use latest ONNX Runtime Web (1.20.x has better compatibility)
importScripts('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js');

let session = null;
let isLoaded = false;
let modelInputNames = [];
let modelOutputNames = [];

// State tensors - will be initialized based on model requirements
let state = null;
let sr = null;

async function loadModel() {
    try {
        console.log('🔄 Loading Silero VAD model...');

        // Configure ONNX Runtime to use non-threaded WASM
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.simd = true;
        ort.env.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';

        session = await ort.InferenceSession.create('/silero_vad.onnx?v=5', {
            executionProviders: ['wasm'],
            graphOptimizationLevel: 'all'
        });

        modelInputNames = session.inputNames;
        modelOutputNames = session.outputNames;

        console.log('✅ Silero VAD model loaded');
        console.log('📥 Inputs:', modelInputNames);
        console.log('📤 Outputs:', modelOutputNames);

        // Initialize state based on model type
        initializeState();

        isLoaded = true;
        postMessage({ type: 'loaded' });
    } catch (e) {
        console.error('❌ Failed to load VAD model:', e);
        postMessage({ type: 'error', error: e.toString() });
    }
}

function initializeState() {
    // Check what inputs the model expects
    if (modelInputNames.includes('state') && modelInputNames.includes('sr')) {
        // New format (state, sr) - used by onnx-community model
        console.log('📋 Using new model format (state, sr)');
        state = new Float32Array(2 * 1 * 128).fill(0); // 2*1*128 for new models
        sr = new BigInt64Array([16000n]);
    } else if (modelInputNames.includes('h') && modelInputNames.includes('c')) {
        // Old format (h, c, sr) - used by original silero model
        console.log('📋 Using old model format (h, c, sr)');
        state = {
            h: new Float32Array(2 * 1 * 64).fill(0),
            c: new Float32Array(2 * 1 * 64).fill(0)
        };
        sr = new BigInt64Array([16000n]);
    } else {
        console.warn('⚠️ Unknown model format, trying generic state');
        state = new Float32Array(2 * 1 * 128).fill(0);
        sr = new BigInt64Array([16000n]);
    }
}

// Initial load
loadModel();

self.onmessage = async (e) => {
    if (!isLoaded || !session) return;

    if (e.data.type === 'process') {
        const audioData = e.data.audio;

        // Silero VAD expects 512 samples at 16kHz (32ms)
        const chunkSize = 512;
        let probability = 0;

        try {
            for (let i = 0; i < audioData.length; i += chunkSize) {
                if (i + chunkSize > audioData.length) break;

                const chunk = audioData.slice(i, i + chunkSize);
                const tensorInput = new ort.Tensor('float32', chunk, [1, chunkSize]);

                let feeds = {};

                // Build feeds based on model input format
                if (modelInputNames.includes('state')) {
                    // New format
                    const tensorState = new ort.Tensor('float32', state, [2, 1, 128]);
                    const tensorSR = new ort.Tensor('int64', sr, [1]);
                    feeds = {
                        'input': tensorInput,
                        'state': tensorState,
                        'sr': tensorSR
                    };
                } else if (modelInputNames.includes('h')) {
                    // Old format
                    const tensorH = new ort.Tensor('float32', state.h, [2, 1, 64]);
                    const tensorC = new ort.Tensor('float32', state.c, [2, 1, 64]);
                    const tensorSR = new ort.Tensor('int64', sr, [1]);
                    feeds = {
                        'input': tensorInput,
                        'sr': tensorSR,
                        'h': tensorH,
                        'c': tensorC
                    };
                }

                const results = await session.run(feeds);

                // Update state from outputs
                if (results['stateN']) {
                    state.set(results['stateN'].data);
                } else if (results['state']) {
                    state.set(results['state'].data);
                } else if (results['hn'] && results['cn']) {
                    state.h.set(results['hn'].data);
                    state.c.set(results['cn'].data);
                }

                // Get probability
                const output = results['output'] || results['prob'] || results['probability'];
                if (output) {
                    probability = output.data[0];
                }
            }

            postMessage({ type: 'vad_prob', probability: probability });

        } catch (err) {
            console.error('VAD Inference Error:', err);
        }
    }

    if (e.data.type === 'reset') {
        if (state instanceof Float32Array) {
            state.fill(0);
        } else if (state && state.h) {
            state.h.fill(0);
            state.c.fill(0);
        }
    }
};
